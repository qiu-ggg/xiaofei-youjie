import express from 'express';
import { createClient } from '@supabase/supabase-js';
import {
  getAccessTokenFromRequest,
  getSupabaseClient,
  getSupabaseConfig,
  getUserFromToken,
  isSupabaseConfigured,
} from '../supabase.js';

const router = express.Router();

/**
 * 社区后端（/api/community）：用户帖、评论、收藏、私信。
 * 官方案例是静态数据（kb/、src/data/cases.ts），不在本模块；用户帖永远不标注“官方”。
 *
 * 权限模型：服务端只用 SUPABASE_URL + SUPABASE_ANON_KEY，绝不用 service_role。
 * 匿名客户端（getSupabaseClient）只做未登录公开读；所有认证读写都走
 * “用户级客户端”（getUserScopedClient），它把调用者的 access token 放进
 * Authorization 头，这样 RLS 里的 auth.uid() 才能看到调用者身份。
 * 除 RLS 外，服务端仍会再校验作者身份（defense in depth）。
 */

// 与 src/data/cases.ts 导出的 categories（kb/library/categories.json）一致，共 10 个。
const CATEGORIES = new Set([
  'digital',
  'prepaid',
  'education',
  'home',
  'travel',
  'food',
  'apparel',
  'auto',
  'general',
  'other',
]);
const POST_STATUSES = new Set(['processing', 'solved', 'open']);
const CASE_ID_RE = /^CASE-\d{3}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 展示名：邮箱本地部分前 3 字 + ***@域名；本地部分 ≤1 字时保留全长。 */
function maskEmail(email) {
  const raw = typeof email === 'string' ? email.trim() : '';
  const at = raw.indexOf('@');
  if (at < 0) return '';
  const local = raw.slice(0, at);
  const domain = raw.slice(at + 1);
  if (!local || !domain) return '';
  return `${local.length <= 1 ? local : local.slice(0, 3)}***@${domain}`;
}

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

/**
 * 公开读接口用：有有效 token 时带上用户身份（用于 favoritedByMe 等），
 * 无 token 或 token 无效时按匿名处理，不 401。
 */
async function optionalAuth(req) {
  const token = getAccessTokenFromRequest(req);
  if (!token) return { user: null, token: '' };
  const user = await getUserFromToken(token);
  return { user, token: user ? token : '' };
}

function invalidParam(res, message) {
  res.status(400).json({ error: 'INVALID_PARAM', message });
  return null;
}

function dbError(res, code, message, error) {
  console.error(`[community] ${code}：`, error?.message || error);
  res.status(502).json({ error: code, message });
}

/** limit 默认 20、 clamp 1..50；offset ≥ 0。 */
function parsePagination(req) {
  const rawLimit = Number.parseInt(req.query.limit, 10);
  const rawOffset = Number.parseInt(req.query.offset, 10);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 50) : 20;
  const offset = Number.isFinite(rawOffset) ? Math.max(rawOffset, 0) : 0;
  return { limit, offset };
}

/**
 * 多取 1 条判断是否还有更多：返回 { rows, hasMore }，rows 已裁到 limit 条。
 * 列表接口统一用它，hasMore = 本页取满 limit 且确实多取到了第 limit+1 条。
 */
async function fetchPage(query, limit, offset) {
  const { data, error } = await query.range(offset, offset + limit);
  if (error) throw error;
  const rows = data || [];
  return { rows: rows.slice(0, limit), hasMore: rows.length > limit };
}

