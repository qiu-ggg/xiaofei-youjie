import express from 'express';
import { createClient } from '@supabase/supabase-js';
import {
  getAccessTokenFromRequest,
  getSupabaseConfig,
  getUserFromToken,
  isSupabaseConfigured,
} from '../supabase.js';

const router = express.Router();

/**
 * 维权结果反馈后端（/api/feedback）：用户提交某次 AI 诊断之后的真实
 * 维权结果（退款 / 部分解决 / 未解决 / 进行中），供反馈闭环沉淀案例素材。
 *
 * 审核流程（字段级控制，代码里没有任何自动发布路径）：
 * - 提交时 review_status 恒写 'pending'：服务端写死，前端传什么都不采信。
 * - 公开为案例前必须人工审核通过：管理员在 Supabase Dashboard / SQL 里
 *   把 review_status 改为 'approved'，并确认内容已脱敏；本模块不提供
 *   任何改 review_status 的接口，普通用户也没有 update 策略。
 * - consent_to_publish 只是用户的“同意公开”意愿，不是公开本身。
 *
 * 权限模型：服务端只用 SUPABASE_URL + SUPABASE_ANON_KEY，绝不用 service_role。
 * 所有读写都走“用户级客户端”（getUserScopedClient），它把调用者的 access
 * token 放进 Authorization 头，这样 RLS 里的 auth.uid() 才能看到调用者身份。
 * 除 RLS 外，服务端仍会再校验作者身份（defense in depth）。
 * 与 server/routes/community.js 同款写法。
 */

const OUTCOMES = new Set(['refunded', 'partial', 'failed', 'in_progress']);

/** 认证读写用的用户级 Supabase 客户端：RLS 能看到 auth.uid()。 */
function getUserScopedClient(token) {
  const { url, anonKey } = getSupabaseConfig();
  if (!url || !anonKey) return null;
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

/**
 * 必须登录的接口用：无 token / token 无效 → 401 NOT_LOGGED_IN。
 * 返回 { user, token, client }，失败时已写响应并返回 null。
 */
async function requireAuth(req, res) {
  if (!isSupabaseConfigured()) {
    res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: '服务端未配置 Supabase' });
    return null;
  }
  const token = getAccessTokenFromRequest(req);
  if (!token) {
    res.status(401).json({ error: 'NOT_LOGGED_IN', message: '请先登录' });
    return null;
  }
  const user = await getUserFromToken(token);
  if (!user) {
    res.status(401).json({ error: 'NOT_LOGGED_IN', message: '请先登录' });
    return null;
  }
  return { user, token, client: getUserScopedClient(token) };
}

function invalidParam(res, message) {
  res.status(400).json({ error: 'INVALID_PARAM', message });
  return null;
}

function dbError(res, code, message, error) {
  console.error(`[feedback] ${code}：`, error?.message || error);
  res.status(502).json({ error: code, message });
}

function mapFeedback(row) {
  return {
    id: row.id,
    diagnosisId: row.diagnosis_id,
    outcome: row.outcome,
    amountRecovered: row.amount_recovered,
    content: row.content,
    consentToPublish: row.consent_to_publish,
    reviewStatus: row.review_status,
    createdAt: row.created_at,
  };
}

/** POST / — 提交维权结果反馈（登录）。 */
router.post('/', async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  const { user, client } = auth;
  const body = req.body || {};
  const outcome = typeof body.outcome === 'string' ? body.outcome.trim() : '';
  if (!OUTCOMES.has(outcome)) {
    return invalidParam(res, 'outcome 只能是 refunded / partial / failed / in_progress');
  }
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (!content || content.length > 2000) {
    return invalidParam(res, '经过与结果描述需为 1~2000 字');
  }
  const diagnosisId = body.diagnosisId === undefined || body.diagnosisId === null
    ? null
    : String(body.diagnosisId).trim() || null;
  if (diagnosisId !== null && diagnosisId.length > 200) {
    return invalidParam(res, 'diagnosisId 需为不超过 200 字的字符串');
  }
  const amountRecovered = body.amountRecovered === undefined || body.amountRecovered === null
    ? null
    : String(body.amountRecovered).trim() || null;
  if (amountRecovered !== null && amountRecovered.length > 50) {
    return invalidParam(res, '追回金额需为不超过 50 字的字符串');
  }
  if (body.consentToPublish !== undefined && typeof body.consentToPublish !== 'boolean') {
    return invalidParam(res, 'consentToPublish 需为布尔值');
  }
  try {
    const { data, error } = await client
      .from('user_feedback')
      .insert({
        user_id: user.id,
        diagnosis_id: diagnosisId,
        outcome,
        amount_recovered: amountRecovered,
        content,
        consent_to_publish: body.consentToPublish === true,
        // 审核状态服务端写死 'pending'：前端传什么都不采信；公开前必须
        // 人工在 Dashboard / SQL 里改为 'approved'，代码里绝不自动发布。
        review_status: 'pending',
      })
      .select('id')
      .single();
    if (error) throw error;
    res.status(201).json({ ok: true, id: data.id });
  } catch (error) {
    dbError(res, 'FEEDBACK_CREATE_FAILED', '提交反馈失败，请稍后重试', error);
  }
});

/** GET /mine — 本人的反馈列表（登录，按创建时间倒序）。 */
router.get('/mine', async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  const { user, client } = auth;
  const rawLimit = Number.parseInt(req.query.limit, 10);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 50) : 20;
  try {
    const { data, error } = await client
      .from('user_feedback')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    res.json({ feedback: (data || []).map(mapFeedback) });
  } catch (error) {
    dbError(res, 'FEEDBACK_LIST_FAILED', '反馈列表加载失败，请稍后重试', error);
  }
});

export default router;
