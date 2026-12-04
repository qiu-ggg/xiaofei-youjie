import { ref } from 'vue';
import { getSupabase } from './useSupabase';
import type { User } from '@supabase/supabase-js';

const KEY = 'xy_auth';
const NAME_KEY = 'xy_user_name';
const JOINED_KEY = 'xy_user_joined';
/**
 * v9.1：代理登录的会话存在这里（Supabase JS 客户端不再管登录）。
 * 国内手机直连 supabase.co 常常失败，验证码发不出去，所以发送 / 校验 /
 * 刷新都走同域代理 /api/auth/*；JS 客户端只用来探测服务端是否配了 Supabase
 * （它只拉同域 api/config，不连 supabase.co）。
 */
const SESSION_KEY = 'xy_auth_session';

const ls = typeof localStorage === 'undefined' ? null : localStorage;

const authed = ref(false);
/** 当前登录用户。plan 固定为免费账户，付费权益状态以服务端权益为准。 */
const user = ref({
  name: '',
  plan: '免费账户',
  joinedAt: '',
});
/** Supabase 用户 id（本地演示模式为空）。 */
const userId = ref('');
/** 当前会话的 access token（本地演示模式为空），用于调服务端接口时做身份凭证。 */
const accessToken = ref('');

/** 'supabase' = 真登录；'local' = 服务端未配置 Supabase 时的本地演示登录。 */
const authMode = ref<'supabase' | 'local' | 'unknown'>('unknown');

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '我的账号';
  const head = local.length <= 1 ? local : local.slice(0, 3);
  return `${head}***@${domain}`;
}