/** 帖子行 → 对外形状；匿名帖对非作者隐藏作者身份。 */
function mapPost(row, requesterId, favoritedSet) {
  const isAuthor = Boolean(requesterId) && row.author_id === requesterId;
  const anonymousToRequester = row.anonymous && !isAuthor;
  return {
    id: row.id,
    authorId: anonymousToRequester ? '' : row.author_id,
    authorName: anonymousToRequester ? '匿名用户' : row.author_name,
    anonymous: row.anonymous,
    title: row.title,
    body: row.body,
    category: row.category,
    amountText: row.amount_text,
    happenedAt: row.happened_at,
    actionsTaken: row.actions_taken,
    status: row.status,
    outcome: row.outcome,
    images: row.images || [],
    commentCount: row.comment_count,
    favoriteCount: row.favorite_count,
    favoritedByMe: favoritedSet ? favoritedSet.has(row.id) : false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** 一次查询取本页帖子中“我已收藏”的 id 集合；未登录返回空集。
 *  必须用用户级客户端查：favorites 表无 anon 策略，匿名客户端查不到任何行。 */
async function fetchFavoritedPostIds(user, token, postIds) {
  if (!user || postIds.length === 0) return new Set();
  const { data, error } = await getUserScopedClient(token)
    .from('favorites')
    .select('target_id')
    .eq('user_id', user.id)
    .eq('target_type', 'post')
    .in('target_id', postIds);
  if (error) throw error;
  return new Set((data || []).map((row) => row.target_id));
}

function mapComment(row) {
  return {
    id: row.id,
    targetType: row.target_type,
    targetId: row.target_id,
    authorId: row.author_id,
    authorName: row.author_name,
    body: row.body,
    createdAt: row.created_at,
  };
}

function mapMessage(row) {
  return {
    id: row.id,
    senderId: row.sender_id,
    senderName: row.sender_name,
    body: row.body,
    createdAt: row.created_at,
    readAt: row.read_at,
  };
}

/** 校验评论/收藏目标：post 须存在且可见；case 须符合 CASE-001 格式。返回错误信息或 null。 */
async function validateTarget(targetType, targetId) {
  if (targetType !== 'post' && targetType !== 'case') {
    return 'targetType 只能是 post 或 case';
  }
  if (typeof targetId !== 'string' || !targetId.trim()) {
    return 'targetId 不能为空';
  }
  if (targetType === 'case') {
    if (!CASE_ID_RE.test(targetId.trim())) return 'targetId 格式不正确';
    return null;
  }
  const { data, error } = await getSupabaseClient()
    .from('posts')
    .select('id')
    .eq('id', targetId.trim())
    .eq('moderation', 'visible')
    .maybeSingle();
  if (error) throw error;
  if (!data) return 'POST_NOT_FOUND';
  return null;
}

function isNonEmptyString(value, maxLen) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= maxLen;
}

// ================= 帖子 =================

/** GET /posts — 公开帖子列表；sort=new（最新）或 discussed（讨论最多）。 */
router.get('/posts', async (req, res) => {
  if (!isSupabaseConfigured()) {
    return res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: '服务端未配置 Supabase' });
  }
  const { category, sort } = req.query;
  if (category !== undefined && !CATEGORIES.has(category)) {
    return invalidParam(res, 'category 不正确');
  }
  if (sort !== undefined && sort !== 'new' && sort !== 'discussed') {
    return invalidParam(res, 'sort 只能是 new 或 discussed');
  }
  const { limit, offset } = parsePagination(req);
  try {
    const { user, token } = await optionalAuth(req);
    let query = getSupabaseClient()
      .from('posts')
      .select('*')
      .eq('moderation', 'visible');
    if (category) query = query.eq('category', category);
    if (sort === 'discussed') {
      query = query.order('comment_count', { ascending: false }).order('created_at', { ascending: false });
    } else {
      query = query.order('created_at', { ascending: false });
    }
    const { rows, hasMore } = await fetchPage(query, limit, offset);
    const favorited = await fetchFavoritedPostIds(user, token, rows.map((row) => row.id));
    res.json({
      posts: rows.map((row) => mapPost(row, user?.id || '', favorited)),
      hasMore,
    });
  } catch (error) {
    dbError(res, 'POSTS_LIST_FAILED', '帖子列表加载失败，请稍后重试', error);
  }
});

