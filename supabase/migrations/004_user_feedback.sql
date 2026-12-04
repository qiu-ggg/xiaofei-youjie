-- 消费有解 · 用户维权结果反馈表（004_user_feedback）
-- 用法：在 Supabase Dashboard → SQL Editor 里粘贴本文件并 Run。
-- 本文件可重复执行：表、索引、策略均带 if not exists /
-- drop if exists 保护；重复执行不会报错，也不会清空已有数据。
--
-- 表一览（public schema）：
--   user_feedback  用户提交的维权结果反馈：某次 AI 诊断之后实际维权
--                 走到哪一步、追回多少钱、经过是怎样的。反馈闭环的
--                 数据源：真实用户结果回流，沉淀为案例素材。
--
-- 审核流程（字段级控制，代码里没有任何自动发布路径）：
--   1. 用户提交时 review_status 恒为 'pending'：服务端写入时写死
--      （见 server/routes/feedback.js），前端传什么都不采信；数据库
--      默认值也是 'pending'。
--   2. 公开为案例前必须人工审核通过：管理员在 Supabase Dashboard /
--      SQL 里把 review_status 改为 'approved'，并确认内容已脱敏。
--      代码里绝不自动发布、绝不自动把用户帖子变成官方案例。
--   3. consent_to_publish 只是用户的“同意公开”意愿，不是公开本身：
--      即使用户勾了同意，review_status 仍为 'pending'，不经人工
--      审核通过绝不公开；用户没勾同意的反馈永远不进入公开候选。
--   4. 普通用户没有 update / delete 策略：提交后自己改不了
--      review_status、consent_to_publish 也改不了；审核状态只能由
--      管理员在 Dashboard / SQL 里改。
--
-- 权限说明：
--   本表开启 RLS。后端用 publishable（anon）key 访问数据库，认证
--   请求带上用户自己的 access token 建“用户级客户端”（见
--   server/routes/feedback.js 的 getUserScopedClient，与
--   server/routes/community.js 同款写法），这样 RLS 里的 auth.uid()
--   才能看到调用者身份。绝不用 service_role。
--   insert 只允许本人在 user_id = auth.uid() 时写；select 只允许
--   本人看自己的反馈；update / delete 不给普通用户建策略（RLS 开启
--   且无策略 = 默认拒绝）。

-- ============ user_feedback：维权结果反馈 ============
create table if not exists public.user_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  diagnosis_id text null,
  outcome text not null check (outcome in ('refunded', 'partial', 'failed', 'in_progress')),
  amount_recovered text null,
  content text not null,
  consent_to_publish boolean not null default false,
  review_status text not null default 'pending' check (review_status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);

-- outcome 取值说明：'refunded' 已退款 / 'partial' 部分解决 /
-- 'failed' 未解决 / 'in_progress' 进行中。
-- review_status 取值说明：'pending' 待审核 / 'approved' 已通过审核 /
-- 'rejected' 未通过审核。

create index if not exists user_feedback_user_id_idx on public.user_feedback (user_id);
create index if not exists user_feedback_created_at_idx on public.user_feedback (created_at desc);
create index if not exists user_feedback_review_status_idx on public.user_feedback (review_status);

alter table public.user_feedback enable row level security;

-- 提交反馈：登录用户只能以自己为作者；review_status 由服务端写死
-- 'pending'，RLS 这里只校验归属（服务端还会再校验一次）。
drop policy if exists "user_feedback_insert_own" on public.user_feedback;
create policy "user_feedback_insert_own" on public.user_feedback
  for insert to authenticated with check (auth.uid() = user_id);

-- 查看反馈：只允许本人看自己的；他人（包括匿名）看不到任何行。
drop policy if exists "user_feedback_select_own" on public.user_feedback;
create policy "user_feedback_select_own" on public.user_feedback
  for select to authenticated using (auth.uid() = user_id);

-- 注意：故意不建 update / delete 策略。RLS 开启后，没有对应策略的
-- 操作一律拒绝，因此普通用户无法改动自己的反馈、无法改
-- review_status、无法删除反馈。审核状态只能由管理员在 Supabase
-- Dashboard / SQL 里改（例如：
-- update public.user_feedback set review_status = 'approved'
-- where id = '<反馈 id>';），改之前须确认内容已脱敏且用户已勾选
-- consent_to_publish = true。
