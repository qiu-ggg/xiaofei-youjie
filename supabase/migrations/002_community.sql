-- 消费有解 · 社区后端表结构（002_community）
-- 用法：在 Supabase Dashboard → SQL Editor 里粘贴本文件并 Run。
-- 本文件可重复执行：表、索引、策略、函数、触发器均带 if not exists /
-- drop if exists 保护；重复执行不会报错，也不会清空已有数据。
--
-- 表一览（public schema，id 一律 uuid + gen_random_uuid()）：
--   posts         用户发布的求助/经验帖（官方案例是静态数据 kb/，不在此表，
--                 用户帖永远不标注“官方”）。
--   comments      评论：target_type='post' 评用户帖（post_id 与 target_id 同为帖 uuid）；
--                 target_type='case' 评官方静态案例（post_id 为 null，
--                 target_id 如 'CASE-001'）。
--   favorites     收藏：用户对帖子或官方案例的收藏，(user_id, target_type, target_id) 唯一。
--   conversations 私信会话：两人一组，participant_a < participant_b（字典序），
--                 保证同一对用户只有一个会话；name_for_a / name_for_b 是对方在
--                 各自视角下的展示名（创建时写入，见 server/routes/community.js）。
--   messages      私信消息：read_at 为 null 表示对方未读。
--
-- 权限说明：
--   5 张表全部开启 RLS。后端用 publishable（anon）key 访问数据库，
--   认证请求会带上用户自己的 access token 建“用户级客户端”（见
--   server/routes/community.js 的 getUserScopedClient），这样 RLS 里的
--   auth.uid() 才能看到调用者身份；未登录的公开读只走匿名客户端。
--   除 RLS 外，服务端还会再校验作者身份（defense in depth）。
--   匿名帖在读取时展示为“匿名用户”，作者本人仍能看到自己的真实展示名；
--   匿名用户不参与私信（前端不为其展示私信入口，后端也不特殊处理）。
--
-- 计数与会话摘要由 SECURITY DEFINER 触发器函数维护（绕过 RLS，
-- 因为触发器以函数所有者身份运行）：
--   评论增删 → 重算 posts.comment_count；
--   收藏增删 → 重算 posts.favorite_count；
--   新消息 → 更新 conversations.last_message_at / last_message_preview。

-- ============ posts：用户帖 ============
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null,
  author_name text not null default '',
  title text not null,
  body text not null,
  category text not null default 'other',
  amount_text text not null default '',
  happened_at date null,
  actions_taken text not null default '',
  status text not null default 'processing' check (status in ('processing', 'solved', 'open')),
  outcome text not null default '',
  anonymous boolean not null default false,
  images jsonb not null default '[]'::jsonb,
  moderation text not null default 'visible' check (moderation in ('visible', 'hidden')),
  comment_count int not null default 0,
  favorite_count int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists posts_author_id_idx on public.posts (author_id);
create index if not exists posts_category_idx on public.posts (category);
create index if not exists posts_created_at_idx on public.posts (created_at desc);
create index if not exists posts_moderation_idx on public.posts (moderation);

alter table public.posts enable row level security;

-- 公开读：所有人（匿名 + 登录）能看到审核通过的帖；作者本人还能看到
-- 自己被隐藏的帖（供 /posts/mine 与删帖时的归属校验；列表接口仍会
-- 显式过滤 moderation='visible'）。
drop policy if exists "posts_select_visible" on public.posts;
create policy "posts_select_visible" on public.posts
  for select to anon, authenticated using (moderation = 'visible' or auth.uid() = author_id);

-- 发帖：登录用户只能以自己为作者。
drop policy if exists "posts_insert_own" on public.posts;
create policy "posts_insert_own" on public.posts
  for insert to authenticated with check (auth.uid() = author_id);