/** POST /posts — 发帖（登录）。 */
router.post('/posts', async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  const { user, client } = auth;
  const body = req.body || {};
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const postBody = typeof body.body === 'string' ? body.body.trim() : '';
  if (!title || title.length > 100) return invalidParam(res, '标题需为 1~100 字');
  if (!postBody || postBody.length > 5000) return invalidParam(res, '正文需为 1~5000 字');
  const category = body.category === undefined ? 'other' : body.category;
  if (!CATEGORIES.has(category)) return invalidParam(res, 'category 不正确');
  const status = body.status === undefined ? 'processing' : body.status;
  if (!POST_STATUSES.has(status)) return invalidParam(res, 'status 不正确');
  if (body.anonymous !== undefined && typeof body.anonymous !== 'boolean') {
    return invalidParam(res, 'anonymous 需为布尔值');
  }
  const amountText = body.amountText === undefined ? '' : body.amountText;
  if (typeof amountText !== 'string' || amountText.length > 20) {
    return invalidParam(res, 'amountText 需为不超过 20 字的字符串');
  }
  const actionsTaken = body.actionsTaken === undefined ? '' : body.actionsTaken;
  if (typeof actionsTaken !== 'string' || actionsTaken.length > 2000) {
    return invalidParam(res, 'actionsTaken 需为不超过 2000 字的字符串');
  }
  const outcome = body.outcome === undefined ? '' : body.outcome;
  if (typeof outcome !== 'string' || outcome.length > 1000) {
    return invalidParam(res, 'outcome 需为不超过 1000 字的字符串');
  }
  let happenedAt = null;
  if (body.happenedAt !== undefined && body.happenedAt !== null && String(body.happenedAt).trim() !== '') {
    const raw = String(body.happenedAt).trim();
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return invalidParam(res, 'happenedAt 不是有效日期');
    happenedAt = /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : parsed.toISOString().slice(0, 10);
  }
  const images = body.images === undefined ? [] : body.images;
  if (!Array.isArray(images) || images.length > 5) {
    return invalidParam(res, 'images 需为不超过 5 项的数组');
  }
  if (images.some((item) => typeof item !== 'object' || item === null || Array.isArray(item))) {
    return invalidParam(res, 'images 每一项需为对象');
  }
  try {
    const { data, error } = await client
      .from('posts')
      .insert({
        author_id: user.id,
        // 匿名与否只在读取时决定展示；库里始终存真实的脱敏展示名。
        author_name: maskEmail(user.email),
        title,
        body: postBody,
        category,
        amount_text: amountText,
        happened_at: happenedAt,
        actions_taken: actionsTaken,
        status,
        outcome,
        anonymous: body.anonymous === true,
        images,
      })
      .select('*')
      .single();
    if (error) throw error;
    res.status(201).json({ post: mapPost(data, user.id, new Set()) });
  } catch (error) {
    dbError(res, 'POST_CREATE_FAILED', '发帖失败，请稍后重试', error);
  }
});

/** GET /posts/mine — 我的帖子（登录）。须在 /posts/:id 之前定义。 */
router.get('/posts/mine', async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  const { user, client } = auth;
  const { limit, offset } = parsePagination(req);
  try {
    // 自己的帖子不过滤 moderation：被隐藏的帖子作者本人仍可见。
    const { rows, hasMore } = await fetchPage(
      client.from('posts').select('*').eq('author_id', user.id).order('created_at', { ascending: false }),
      limit,
      offset,
    );
    res.json({ posts: rows.map((row) => mapPost(row, user.id, new Set())), hasMore });
  } catch (error) {
    dbError(res, 'POSTS_MINE_FAILED', '我的帖子加载失败，请稍后重试', error);
  }
});

/** GET /posts/:id — 帖子详情（公开，仅可见帖）。 */
router.get('/posts/:id', async (req, res) => {
  if (!isSupabaseConfigured()) {
    return res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: '服务端未配置 Supabase' });
  }
  const { id } = req.params;
  if (!UUID_RE.test(id)) return res.status(404).json({ error: 'NOT_FOUND', message: '帖子不存在' });
  try {
    const { user, token } = await optionalAuth(req);
    const { data, error } = await getSupabaseClient()
      .from('posts')
      .select('*')
      .eq('id', id)
      .eq('moderation', 'visible')
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'NOT_FOUND', message: '帖子不存在' });
    const favorited = await fetchFavoritedPostIds(user, token, [data.id]);
    res.json({ post: mapPost(data, user?.id || '', favorited) });
  } catch (error) {
    dbError(res, 'POST_GET_FAILED', '帖子加载失败，请稍后重试', error);
  }
});

