import { createClient } from '@supabase/supabase-js';

/**
 * 服务端 Supabase 客户端（2026-11-19 接入）。
 * 只用 SUPABASE_URL + SUPABASE_ANON_KEY（publishable key），绝不用 service_role。
 * 前端不直接碰数据库表，只用 Supabase Auth；订单等数据由后端经本客户端读写。
 * 环境变量缺失时返回 null，store.js 回落到本地 JSON 文件行为，服务不中断。
 */
const url = (process.env.SUPABASE_URL || '').trim();
const anonKey = (process.env.SUPABASE_ANON_KEY || '').trim();

export function isSupabaseConfigured() {
  return Boolean(url && anonKey);
}

/** 供服务端直接调 Auth REST 接口时用（如重置密码后改密码）；不出本进程，不下发给前端。 */
export function getSupabaseConfig() {
  return { url, anonKey };
}

let client = null;

export function getSupabaseClient() {
  if (!isSupabaseConfigured()) return null;
  if (!client) {
    // 给所有 Supabase 请求加 10 秒超时：服务不可达时快速失败（502），
    // 不让请求无限挂起拖垮接口。
    // 注意：postgrest-js 会重试非 AbortError 的失败；AbortSignal.timeout 抛出的
    // 是 TimeoutError（不会被识别为中断而重试 3 次），这里统一转成 AbortError，
    // 让它立即失败、不重试。
    const fetchWithTimeout = async (fetchUrl, options) => {
      try {
        return await fetch(fetchUrl, { ...options, signal: AbortSignal.timeout(10000) });
      } catch (error) {
        if (error?.name === 'TimeoutError') {
          const abortError = new Error('Supabase 请求超时（10 秒）');
          abortError.name = 'AbortError';
          throw abortError;
        }
        throw error;
      }
    };
    client = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fetchWithTimeout },
    });
  }
  return client;
}

/** 用前端传来的 access token 验出用户；token 无效、过期或未配置时返回 null。 */
export async function getUserFromToken(token) {
  const sb = getSupabaseClient();
  const clean = typeof token === 'string' ? token.trim() : '';
  if (!sb || !clean) return null;
  try {
    const { data, error } = await sb.auth.getUser(clean);
    if (error || !data?.user) return null;
    return data.user;
  } catch {
    return null;
  }
}

/**
 * 从请求里取 Supabase access token。
 * ModelScope 创空间前端发出的请求不能用 Authorization 头（平台会剥离/占用），
 * 所以前端同时发 X-Access-Token；服务端按以下顺序取 token：
 * 1) X-Access-Token 请求头（创空间 iframe 内的首选通道）
 * 2) Authorization: Bearer <token>（直接调 API / curl 时用）
 * 3) POST JSON 里的 access_token 字段
 * 4) 查询参数 ?access_token=
 * 只返回 token 字符串，不记日志、不写 token 值。
 */
export function getAccessTokenFromRequest(req) {
  const h = req?.headers || {};
  const custom = typeof h['x-access-token'] === 'string' ? h['x-access-token'].trim() : '';
  if (custom) return custom;
  const auth = typeof h.authorization === 'string' ? h.authorization : '';
  const match = /^Bearer\s+(.+)$/.exec(auth);
  if (match) return match[1].trim();
  const bodyToken = req?.body && typeof req.body.access_token === 'string' ? req.body.access_token.trim() : '';
  if (bodyToken) return bodyToken;
  const queryToken = req?.query && typeof req.query.access_token === 'string' ? req.query.access_token.trim() : '';
  if (queryToken) return queryToken;
  return '';
}

/** 从 Express 请求头取 access token 并验出用户 id；未登录返回 ''。 */
export async function getUserIdFromRequest(req) {
  const token = getAccessTokenFromRequest(req);
  if (!token) return '';
  const user = await getUserFromToken(token);
  return user ? user.id : '';
}
