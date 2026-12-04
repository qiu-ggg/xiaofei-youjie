-- 消费有解 · 订单按次权益字段（003）
-- 用法：在 Supabase Dashboard → SQL Editor 里粘贴本文件并 Run。
-- ⚠️ 上线前必须先跑这段 SQL，否则 Supabase 里的套餐订单无法持久化
-- credits_used（消费次数），服务端会回落到不写这两个字段（订单仍能正常
-- 创建/支付），但套餐次数可能被重复消费。本地 orders.json 不受影响。
-- 本文件只改表结构，不动任何数据；不要在生产库上手动改订单行。

alter table if exists public.orders
  add column if not exists credits_total integer null,
  add column if not exists credits_used integer not null default 0;

comment on column public.orders.credits_total is '套餐总次数：按下单时的 plan 决定（pack-1=1、pack-5=5、pack-10=10）；旧 ai-single 订单为空，按 1 次算';
comment on column public.orders.credits_used is '已消费次数：每次消费 +1，上限为 credits_total';