/** DELETE /posts/:id — 删帖（仅作者）。 */
router.delete('/posts/:id', async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  const { user, client } = auth;
  const { id } = req.params;
  if (!UUID_RE.test(id)) return res.status(404).json({ error: 'NOT_FOUND', message: '帖子不存在' });
  try {
    const { data, error } = await client
      .from('posts')
      .select('id, author_id')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'NOT_FOUND', message: '帖子不存在' });
    if (data.author_id !== user.id) {
      return res.status(403).json({ error: 'FORBIDDEN', message: '只能删除自己的帖子' });
    }
    const { error: deleteError } = await client.from('posts').delete().eq('id', id);
    if (deleteError) throw deleteError;
    res.json({ ok: true });
  } catch (error) {
    dbError(res, 'POST_DELETE_FAILED', '删除失败，请稍后重试', error);
  }
});

// ================= 评论 =================

/** GET /comments — 按目标查评论（公开，最早的在前）。 */
router.get('/comments', async (req, res) => {
  if (!isSupabaseConfigured()) {
    return res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: '服务端未配置 Supabase' });
  }
  const { targetType, targetId } = req.query;
  try {
    const targetError = await validateTarget(targetType, targetId);
    if (targetError === 'POST_NOT_FOUND') {
      return res.status(404).json({ error: 'NOT_FOUND', message: '帖子不存在' });
    }
    if (targetError) return invalidParam(res, targetError);
    const { limit, offset } = parsePagination(req);
    const { rows, hasMore } = await fetchPage(
      getSupabaseClient()
        .from('comments')
        .select('*')
        .eq('target_type', targetType)
        .eq('target_id', targetId.trim())
        .order('created_at', { ascending: true }),
      limit,
      offset,
    );
    res.json({ comments: rows.map(mapComment), hasMore });
  } catch (error) {
    dbError(res, 'COMMENTS_LIST_FAILED', '评论加载失败，请稍后重试', error);
  }
});

/** POST /comments — 发评论（登录）。 */
router.post('/comments', async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  const { user, client } = auth;
  const { targetType, targetId, body } = req.body || {};
  const text = typeof body === 'string' ? body.trim() : '';
  if (!text || text.length > 1000) return invalidParam(res, '评论需为 1~1000 字');
  try {
    const targetError = await validateTarget(targetType, targetId);
    if (targetError === 'POST_NOT_FOUND') {
      return res.status(404).json({ error: 'NOT_FOUND', message: '帖子不存在' });
    }
    if (targetError) return invalidParam(res, targetError);
    const { data, error } = await client
      .from('comments')
      .insert({
        post_id: targetType === 'post' ? targetId.trim() : null,
        target_type: targetType,
        target_id: targetId.trim(),
        author_id: user.id,
        author_name: maskEmail(user.email),
        body: text,
      })
      .select('*')
      .single();
    if (error) throw error;
    res.status(201).json({ comment: mapComment(data) });
  } catch (error) {
    dbError(res, 'COMMENT_CREATE_FAILED', '评论失败，请稍后重试', error);
  }
});

/** GET /comments/mine — 我的评论（登录）。须在 /comments/:id 之前定义。 */
router.get('/comments/mine', async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  const { user, client } = auth;
  const { limit, offset } = parsePagination(req);
  try {
    const { rows, hasMore } = await fetchPage(
      client
        .from('comments')
        .select('*')
        .eq('author_id', user.id)
        .order('created_at', { ascending: false }),
      limit,
      offset,
    );
    const postIds = [...new Set(rows.filter((row) => row.target_type === 'post').map((row) => row.target_id))];
    let titles = {};
    if (postIds.length > 0) {
      const { data, error } = await getSupabaseClient()
        .from('posts')
        .select('id, title')
        .in('id', postIds);
      if (error) throw error;
      titles = Object.fromEntries((data || []).map((row) => [row.id, row.title]));
    }
    res.json({
      comments: rows.map((row) => ({
        id: row.id,
        targetType: row.target_type,
        targetId: row.target_id,
        body: row.body,
        createdAt: row.created_at,
        postTitle: row.target_type === 'post' ? titles[row.target_id] || '' : '',
      })),
      hasMore,
    });
  } catch (error) {
    dbError(res, 'COMMENTS_MINE_FAILED', '我的评论加载失败，请稍后重试', error);
  }
});

