-- 消费有解 · Supabase 初始表结构（001_init）
-- 用法：在 Supabase Dashboard → SQL Editor 里粘贴本文件并 Run。
-- 注意：这是演示级权限——RLS 已开启，但策略允许 anon 角色直接读写这三张表，
-- 因为后端目前用 publishable（anon）key 访问数据库。正式加固时应改为：
-- 后端改用 service_role key（只放服务端环境变量，绝不进前端/代码），
-- 并把下面三张表的 anon 策略收紧为仅允许已登录用户读自己的行（或直接关闭 anon 写权限）。
-- 在那之前，前端绝不直接碰这些表，只用 Supabase Auth；所有订单/权益写操作都走后端。

-- ============ orders：订单（含权益归属） ============
create table if not exists public.orders (
  out_trade_no text primary key,
  plan_id text not null,
  subject text not null default '',
  amount_fen bigint not null default 0,
  amount_text text not null default '0.00',
  device_id text not null default '',
  user_id uuid null,
  status text not null default 'CREATED',
  trade_no text not null default '',
  refunded_fen bigint not null default 0,
  refunds jsonb not null default '[]'::jsonb,
  single_consumed_at timestamptz null,
  paid_from text null,
  last_trade_status text null,
  last_event_at timestamptz null,
  created_at timestamptz not null default now(),
  paid_at timestamptz null,
  closed_at timestamptz null,
  refunded_at timestamptz null
);

create index if not exists orders_user_id_idx on public.orders (user_id);
create index if not exists orders_device_id_idx on public.orders (device_id);
create index if not exists orders_status_idx on public.orders (status);
create index if not exists orders_created_at_idx on public.orders (created_at desc);

alter table public.orders enable row level security;

-- 演示级策略：允许 anon 角色读写（后端用 anon key；前端不直接碰表）。
drop policy if exists "orders_anon_all" on public.orders;
create policy "orders_anon_all" on public.orders
  for all to anon using (true) with check (true);

-- ============ notify_events：支付宝异步通知去重 ============
create table if not exists public.notify_events (
  id bigint generated always as identity primary key,
  notify_id text not null default '',
  trade_no text not null default '',
  out_trade_no text not null,
  trade_status text not null default '',
  received_at timestamptz not null default now(),
  constraint notify_events_unique_event unique (notify_id, trade_no, out_trade_no, trade_status)
);

create index if not exists notify_events_out_trade_no_idx on public.notify_events (out_trade_no);

alter table public.notify_events enable row level security;

drop policy if exists "notify_events_anon_all" on public.notify_events;
create policy "notify_events_anon_all" on public.notify_events
  for all to anon using (true) with check (true);

-- ============ daily_free_uses：每日免费分析 1 次（按用户 + 日期） ============
create table if not exists public.daily_free_uses (
  user_id uuid not null,
  date date not null,
  used_at timestamptz not null default now(),
  constraint daily_free_uses_pkey primary key (user_id, date)
);

alter table public.daily_free_uses enable row level security;

drop policy if exists "daily_free_uses_anon_all" on public.daily_free_uses;
create policy "daily_free_uses_anon_all" on public.daily_free_uses
  for all to anon using (true) with check (true);
