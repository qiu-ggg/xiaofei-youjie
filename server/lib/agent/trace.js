// 消费有解 · agent 结构化追踪（Item 6：structured tracing）
//
// 每次 agent 运行结束后，把关键指标写进 Supabase 的 agent_runs 表，
// 供后续评估（HAB：Helpfulness / Accuracy / Brevity）和线上观察用：
//   user_id       谁跑的（匿名时为 null）
//   route         走了哪条路（quick-rag / agent-loop）
//   rounds        循环跑了几轮（trace 步数）
//   tool_calls    调了哪些工具（按顺序的工具名数组）
//   latency_ms    本次请求总耗时
//   tokens        本轮 LLM 规划器消耗的 token 总数（未配置 LLM 时为 0）
//   critic_passed 投诉材料核对是否通过（暂停的运行为 null）
//   planner_used  规划器是 llm / deterministic / router
//   finished      是否出完整诊断（暂停追问/核对时为 false）
//
// Supabase 未配置或写入失败时只记一条 warn，绝不影响诊断本身。
// 表结构见 supabase/migrations/005_agent_runs.sql（需在 Dashboard 里跑一次）。

import { getSupabaseClient, isSupabaseConfigured } from '../../supabase.js';

/**
 * 记一次 agent 运行。row 字段见文件头注释；缺失字段用 null/0 兜底。
 * 返回 { recorded: true } 或 { recorded: false, reason }。
 */
export async function recordAgentRun(row) {
  if (!isSupabaseConfigured()) {
    return { recorded: false, reason: 'supabase-not-configured' };
  }
  const payload = {
    user_id: row.user_id || null,
    route: row.route || null,
    rounds: Number.isFinite(row.rounds) ? row.rounds : 0,
    tool_calls: Array.isArray(row.tool_calls) ? row.tool_calls : [],
    latency_ms: Number.isFinite(row.latency_ms) ? row.latency_ms : null,
    tokens: Number.isFinite(row.tokens) ? row.tokens : 0,
    critic_passed: typeof row.critic_passed === 'boolean' ? row.critic_passed : null,
    planner_used: row.planner_used || null,
    finished: row.finished === true,
  };
  try {
    const { error } = await getSupabaseClient().from('agent_runs').insert(payload);
    if (error) throw error;
    return { recorded: true };
  } catch (error) {
    console.warn('[agent-trace] agent_runs 写入失败：', error?.message || error);
    return { recorded: false, reason: 'insert-failed' };
  }
}