/** DELETE /comments/:id — 删评论（仅作者）。 */
router.delete('/comments/:id', async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  const { user, client } = auth;
  const { id } = req.params;
  if (!UUID_RE.test(id)) return res.status(404).json({ error: 'NOT_FOUND', message: '评论不存在' });
  try {
    const { data, error } = await client
      .from('comments')
      .select('id, author_id')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'NOT_FOUND', message: '评论不存在' });
    if (data.author_id !== user.id) {
      return res.status(403).json({ error: 'FORBIDDEN', message: '只能删除自己的评论' });
    }
    const { error: deleteError } = await client.from('comments').delete().eq('id', id);
    if (deleteError) throw deleteError;
    res.json({ ok: true });
  } catch (error) {
    dbError(res, 'COMMENT_DELETE_FAILED', '删除失败，请稍后重试', error);
  }
});

// ================= 收藏 =================

/** GET /favorites — 我的收藏（登录）。 */
router.get('/favorites', async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  const { user, client } = auth;
  const { limit, offset } = parsePagination(req);
  try {
    const { rows, hasMore } = await fetchPage(
      client.from('favorites').select('*').eq('user_id', user.id).order('created_at', { ascending: false }),
      limit,
      offset,
    );
    const postIds = [...new Set(rows.filter((row) => row.target_type === 'post').map((row) => row.target_id))];
    let posts = {};
    if (postIds.length > 0) {
      const { data, error } = await getSupabaseClient()
        .from('posts')
        .select('id, title, category, created_at')
        .in('id', postIds);
      if (error) throw error;
      posts = Object.fromEntries((data || []).map((row) => [row.id, row]));
    }
    res.json({
      favorites: rows.map((row) => {
        const post = row.target_type === 'post' ? posts[row.target_id] : null;
        return {
          targetType: row.target_type,
          targetId: row.target_id,
          createdAt: row.created_at,
          postTitle: post ? post.title : '',
          postCategory: post ? post.category : '',
          postCreatedAt: post ? post.created_at : '',
        };
      }),
      hasMore,
    });
  } catch (error) {
    dbError(res, 'FAVORITES_LIST_FAILED', '收藏加载失败，请稍后重试', error);
  }
});

/** POST /favorites — 收藏（登录，幂等）。 */
router.post('/favorites', async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  const { user, client } = auth;
  const { targetType, targetId } = req.body || {};
  try {
    const targetError = await validateTarget(targetType, targetId);
    if (targetError === 'POST_NOT_FOUND') {
      return res.status(404).json({ error: 'NOT_FOUND', message: '帖子不存在' });
    }
    if (targetError) return invalidParam(res, targetError);
    const { error } = await client.from('favorites').insert({
      user_id: user.id,
      target_type: targetType,
      target_id: targetId.trim(),
    });
    if (error && error.code === '23505') {
      // 唯一约束冲突 = 已收藏过，幂等返回 200。
      return res.json({ favorited: true });
    }
    if (error) throw error;
    res.status(201).json({ favorited: true });
  } catch (error) {
    dbError(res, 'FAVORITE_CREATE_FAILED', '收藏失败，请稍后重试', error);
  }
});

/** DELETE /favorites — 取消收藏（登录，不存在时也成功）。 */
router.delete('/favorites', async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  const { user, client } = auth;
  const { targetType, targetId } = req.body || {};
  if (targetType !== 'post' && targetType !== 'case') {
    return invalidParam(res, 'targetType 只能是 post 或 case');
  }
  if (typeof targetId !== 'string' || !targetId.trim()) {
    return invalidParam(res, 'targetId 不能为空');
  }
  try {
    const { error } = await client
      .from('favorites')
      .delete()
      .eq('user_id', user.id)
      .eq('target_type', targetType)
      .eq('target_id', targetId.trim());
    if (error) throw error;
    res.json({ ok: true, favorited: false });
  } catch (error) {
    dbError(res, 'FAVORITE_DELETE_FAILED', '取消收藏失败，请稍后重试', error);
  }
});

