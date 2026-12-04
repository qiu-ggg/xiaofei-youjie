import { categories, statusMeta, type CaseStatus } from '@/data/cases';
import { buildAuthHeaders, useAuth } from './useAuth';

/**
 * 社区 API 客户端（api/community/*）。
 *
 * 错误处理约定：所有请求函数在失败时抛出 `CommunityError`（而不是返回
 * { ok: false }），调用方用 try/catch 处理，并用 `err.code` 判断原因：
 * - 'NOT_LOGGED_IN'：未登录或登录已失效（HTTP 401），调用方应引导去登录
 * - 'NOT_FOUND'：目标不存在或已被隐藏（HTTP 404）
 * - 'FORBIDDEN'：不是作者本人，无权操作（HTTP 403）
 * - 'VALIDATION'：服务端校验失败，如评论内容超长（HTTP 400）
 * - 'NETWORK'：请求发不出去（断网 / 服务端不可达）
 * - 'SERVER'：其他服务端错误（HTTP 5xx 或未知状态）
 * 成功时直接返回解析后的数据对象，不包 ok 字段。
 *
 * 所有请求都用相对路径（不带前导斜杠）：登录时带 X-Access-Token（创空间 iframe 内 Authorization 会被平台剥离，见 buildAuthHeaders）。
 */

export type PostStatus = CaseStatus;
export type TargetType = 'post' | 'case';

