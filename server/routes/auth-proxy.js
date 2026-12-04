import express from 'express';
import { getSupabaseClient, getSupabaseConfig, isSupabaseConfigured } from '../supabase.js';

const router = express.Router();

/**
 * 邮箱 + 密码登录代理（v9.4，2026-11-20）。
 * 注册：邮箱 + 密码 + 邮箱验证码（Supabase Confirm signup 模板里的 {{ .Token }}）；
 * 登录：邮箱 + 密码，不再发验证码；忘记密码走重置验证码 + 设新密码。
 * 国内手机直连 supabase.co 常常失败，所以注册 / 登录 / 刷新都走同域代理，
 * 前端不再直接碰 supabase.co。代理只把邮箱、密码、验证码转发给 Supabase Auth，
 * 不存密码、不记验证码：日志里只写错误信息，不写请求体。
 */

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isPassword(value) {
  return typeof value === 'string' && value.length >= 6 && value.length <= 72;
}

/** 把 Supabase 的英文错误转成一句中文；未知错误只给通用提示。 */
function mapSupabaseError(error) {
  const message = error?.message || '';
  if (/invalid login credentials/i.test(message)) return '邮箱或密码不对，请检查一下';
  if (/email not confirmed/i.test(message)) return '邮箱还没验证，请先用注册验证码完成验证';
  if (/expired or is invalid|invalid.*otp|otp.*expired/i.test(message)) return '验证码不正确或已过期，请重新获取';
  if (/password.*at least 6|password should be/i.test(message)) return '密码至少 6 位';
  if (/user already registered/i.test(message)) return '这个邮箱已经注册过了，直接登录就行';
  if (/rate limit|too many|only request this after/i.test(message)) return '发送太频繁了，请稍后再试';
  if (/signups not allowed/i.test(message)) return '暂未开放注册';
  if (/fetch failed|network|timeout|timed out/i.test(message)) return '网络异常，请稍后重试';
  return '操作失败，请稍后重试';
}

/** 只下发前端登录必需的会话字段；expires_in 是剩余秒数，供前端算本地过期时间。 */
function sessionShape(session) {
  if (!session) return null;
  const expiresAt = Number(session.expires_at) || 0;
  const expiresIn = expiresAt > 0
    ? Math.max(60, Math.round(expiresAt - Date.now() / 1000))
    : 3600;
  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: expiresAt,
    expires_in: expiresIn,
    user: session.user
      ? { id: session.user.id, email: session.user.email, created_at: session.user.created_at || '' }
      : null,
  };
}

/** 统一的失败体：error 与 message 是同一句中文，兼容两边前端的取法。 */
function fail(res, status, message) {
  return res.status(status).json({ ok: false, error: message, message });
}

function requireSupabase(res) {
  if (!isSupabaseConfigured() || !getSupabaseClient()) {
    fail(res, 503, '登录服务未配置');
    return null;
  }
  return getSupabaseClient();
}

/** 注册：邮箱 + 密码；Supabase 发确认邮件（模板里带验证码），用户凭码完成验证。 */
router.post('/sign-up', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!isEmail(email)) return fail(res, 400, '邮箱格式不正确');
  if (!isPassword(password)) return fail(res, 400, '密码至少 6 位');
  const sb = requireSupabase(res);
  if (!sb) return;
  try {
    const { data, error } = await sb.auth.signUp({ email, password });
    if (error) {
      console.error('[auth-proxy] 注册失败：', error.message || error);
      const status = error.status === 429 ? 429 : 400;
      return fail(res, status, mapSupabaseError(error));
    }
    // 已注册邮箱：Supabase 为防枚举不报错，但返回的用户没有身份记录。
    if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      return res.status(409).json({ ok: false, alreadyRegistered: true, error: '这个邮箱已经注册过了，直接登录就行', message: '这个邮箱已经注册过了，直接登录就行' });
    }
    // 邮箱确认关着时注册直接给会话，不用验证码；确认开着时只发确认邮件，凭码验证。
    if (data?.session) return res.json({ ok: true, session: sessionShape(data.session) });
    return res.json({ ok: true, needsConfirmation: true });
  } catch (error) {
    console.error('[auth-proxy] 注册异常：', error?.message || error);
    return fail(res, 502, '网络异常，请稍后重试');
  }
});

/** 校验注册验证码：成功即完成验证并登录，返回会话。 */
router.post('/verify-signup', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const token = String(req.body?.token || '').trim();
  if (!isEmail(email)) return fail(res, 400, '邮箱格式不正确');
  if (!/^\d{6,10}$/.test(token)) return fail(res, 400, '请输入验证码');
  const sb = requireSupabase(res);
  if (!sb) return;
  try {
    const { data, error } = await sb.auth.verifyOtp({ email, token, type: 'signup' });
    if (error || !data?.session) {
      if (error) console.error('[auth-proxy] 校验注册验证码失败：', error.message || error);
      const status = error?.status === 429 ? 429 : 400;
      return fail(res, status, mapSupabaseError(error));
    }
    return res.json({ ok: true, session: sessionShape(data.session) });
  } catch (error) {
    console.error('[auth-proxy] 校验注册验证码异常：', error?.message || error);
    return fail(res, 502, '网络异常，请稍后重试');
  }
});