/** GET /favorites/check — 是否已收藏（登录）。 */
router.get('/favorites/check', async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  const { user, client } = auth;
  const { targetType, targetId } = req.query;
  if (targetType !== 'post' && targetType !== 'case') {
    return invalidParam(res, 'targetType 只能是 post 或 case');
  }
  if (typeof targetId !== 'string' || !targetId.trim()) {
    return invalidParam(res, 'targetId 不能为空');
  }
  try {
    const { data, error } = await client
      .from('favorites')
      .select('id')
      .eq('user_id', user.id)
      .eq('target_type', targetType)
      .eq('target_id', targetId.trim())
      .maybeSingle();
    if (error) throw error;
    res.json({ favorited: Boolean(data) });
  } catch (error) {
    dbError(res, 'FAVORITE_CHECK_FAILED', '收藏状态查询失败，请稍后重试', error);
  }
});

// ================= 私信 =================

/** 会话行 → 对外形状（以调用者视角展示对方）。 */
function mapConversation(row, myId, unreadCount) {
  const iAmA = row.participant_a === myId;
  return {
    id: row.id,
    otherUserId: iAmA ? row.participant_b : row.participant_a,
    otherUserName: iAmA ? row.name_for_a : row.name_for_b,
    lastMessageAt: row.last_message_at,
    lastMessagePreview: row.last_message_preview,
    unreadCount,
    createdAt: row.created_at,
  };
}

/** GET /conversations — 我的会话列表（登录）。 */
router.get('/conversations', async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  const { user, client } = auth;
  const { limit, offset } = parsePagination(req);
  try {
    const { rows, hasMore } = await fetchPage(
      client
        .from('conversations')
        .select('*')
        .or(`participant_a.eq.${user.id},participant_b.eq.${user.id}`)
        .order('last_message_at', { ascending: false, nullsFirst: false }),
      limit,
      offset,
    );
    // 一次查出本页会话的未读数：对方发的、read_at 为 null 的消息。
    const unreadByConv = {};
    const convIds = rows.map((row) => row.id);
    if (convIds.length > 0) {
      const { data, error } = await client
        .from('messages')
        .select('conversation_id')
        .in('conversation_id', convIds)
        .neq('sender_id', user.id)
        .is('read_at', null);
      if (error) throw error;
      for (const row of data || []) {
        unreadByConv[row.conversation_id] = (unreadByConv[row.conversation_id] || 0) + 1;
      }
    }
    res.json({
      conversations: rows.map((row) => mapConversation(row, user.id, unreadByConv[row.id] || 0)),
      hasMore,
    });
  } catch (error) {
    dbError(res, 'CONVERSATIONS_LIST_FAILED', '会话列表加载失败，请稍后重试', error);
  }
});