-- 改帖：仅作者可改（v1 没有改帖接口，策略为将来预留；moderation 的改动
-- 只能走 Dashboard / 服务端 SQL，不经过本 API——前端不直接碰数据库，
-- 后端也不提供改 moderation 的接口；如将来开放改帖接口，应再收紧本策略
-- 的 with check，禁止作者改动 moderation 字段）。
drop policy if exists "posts_update_own" on public.posts;
create policy "posts_update_own" on public.posts
  for update to authenticated using (auth.uid() = author_id)
  with check (auth.uid() = author_id);

-- 删帖：仅作者可删。
drop policy if exists "posts_delete_own" on public.posts;
create policy "posts_delete_own" on public.posts
  for delete to authenticated using (auth.uid() = author_id);

-- ============ comments：评论 ============
create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid null references public.posts (id) on delete cascade,
  target_type text not null check (target_type in ('post', 'case')),
  target_id text not null,
  author_id uuid not null,
  author_name text not null default '',
  body text not null,
  created_at timestamptz not null default now()
);

create index if not exists comments_target_idx on public.comments (target_type, target_id, created_at);
create index if not exists comments_author_id_idx on public.comments (author_id);
create index if not exists comments_post_id_idx on public.comments (post_id);

alter table public.comments enable row level security;

-- 评论全部可读；是否展示由 API 按目标（帖子可见性）过滤。
drop policy if exists "comments_select_all" on public.comments;
create policy "comments_select_all" on public.comments
  for select to anon, authenticated using (true);

drop policy if exists "comments_insert_own" on public.comments;
create policy "comments_insert_own" on public.comments
  for insert to authenticated with check (auth.uid() = author_id);

drop policy if exists "comments_delete_own" on public.comments;
create policy "comments_delete_own" on public.comments
  for delete to authenticated using (auth.uid() = author_id);

-- ============ favorites：收藏 ============
create table if not exists public.favorites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  target_type text not null check (target_type in ('post', 'case')),
  target_id text not null,
  created_at timestamptz not null default now(),
  constraint favorites_unique_target unique (user_id, target_type, target_id)
);

create index if not exists favorites_user_id_idx on public.favorites (user_id);

alter table public.favorites enable row level security;

-- 收藏只属于本人：所有操作都要求 user_id = auth.uid()，匿名不可访问。
drop policy if exists "favorites_all_own" on public.favorites;
create policy "favorites_all_own" on public.favorites
  for all to authenticated using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ============ conversations：私信会话 ============
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  participant_a uuid not null,
  participant_b uuid not null,
  name_for_a text not null default '',
  name_for_b text not null default '',
  last_message_at timestamptz null,
  last_message_preview text not null default '',
  created_at timestamptz not null default now(),
  check (participant_a < participant_b),
  constraint conversations_unique_pair unique (participant_a, participant_b)
);

create index if not exists conversations_participant_a_idx on public.conversations (participant_a);
create index if not exists conversations_participant_b_idx on public.conversations (participant_b);

alter table public.conversations enable row level security;

-- 只有参与者能读/建/改自己的会话；无删除策略（v1 无删会话接口）。
drop policy if exists "conversations_select_participant" on public.conversations;
create policy "conversations_select_participant" on public.conversations
  for select to authenticated using (auth.uid() = participant_a or auth.uid() = participant_b);

drop policy if exists "conversations_insert_participant" on public.conversations;
create policy "conversations_insert_participant" on public.conversations
  for insert to authenticated
  with check (auth.uid() = participant_a or auth.uid() = participant_b);

drop policy if exists "conversations_update_participant" on public.conversations;
create policy "conversations_update_participant" on public.conversations
  for update to authenticated using (auth.uid() = participant_a or auth.uid() = participant_b)
  with check (auth.uid() = participant_a or auth.uid() = participant_b);

-- ============ messages：私信消息 ============
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null,
  sender_name text not null default '',
  body text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz null
);

create index if not exists messages_conversation_idx on public.messages (conversation_id, created_at);

