-- 消费有解 · agent 运行追踪表（005_agent_runs）
-- 用法：在 Supabase Dashboard → SQL Editor 里粘贴本文件并 Run。
-- 本文件可重复执行：表、索引、策略均带 if not exists /
-- drop if exists 保护；重复执行不会报错，也不会清空已有数据。
--
-- 表一览（public schema）：
--   agent_runs  每次 /api/agent 运行的结构化记录：谁跑的、走了哪条路、
--              跑了几轮、调了哪些工具、耗时、token、投诉材料核对是否通过。
--              供 HAB 评估（Helpfulness / Accuracy / Brevity）和线上观察用。
--
-- 权限说明：
--   本表开启 RLS。后端用 publishable（anon）key 访问数据库，认证
--   请求带上用户自己的 access token 建“用户级客户端”（见
--   server/routes/community.js 同款写法），这样 RLS 里的 auth.uid()
--   才能看到调用者身份。绝不用 service_role。
--   insert 只允许本人在 user_id = auth.uid() 时写；select 只允许
--   本人看自己的运行记录；update / delete 不给普通用户建策略
--   （RLS 开启且无策略 = 默认拒绝）。

-- ============ agent_runs：agent 运行追踪 ============
create table if not exists public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid null,
  route text null,
  rounds integer not null default 0,
  tool_calls jsonb not null default '[]'::jsonb,
  latency_ms integer null,
  tokens integer not null default 0,
  critic_passed boolean null,
  planner_used text null,
  finished boolean not null default true,
  created_at timestamptz not null default now()
);

-- 字段说明：
--   route         'quick-rag' 快捷直答 / 'agent-loop' 完整规划循环
--   rounds        循环跑了几轮（trace 步数）
--   tool_calls    按顺序调过的工具名数组，例如 ["write_plan","search_official_cases",...]
--   latency_ms    本次请求总耗时（毫秒）
--   tokens        本轮 LLM 规划器消耗的 token 总数（未配置 LLM 时为 0）
--   critic_passed 投诉材料核对是否通过；暂停追问/核对的运行为 null
--   planner_used  'llm' / 'deterministic' / 'router'
--   finished      是否出完整诊断（暂停追问/核对时为 false）

create index if not exists agent_runs_user_id_idx on public.agent_runs (user_id);
create index if not exists agent_runs_created_at_idx on public.agent_runs (created_at desc);
create index if not exists agent_runs_route_idx on public.agent_runs (route);

alter table public.agent_runs enable row level security;

-- 写入运行记录：登录用户只能以自己为作者。
drop policy if exists "agent_runs_insert_own" on public.agent_runs;
create policy "agent_runs_insert_own" on public.agent_runs
  for insert to authenticated with check (auth.uid() = user_id);

-- 查看运行记录：只允许本人看自己的；他人（包括匿名）看不到任何行。
drop policy if exists "agent_runs_select_own" on public.agent_runs;
create policy "agent_runs_select_own" on public.agent_runs
  for select to authenticated using (auth.uid() = user_id);

-- 注意：故意不建 update / delete 策略。RLS 开启后，没有对应策略的
-- 操作一律拒绝，因此普通用户无法改动自己的运行记录。管理员如需
-- 清理数据，在 Supabase Dashboard / SQL 里操作。