/** POST /conversations — 建会话或返回已有会话（登录）。 */
router.post('/conversations', async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  const { user, client } = auth;
  const { otherUserId, otherUserName } = req.body || {};
  if (typeof otherUserId !== 'string' || !UUID_RE.test(otherUserId)) {
    return invalidParam(res, 'otherUserId 需为合法的用户 id');
  }
  if (otherUserId === user.id) return invalidParam(res, '不能和自己私信');
  if (!isNonEmptyString(otherUserName, 40)) {
    return invalidParam(res, 'otherUserName 需为 1~40 字的字符串');
  }
  const name = otherUserName.trim();
  // participant_a 恒为较小的一方，保证同一对用户只有一个会话。
  const a = user.id < otherUserId ? user.id : otherUserId;
  const b = user.id < otherUserId ? otherUserId : user.id;
  const iAmA = a === user.id;
  try {
    const { data: existing, error: findError } = await client
      .from('conversations')
      .select('*')
      .eq('participant_a', a)
      .eq('participant_b', b)
      .maybeSingle();
    if (findError) throw findError;
    if (existing) {
      return res.json({ conversation: mapConversation(existing, user.id, 0) });
    }
    const { data, error } = await client
      .from('conversations')
      .insert({
        participant_a: a,
        participant_b: b,
        // 创建者看到的对方名字 = 客户端传来的 otherUserName；
        // 对方看到的创建者名字 = 创建者自己的脱敏邮箱。
        name_for_a: iAmA ? name : maskEmail(user.email),
        name_for_b: iAmA ? maskEmail(user.email) : name,
      })
      .select('*')
      .single();
    if (error) {
      // 并发建会话撞上唯一约束时，读回已存在的那一条。
      if (error.code === '23505') {
        const { data: raced, error: racedError } = await client
          .from('conversations')
          .select('*')
          .eq('participant_a', a)
          .eq('participant_b', b)
          .maybeSingle();
        if (racedError) throw racedError;
        if (raced) return res.status(200).json({ conversation: mapConversation(raced, user.id, 0) });
      }
      throw error;
    }
    res.status(201).json({ conversation: mapConversation(data, user.id, 0) });
  } catch (error) {
    dbError(res, 'CONVERSATION_CREATE_FAILED', '创建会话失败，请稍后重试', error);
  }
});

/** 取会话并校验调用者是参与者；不存在 → 404，非参与者 → 403。 */
async function getConversationForParticipant(client, conversationId, userId, res) {
  const { data, error } = await client
    .from('conversations')
    .select('*')
    .eq('id', conversationId)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    res.status(404).json({ error: 'NOT_FOUND', message: '会话不存在' });
    return null;
  }
  if (data.participant_a !== userId && data.participant_b !== userId) {
    res.status(403).json({ error: 'FORBIDDEN', message: '不是该会话的参与者' });
    return null;
  }
  return data;
}

/** GET /conversations/:id/messages — 消息列表（登录，仅参与者），并标已读。 */
router.get('/conversations/:id/messages', async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  const { user, client } = auth;
  const { id } = req.params;
  if (!UUID_RE.test(id)) return res.status(404).json({ error: 'NOT_FOUND', message: '会话不存在' });
  const { limit, offset } = parsePagination(req);
  try {
    const conversation = await getConversationForParticipant(client, id, user.id, res);
    if (!conversation) return;
    // 先把对方发的未读消息标为已读，再取消息列表返回。
    const { error: readError } = await client
      .from('messages')
      .update({ read_at: new Date().toISOString() })
      .eq('conversation_id', id)
      .neq('sender_id', user.id)
      .is('read_at', null);
    if (readError) throw readError;
    const { rows, hasMore } = await fetchPage(
      client
        .from('messages')
        .select('*')
        .eq('conversation_id', id)
        .order('created_at', { ascending: true }),
      limit,
      offset,
    );
    res.json({ messages: rows.map(mapMessage), hasMore });
  } catch (error) {
    if (res.headersSent) return;
    dbError(res, 'MESSAGES_LIST_FAILED', '消息加载失败，请稍后重试', error);
  }
});

/** POST /conversations/:id/messages — 发消息（登录，仅参与者）。 */
router.post('/conversations/:id/messages', async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) return;
  const { user, client } = auth;
  const { id } = req.params;
  if (!UUID_RE.test(id)) return res.status(404).json({ error: 'NOT_FOUND', message: '会话不存在' });
  const text = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  if (!text || text.length > 2000) return invalidParam(res, '消息需为 1~2000 字');
  try {
    const conversation = await getConversationForParticipant(client, id, user.id, res);
    if (!conversation) return;
    const { data, error } = await client
      .from('messages')
      .insert({
        conversation_id: id,
        sender_id: user.id,
        sender_name: maskEmail(user.email),
        body: text,
      })
      .select('*')
      .single();
    if (error) throw error;
    res.status(201).json({ message: mapMessage(data) });
  } catch (error) {
    if (res.headersSent) return;
    dbError(res, 'MESSAGE_CREATE_FAILED', '发送失败，请稍后重试', error);
  }
});

export default router;