function joinedText(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`;
}

function applySession(sbUser: User | null, token: string) {
  if (!sbUser) {
    authed.value = false;
    userId.value = '';
    accessToken.value = '';
    user.value = { name: '', plan: '免费账户', joinedAt: '' };
    return;
  }
  authMode.value = 'supabase';
  authed.value = true;
  userId.value = sbUser.id;
  accessToken.value = token;
  user.value = {
    name: maskEmail(sbUser.email || ''),
    plan: '免费账户',
    joinedAt: joinedText(sbUser.created_at),
  };
}

function applyLocal() {
  authMode.value = 'local';
  const isAuthed = ls?.getItem(KEY) === '1';
  authed.value = isAuthed;
  userId.value = '';
  accessToken.value = '';
  user.value = {
    name: ls?.getItem(NAME_KEY) || (isAuthed ? '我的账号' : ''),
    plan: '免费账户',
    joinedAt: ls?.getItem(JOINED_KEY) || '',
  };
}

/** 代理返回的会话（expires_in 为剩余秒数）。 */
interface ProxySession {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  expires_in?: number;
  user: { id: string; email: string; created_at?: string } | null;
}

/** 本地存的会话：过期时间换算成毫秒时间戳，方便直接比较。 */
interface StoredSession {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user: { id: string; email: string; created_at: string };
}

function toStored(session: ProxySession | null | undefined): StoredSession | null {
  if (!session || !session.access_token || !session.refresh_token || !session.user) return null;
  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: Date.now() + (session.expires_in || 3600) * 1000,
    user: {
      id: session.user.id,
      email: session.user.email,
      created_at: session.user.created_at || '',
    },
  };
}

function readStoredSession(): StoredSession | null {
  try {
    const raw = ls?.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (!parsed.access_token || !parsed.refresh_token || !parsed.user?.id) return null;
    return parsed as StoredSession;
  } catch {
    return null;
  }
}

function storeSession(session: ProxySession): StoredSession | null {
  const stored = toStored(session);
  if (!stored) return null;
  try {
    ls?.setItem(SESSION_KEY, JSON.stringify(stored));
  } catch {
    // 存储失败也不阻断登录，本次会话仍可用。
  }
  return stored;
}

function clearStoredSession() {
  try {
    ls?.removeItem(SESSION_KEY);
  } catch {
    // 忽略
  }
}

function applyStoredSession(stored: StoredSession) {
  const sbUser = {
    id: stored.user.id,
    email: stored.user.email,
    created_at: stored.user.created_at,
  } as User;
  applySession(sbUser, stored.access_token);
}

/** 用 refresh token 向代理换新会话；401 说明刷新凭证已失效，清除登录态。 */
async function refreshViaProxy(refreshToken: string): Promise<boolean> {
  try {
    const res = await fetch('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; session?: ProxySession };
    if (!res.ok || !data.ok || !data.session) {
      if (res.status === 401) {
        clearStoredSession();
        applySession(null, '');
      }
      return false;
    }
    const stored = storeSession(data.session);
    if (!stored) return false;
    applyStoredSession(stored);
    return true;
  } catch {
    return false;
  }
}

let initPromise: Promise<void> | null = null;
/** 启动时恢复会话：代理存的会话还在有效期内就直接用，过期了就刷新换新。 */
function initAuth(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      if (typeof window === 'undefined') return;
      const sb = await getSupabase();
      if (!sb) {
        applyLocal();
        return;
      }
      const stored = readStoredSession();
      if (!stored) {
        applySession(null, '');
        return;
      }
      if (stored.expires_at > Date.now() + 60000) {
        applyStoredSession(stored);
        return;
      }
      const ok = await refreshViaProxy(stored.refresh_token);
      if (!ok) {
        const kept = readStoredSession();
        if (kept) applyStoredSession(kept);
        else applySession(null, '');
      }
    })();
  }
  return initPromise;
}

void initAuth();

function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function mapAuthError(error: { message?: string } | null): string {
  const message = error?.message || '';
  if (/invalid login credentials/i.test(message)) return '邮箱或密码不对，请检查一下';
  if (/email not confirmed/i.test(message)) return '邮箱还没验证，请先完成邮箱验证';
  if (/password.*at least 6|password should be/i.test(message)) return '密码至少 6 位';
  if (/user already registered/i.test(message)) return '这个邮箱已经注册过了，直接登录就行';
  if (/expired or is invalid|invalid.*otp|otp.*expired/i.test(message)) return '验证码不正确或已过期，请重新获取';
  if (/rate limit|only request this after/i.test(message)) return '发送太频繁了，请稍后再试';
  if (/signups not allowed/i.test(message)) return '暂未开放注册';
  if (/fetch failed|network|timeout/i.test(message)) return '网络异常，请稍后重试';
  return message || '操作失败，请稍后重试';
}

/**
 * 给需要登录的接口拼认证头。
 * ModelScope 创空间前端发出的请求不能用 Authorization 头：平台会拦截它，
 * 若 Bearer 里是 Supabase token（而非魔搭 token）就直接返回 403，导致分析接口
 * 在手机端报“分析接口返回 403”（2026-11-25 实测：只带 Authorization 的请求
 * 得 403，只带 X-Access-Token 的请求正常走到服务端得 401）。
 * 所以前端只发 X-Access-Token（服务端优先认它）；直接调 API / curl 时
 * 再由调用方自己拼 Authorization。
 * 无 token 时返回空对象，调用方按未登录处理。
 */
export function buildAuthHeaders(token: string): Record<string, string> {
  if (!token) return {};
  return {
    'X-Access-Token': token,
  };
}

export function useAuth() {
  /**
   * v9.4：邮箱 + 密码登录。注册：邮箱 + 密码，再凭邮箱验证码完成验证；
   * 登录：邮箱 + 密码，不发验证码。都走同域代理 /api/auth/*，不再直连 supabase.co。
   * Supabase 未配置时回落本地演示：任意邮箱 + 6 位以上密码都能进。
   */
  type AuthResult = { ok: boolean; error?: string; alreadyRegistered?: boolean; needsConfirmation?: boolean; loggedIn?: boolean };

  async function postAuth(path: string, body: Record<string, string>): Promise<{ res: Response; data: { ok?: boolean; error?: string; message?: string; session?: ProxySession; alreadyRegistered?: boolean; needsConfirmation?: boolean } }> {
    const res = await fetch(`/api/auth/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; message?: string; session?: ProxySession; alreadyRegistered?: boolean; needsConfirmation?: boolean };
    return { res, data };
  }

  /** 本地演示登录：只写 localStorage，换设备就没了。 */
  function applyLocalLogin(email: string) {
    const account = maskEmail(email);
    const now = new Date();
    const joined = `${now.getFullYear()} 年 ${now.getMonth() + 1} 月`;
    authed.value = true;
    user.value = { name: account, plan: '免费账户', joinedAt: joined };
    ls?.setItem(KEY, '1');
    ls?.setItem(NAME_KEY, account);
    ls?.setItem(JOINED_KEY, joined);
  }

  /** 注册：邮箱 + 密码，成功后验证码发到邮箱，凭码完成验证。 */
  async function signUp(email: string, password: string): Promise<AuthResult> {
    const clean = email.trim().toLowerCase();
    if (!isEmail(clean)) return { ok: false, error: '邮箱格式不正确' };
    if (password.length < 6) return { ok: false, error: '密码至少 6 位' };
    await initAuth();
    const sb = await getSupabase();
    if (!sb) return { ok: true };
    try {
      const { res, data } = await postAuth('sign-up', { email: clean, password });
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || data.message || '注册失败，请稍后重试', alreadyRegistered: data.alreadyRegistered };
      }
      // 邮箱确认关着时注册直接给会话，不用验证码。
      if (data.session) {
        const stored = storeSession(data.session);
        if (!stored) return { ok: false, error: '注册成功但保存会话失败，请重试' };
        applyStoredSession(stored);
        return { ok: true, loggedIn: true };
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, error: mapAuthError(error as { message?: string }) };
    }
  }

  /** 校验注册验证码；成功后即登录。 */
  async function verifySignup(email: string, code: string): Promise<AuthResult> {
    const clean = email.trim().toLowerCase();
    const token = code.trim();
    if (!isEmail(clean)) return { ok: false, error: '邮箱格式不正确' };
    if (!/^\d{6,10}$/.test(token)) return { ok: false, error: '请输入验证码' };
    await initAuth();
    const sb = await getSupabase();
    if (!sb) {
      applyLocalLogin(clean);
      return { ok: true };
    }
    try {
      const { res, data } = await postAuth('verify-signup', { email: clean, token });
      if (!res.ok || !data.ok || !data.session) {
        return { ok: false, error: data.error || data.message || '验证码不正确或已过期，请重新获取' };
      }
      const stored = storeSession(data.session);
      if (!stored) return { ok: false, error: '登录成功但保存会话失败，请重试' };
      applyStoredSession(stored);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: mapAuthError(error as { message?: string }) };
    }
  }

  /** 重发注册验证码（中途关掉页面、还没验证时用）。 */
  async function resendSignup(email: string): Promise<AuthResult> {
    const clean = email.trim().toLowerCase();
    if (!isEmail(clean)) return { ok: false, error: '邮箱格式不正确' };
    await initAuth();
    const sb = await getSupabase();
    if (!sb) return { ok: true };
    try {
      const { res, data } = await postAuth('resend-signup', { email: clean });
      if (!res.ok || !data.ok) return { ok: false, error: data.error || data.message || '发送失败，请稍后重试' };
      return { ok: true };
    } catch (error) {
      return { ok: false, error: mapAuthError(error as { message?: string }) };
    }
  }

  /** 登录：邮箱 + 密码，不发验证码。 */
  async function signIn(email: string, password: string): Promise<AuthResult> {
    const clean = email.trim().toLowerCase();
    if (!isEmail(clean)) return { ok: false, error: '邮箱格式不正确' };
    if (!password) return { ok: false, error: '请输入密码' };
    await initAuth();
    const sb = await getSupabase();
    if (!sb) {
      if (password.length < 6) return { ok: false, error: '密码至少 6 位' };
      applyLocalLogin(clean);
      return { ok: true };
    }
    try {
      const { res, data } = await postAuth('sign-in', { email: clean, password });
      if (!res.ok || !data.ok || !data.session) {
        return { ok: false, error: data.error || data.message || '邮箱或密码不对，请检查一下', needsConfirmation: data.needsConfirmation };
      }
      const stored = storeSession(data.session);
      if (!stored) return { ok: false, error: '登录成功但保存会话失败，请重试' };
      applyStoredSession(stored);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: mapAuthError(error as { message?: string }) };
    }
  }

  /** 忘记密码：发重置验证码到邮箱。 */
  async function sendResetCode(email: string): Promise<AuthResult> {
    const clean = email.trim().toLowerCase();
    if (!isEmail(clean)) return { ok: false, error: '邮箱格式不正确' };
    await initAuth();
    const sb = await getSupabase();
    if (!sb) return { ok: true };
    try {
      const { res, data } = await postAuth('reset-password', { email: clean });
      if (!res.ok || !data.ok) return { ok: false, error: data.error || data.message || '发送失败，请稍后重试' };
      return { ok: true };
    } catch (error) {
      return { ok: false, error: mapAuthError(error as { message?: string }) };
    }
  }

  /** 校验重置验证码并设新密码；成功后即用新密码登录。 */
  async function resetPassword(email: string, code: string, newPassword: string): Promise<AuthResult> {
    const clean = email.trim().toLowerCase();
    const token = code.trim();
    if (!isEmail(clean)) return { ok: false, error: '邮箱格式不正确' };
    if (!/^\d{6,10}$/.test(token)) return { ok: false, error: '请输入验证码' };
    if (newPassword.length < 6) return { ok: false, error: '新密码至少 6 位' };
    await initAuth();
    const sb = await getSupabase();
    if (!sb) {
      applyLocalLogin(clean);
      return { ok: true };
    }
    try {
      const { res, data } = await postAuth('reset-verify', { email: clean, token, password: newPassword });
      if (!res.ok || !data.ok || !data.session) {
        return { ok: false, error: data.error || data.message || '验证码不正确或已过期，请重新获取' };
      }
      const stored = storeSession(data.session);
      if (!stored) return { ok: false, error: '登录成功但保存会话失败，请重试' };
      applyStoredSession(stored);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: mapAuthError(error as { message?: string }) };
    }
  }

  function logout() {
    authed.value = false;
    userId.value = '';
    accessToken.value = '';
    user.value = { name: '', plan: '免费账户', joinedAt: '' };
    ls?.setItem(KEY, '0');
    ls?.removeItem(NAME_KEY);
    ls?.removeItem(JOINED_KEY);
    clearStoredSession();
  }

  /** 取一次最新的 access token（未登录或本地演示时返回 ''）。 */
  async function getAccessToken(): Promise<string> {
    // 登录态以本地存的会话为准：先读 localStorage，不依赖 authed 响应式标记的时序
    // （创空间 iframe 里模块初始化与登录完成的顺序可能错开，authed 可能滞后）。
    const stored = readStoredSession();
    if (stored) {
      if (stored.expires_at > Date.now() + 60000) {
        accessToken.value = stored.access_token;
        return stored.access_token;
      }
      const ok = await refreshViaProxy(stored.refresh_token);
      if (ok) return accessToken.value;
      return accessToken.value || stored.access_token;
    }
    // 没有存的会话：以内存态为准（刚登录完、还没落盘的极短窗口也覆盖到）。
    if (accessToken.value) return accessToken.value;
    if (!authed.value) return '';
    if (authMode.value === 'local') return '';
    await initAuth();
    return accessToken.value;
  }

  return { authed, user, userId, accessToken, authMode, signUp, verifySignup, resendSignup, signIn, sendResetCode, resetPassword, logout, getAccessToken, initAuth };
}