alter table public.messages enable row level security;

-- 只有会话参与者能读/发消息；更新仅用于标已读（read_at），同样限参与者；无删除。
drop policy if exists "messages_select_participant" on public.messages;
create policy "messages_select_participant" on public.messages
  for select to authenticated using (
    exists (
      select 1 from public.conversations c
      where c.id = messages.conversation_id
        and (c.participant_a = auth.uid() or c.participant_b = auth.uid())
    )
  );

drop policy if exists "messages_insert_participant" on public.messages;
create policy "messages_insert_participant" on public.messages
  for insert to authenticated with check (
    exists (
      select 1 from public.conversations c
      where c.id = messages.conversation_id
        and (c.participant_a = auth.uid() or c.participant_b = auth.uid())
    )
  );

drop policy if exists "messages_update_participant" on public.messages;
create policy "messages_update_participant" on public.messages
  for update to authenticated using (
    exists (
      select 1 from public.conversations c
      where c.id = messages.conversation_id
        and (c.participant_a = auth.uid() or c.participant_b = auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.conversations c
      where c.id = messages.conversation_id
        and (c.participant_a = auth.uid() or c.participant_b = auth.uid())
    )
  );

-- ============ 触发器：计数与会话摘要 ============

-- 评论增删后重算对应帖子的 comment_count（仅 target_type='post' 的评论）。
create or replace function public.sync_post_comment_count()
returns trigger
language plpgsql
security definer
as $$
declare
  target_post_id uuid;
begin
  target_post_id := coalesce(new.post_id, old.post_id);
  if target_post_id is not null then
    update public.posts p
      set comment_count = (
        select count(*) from public.comments c
        where c.post_id = target_post_id and c.target_type = 'post'
      )
      where p.id = target_post_id;
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists comments_sync_post_count on public.comments;
-- 注意：DELETE 触发器的 WHEN 条件不能引用 NEW（Postgres 42P17），
-- 因此这里不写 WHEN，函数内部用 post_id 是否为 null 判断（评案例时 post_id 为 null，直接跳过）。
create trigger comments_sync_post_count
  after insert or delete on public.comments
  for each row
  execute function public.sync_post_comment_count();

-- 收藏增删后重算对应帖子的 favorite_count（仅 target_type='post' 的收藏）。
create or replace function public.sync_post_favorite_count()
returns trigger
language plpgsql
security definer
as $$
declare
  target_post_id uuid;
begin
  if tg_op = 'INSERT' then
    target_post_id := new.target_id::uuid;
  else
    target_post_id := old.target_id::uuid;
  end if;
  update public.posts p
    set favorite_count = (
      select count(*) from public.favorites f
      where f.target_id = target_post_id::text and f.target_type = 'post'
    )
    where p.id = target_post_id;
  return coalesce(new, old);
exception
  when invalid_text_representation then
    -- target_id 不是 uuid（即收藏的是官方案例）时不更新任何帖子计数。
    return coalesce(new, old);
end;
$$;

drop trigger if exists favorites_sync_post_count on public.favorites;
-- 同上：DELETE 触发器的 WHEN 不能引用 NEW；函数内部用 target_id 能否转 uuid 判断（收藏案例时转不过去，走异常分支直接跳过）。
create trigger favorites_sync_post_count
  after insert or delete on public.favorites
  for each row
  execute function public.sync_post_favorite_count();

-- 新消息写入后更新会话的最后消息时间与预览（前 60 字）。
create or replace function public.sync_conversation_last_message()
returns trigger
language plpgsql
security definer
as $$
begin
  update public.conversations
    set last_message_at = new.created_at,
        last_message_preview = left(new.body, 60)
    where id = new.conversation_id;
  return new;
end;
$$;

drop trigger if exists messages_sync_conversation on public.messages;
create trigger messages_sync_conversation
  after insert on public.messages
  for each row
  execute function public.sync_conversation_last_message();