export interface Post {
  id: string;
  authorId: string;
  authorName: string;
  anonymous: boolean;
  title: string;
  body: string;
  category: string;
  amountText: string;
  happenedAt: string;
  actionsTaken: string;
  status: PostStatus;
  outcome: string;
  images: string[];
  commentCount: number;
  favoriteCount: number;
  favoritedByMe: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePostInput {
  title: string;
  body: string;
  category: string;
  amountText?: string;
  happenedAt?: string;
  actionsTaken?: string;
  status?: PostStatus;
  outcome?: string;
  anonymous?: boolean;
}

export interface Comment {
  id: string;
  targetType: TargetType;
  targetId: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface MyComment {
  id: string;
  targetType: TargetType;
  targetId: string;
  body: string;
  createdAt: string;
  /** 帖子目标的标题；官方案例目标为空串，调用方用静态 cases 数据按 targetId 解析。 */
  postTitle: string;
}

export interface Favorite {
  targetType: TargetType;
  targetId: string;
  createdAt: string;
  /** 帖子目标的标题与分类；官方案例目标为空串，调用方用静态 cases 数据解析。 */
  postTitle: string;
  postCategory: string;
  postCreatedAt: string;
}

export interface Conversation {
  id: string;
  otherUserId: string;
  otherUserName: string;
  lastMessageAt: string;
  lastMessagePreview: string;
  unreadCount: number;
  createdAt: string;
}

export interface Message {
  id: string;
  senderId: string;
  senderName: string;
  body: string;
  createdAt: string;
  readAt: string;
}

export type CommunityErrorCode =
  | 'NOT_LOGGED_IN'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'VALIDATION'
  | 'NETWORK'
  | 'SERVER';

export class CommunityError extends Error {
  code: CommunityErrorCode;
  status: number;
  constructor(code: CommunityErrorCode, status: number, message: string) {
    super(message);
    this.name = 'CommunityError';
    this.code = code;
    this.status = status;
  }
}

export function isCommunityError(err: unknown): err is CommunityError {
  return err instanceof CommunityError;
}

/** 友好的中文错误文案，供界面直接展示。 */
export function communityErrorMessage(err: unknown): string {
  if (!isCommunityError(err)) return '网络异常，请稍后重试';
  switch (err.code) {
    case 'NOT_LOGGED_IN':
      return '请先登录';
    case 'NOT_FOUND':
      return '内容不存在或已被删除';
    case 'FORBIDDEN':
      return '你没有权限进行这个操作';
    case 'VALIDATION':
      return err.message || '内容不符合要求，请检查后重试';
    case 'NETWORK':
      return '网络异常，请稍后重试';
    default:
      return err.message || '服务异常，请稍后重试';
  }
}

const { getAccessToken } = useAuth();

async function authHeaders(): Promise<Record<string, string>> {
  const token = await getAccessToken();
  return buildAuthHeaders(token);
}

function codeForStatus(status: number, bodyError: string): CommunityErrorCode {
  if (status === 401 || bodyError === 'NOT_LOGGED_IN') return 'NOT_LOGGED_IN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 403) return 'FORBIDDEN';
  if (status === 400) return 'VALIDATION';
  if (status >= 500) return 'SERVER';
  return 'SERVER';
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  needsAuth = false,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(needsAuth ? await authHeaders() : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch {
    throw new CommunityError('NETWORK', 0, '网络异常，请稍后重试');
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) {
    const message = data.error || data.message || `请求失败（${res.status}）`;
    throw new CommunityError(codeForStatus(res.status, data.error ?? ''), res.status, message);
  }
  return data as T;
}

/** 相对时间：'刚刚' / 'x分钟前' / 'x小时前' / 'x天前'，超过 30 天显示年月日。 */
export function timeAgo(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || !iso) return '';
  const diff = Date.now() - d.getTime();
  if (diff < 0) return '刚刚';
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

/** 分类 key → 中文名；未知 key 原样返回。 */
export function categoryLabel(key: string): string {
  return categories.find((c) => c.key === key)?.label ?? key;
}

/** 帖子状态 → 中文名（与官方案例共用 statusMeta）。 */
export function postStatusLabel(status: PostStatus): string {
  return statusMeta[status]?.label ?? status;
}

/** 帖子状态 → 徽标样式（与官方案例共用 statusMeta）。 */
export function postStatusClass(status: PostStatus): string {
  return statusMeta[status]?.className ?? 'text-ink-muted bg-slate-50 border-line';
}

// ---- 帖子 ----

export async function listPosts(params: {
  category?: string;
  sort?: 'new' | 'discussed';
  limit?: number;
  offset?: number;
} = {}): Promise<{ posts: Post[]; hasMore: boolean }> {
  const q = new URLSearchParams();
  if (params.category) q.set('category', params.category);
  if (params.sort) q.set('sort', params.sort);
  if (params.limit !== undefined) q.set('limit', String(params.limit));
  if (params.offset !== undefined) q.set('offset', String(params.offset));
  const query = q.toString();
  return request<{ posts: Post[]; hasMore: boolean }>(
    `/api/community/posts${query ? `?${query}` : ''}`,
  );
}

export async function createPost(input: CreatePostInput): Promise<{ post: Post }> {
  return request<{ post: Post }>('/api/community/posts', {
    method: 'POST',
    body: JSON.stringify(input),
  }, true);
}

export async function listMyPosts(params: { limit?: number; offset?: number } = {}): Promise<{
  posts: Post[];
  hasMore: boolean;
}> {
  const q = new URLSearchParams();
  if (params.limit !== undefined) q.set('limit', String(params.limit));
  if (params.offset !== undefined) q.set('offset', String(params.offset));
  const query = q.toString();
  return request<{ posts: Post[]; hasMore: boolean }>(
    `/api/community/posts/mine${query ? `?${query}` : ''}`,
    {},
    true,
  );
}

export async function getPost(id: string): Promise<{ post: Post }> {
  return request<{ post: Post }>(`/api/community/posts/${encodeURIComponent(id)}`);
}

export async function deletePost(id: string): Promise<{ ok: true }> {
  return request<{ ok: true }>(
    `/api/community/posts/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
    true,
  );
}

// ---- 评论 ----

export async function listComments(params: {
  targetType: TargetType;
  targetId: string;
  limit?: number;
  offset?: number;
}): Promise<{ comments: Comment[]; hasMore: boolean }> {
  const q = new URLSearchParams({
    targetType: params.targetType,
    targetId: params.targetId,
  });
  if (params.limit !== undefined) q.set('limit', String(params.limit));
  if (params.offset !== undefined) q.set('offset', String(params.offset));
  return request<{ comments: Comment[]; hasMore: boolean }>(
    `/api/community/comments?${q.toString()}`,
  );
}

export async function createComment(input: {
  targetType: TargetType;
  targetId: string;
  body: string;
}): Promise<{ comment: Comment }> {
  return request<{ comment: Comment }>(
    '/api/community/comments',
    { method: 'POST', body: JSON.stringify(input) },
    true,
  );
}

export async function deleteComment(id: string): Promise<{ ok: true }> {
  return request<{ ok: true }>(
    `/api/community/comments/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
    true,
  );
}

export async function listMyComments(params: { limit?: number; offset?: number } = {}): Promise<{
  comments: MyComment[];
  hasMore: boolean;
}> {
  const q = new URLSearchParams();
  if (params.limit !== undefined) q.set('limit', String(params.limit));
  if (params.offset !== undefined) q.set('offset', String(params.offset));
  const query = q.toString();
  return request<{ comments: MyComment[]; hasMore: boolean }>(
    `/api/community/comments/mine${query ? `?${query}` : ''}`,
    {},
    true,
  );
}

// ---- 收藏 ----

export async function listFavorites(params: { limit?: number; offset?: number } = {}): Promise<{
  favorites: Favorite[];
  hasMore: boolean;
}> {
  const q = new URLSearchParams();
  if (params.limit !== undefined) q.set('limit', String(params.limit));
  if (params.offset !== undefined) q.set('offset', String(params.offset));
  const query = q.toString();
  return request<{ favorites: Favorite[]; hasMore: boolean }>(
    `/api/community/favorites${query ? `?${query}` : ''}`,
    {},
    true,
  );
}

export async function addFavorite(input: {
  targetType: TargetType;
  targetId: string;
}): Promise<{ favorited: true }> {
  return request<{ favorited: true }>(
    '/api/community/favorites',
    { method: 'POST', body: JSON.stringify(input) },
    true,
  );
}

export async function removeFavorite(input: {
  targetType: TargetType;
  targetId: string;
}): Promise<{ ok: true; favorited: false }> {
  return request<{ ok: true; favorited: false }>(
    '/api/community/favorites',
    { method: 'DELETE', body: JSON.stringify(input) },
    true,
  );
}

export async function checkFavorite(input: {
  targetType: TargetType;
  targetId: string;
}): Promise<{ favorited: boolean }> {
  const q = new URLSearchParams({
    targetType: input.targetType,
    targetId: input.targetId,
  });
  return request<{ favorited: boolean }>(
    `/api/community/favorites/check?${q.toString()}`,
    {},
    true,
  );
}

// ---- 私信 ----

export async function listConversations(params: { limit?: number; offset?: number } = {}): Promise<{
  conversations: Conversation[];
  hasMore: boolean;
}> {
  const q = new URLSearchParams();
  if (params.limit !== undefined) q.set('limit', String(params.limit));
  if (params.offset !== undefined) q.set('offset', String(params.offset));
  const query = q.toString();
  return request<{ conversations: Conversation[]; hasMore: boolean }>(
    `/api/community/conversations${query ? `?${query}` : ''}`,
    {},
    true,
  );
}

export async function createConversation(input: {
  otherUserId: string;
  otherUserName: string;
}): Promise<{ conversation: Conversation }> {
  return request<{ conversation: Conversation }>(
    '/api/community/conversations',
    { method: 'POST', body: JSON.stringify(input) },
    true,
  );
}

export async function listMessages(
  conversationId: string,
  params: { limit?: number; offset?: number } = {},
): Promise<{ messages: Message[]; hasMore: boolean }> {
  const q = new URLSearchParams();
  if (params.limit !== undefined) q.set('limit', String(params.limit));
  if (params.offset !== undefined) q.set('offset', String(params.offset));
  const query = q.toString();
  return request<{ messages: Message[]; hasMore: boolean }>(
    `/api/community/conversations/${encodeURIComponent(conversationId)}/messages${query ? `?${query}` : ''}`,
    {},
    true,
  );
}

export async function sendMessage(
  conversationId: string,
  body: string,
): Promise<{ message: Message }> {
  return request<{ message: Message }>(
    `/api/community/conversations/${encodeURIComponent(conversationId)}/messages`,
    { method: 'POST', body: JSON.stringify({ body }) },
    true,
  );
}