/** 重发注册验证码（用户中途关掉页面、还没验证时用）。 */
router.post('/resend-signup', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!isEmail(email)) return fail(res, 400, '邮箱格式不正确');
  const sb = requireSupabase(res);
  if (!sb) return;
  try {
    const { error } = await sb.auth.resend({ type: 'signup', email });
    if (error) {
      console.error('[auth-proxy] 重发注册验证码失败：', error.message || error);
      const status = error.status === 429 ? 429 : 400;
      return fail(res, status, mapSupabaseError(error));
    }
    return res.json({ ok: true });
  } catch (error) {
    console.error('[auth-proxy] 重发注册验证码异常：', error?.message || error);
    return fail(res, 502, '网络异常，请稍后重试');
  }
});

/** 登录：邮箱 + 密码，不发验证码。 */
router.post('/sign-in', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!isEmail(email)) return fail(res, 400, '邮箱格式不正确');
  if (!password) return fail(res, 400, '请输入密码');
  const sb = requireSupabase(res);
  if (!sb) return;
  try {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error || !data?.session) {
      if (error) console.error('[auth-proxy] 密码登录失败：', error.message || error);
      const status = error?.status === 429 ? 429 : 400;
      const body = { ok: false, error: mapSupabaseError(error), message: mapSupabaseError(error) };
      if (/email not confirmed/i.test(error?.message || '')) body.needsConfirmation = true;
      return res.status(status).json(body);
    }
    return res.json({ ok: true, session: sessionShape(data.session) });
  } catch (error) {
    console.error('[auth-proxy] 密码登录异常：', error?.message || error);
    return fail(res, 502, '网络异常，请稍后重试');
  }
});

/** 忘记密码：发重置验证码到邮箱（Reset password 模板里的 {{ .Token }}）。 */
router.post('/reset-password', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!isEmail(email)) return fail(res, 400, '邮箱格式不正确');
  const sb = requireSupabase(res);
  if (!sb) return;
  try {
    const { error } = await sb.auth.resetPasswordForEmail(email);
    if (error) {
      console.error('[auth-proxy] 发重置验证码失败：', error.message || error);
      const status = error.status === 429 ? 429 : 400;
      return fail(res, status, mapSupabaseError(error));
    }
    return res.json({ ok: true });
  } catch (error) {
    console.error('[auth-proxy] 发重置验证码异常：', error?.message || error);
    return fail(res, 502, '网络异常，请稍后重试');
  }
});

/** 校验重置验证码并设新密码：成功即用新密码登录，返回会话。 */
router.post('/reset-verify', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const token = String(req.body?.token || '').trim();
  const password = String(req.body?.password || '');
  if (!isEmail(email)) return fail(res, 400, '邮箱格式不正确');
  if (!/^\d{6,10}$/.test(token)) return fail(res, 400, '请输入验证码');
  if (!isPassword(password)) return fail(res, 400, '新密码至少 6 位');
  const sb = requireSupabase(res);
  if (!sb) return;
  try {
    const { data, error } = await sb.auth.verifyOtp({ email, token, type: 'recovery' });
    if (error || !data?.session) {
      if (error) console.error('[auth-proxy] 校验重置验证码失败：', error.message || error);
      const status = error?.status === 429 ? 429 : 400;
      return fail(res, status, mapSupabaseError(error));
    }
    const { url, anonKey } = getSupabaseConfig();
    const upd = await fetch(`${url.replace(/\/+$/, '')}/auth/v1/user`, {
      method: 'PUT',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${data.session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ password }),
      signal: AbortSignal.timeout(10000),
    });
    if (!upd.ok) {
      console.error('[auth-proxy] 设置新密码失败：HTTP', upd.status);
      return fail(res, 400, '验证码已通过，但新密码设置失败，请重试');
    }
    return res.json({ ok: true, session: sessionShape(data.session) });
  } catch (error) {
    console.error('[auth-proxy] 重置密码异常：', error?.message || error);
    return fail(res, 502, '网络异常，请稍后重试');
  }
});

/** 刷新会话：access token 快过期时用 refresh token 换一个新的。 */
router.post('/refresh', async (req, res) => {
  const refreshToken = String(req.body?.refresh_token || '').trim();
  if (!refreshToken) return fail(res, 400, '缺少刷新凭证');
  const sb = requireSupabase(res);
  if (!sb) return;
  try {
    const { data, error } = await sb.auth.refreshSession({ refresh_token: refreshToken });
    if (error || !data?.session) {
      if (error) console.error('[auth-proxy] 刷新会话失败：', error.message || error);
      return fail(res, 401, '登录已过期，请重新登录');
    }
    return res.json({ ok: true, session: sessionShape(data.session) });
  } catch (error) {
    console.error('[auth-proxy] 刷新会话异常：', error?.message || error);
    return fail(res, 502, '网络异常，请稍后重试');
  }
});

export default router;
