<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import {
  ArrowRight,
  Camera,
  ImagePlus,
  Send,
  Users,
  X,
  CircleCheck,
  ScanSearch,
  Layers,
  ListChecks,
  MessageSquareQuote,
  Copy,
  Check,
  ChevronDown,
  RotateCcw,
  Download,
  FileText,
  Landmark,
  TriangleAlert,
  ClipboardList,
  Info,
  Printer,
  ShieldCheck,
  Trash2,
  Calculator,
  Brain,
  Scale,
} from 'lucide-vue-next';
import DemoBadge from '@/components/DemoBadge.vue';
import ComplaintLetter from '@/components/ComplaintLetter.vue';
import PhotoLookup from '@/components/PhotoLookup.vue';
import AgentTrace from '@/components/AgentTrace.vue';
import AiMark from '@/components/AiMark.vue';
import { useAgentTrace } from '@/composables/useAgentTrace';
import { AGENT_SKILLS, type AgentSkill } from '@/data/agentSkills';
import { demoQuestion } from '@/data/analysis';
import { categories } from '@/data/cases';
import { estimateClaim, formatYuan, parseAmountText, matchRuleKey } from '@/data/claimRules';
import { buildAuthHeaders, useAuth } from '@/composables/useAuth';

/** POST /api/analyze 的响应结构（见 server/routes/analyze.js）。 */
interface AnalyzeSimilarCase {
  id: string;
  title: string;
  similarity: number;
  scoreBreakdown: { category: number; tag: number; keyword: number; total: number };
  points: string[];
  difference: string;
  result: string;
  category: string;
  disputeFocus: string;
  link: string;
}
interface AnalyzeLaw {
  id: string;
  lawName: string;
  lawShort: string;
  articleNo: string;
  articleTitle: string;
  summary: string;
  quote: string;
  apply: string;
}
interface AnalyzeSolution { step: number; title: string; desc: string; tip: string }
interface AnalyzeScript { scene: string; text: string; modelGenerated?: boolean }
/** 服务端追问（needsMoreInfo 时返回）：3 条实在追问，每条带“为什么问”。 */
interface AnalyzeInfoGap { question: string; why: string }

/** 第 8 项 agent 循环的推理轨迹单步：怎么想的、调了什么工具、看到了什么。 */
interface AgentTraceStep {
  step: number;
  thought: string;
  tool: string;
  args?: Record<string, unknown>;
  observation?: string;
}
/** Item 1：write_plan 列出的待办清单（每步是否已完成）。 */
interface AgentPlanItem {
  id: string;
  label: string;
  tool: string;
  done: boolean;
}
/** 社区里相似的用户分享（非官方案例，仅供参考）。 */
interface AnalyzeCommunityMatch {
  id: string;
  title: string;
  excerpt: string;
  link: string;
  authorName: string;
  similarity: number;
  note: string;
}
interface AnalyzePlanFact { text: string; label: string; basis?: string }
interface AnalyzeComplaintFields {
  complaintTarget: string;
  time: string;
  amount: string;
  facts: string[];
  demands: string[];
  laws: string[];
  evidence: string[];
}
interface AnalyzePlan {
  facts: AnalyzePlanFact[];
  confidence: { level: string; reasons: string[] } | null;
  actions: unknown[];
  complaintMaterial?: { available: boolean; note: string; fields: AnalyzeComplaintFields };
}
interface AnalyzeResponse {
  needsMoreInfo?: boolean;
  infoGaps?: AnalyzeInfoGap[];
  plan?: AnalyzePlan;
  communityMatches?: AnalyzeCommunityMatch[];
  /** 第 8 项 agent 循环：/api/agent 返回时带这些字段，/api/analyze 不带。 */
  agentMode?: boolean;
  /** Item 4：本次走了哪条路（quick-rag 快捷直答 / agent-loop 完整循环）。 */
  route?: string;
  trace?: AgentTraceStep[];
  /** Item 1：待办清单。 */
  agentPlan?: { items: AgentPlanItem[] } | null;
  /** agent 追问（与 infoGaps 同形 {question, why}）。 */
  questions?: AnalyzeInfoGap[];
  /** Item 7：事实核对——服务端暂停等用户确认事实清单。 */
  needsFactConfirm?: boolean;
  factsToConfirm?: AnalyzePlanFact[];
  /** Item 3：投诉材料核对结果。 */
  critic?: { passed: boolean; issues: { field: string; message: string }[]; retried: boolean };
  /** Batch C · Item 4：LLM 追问（并行生成，失败已回落确定性追问）。 */
  followUps?: AnalyzeInfoGap[];
  followUpSource?: string;
  /** agent 建议拍照补充时的提示文本。 */
  photoPrompt?: string;
  question: string;
  headline: string;
  focus: string;
  focusKeywords: string[];
  category: { key: string | null; name: string };
  categorySource: string;
  suggestedCategory: { key: string; name: string } | null;
  extracted: { amounts: string[]; dates: string[]; merchantClaims: string[]; missing: string[] };
  summary: string;
  summaryModelGenerated: boolean;
  similarCases: AnalyzeSimilarCase[];
  laws: AnalyzeLaw[];
  lawsNote: string;
  solutions: AnalyzeSolution[];
  scripts: AnalyzeScript[];
  risks: string[];
  evidenceList: string[];
  evidenceSourceCaseId: string | null;
  channels: { name: string; level: string; desc: string }[];
  retrieval: { candidates: number; matched: number; returned: number };
  model: { configured: boolean; model: string | null; generated: boolean; error?: string };
  elapsedMs: number;
  disclaimer: string;
}

const route = useRoute();
const router = useRouter();

/* ---------- 5 步引导式填写（2026-11-18 第三轮新增） ----------
 * ① 搜商家 ② 发生了什么 ③ 金额/时间/订单号 ④ 上传证据 ⑤ 想要什么结果。
 * 只有第 ② 步的经过是必填；其余步骤可跳过。提交时把各步答案拼成一段完整的
 * 问题描述发给 /api/analyze，分析接口本身不变。 */
const step = ref(1);
const wizardSteps = ['商家', '经过', '金额', '证据', '诉求'];
const merchant = ref('');
const disputeType = ref('');
const amount = ref('');
const happenDate = ref('');
const orderNo = ref('');
const desiredOutcome = ref('');
const desiredText = ref('');
/** 商家类型建议：来自 kb/library/cases.json 200 个案例标题中的商家类型；可直接输入其他商家名。 */
const merchantSuggestions = [
  '网购平台', '教培机构', '健身房', '酒店', '宠物医院', '美甲店',
  '修脚店', '外卖商家', '汽车销售', '婚恋机构', '保健品会销', '家电卖场',
];
const disputeTypes = ['质量问题', '拒绝退款', '虚假宣传', '乱收费', '售后推诿', '合同陷阱', '其他'];
const desiredOutcomes = ['退款', '换货', '赔偿', '道歉', '履行承诺', '解除合同', '其他'];

const canNext = computed(() => step.value !== 2 || question.value.trim().length > 0);
function nextStep() {
  if (step.value < 5 && canNext.value) step.value += 1;
}
function prevStep() {
  if (step.value > 1) step.value -= 1;
}

/* ---------- 一句话入口（2026-11-19 第四轮新增，R2） ----------
 * 默认模式：大文本框“一句话说清”；“慢慢填”保留 5 步向导。
 * 提交前只做关键词提取（商家/金额/日期/诉求）并预填向导字段；真正的分析
 * 仍走同一条 /api/analyze：LLM 钩子若已配置，服务端会自动改写摘要与话术
 * （见 server/routes/analyze.js modelConfig()，只改写摘要与话术，不改写
 * 案例、法条与分数）；未配置时为资料库检索。
 * 只追问“会改变建议的问题”——还缺什么以服务端返回的 extracted.missing
 * 为准，前端不编造追问。 */
const mode = ref<'quick' | 'wizard'>('quick');


/** 把“2026年5月14日”/“5月14日”转成日期输入框要的 YYYY-MM-DD；只有完整日期才填。 */
function normalizeDateText(s: string): string {
  const m = s.match(/(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日/);
  if (!m) return '';
  const year = m[1] ? Number(m[1]) : new Date().getFullYear();
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return '';
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** 从一句话里提取商家/金额/日期/诉求：只做关键词匹配，认不出就留空，绝不编造。
 * 一句话模式下，输入框是事实来源，提取结果会覆盖向导字段（切到“慢慢填”可核对修改）。 */
const quickFound = ref<string[]>([]);
function extractQuick(): void {
  const text = question.value;
  const found: string[] = [];
  const merchantHit = merchantSuggestions.find((m) => text.includes(m));
  merchant.value = merchantHit ?? '';
  if (merchantHit) found.push(`商家：${merchantHit}`);
  const parsed = parseAmountText(text);
  amount.value = parsed ? `${parsed.approx ? '约' : ''}${parsed.value}元` : '';
  if (parsed) found.push(`金额：${amount.value}`);
  const dateHit = text.match(/(\d{4}年\d{1,2}月\d{1,2}日|\d{1,2}月\d{1,2}日)/);
  const normalized = dateHit ? normalizeDateText(dateHit[1]) : '';
  happenDate.value = normalized;
  if (normalized) found.push(`时间：${dateHit?.[1]}`);
  const typeHit = disputeTypes.find((t) => t !== '其他' && text.includes(t));
  disputeType.value = typeHit ?? '';
  if (typeHit) found.push(`问题类型：${typeHit}`);
  const wantAliases: Record<string, string[]> = { '退款': ['退钱', '退费', '退回', '要回钱'] };
  const wantHit = desiredOutcomes.find((o) => o !== '其他' && text.includes(o))
    ?? desiredOutcomes.find((o) => (wantAliases[o] ?? []).some((a) => text.includes(a)));
  desiredOutcome.value = wantHit ?? '';
  if (wantHit) found.push(`想要的结果：${wantHit}`);
  quickFound.value = found;
}

async function startQuick() {
  if (!question.value.trim() || traceIsThinking.value) return;
  extractQuick();
  await start();
}

/** 预估可索赔区间（第四轮新增，R5a）：复用 R1 的规则表，只算法条规则算得出的部分。
 * 金额取向导里填的，取不到再取服务端提取的；规则映射无把握时不硬套，改用通用表述。 */
const claimEstimate = computed(() => {
  if (!result.value) return null;
  const parsed =
    parseAmountText(amount.value) ??
    (result.value.extracted.amounts.length
      ? parseAmountText(result.value.extracted.amounts[0])
      : null);
  if (!parsed) return null;
  const key = matchRuleKey({
    disputeType: disputeType.value,
    categoryKey: result.value.category.key,
    focus: result.value.focus,
  });
  return {
    amountLabel: `${parsed.approx ? '约' : ''}${formatYuan(parsed.value)}`,
    estimate: key ? estimateClaim(key, parsed.value) : null,
  };
});

/** 三段式复盘（R2）：你说的 —— 只列本次真实提供/提取到的信息。 */
const saidList = computed(() => {
  if (!result.value) return [];
  const list: string[] = [];
  const m = merchant.value.trim();
  if (m) list.push(`商家：${m}`);
  const a = result.value.extracted.amounts[0] ?? amount.value.trim();
  if (a) list.push(`金额：${a}`);
  const d = result.value.extracted.dates[0] ?? happenDate.value;
  if (d) list.push(`时间：${d}`);
  const w = desiredText.value.trim() || desiredOutcome.value;
  if (w) list.push(`想要的结果：${w}`);
  if (result.value.extracted.merchantClaims[0]) {
    list.push(`商家说法：“${result.value.extracted.merchantClaims[0]}”`);
  }
  if (!list.length) list.push('本次未提供商家、金额、时间等具体信息。');
  return list;
});

function backToSupplement() {
  // 缺信息不重填表：回到聊天接着答，history 会把上下文带给服务端。
  phase.value = 'chat';
  void scrollChatToBottom();
}

/** 点“还缺的”缺项：把缺项预填进聊天输入框（“购买金额：”），滚到底并聚焦，等她接着打字。 */
function prefillMissing(missing: string) {
  chatInput.value = `${missing}：`;
  void scrollChatToBottom();
  nextTick(() => {
    chatInputEl.value?.focus();
  });
}

/** 函件版式：merchant = 致商家；regulator = 致 12315（第四轮新增，R5b）。 */
const letterFormat = ref<'merchant' | 'regulator'>('merchant');

/** 一键复制全部协商话术（R5b）：付费报告的便利功能，单条复制仍免费。 */
async function copyAllScripts() {
  if (!result.value) return;
  const text = result.value.scripts.map((s) => `【${s.scene}】\n${s.text}`).join('\n\n');
  try {
    await navigator.clipboard.writeText(text);
    copied.value = 99;
    setTimeout(() => {
      if (copied.value === 99) copied.value = -1;
    }, 1800);
  } catch {
    copied.value = -1;
  }
}

/* ---------- 隐私：一键删除本设备本地记录（第四轮新增，R11） ----------
 * 只清前端本地数据：登录信息、分析次数、暂存报告、已上传的图片预览。
 * 服务端订单记录不受影响；但清掉设备号后，本设备将无法再关联此前的付费订单，
 * 确认文案里如实说明这一点。 */
const deleteStep = ref(0); // 0 未点，1 待确认
const deleteDone = ref(false);
const LOCAL_KEYS = [
  'xy_auth',
  'xy_user_name',
  'xy_user_joined',
  'xy_device_id',
  'xy_last_paid_order',
  'xy_free_analysis_date',
];
const SESSION_KEYS = ['xy_pending_report'];
function deleteLocalData() {
  if (deleteStep.value === 0) {
    deleteStep.value = 1;
    return;
  }
  try {
    for (const k of LOCAL_KEYS) localStorage.removeItem(k);
    for (const k of SESSION_KEYS) sessionStorage.removeItem(k);
  } catch {
    /* 忽略存储异常 */
  }
  for (const f of files.value) URL.revokeObjectURL(f.url);
  files.value = [];
  deleteStep.value = 0;
  deleteDone.value = true;
}

/** 把 5 步答案拼成一段完整的问题描述；只含用户实际提供的信息。 */
function composeQuestion(): string {
  const parts: string[] = [];
  if (merchant.value.trim()) parts.push(`涉及商家：${merchant.value.trim()}`);
  if (disputeType.value) parts.push(`问题类型：${disputeType.value}`);
  parts.push(question.value.trim());
  const details: string[] = [];
  if (amount.value.trim()) details.push(`涉及金额 ${amount.value.trim()}`);
  if (happenDate.value) details.push(`发生时间 ${happenDate.value}`);
  if (orderNo.value.trim()) details.push(`订单号 ${orderNo.value.trim()}`);
  if (details.length) parts.push(`（${details.join('；')}）`);
  const want = desiredText.value.trim() || desiredOutcome.value;
  if (want) parts.push(`希望结果：${want}`);
  return parts.join('\n');
}
const phase = ref<'input' | 'chat' | 'error'>('input');
const question = ref('');
/** 一句话输入框的引用：点技能卡片填好模板后聚焦，方便直接改【】里的内容。 */
const quickInput = ref<HTMLTextAreaElement | null>(null);

/* ---------- 多轮聊天（2026-11-24 新增） ----------
 * 首条消息从填表/一句话入口发出；服务端返回 needsMoreInfo 时，把 3 条追问
 * 渲染成 AI 气泡（带可点选的快捷追问 chips）；用户继续回答时把此前问答
 * 作为 history 一起发给 /api/analyze，直到返回完整诊断，诊断直接在对话里展开。
 * 纠正（比如“不对，金额是5000”）直接当新消息发，history 会带过去。
 * 聊天记录只放内存，不持久化；去登录前用 sessionStorage 暂存 30 分钟。 */
interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  followUps?: AnalyzeInfoGap[];
  /** 追问区上方的说明文字：缺信息时是“还差这几句…”，完整诊断时是“还可以继续问…”。 */
  followUpLabel?: string;
}
const messages = ref<ChatMessage[]>([]);
const chatInput = ref('');
const chatInputEl = ref<HTMLTextAreaElement | null>(null);
const showPhoto = ref(false);
const chatScroll = ref<HTMLElement | null>(null);
const lastSentQuestion = ref('');
let msgSeq = 0;

function pushUserMessage(text: string) {
  messages.value.push({ id: msgSeq++, role: 'user', text });
  void scrollChatToBottom();
}
function pushAssistantMessage(text: string, followUps: AnalyzeInfoGap[] = [], followUpLabel?: string) {
  // 缺项为空（服务端没给问题、或问题是空串）时不渲染追问区：绝不能出现
  // "点一下直接发送"下面挂着一个空框。
  const clean = (followUps || []).filter((f) => f && typeof f.question === 'string' && f.question.trim());
  const id = msgSeq++;
  messages.value.push({ id, role: 'assistant', text, followUps: clean.length ? clean : undefined, followUpLabel: clean.length ? followUpLabel : undefined });
  void scrollToNewMessage(id);
}
/** 点快捷追问 chip：把问题填进输入框，用户补上答案再发。不要直接把 AI
 * 自己的问题当作用户消息发出去（那样等于让 AI 问自己）。 */
function prefillFollowUp(question: string) {
  chatInput.value = question;
  nextTick(() => chatInputEl.value?.focus());
}
async function scrollChatToBottom() {
  const el = chatScroll.value;
  if (!el) return;
  // 先记下调用时用户是不是已经在底部附近：只有在底部才跟到底；
  // 她正往上翻看追问时，一条新消息进来也不要硬把她拽到底。
  const wasNearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  await nextTick();
  if (wasNearBottom) el.scrollTop = el.scrollHeight;
}
/** 新 AI 回复到了：把这条回复的开头滚到视野顶部，让她从头看；不要
 * 直接滑到最底部——回复很长时她会被扔到结尾，还得自己往上翻。 */
async function scrollToNewMessage(msgId: number) {
  const el = chatScroll.value;
  if (!el) return;
  await nextTick();
  const node = el.querySelector(`[data-msg-id="${msgId}"]`) as HTMLElement | null;
  if (!node) return;
  const rect = node.getBoundingClientRect();
  const containerRect = el.getBoundingClientRect();
  el.scrollTop = Math.max(0, el.scrollTop + rect.top - containerRect.top - 8);
}
/** 此前问答作为 history 发给服务端；当前这句放在 question 里，不重复进 history。 */
function buildHistory(): { role: 'user' | 'assistant'; content: string }[] {
  return messages.value.map((m) => ({ role: m.role, content: m.text }));
}

/** 一句话模式下边打字边提取（R2）：只预填向导字段，认不出就留空。 */
watch(question, () => {
  if (mode.value === 'quick' && phase.value === 'input') extractQuick();
});
const activeCat = ref('digital');
const userPickedCat = ref(false);
const files = ref<{ name: string; url: string; size: string }[]>([]);
const retrievalStats = ref<{ candidates: number; matched: number; returned: number } | null>(null);
const result = ref<AnalyzeResponse | null>(null);
/** 完整诊断是否在对话里展开（原结果页内容，现直接嵌在对话里）。 */
const showResultDetail = ref(false);

/** 第 8 项 agent 循环开关：开 = 走 /api/agent（规划→调工具→看结果的循环，
// 对话里展示推理过程 trace）；关 = 走 /api/analyze（单次检索+改写）。
 * 智能体优先（2026-11-25）：落地页就是智能体，默认开。 */
const agentMode = ref(true);
/** Item 7：事实核对开关（仅智能体模式可见）；开启后出诊断前先请用户核对事实。 */
const factConfirmEnabled = ref(false);
/** 思考过程钩子：拥有 trace 状态，驱动对话里的进行中展示与对话内的 AgentTrace。 */
const trace = useAgentTrace();
/** 模板里直接用的钩子状态（顶层 ref，模板会自动解包）。 */
const traceSteps = trace.steps;
const tracePlan = trace.plan;
const traceLiveSteps = trace.liveSteps;
const traceIsThinking = trace.isThinking;
const traceCurrentLabel = trace.currentLabel;
const traceHasTrace = trace.hasTrace;

/** 内置技能的图标映射（技能定义见 src/data/agentSkills.ts）。 */
const SKILL_ICONS = {
  camera: Camera,
  calculator: Calculator,
  'file-text': FileText,
  'search-cases': ScanSearch,
  scale: Scale,
  users: Users,
} as const;

/** 点技能卡片：拍照即查打开拍照上传；其余把模板填进一句话输入框并聚焦，
 * 等用户把【】补全再点“开始分析”，走现有的智能体流程，不自动发送。 */
async function applySkill(skill: AgentSkill) {
  if (skill.action === 'photo') {
    mode.value = 'quick';
    showPhoto.value = true;
    await nextTick();
    document.getElementById('photo-lookup-block')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  if (!skill.prompt) return;
  mode.value = 'quick';
  question.value = skill.prompt;
  await nextTick();
  quickInput.value?.focus();
  const firstBlank = skill.prompt.indexOf('【');
  if (firstBlank >= 0) {
    try {
      quickInput.value?.setSelectionRange(firstBlank, firstBlank + 1);
    } catch {
      /* 忽略光标定位异常 */
    }
  }
}
/** 待核对的事实清单（可编辑），非空时在对话里显示核对卡。 */
const pendingFacts = ref<AnalyzePlanFact[] | null>(null);
const confirmingFacts = ref(false);
const elapsed = ref(0);
const copied = ref(-1);
const expanded = ref<number | null>(0);
const errorMsg = ref('');
const errorHint = ref('');

let cancelled = false;

onBeforeUnmount(() => {
  cancelled = true;
});

const { authed, getAccessToken } = useAuth();

/** AI 免费：登录后直接分析，不限次数。 */
const canAnalyze = true;
const quotaText = 'AI 免费使用，登录后直接分析';

/* ---------- 正式投诉函：直接下载打印 ---------- */
const submittedQuestion = ref('');
const pdfBusy = ref(false);
const pdfError = ref('');
const todayStrLetter = computed(() =>
  new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }),
);

/** 诚实 AI 提示（idea #14）：直接引用本次返回的法条简称与条号，不写假条文。 */
const lawCiteText = computed(() => {
  const laws = result.value?.laws ?? [];
  if (!laws.length) return '本次未匹配到适用法条。';
  const cites = [...new Set(laws.map((l) => `《${l.lawShort}》${l.articleNo}`))];
  return `已引用${cites.join('、')}。`;
});

/* ---------- 投诉函字段：真正用 plan.complaintMaterial.fields 生成 ----------
 * 字段只来自本次诊断返回的真实事实（服务端已把未提取到的写成 [请补充…] 占位符）；
 * 再兜底一次：取不到就用本次提取/用户填写的值，还没有就显示占位符，绝不编
 * 商家名、金额、日期。fields.complaintTarget 是通用说明文字，不是商家名，
 * 商家名只用用户自己填的 merchant。 */
const letterFields = computed(() => {
  const f = result.value?.plan?.complaintMaterial?.fields;
  return {
    merchant: merchant.value.trim() || '[请补充商家名称]',
    amount: f?.amount || result.value?.extracted.amounts[0] || amount.value.trim() || '[请补充购买金额]',
    date: f?.time || result.value?.extracted.dates[0] || happenDate.value || '[请补充发生时间]',
    facts: f?.facts ?? [],
    demands: f?.demands ?? [],
    laws: f?.laws ?? [],
  };
});

/** 生成前逐项核对清单：每项只显示真实值或占位符，缺项标黄提醒补齐。 */
const letterChecklist = computed(() => {
  const f = letterFields.value;
  const want = desiredText.value.trim() || desiredOutcome.value;
  const demandsText =
    f.demands.length && !f.demands[0].startsWith('[请补充')
      ? f.demands.join('；')
      : want || '[请补充你的诉求：退款 / 换货 / 赔偿]';
  const lawsText = f.laws.length
    ? f.laws.join('、')
    : result.value?.laws.length
      ? [...new Set(result.value.laws.map((l) => `《${l.lawShort}》${l.articleNo}`))].join('、')
      : '本次未匹配到适用法条';
  return [
    { label: '商家', value: f.merchant, missing: f.merchant.startsWith('[请补充') },
    { label: '金额', value: f.amount, missing: f.amount.startsWith('[请补充') },
    { label: '时间', value: f.date, missing: f.date.startsWith('[请补充') },
    { label: '诉求', value: demandsText, missing: demandsText.startsWith('[请补充') },
    { label: '法条', value: lawsText, missing: lawsText === '本次未匹配到适用法条' },
    {
      label: '证据',
      value: result.value?.evidenceList.length
        ? `共 ${result.value.evidenceList.length} 项，见下方证据清单`
        : '暂无可参考的证据清单',
      missing: !result.value?.evidenceList.length,
    },
  ];
});

/** 投诉函直接下载打印（免费，不限次数）。 */
async function downloadPdf() {
  pdfError.value = '';
  window.print();
}

onMounted(async () => {
  // 登录回跳恢复：去登录前暂存的聊天/已填内容，回来继续。
  if (restoreChatSession()) return;
  const q = route.query.q;
  if (typeof q === 'string' && q) {
    // ?q= 预填进“一句话说清”输入框（与 5 步向导共用同一个 question，切换模式不丢字）。
    question.value = q;
  }
  // 设计评审便捷入口：/assistant?demo=result 用示例问题走真实接口，不再直接显示写死结果。
  if (route.query.demo === 'result') {
    question.value = demoQuestion;
    mode.value = 'wizard';
    step.value = 5;
    await start();
  }
});

function pickFiles(e: Event) {
  const input = e.target as HTMLInputElement;
  const list = input.files;
  if (!list) return;
  for (const f of Array.from(list).slice(0, 3)) {
    files.value.push({
      name: f.name,
      url: URL.createObjectURL(f),
      size: `${(f.size / 1024 / 1024).toFixed(1)} MB`,
    });
  }
  input.value = '';
}

function pickCategory(key: string) {
  activeCat.value = key;
  userPickedCat.value = true;
}

/** 未登录时点 AI 入口先去登录：进登录页前把已填内容暂存，登录回来可继续。 */
function goLogin() {
  saveChatSession();
  router.push('/login?redirect=/assistant');
}

/** 首次分析：把填表/一句话拼成的完整描述作为首条用户消息发进聊天。 */
async function start() {
  if (!question.value.trim() || traceIsThinking.value) return;
  if (!authed.value) {
    goLogin();
    return;
  }
  /** 提交给接口的是 5 步答案拼成的完整描述；问答原文（story）仍保留在 question 里。 */
  const fullQuestion = composeQuestion();
  submittedQuestion.value = fullQuestion;
  lastSentQuestion.value = fullQuestion;
  pushUserMessage(fullQuestion);
  await runAnalyze(fullQuestion, []);
}

/** 聊天里继续说：新消息 + 此前问答（history）一起发给 /api/analyze。 */
async function sendChatMessage(text: string) {
  const t = text.trim();
  if (!t || traceIsThinking.value) return;
  if (!authed.value) {
    goLogin();
    return;
  }
  const history = buildHistory();
  pushUserMessage(t);
  chatInput.value = '';
  lastSentQuestion.value = t;
  await runAnalyze(t, history);
}

/** 点快捷追问 chip：把这条追问当作回答直接发出去。 */
async function answerFollowUp(followUpQuestion: string) {
  await sendChatMessage(followUpQuestion);
}

/** 分析失败后重试：复用上一条已发出的用户消息，不重复追加气泡。 */
async function retryAnalyze() {
  if (!lastSentQuestion.value) {
    reset();
    return;
  }
  const history = buildHistory().filter(
    (m, i, arr) => !(m.role === 'user' && m.content === lastSentQuestion.value && i === arr.length - 1),
  );
  await runAnalyze(lastSentQuestion.value, history);
}

/** 拍照识别结果：factsText 作为一条用户消息进聊天并自动走正常诊断流程。 */
async function onPhotoAnalyzed(payload: { factsText: string; description: string }) {
  const text = (payload.factsText || '').trim();
  if (!text) {
    // 组件没认出可用信息（或视觉模型未配置）：把降级提示放进聊天，不编诊断。
    pushAssistantMessage(
      (payload.description || '').trim() ||
        '这次没从照片里认出可用信息，请直接用文字描述：哪家店、发生了什么、花了多少钱。',
    );
    phase.value = 'chat';
    return;
  }
  if (!authed.value) {
    goLogin();
    return;
  }
  showPhoto.value = false;
  const history = buildHistory();
  const msg = `【照片识别】${text}`;
  pushUserMessage(msg);
  lastSentQuestion.value = msg;
  await runAnalyze(msg, history);
}

/**
 * 调一次分析：agentMode 开时走 /api/agent（第 8 项 agent 循环，返回 trace），
 * 关时走 /api/analyze。请求头带 X-Access-Token（创空间 iframe 内 Authorization 会被平台剥离，见 buildAuthHeaders）。
 * AI 免费（登录后直接用，不限次数）；401 跳登录；
 * needsMoreInfo 时追问进聊天（agent 模式追问在 questions 字段里），完整诊断直接在对话里展示。
 * Batch F · Item 8：agent 模式先试 SSE（Accept: text/event-stream）——
 * step 事件实时推进思考过程、text-delta 流式追加摘要；done 带完整 JSON，
 * 与单次 JSON 走同一条 renderResult。流中途出错、或响应不是 SSE 时，
 * 回落单次 JSON（Accept: application/json 重新请求 /api/agent）。
 * /api/analyze 没有 agent 循环，始终单次 JSON。
 */
async function runAnalyze(
  questionText: string,
  history: { role: 'user' | 'assistant'; content: string }[],
  extra?: { confirmedFacts?: AnalyzePlanFact[] },
) {
  cancelled = false;
  errorMsg.value = '';
  errorHint.value = '';
  retrievalStats.value = null;
  // DeepSeek / ChatGPT 式：留在对话里，不跳分析页；输入框一直在下方。
  phase.value = 'chat';
  showResultDetail.value = false;
  pendingFacts.value = null;
  trace.begin();
  void scrollChatToBottom();
  const startedAt = performance.now();

  const requestBody = {
    question: questionText,
    categoryKey: userPickedCat.value ? activeCat.value : undefined,
    history: history.length ? history : undefined,
    // Item 7：智能体模式 + 开关开启时，出诊断前先核对事实；
    // confirmedFacts 是用户确认/改过的事实清单，带回后继续循环。
    confirmFacts: agentMode.value && factConfirmEnabled.value && !extra?.confirmedFacts ? true : undefined,
    confirmedFacts: extra?.confirmedFacts,
  };
  // 401/403 时已跳登录页：后续步骤直接返回，不再渲染或回落请求。
  let redirected = false;
  /** 登录已失效（401）或凭证被平台拦截（403）：暂存聊天，去登录页。 */
  function handleAuthRedirect(res: Response): boolean {
    if (res.status !== 401 && res.status !== 403) return false;
    saveChatSession();
    router.push('/login?redirect=/assistant');
    redirected = true;
    return true;
  }

  /** 收到完整 JSON 后的渲染（SSE 的 done 与单次 JSON 共用同一条路）。 */
  function renderResult(data: AnalyzeResponse) {
    if (cancelled) return;
    result.value = data;
    retrievalStats.value = data.retrieval;
    trace.advance('checking');
    trace.advance('writing');

    elapsed.value = Math.round((performance.now() - startedAt) / 100) / 10;
    // 思考过程钩子：写入服务端返回的真实轨迹与待办清单，对话内展示用。
    trace.applyResult(data.trace, data.agentPlan);
    if (data.needsFactConfirm) {
      // Item 7：事实核对卡进聊天，等用户确认/改完再继续。
      pendingFacts.value = (data.factsToConfirm || []).map((f) => ({ ...f }));
      pushAssistantMessage(data.summary, []);
      phase.value = 'chat';
    } else if (data.needsMoreInfo) {
      // 信息太薄不下结论：3 条追问进聊天，等用户补事实再继续。
      // agent 模式的追问在 questions 字段里，与 infoGaps 同形。
      pushAssistantMessage(data.summary, data.infoGaps ?? data.questions ?? []);
      phase.value = 'chat';
    } else {
      // 完整诊断：答案直接进对话气泡，完整报告在对话里展开，不跳结果页。
      // Batch C · Item 4：服务端并行生成的追问（LLM 或确定性回落）挂在气泡下，
      // 点 chip 仍是预填输入框（prefillFollowUp），不自动发送。
      pushAssistantMessage(`${data.headline}\n${data.summary}`, data.followUps ?? [], '还可以继续问，点一下填到输入框，改改再发：');
      showResultDetail.value = true;
    }
  }

  /** 单次 JSON 请求：/api/analyze 一直走这条；/api/agent 的 SSE 回落也走这条。 */
  async function fetchJsonAnalysis(url: string, token: string): Promise<AnalyzeResponse | null> {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...buildAuthHeaders(token),
      },
      body: JSON.stringify(requestBody),
    });
    if (cancelled) return null;
    if (handleAuthRedirect(res)) return null;
    if (!res.ok) {
      const errData = await res.json().catch(() => null);
      throw new Error((errData && (errData.message || errData.error)) || `分析接口返回 ${res.status}`);
    }
    return (await res.json()) as AnalyzeResponse;
  }

  type SseOutcome = { kind: 'done'; data: AnalyzeResponse } | { kind: 'fallback' };

  /** SSE 请求（仅 /api/agent）：读 ReadableStream + TextDecoder + 行缓冲
   * 解析事件。step → appendLiveStep 实时推进思考过程；text-delta →
   * 首个 delta 时建一条流式气泡并逐段追加（done 到达后丢弃它，改按
   * 完整 JSON 渲染，渲染结果与单次 JSON 完全一致）；paused 不单独
   * 处理，追问/核对内容在随后的 done 里；done → 返回完整 JSON。
   * 流中途出错、流结束没收到 done、或响应不是 SSE 时返回 fallback，
   * 调用方回落单次 JSON 重新请求（不把半截流式文本当答案）。 */
  async function streamSseAnalysis(token: string): Promise<SseOutcome> {
    let streamingMsgId: number | null = null;
    const removeStreamingMessage = () => {
      if (streamingMsgId === null) return;
      const idx = messages.value.findIndex((m) => m.id === streamingMsgId);
      if (idx !== -1) messages.value.splice(idx, 1);
      streamingMsgId = null;
    };
    try {
      const res = await fetch('/api/agent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          ...buildAuthHeaders(token),
        },
        body: JSON.stringify(requestBody),
      });
      if (cancelled) return { kind: 'fallback' };
      if (handleAuthRedirect(res)) return { kind: 'fallback' };
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error((errData && (errData.message || errData.error)) || `分析接口返回 ${res.status}`);
      }
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('text/event-stream') || !res.body) return { kind: 'fallback' };
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const handleEvent = (type: string, raw: string): SseOutcome | null => {
        let payload: Record<string, unknown> | null = null;
        try {
          payload = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
        } catch {
          return null;
        }
        if (type === 'step') {
          if (payload && typeof payload.label === 'string') {
            trace.appendLiveStep({ label: payload.label, tool: typeof payload.tool === 'string' ? payload.tool : undefined });
          }
          return null;
        }
        if (type === 'text-delta') {
          const delta = typeof payload?.delta === 'string' ? payload.delta : '';
          if (!delta) return null;
          if (streamingMsgId === null) {
            streamingMsgId = msgSeq++;
            messages.value.push({ id: streamingMsgId, role: 'assistant', text: '' });
            void scrollChatToBottom();
          }
          const msg = messages.value.find((m) => m.id === streamingMsgId);
          if (msg) msg.text += delta;
          return null;
        }
        if (type === 'paused') return null;
        if (type === 'done') {
          removeStreamingMessage();
          return { kind: 'done', data: payload as unknown as AnalyzeResponse };
        }
        return null;
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let sep: number;
        while ((sep = buffer.indexOf('\n\n')) !== -1) {
          const chunk = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          let type = 'message';
          const dataLines: string[] = [];
          for (const line of chunk.split('\n')) {
            if (line.startsWith('event:')) type = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
            // ':' 开头的 keep-alive 注释直接忽略。
          }
          const outcome = handleEvent(type, dataLines.join('\n'));
          if (outcome) {
            void reader.cancel().catch(() => undefined);
            return outcome;
          }
          if (cancelled) return { kind: 'fallback' };
        }
      }
      removeStreamingMessage();
      return { kind: 'fallback' };
    } catch (e) {
      removeStreamingMessage();
      // 服务端在发流之前就拒绝（400/401 等）要当错误报出来，不回落重发。
      if (e instanceof Error && e.message.startsWith('分析接口返回')) throw e;
      return { kind: 'fallback' };
    }
  }

  try {
    trace.advance('searching');
    const token = await getAccessToken();
    if (!agentMode.value) {
      const data = await fetchJsonAnalysis('/api/analyze', token);
      if (cancelled || redirected || !data) return;
      renderResult(data);
      return;
    }
    const outcome = await streamSseAnalysis(token);
    if (cancelled || redirected) return;
    if (outcome.kind === 'done') {
      renderResult(outcome.data);
      return;
    }
    const data = await fetchJsonAnalysis('/api/agent', token);
    if (cancelled || redirected || !data) return;
    renderResult(data);
  } catch (e) {
    if (cancelled) return;
    trace.fail();
    errorMsg.value = e instanceof Error ? e.message : '分析失败';
    errorHint.value = '请检查网络后重试；也可以补充购买渠道、金额、时间以及商家原话后重新分析。若多次失败，请稍后再试。';
    phase.value = 'error';
  }
}

/** Item 7：用户确认事实后，带着核对版事实清单继续循环（不再重复核对）。 */
async function confirmFactsAndContinue() {
  if (!pendingFacts.value || confirmingFacts.value) return;
  confirmingFacts.value = true;
  const facts = pendingFacts.value.map((f) => ({ ...f }));
  pendingFacts.value = null;
  pushUserMessage('事实核对完了，继续吧。');
  try {
    await runAnalyze(lastSentQuestion.value, buildHistory(), { confirmedFacts: facts });
  } finally {
    confirmingFacts.value = false;
  }
}

/** 去登录前暂存聊天与已填内容（30 分钟内有效，恢复后即清除）。 */
const CHAT_SESSION_KEY = 'xy_chat_session';
function saveChatSession() {
  try {
    sessionStorage.setItem(
      CHAT_SESSION_KEY,
      JSON.stringify({
        savedAt: Date.now(),
        messages: messages.value,
        question: question.value,
        merchant: merchant.value,
        disputeType: disputeType.value,
        amount: amount.value,
        happenDate: happenDate.value,
        orderNo: orderNo.value,
        desiredOutcome: desiredOutcome.value,
        desiredText: desiredText.value,
        categoryKey: userPickedCat.value ? activeCat.value : null,
        lastSentQuestion: lastSentQuestion.value,
      }),
    );
  } catch {
    /* 隐私模式下不暂存，登录回来需重新描述 */
  }
}
function restoreChatSession(): boolean {
  try {
    const raw = sessionStorage.getItem(CHAT_SESSION_KEY);
    if (!raw) return false;
    sessionStorage.removeItem(CHAT_SESSION_KEY);
    const data = JSON.parse(raw);
    if (!data || Date.now() - (data.savedAt || 0) > 30 * 60 * 1000) return false;
    question.value = data.question || '';
    merchant.value = data.merchant || '';
    disputeType.value = data.disputeType || '';
    amount.value = data.amount || '';
    happenDate.value = data.happenDate || '';
    orderNo.value = data.orderNo || '';
    desiredOutcome.value = data.desiredOutcome || '';
    desiredText.value = data.desiredText || '';
    lastSentQuestion.value = data.lastSentQuestion || '';
    if (data.categoryKey) {
      activeCat.value = data.categoryKey;
      userPickedCat.value = true;
    }
    if (Array.isArray(data.messages) && data.messages.length) {
      messages.value = data.messages as ChatMessage[];
      phase.value = 'chat';
      void scrollChatToBottom();
    }
    return Boolean(question.value || messages.value.length);
  } catch {
    return false;
  }
}

function reset() {
  cancelled = true;
  phase.value = 'input';
  step.value = 1;
  copied.value = -1;
  expanded.value = 0;
  result.value = null;
  showResultDetail.value = false;
  retrievalStats.value = null;
  trace.reset();
  pdfError.value = '';
  messages.value = [];
  chatInput.value = '';
  showPhoto.value = false;
  lastSentQuestion.value = '';
}

function useDemo() {
  question.value = demoQuestion;
}

async function copy(text: string, i: number) {
  try {
    await navigator.clipboard.writeText(text);
    copied.value = i;
    setTimeout(() => (copied.value = -1), 1800);
  } catch {
    copied.value = -1;
  }
}

const modules = [
  { icon: ScanSearch, label: '问题分析', desc: '判断争议焦点与诉求是否成立' },
  { icon: Layers, label: '相似案例', desc: '找出处理结果最接近的经历' },
  { icon: FileText, label: '关键差异', desc: '说明你的情况与案例哪里不同' },
  { icon: ListChecks, label: '解决方案', desc: '按顺序给出可执行的步骤' },
  { icon: Landmark, label: '投诉渠道', desc: '对应主管部门与处理时效' },
  { icon: MessageSquareQuote, label: '协商话术', desc: '可以直接照着说的表达' },
];
</script>

<template>
  <!-- 全屏智能体：根节点占满主区高度（App.vue 在 / 路由给 main 定了 100dvh），
    三个阶段都是纵向 flex 布局，窗口本身不滚动；输入态内容在内部滚动，
    对话态消息区内部滚动、输入框钉在底部导航上方。 -->
  <div class="flex h-full flex-col">
    <!-- 顶部标题 -->
    <div v-if="phase === 'input'" class="min-h-0 flex-1 overflow-y-auto">
    <section class="border-b border-line bg-white">
      <div class="page-wrap pb-9 pt-11 text-center sm:pt-14">
        <p class="eyebrow mb-3 flex items-center justify-center gap-2"><AiMark :size="20" :radius="6" /> AI 智能体</p>
        <h1 class="text-[28px] tracking-[-0.03em] sm:text-[34px]">告诉我们，你遇到了什么问题。</h1>
        <p class="mx-auto mt-2.5 max-w-[560px] text-[14px] leading-[1.7] text-ink-muted">
          把经过写清楚就够了。助手会比对社区案例，整理出可执行的应对路径。
        </p>
        <div class="mt-4 flex items-center justify-center gap-2">
          <DemoBadge label="资料库检索" />
          <span class="text-[11.5px] text-ink-faint">未接入大模型时为资料库检索结果</span>
        </div>
      </div>
    </section>

    <!-- 输入：一句话说清（第四轮新增，R2，默认）或 5 步引导式填写（第三轮新增） -->
    <section class="page-wrap py-9">
      <div class="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_320px]">
        <div>
          <!-- 两种填写方式切换 -->
          <div class="mb-4 flex flex-wrap items-center gap-2">
            <div class="inline-flex items-center gap-1 rounded-full border border-line bg-white p-1">
              <button
                class="min-h-[40px] rounded-full px-4 py-2 text-[12.5px] transition-all duration-300"
                :class="mode === 'quick' ? 'bg-brand text-white shadow-sm' : 'text-ink-muted hover:text-ink'"
                @click="mode = 'quick'"
              >
                一句话说清
              </button>
              <button
                class="min-h-[40px] rounded-full px-4 py-2 text-[12.5px] transition-all duration-300"
                :class="mode === 'wizard' ? 'bg-brand text-white shadow-sm' : 'text-ink-muted hover:text-ink'"
                @click="mode = 'wizard'"
              >
                慢慢填（5步）
              </button>
            </div>
            <span class="text-[11.5px] text-ink-faint">
              {{ mode === 'quick' ? '像给朋友发微信一样，一句话说清就行' : '一步一步填，不会漏信息' }}
            </span>
          </div>

          <!-- 一句话说清 -->
          <div v-if="mode === 'quick'" v-reveal class="card overflow-hidden">
            <div class="px-6 py-5">
              <div class="flex items-center justify-between">
                <h2 class="text-[15px] font-semibold">一句话说清发生了什么</h2>
                <button class="inline-flex min-h-[44px] items-center px-2 text-[12.5px] text-brand hover:underline underline-offset-4" @click="useDemo">
                  填入示例
                </button>
              </div>
              <p class="mt-1.5 text-[12.5px] leading-relaxed text-ink-muted">
                像给朋友发微信一样：哪家店、发生了什么、你想要什么结果。写完直接分析，助手只追问会改变建议的问题。
              </p>
              <div class="relative mt-4">
                <textarea
                  ref="quickInput"
                  v-model="question"
                  rows="5"
                  maxlength="800"
                  class="w-full resize-none rounded-[10px] border border-line bg-white p-4 text-[16px] leading-[1.8] text-ink outline-none transition-all placeholder:text-ink-faint focus:border-brand-300 focus:shadow-[0_0_0_4px_rgba(37,99,235,0.08)] sm:text-[15px]"
                  placeholder="比如：上个月在健身房充了 3000 块，还没开卡店就关门了，我想全额退款。"
                  aria-label="一句话说清发生了什么"
                />
              </div>
              <div class="mt-2 flex items-center justify-between">
                <p class="min-w-0 text-[11.5px] text-ink-faint">写清时间、金额、对方说过什么，会更容易匹配到相似案例。</p>
                <span class="shrink-0 whitespace-nowrap pl-3 text-[11.5px] tabular text-ink-faint">{{ question.length }} / 800</span>
              </div>
              <div v-if="quickFound.length" class="mt-4 rounded-[10px] border border-line bg-canvas/40 p-4">
                <p class="text-[12px] font-medium text-ink">已从你这句话里识别到</p>
                <p class="mt-2 flex flex-wrap gap-1.5">
                  <span v-for="f in quickFound" :key="f" class="rounded-md bg-white px-2 py-1 text-[11.5px] text-ink-muted ring-1 ring-line">{{ f }}</span>
                </p>
                <p class="mt-2 text-[11px] leading-relaxed text-ink-faint">没识别到的会留空，不会编造；不对可以在“慢慢填”里核对修改。</p>
              </div>
              <!-- 拍照即查：照片里的商家/金额/日期认出来后，直接作为一条消息发进聊天诊断 -->
              <div id="photo-lookup-block" class="mt-4">
                <button
                  class="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border px-3.5 text-[12.5px] transition-colors"
                  :class="showPhoto ? 'border-brand-200 bg-brand-50 text-brand-700' : 'border-line text-ink-muted hover:border-brand-200 hover:text-brand'"
                  @click="showPhoto = !showPhoto"
                >
                  <Camera :size="15" /> {{ showPhoto ? '收起拍照即查' : '拍照即查：拍商品、单据或合同' }}
                </button>
                <div v-if="showPhoto" class="mt-3">
                  <PhotoLookup @analyzed="onPhotoAnalyzed" />
                </div>
              </div>
              <!-- 智能体模式：第 8 项 agent 循环 -->
              <div class="mt-4">
                <button
                  class="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border px-3.5 text-[12.5px] transition-colors"
                  :class="agentMode ? 'border-brand-200 bg-brand-50 text-brand-700' : 'border-line text-ink-muted hover:border-brand-200 hover:text-brand'"
                  @click="agentMode = !agentMode"
                >
                  <Brain :size="15" /> {{ agentMode ? '智能体模式已开启' : '智能体模式：让 AI 一步步查完再出方案' }}
                </button>
                <p v-if="agentMode" class="mt-2 text-[11px] leading-relaxed text-ink-faint">开启后 AI 会自主决定查官方案例、法条、社区帖子，缺信息就追问你，推理过程会在对话里展示。</p>
                <!-- Item 7：事实核对开关（仅智能体模式可见） -->
                <button
                  v-if="agentMode"
                  class="mt-2 inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] border px-3.5 text-[12.5px] transition-colors"
                  :class="factConfirmEnabled ? 'border-brand-200 bg-brand-50 text-brand-700' : 'border-line text-ink-muted hover:border-brand-200 hover:text-brand'"
                  @click="factConfirmEnabled = !factConfirmEnabled"
                >
                  <ListChecks :size="15" /> {{ factConfirmEnabled ? '出诊断前先核对事实：已开启' : '出诊断前先核对事实' }}
                </button>
                <p v-if="agentMode && factConfirmEnabled" class="mt-2 text-[11px] leading-relaxed text-ink-faint">开启后，AI 查完案例和法条会先把金额、时间、商家说法列出来请你核对，确认无误再出诊断。</p>
              </div>
              <button class="btn-primary mt-5 w-full !min-h-[52px] !text-[15px]" :disabled="!question.trim() || !canAnalyze" @click="startQuick">
                开始分析 <ArrowRight :size="16" />
              </button>
              <div class="mt-4 flex flex-wrap items-center justify-between gap-3">
                <p class="text-[12px] text-ink-muted">{{ quotaText }}</p>
                <button class="text-[12px] text-brand hover:underline underline-offset-4" @click="mode = 'wizard'">去慢慢填（5步）→</button>
              </div>
              <p class="mt-2 text-[11px] leading-relaxed text-ink-faint">AI 生成内容仅供参考，不构成法律建议。</p>
            </div>
          </div>

          <!-- 5 步引导式填写 -->
          <div v-else v-reveal class="card overflow-hidden">
          <!-- 进度 -->
          <div class="border-b border-line px-6 pb-5 pt-5">
            <ol class="flex items-start gap-1">
              <li v-for="(label, i) in wizardSteps" :key="label" class="flex min-w-0 flex-1 flex-col items-center gap-1.5">
                <span
                  class="grid h-7 w-7 shrink-0 place-items-center rounded-full border text-[12px] font-medium transition-colors"
                  :class="
                    i + 1 < step
                      ? 'border-brand bg-brand text-white'
                      : i + 1 === step
                        ? 'border-brand bg-white text-brand-700'
                        : 'border-line bg-white text-ink-faint'
                  "
                >
                  <Check v-if="i + 1 < step" :size="13" />
                  <template v-else>{{ i + 1 }}</template>
                </span>
                <span
                  class="w-full text-center text-[11px] leading-tight"
                  :class="i + 1 === step ? 'font-medium text-ink' : 'text-ink-faint'"
                >
                  {{ label }}
                </span>
              </li>
            </ol>
            <div class="mt-4 h-[3px] w-full overflow-hidden rounded-full bg-canvas">
              <div
                class="h-full rounded-full bg-brand transition-[width] duration-500 ease-out-quart"
                :style="{ width: `${step * 20}%` }"
              />
            </div>
          </div>

          <!-- 第 1 步：商家 -->
          <div v-if="step === 1" class="px-6 py-5">
            <h2 class="text-[15px] font-semibold">涉及哪家商家？</h2>
            <p class="mt-1.5 text-[12.5px] leading-relaxed text-ink-muted">
              写商家名字就行，不知道全名也可以只填类型，这一步可以跳过。
            </p>
            <input
              v-model="merchant"
              type="text"
              maxlength="60"
              class="field mt-4"
              placeholder="例如：某网购平台、某健身房……"
              aria-label="涉及的商家"
            />
            <p class="mt-5 text-[12.5px] font-medium text-ink">案例库里常见的商家类型</p>
            <div class="mt-2.5 flex flex-wrap gap-2">
              <button
                v-for="m in merchantSuggestions"
                :key="m"
                class="chip"
                :class="merchant === m ? 'chip-active' : ''"
                @click="merchant = merchant === m ? '' : m"
              >
                {{ m }}
              </button>
            </div>
            <p class="mt-3 text-[11.5px] leading-relaxed text-ink-faint">
              商家类型来自资料库 200 个真实案例的标题；点一下填入，也可以直接输入其他商家名。
            </p>
          </div>

          <!-- 第 2 步：经过 -->
          <div v-if="step === 2" class="px-6 py-5">
            <div class="flex items-center justify-between">
              <h2 class="text-[15px] font-semibold">发生了什么？</h2>
              <button class="inline-flex min-h-[44px] items-center px-2 text-[12.5px] text-brand hover:underline underline-offset-4" @click="useDemo">
                填入示例
              </button>
            </div>
            <p class="mt-4 text-[12.5px] font-medium text-ink">问题类型</p>
            <div class="mt-2.5 flex flex-wrap gap-2">
              <button
                v-for="t in disputeTypes"
                :key="t"
                class="chip"
                :class="disputeType === t ? 'chip-active' : ''"
                @click="disputeType = disputeType === t ? '' : t"
              >
                {{ t }}
              </button>
            </div>
            <textarea
              v-model="question"
              rows="7"
              maxlength="800"
              class="mt-4 w-full resize-none rounded-[10px] border border-line bg-white p-4 text-[16px] leading-[1.8] text-ink outline-none transition-all placeholder:text-ink-faint focus:border-brand-300 focus:shadow-[0_0_0_4px_rgba(37,99,235,0.08)] sm:text-[15px]"
              placeholder="例如：今年 7 月买的笔记本，10 月屏幕出现竖线，售后说是人为损坏不给保修，换屏要 4200 元。我该怎么处理？"
            />
            <div class="mt-2 flex items-center justify-between">
              <p class="min-w-0 text-[11.5px] text-ink-faint">写清时间、金额、对方说过什么，会更容易匹配到相似案例。</p>
              <span class="shrink-0 whitespace-nowrap pl-3 text-[11.5px] tabular text-ink-faint">{{ question.length }} / 800</span>
            </div>

            <div class="mt-6">
              <p class="text-[12.5px] font-medium text-ink">消费类别</p>
              <div class="mt-2.5 flex flex-wrap gap-2">
                <button
                  v-for="c in categories"
                  :key="c.key"
                  class="chip"
                  :class="activeCat === c.key ? 'chip-active' : ''"
                  @click="pickCategory(c.key)"
                >
                  {{ c.label }}
                </button>
              </div>
            </div>
          </div>

          <!-- 第 3 步：金额 / 时间 / 订单号 -->
          <div v-if="step === 3" class="px-6 py-5">
            <h2 class="text-[15px] font-semibold">金额、时间、订单号</h2>
            <p class="mt-1.5 text-[12.5px] leading-relaxed text-ink-muted">
              知道多少填多少，都能跳过；填了会帮助匹配更像的案例。
            </p>
            <div class="mt-4 space-y-4">
              <div>
                <label for="wz-amount" class="text-[12.5px] font-medium text-ink">涉及金额</label>
                <input
                  id="wz-amount"
                  v-model="amount"
                  type="text"
                  inputmode="decimal"
                  maxlength="30"
                  class="field mt-1.5"
                  placeholder="例如：4200 元"
                />
              </div>
              <div>
                <label for="wz-date" class="text-[12.5px] font-medium text-ink">发生时间</label>
                <input id="wz-date" v-model="happenDate" type="date" class="field mt-1.5" />
              </div>
              <div>
                <label for="wz-order" class="text-[12.5px] font-medium text-ink">订单号<span class="ml-1 font-normal text-ink-faint">可选</span></label>
                <input
                  id="wz-order"
                  v-model="orderNo"
                  type="text"
                  maxlength="40"
                  class="field mt-1.5"
                  placeholder="不知道可以不填"
                />
              </div>
            </div>
          </div>

          <!-- 第 4 步：证据 -->
          <div v-if="step === 4" class="px-6 py-5">
            <div class="flex items-center justify-between">
              <h2 class="text-[15px] font-semibold">上传证据</h2>
              <span class="text-[11.5px] text-ink-faint">最多 3 张 · 可跳过</span>
            </div>
            <p class="mt-1.5 text-[12.5px] leading-relaxed text-ink-muted">
              聊天截图、订单截图、检测单都可以。图片只在本次分析里使用，不会公开发布。
            </p>
            <!-- 隐私承诺 + 一键删除（第四轮新增，R11） -->
            <div class="mt-4 flex items-start gap-2.5 rounded-[10px] border border-brand-100 bg-brand-50/50 p-3.5">
              <ShieldCheck :size="15" class="mt-0.5 shrink-0 text-brand-700" />
              <div class="min-w-0 flex-1">
                <p class="text-[12px] leading-relaxed text-ink">不上传身份证/银行卡号 · 证据只保存在你的设备 · 一键删除全部记录</p>
                <p class="mt-1 text-[11.5px] leading-relaxed text-ink-muted">上传前请先遮住身份证号、银行卡号、完整手机号等敏感信息；只传与纠纷有关的截图。</p>
              </div>
            </div>
            <button
              v-if="!deleteDone"
              class="mt-3 inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border px-3.5 text-[12.5px] transition-colors"
              :class="deleteStep === 1 ? 'border-red-200 bg-red-50 text-red-700' : 'border-line text-ink-muted hover:border-red-200 hover:text-red-700'"
              @click="deleteLocalData"
            >
              <Trash2 :size="14" />
              {{ deleteStep === 1 ? '确认删除本设备上的本地记录？' : '删除我的数据' }}
            </button>
            <p v-if="deleteStep === 1" class="mt-2 text-[11.5px] leading-relaxed text-red-700/80">
              删除后，本设备将无法再关联此前的付费订单记录（服务端订单本身不受影响）。再点一下确认删除。
            </p>
            <p v-if="deleteDone" class="mt-3 flex items-start gap-1.5 rounded-md bg-emerald-50 px-3 py-2 text-[11.5px] leading-relaxed text-emerald-800">
              <Check :size="13" class="mt-0.5 shrink-0" /> 已删除本设备上的本地记录（登录信息、分析次数、暂存报告、已上传的图片预览）。服务端订单记录不受影响。
            </p>
            <label
              class="mt-4 flex cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-dashed border-line bg-canvas/40 py-6 text-[12.5px] text-ink-muted transition-colors hover:border-brand-300 hover:bg-brand-50/40 hover:text-brand-700"
            >
              <ImagePlus :size="17" />
              添加聊天截图、订单或检测单
              <input type="file" accept="image/*" multiple class="hidden" @change="pickFiles" />
            </label>
            <div v-if="files.length" class="mt-3 flex flex-wrap gap-2.5">
              <div v-for="(f, i) in files" :key="i" class="group relative overflow-hidden rounded-[9px] border border-line">
                <img :src="f.url" :alt="f.name" class="h-[68px] w-[92px] object-cover" />
                <button
                  class="absolute right-1 top-1 grid h-8 w-8 place-items-center rounded-full bg-ink/70 text-white"
                  :aria-label="`删除 ${f.name}`"
                  @click="files.splice(i, 1)"
                >
                  <X :size="12" />
                </button>
              </div>
            </div>
          </div>

          <!-- 第 5 步：想要什么结果 -->
          <div v-if="step === 5" class="px-6 py-5">
            <h2 class="text-[15px] font-semibold">你想要什么结果？</h2>
            <p class="mt-1.5 text-[12.5px] leading-relaxed text-ink-muted">
              一句话说清就行，助手会把它写进投诉函的诉求里。
            </p>
            <div class="mt-4 flex flex-wrap gap-2">
              <button
                v-for="o in desiredOutcomes"
                :key="o"
                class="chip"
                :class="desiredOutcome === o ? 'chip-active' : ''"
                @click="desiredOutcome = desiredOutcome === o ? '' : o"
              >
                {{ o }}
              </button>
            </div>
            <input
              v-model="desiredText"
              type="text"
              maxlength="60"
              class="field mt-3"
              placeholder="例如：全额退款 4200 元并道歉"
              aria-label="一句话说明想要的结果"
            />

            <div class="mt-6 rounded-[10px] border border-line bg-canvas/40 p-4">
              <p class="text-[12px] font-medium text-ink">核对一下，确认无误就可以提交了</p>
              <dl class="mt-3 space-y-1.5 text-[12.5px] leading-relaxed">
                <div v-if="merchant.trim()" class="flex gap-2">
                  <dt class="shrink-0 text-ink-faint">商家</dt>
                  <dd class="min-w-0 text-ink">{{ merchant.trim() }}</dd>
                </div>
                <div v-if="disputeType" class="flex gap-2">
                  <dt class="shrink-0 text-ink-faint">问题类型</dt>
                  <dd class="text-ink">{{ disputeType }}</dd>
                </div>
                <div class="flex gap-2">
                  <dt class="shrink-0 text-ink-faint">经过</dt>
                  <dd class="min-w-0 text-ink line-clamp-2">{{ question.trim() }}</dd>
                </div>
                <div v-if="amount.trim()" class="flex gap-2">
                  <dt class="shrink-0 text-ink-faint">金额</dt>
                  <dd class="text-ink">{{ amount.trim() }}</dd>
                </div>
                <div v-if="happenDate" class="flex gap-2">
                  <dt class="shrink-0 text-ink-faint">时间</dt>
                  <dd class="text-ink">{{ happenDate }}</dd>
                </div>
                <div v-if="orderNo.trim()" class="flex gap-2">
                  <dt class="shrink-0 text-ink-faint">订单号</dt>
                  <dd class="min-w-0 break-all text-ink">{{ orderNo.trim() }}</dd>
                </div>
                <div v-if="files.length" class="flex gap-2">
                  <dt class="shrink-0 text-ink-faint">证据</dt>
                  <dd class="text-ink">已上传 {{ files.length }} 张</dd>
                </div>
                <div v-if="desiredText.trim() || desiredOutcome" class="flex gap-2">
                  <dt class="shrink-0 text-ink-faint">想要的结果</dt>
                  <dd class="min-w-0 text-ink">{{ desiredText.trim() || desiredOutcome }}</dd>
                </div>
              </dl>
            </div>
          </div>

          <!-- 底部导航 -->
          <div class="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-canvas/40 px-6 py-4">
            <div class="min-w-0">
              <p class="text-[12px] text-ink-muted">{{ quotaText }}</p>
              <p class="mt-1 text-[11px] leading-relaxed text-ink-faint">
                AI 生成内容仅供参考，不构成法律建议。
              </p>
            </div>
            <div class="flex shrink-0 gap-2">
              <button v-if="step > 1" class="btn-secondary" @click="prevStep">上一步</button>
              <button
                v-if="step < 5"
                class="btn-primary"
                :disabled="!canNext"
                :title="step === 2 && !question.trim() ? '先把经过写清楚，才能继续' : ''"
                @click="nextStep"
              >
                下一步 <ArrowRight :size="16" />
              </button>
              <button
                v-else
                class="btn-primary"
                :disabled="!question.trim() || !canAnalyze"
                @click="start"
              >
                开始分析 <ArrowRight :size="16" />
              </button>
            </div>
          </div>
        </div>
        </div>

        <aside class="space-y-4">
          <div v-reveal="80" class="card p-5">
            <h3 class="text-[13.5px] font-semibold">分析会给你什么</h3>
            <ul class="mt-4 space-y-4">
              <li v-for="m in modules" :key="m.label" class="flex gap-3">
                <span class="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-[8px] bg-brand-50 text-brand-700">
                  <component :is="m.icon" :size="14" />
                </span>
                <div>
                  <p class="text-[12.5px] font-medium text-ink">{{ m.label }}</p>
                  <p class="mt-0.5 text-[11.5px] leading-relaxed text-ink-faint">{{ m.desc }}</p>
                </div>
              </li>
            </ul>
          </div>

          <div v-reveal="140" class="rounded-[14px] border border-line bg-white p-5">
            <p class="text-[12px] font-medium text-ink">先看看真实案例</p>
            <RouterLink to="/cases" class="mt-3 block text-[12.5px] leading-relaxed text-ink-muted hover:text-brand">
              浏览资料库里的 200 个真实案例
            </RouterLink>
            <p class="mt-1.5 text-[11px] text-ink-faint">案例与法条均来自项目内真实资料库</p>
          </div>
        </aside>
      </div>

      <!-- 内置技能：点卡片直接进对应流程（技能定义见 src/data/agentSkills.ts） -->
      <div class="mt-8">
        <div class="flex flex-wrap items-baseline justify-between gap-3">
          <h2 class="text-[15px] font-semibold">智能体技能</h2>
          <p class="text-[11.5px] text-ink-faint">点一下直接开始，【】里的内容按你的情况改</p>
        </div>
        <div class="mt-3 grid grid-cols-2 gap-2.5 lg:grid-cols-3">
          <button
            v-for="skill in AGENT_SKILLS"
            :key="skill.id"
            type="button"
            class="group flex items-start gap-2.5 rounded-[14px] border border-line bg-white p-3.5 text-left transition-all hover:border-brand-200 active:scale-[0.98]"
            @click="applySkill(skill)"
          >
            <span
              class="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] bg-canvas text-brand-700 transition-colors group-hover:bg-brand-50"
            >
              <component :is="SKILL_ICONS[skill.icon]" :size="15" />
            </span>
            <span class="min-w-0">
              <span class="block text-[13px] font-semibold text-ink">{{ skill.title }}</span>
              <span class="mt-0.5 block text-[11.5px] leading-relaxed text-ink-muted">{{ skill.desc }}</span>
            </span>
          </button>
        </div>
      </div>
    </section>
    </div>

    <!-- 多轮聊天：首条消息发出后，追问与回答都在这里来回；完整诊断直接在对话里展示 -->
    <section v-else-if="phase === 'chat'" class="page-wrap flex min-h-0 flex-1 flex-col">
      <div class="mx-auto flex min-h-0 w-full max-w-[768px] flex-1 flex-col">
        <div class="flex shrink-0 flex-wrap items-center justify-between gap-3 px-1 pt-6 sm:pt-8">
          <div>
            <h1 class="text-[17px] font-semibold tracking-[-0.02em]">AI 维权助手</h1>
            <p class="mt-0.5 text-[12px] text-ink-faint">{{ quotaText }}</p>
          </div>
          <button class="btn-quiet !min-h-[40px] !text-[12.5px]" @click="reset">
            <RotateCcw :size="14" /> 重新开始
          </button>
        </div>

        <div ref="chatScroll" class="chat-scroll mt-6 min-h-0 flex-1 space-y-6 overflow-y-auto px-1 sm:px-2">
          <p v-if="!messages.length" class="py-8 text-center text-[12.5px] leading-relaxed text-ink-faint">
            在这里接着说就行：补充事实、纠正说法（比如“不对，金额是 5000”），助手都会带着前面的对话重新分析。
          </p>
          <template v-for="m in messages" :key="m.id">
            <!-- 用户消息：右对齐浅蓝气泡，紧凑 -->
            <div v-if="m.role === 'user'" class="flex justify-end">
              <div class="max-w-[82%] rounded-[18px] rounded-br-[6px] bg-brand-100 px-3.5 py-2.5 text-[14.5px] leading-[1.75] text-ink">
                <p class="whitespace-pre-wrap break-words">{{ m.text }}</p>
              </div>
            </div>
            <!-- AI 消息：无气泡，左侧 Ai 标记 + 正文直接落在页面底色上 -->
            <div v-else class="flex gap-3" :data-msg-id="m.id">
              <AiMark :size="30" :radius="9" class="mt-0.5 shrink-0" />
              <div class="min-w-0 flex-1">
                <p class="whitespace-pre-wrap break-words text-[15px] leading-[1.9] text-ink">{{ m.text }}</p>
                <div v-if="m.followUps?.length" class="mt-3">
                  <p class="text-[11.5px] leading-relaxed text-ink-faint">
                    {{ m.followUpLabel ?? '还差这几句才能下结论，点一下填到输入框，补上答案再发：' }}
                  </p>
                  <div class="mt-2 space-y-2">
                    <div v-for="f in m.followUps" :key="f.question">
                      <button
                        class="w-full rounded-[10px] border border-brand-200 bg-brand-50/60 px-3 py-2 text-left text-[12.5px] leading-relaxed text-brand-900 transition-colors hover:bg-brand-50"
                        @click="prefillFollowUp(f.question)"
                      >
                        {{ f.question }}
                      </button>
                      <p class="mt-1 pl-1 text-[11px] leading-relaxed text-ink-faint">{{ f.why }}</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </template>
          <!-- DeepSeek / ChatGPT 式思考中：留在对话里，实时显示当前阶段，输入框一直在下方 -->
          <div v-if="traceIsThinking" class="flex gap-3">
            <AiMark :size="30" :radius="9" class="mt-0.5 shrink-0" />
            <div class="min-w-0 flex-1">
              <AgentTrace :trace="traceSteps" :plan="tracePlan" :live-steps="traceLiveSteps" :thinking="true" />
            </div>
          </div>

        <!-- Item 7：事实核对卡——服务端暂停等用户确认事实清单，可直接改，确认后继续 -->
        <div v-if="pendingFacts" class="rounded-[16px] border border-line bg-white p-4 shadow-sm sm:p-5">
          <p class="text-[13.5px] font-semibold text-ink">先核对一下事实</p>
          <p class="mt-1 text-[12px] leading-relaxed text-ink-muted">
            下面这些是我从你的描述里整理出来的，看看金额、时间、商家说法有没有记错。改了也行，改完按你改的来。
          </p>
          <ul class="mt-3 space-y-2">
            <li v-for="(f, i) in pendingFacts" :key="i" class="rounded-[10px] border border-line bg-canvas/60 p-3">
              <span
                class="rounded-md px-1.5 py-[2px] text-[10.5px]"
                :class="
                  f.label === '确定事实'
                    ? 'bg-brand-50 text-brand-700'
                    : f.label === '用户陈述'
                      ? 'bg-amber-50 text-amber-700'
                      : 'bg-slate-100 text-ink-muted'
                "
              >
                {{ f.label }}
              </span>
              <input
                v-model="f.text"
                type="text"
                class="mt-2 w-full rounded-[8px] border border-line bg-white px-2.5 py-2 text-[12.5px] leading-relaxed text-ink outline-none transition-all focus:border-brand-300"
                :aria-label="`核对事实：${f.label}`"
              />
              <p v-if="f.basis" class="mt-1 text-[11px] leading-relaxed text-ink-faint">{{ f.basis }}</p>
            </li>
          </ul>
          <button class="btn-primary mt-3 !min-h-[44px] !text-[12.5px]" :disabled="confirmingFacts" @click="confirmFactsAndContinue">
            <Check :size="14" /> {{ confirmingFacts ? '继续诊断中…' : '确认无误，继续诊断' }}
          </button>
        </div>

        <div v-if="showPhoto">
          <PhotoLookup @analyzed="onPhotoAnalyzed" />
        </div>

        <!-- 完整诊断：直接在对话里展开（原结果页），不再跳转 -->
        <div v-if="showResultDetail && result">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <DemoBadge :label="result.model.configured ? '大模型已改写摘要与话术' : '未接入大模型 · 资料库检索结果'" />
            <button class="btn-secondary !min-h-[44px] !text-[12.5px]" @click="reset">
              <RotateCcw :size="14" /> 重新分析
            </button>
          </div>

          <!-- 智能体推理过程：由 useAgentTrace 驱动，展示服务端返回的真实轨迹 -->
          <div v-if="traceHasTrace" class="mt-5">
            <AgentTrace :trace="traceSteps" :plan="tracePlan" :default-open="false" />
            <p v-if="result.photoPrompt" class="mt-3 rounded-[10px] border border-line bg-white px-4 py-3 text-[12.5px] leading-relaxed text-ink-muted">
              {{ result.photoPrompt }}（可以在对话里点“拍照即查”上传照片）
            </p>
          </div>

          <div class="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
            <div class="min-w-0 space-y-5">
              <!-- 一句话复盘：你说的 / 还缺的 / 不行就找谁（第四轮新增，R2） -->
              <div v-reveal class="card p-6">
                <div class="flex items-center gap-2">
                  <span class="grid h-7 w-7 place-items-center rounded-[8px] bg-brand-50 text-brand-700"><MessageSquareQuote :size="14" /></span>
                  <h2 class="text-[16px]">一句话复盘</h2>
                </div>
                <div class="mt-4 space-y-4">
                  <div>
                    <p class="text-[12px] font-medium text-ink">你说的</p>
                    <ul class="mt-2 space-y-1.5">
                      <li v-for="s in saidList" :key="s" class="flex items-start gap-2 text-[12.5px] leading-relaxed text-ink-muted">
                        <Check :size="13" class="mt-0.5 shrink-0 text-brand" /> {{ s }}
                      </li>
                    </ul>
                  </div>
                  <div class="border-t border-line/70 pt-4">
                    <p class="text-[12px] font-medium text-ink">还缺的</p>
                    <p v-if="!result.extracted.missing.length" class="mt-2 text-[12.5px] leading-relaxed text-ink-muted">本次信息齐全，没有缺项。</p>
                    <ul v-else class="mt-2 space-y-1.5">
                      <li v-for="m in result.extracted.missing" :key="m" class="flex items-start gap-2 text-[12.5px] leading-relaxed text-ink-muted">
                        <TriangleAlert :size="13" class="mt-0.5 shrink-0 text-amber-600" />
                        <span>
                          <button class="rounded-md border border-brand-200 bg-brand-50/60 px-2 py-0.5 font-medium text-brand-900 transition-colors hover:bg-brand-50" @click="prefillMissing(m)">{{ m }}</button>
                          <span>：点一下直接在下方输入框补充，补充后匹配会更准确，也更利于举证</span>
                        </span>
                      </li>
                    </ul>
                    <button v-if="result.extracted.missing.length" class="btn-secondary mt-3 !min-h-[44px] !text-[12.5px]" @click="backToSupplement">补充后重新分析</button>
                  </div>
                  <div class="border-t border-line/70 pt-4">
                    <p class="text-[12px] font-medium text-ink">不行就找谁</p>
                    <ul class="mt-2 space-y-2">
                      <li v-for="c in result.channels" :key="c.name" class="flex items-start gap-2 text-[12.5px] leading-relaxed text-ink-muted">
                        <Landmark :size="13" class="mt-0.5 shrink-0 text-brand-700" />
                        <span><span class="font-medium text-ink">{{ c.name }}</span>（{{ c.level }}）：{{ c.desc }}</span>
                      </li>
                    </ul>
                  </div>
                </div>
              </div>

              <!-- 结论 -->
              <div v-reveal class="card relative overflow-hidden p-6">
                <span class="absolute inset-y-0 left-0 w-[3px] bg-brand" />
                <div class="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p class="text-[11.5px] text-ink-faint">争议类型 · {{ result.focus }}</p>
                    <h1 class="mt-1.5 text-[21px] leading-[1.4] tracking-[-0.02em]">{{ result.headline }}</h1>
                  </div>
                  <div class="flex items-center gap-5">
                    <div class="text-right">
                      <p class="text-[11px] text-ink-faint">相似案例</p>
                      <p class="mt-0.5 text-[15px] font-semibold tabular">{{ result.similarCases.length }} 个</p>
                    </div>
                    <div class="h-8 w-px bg-line" />
                    <div class="text-right">
                      <p class="text-[11px] text-ink-faint">适用法条</p>
                      <p class="mt-0.5 text-[15px] font-semibold tabular">{{ result.laws.length }} 条</p>
                    </div>
                  </div>
                </div>

                <p class="mt-4 text-[13.5px] leading-[1.85] text-ink/80">
                  {{ result.summary }}
                  <span v-if="result.summaryModelGenerated" class="ml-1 rounded-md bg-brand-50 px-1.5 py-[2px] text-[10.5px] text-brand-700">大模型改写</span>
                </p>

                <!-- Batch C · Item 5：引用 chips（a 档）——直接用已返回的
                  similarCases / laws 数组确定性拼出，不动 LLM、不解析。
                  有目标的 chip 是可点链接（案例→详情页，法条→法条库），
                  没有就不渲染，绝不出现点不动的死按钮。 -->
                <div v-if="result.similarCases.length || result.laws.length" class="mt-3">
                  <p class="text-[11.5px] text-ink-faint">依据：</p>
                  <div class="mt-1.5 flex flex-wrap gap-1.5">
                    <RouterLink
                      v-for="c in result.similarCases"
                      :key="c.id"
                      :to="`/cases/${c.id}`"
                      class="rounded-md border border-line bg-white px-2 py-1 text-[11.5px] text-ink-muted transition-colors hover:border-brand-200 hover:text-brand"
                    >
                      案例 {{ c.id }}
                    </RouterLink>
                    <RouterLink
                      v-for="l in result.laws.slice(0, 4)"
                      :key="l.id"
                      :to="`/legal?focus=${l.id}`"
                      class="rounded-md border border-line bg-white px-2 py-1 text-[11.5px] text-ink-muted transition-colors hover:border-brand-200 hover:text-brand"
                    >
                      《{{ l.lawShort }}》{{ l.articleNo }}
                    </RouterLink>
                    <span v-if="result.laws.length > 4" class="px-1 py-1 text-[11.5px] text-ink-faint">
                      等共 {{ result.laws.length }} 条法条
                    </span>
                  </div>
                </div>

                <!-- 预估可索赔区间（第四轮新增，R5a）：只算法条规则算得出的部分，认不出金额就不显示 -->
                <div v-if="claimEstimate" class="mt-4 flex items-start gap-2.5 rounded-[10px] border border-brand-100 bg-brand-50/50 p-3.5">
                  <Calculator :size="15" class="mt-0.5 shrink-0 text-brand-700" />
                  <div class="min-w-0">
                    <p class="text-[12.5px] leading-relaxed text-ink">
                      预估可索赔区间：
                      <span class="font-semibold tabular">
                        <template v-if="claimEstimate.estimate && claimEstimate.estimate.isRange && claimEstimate.estimate.high !== null">
                          {{ formatYuan(claimEstimate.estimate.low) }} ~ {{ formatYuan(claimEstimate.estimate.high) }}
                        </template>
                        <template v-else-if="claimEstimate.estimate">
                          可主张退还 {{ formatYuan(claimEstimate.estimate.low) }}
                        </template>
                        <template v-else>{{ claimEstimate.amountLabel }}</template>
                      </span>
                    </p>
                    <p class="mt-1 text-[11.5px] leading-relaxed text-ink-muted">
                      <template v-if="claimEstimate.estimate">
                        {{ claimEstimate.estimate.rule.title }}（依据：{{ claimEstimate.estimate.rule.article }}）
                      </template>
                      <template v-else>
                        先争取退还已付价款；惩罚性赔偿（如退一赔三）是否适用，取决于是否存在欺诈等情形，见下方适用法条。
                      </template>
                      预估，不构成承诺。
                    </p>
                  </div>
                </div>

                <!-- 诚实 AI 提示（第三轮新增）：紧贴 AI 输出，引用本次真实返回的法条 -->
                <p class="mt-3 flex items-start gap-1.5 text-[11.5px] leading-relaxed text-ink-faint">
                  <Info :size="12" class="mt-0.5 shrink-0" />
                  AI 生成的法律信息，仅供参考，不构成法律建议；{{ lawCiteText }}
                </p>

                <div class="mt-5 flex flex-col gap-2.5 rounded-[10px] bg-amber-50/70 p-3.5 ring-1 ring-amber-100">
                  <div v-for="r in result.risks" :key="r" class="flex gap-2">
                    <TriangleAlert :size="14" class="mt-0.5 shrink-0 text-amber-600" />
                    <p class="text-[12px] leading-relaxed text-amber-900/80">{{ r }}</p>
                  </div>
                </div>

                <div class="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line pt-4 sm:grid-cols-4">
                  <div>
                    <p class="text-[11px] text-ink-faint">消费类别</p>
                    <p class="mt-0.5 text-[12.5px] font-medium text-ink">{{ result.category.name }}</p>
                  </div>
                  <div>
                    <p class="text-[11px] text-ink-faint">类别判断依据</p>
                    <p class="mt-0.5 text-[12.5px] font-medium text-ink">
                      {{ result.categorySource === 'keyword' ? '问题关键词' : result.categorySource === 'categoryKey' ? '你选择的类别' : '未能匹配' }}
                    </p>
                  </div>
                  <div>
                    <p class="text-[11px] text-ink-faint">检索命中</p>
                    <p class="mt-0.5 text-[12.5px] font-medium text-ink">{{ result.retrieval.matched }} / {{ result.retrieval.candidates }} 个案例</p>
                  </div>
                  <div>
                    <p class="text-[11px] text-ink-faint">证据来源案例</p>
                    <p class="mt-0.5 text-[12.5px] font-medium text-ink">{{ result.evidenceSourceCaseId ?? '无' }}</p>
                  </div>
                </div>
              </div>

              <!-- 问题分析 -->
              <div v-reveal class="card p-6">
                <div class="flex items-center gap-2">
                  <span class="grid h-7 w-7 place-items-center rounded-[8px] bg-brand-50 text-brand-700"><ScanSearch :size="14" /></span>
                  <h2 class="text-[16px]">问题分析</h2>
                </div>
                <p class="mt-4 text-[13.5px] leading-[1.9] text-ink/80">
                  {{ result.summary }}
                </p>
                <p v-if="!result.model.configured" class="mt-3 text-[11.5px] leading-relaxed text-ink-faint">
                  未接入大模型，本次为资料库检索结果：相似案例、法条与分数均由检索计分产生，摘要与话术为模板生成。
                </p>
                <p v-else-if="result.model.generated" class="mt-3 text-[11.5px] leading-relaxed text-ink-faint">
                  摘要与话术经大模型（{{ result.model.model }}）改写，已标注“大模型改写”；相似案例、法条与分数仍为检索结果。
                </p>
                <div class="mt-4 rounded-[10px] border border-line bg-canvas/60 p-4">
                  <p class="text-[11.5px] font-medium text-ink-faint">你提供的信息</p>
                  <p class="mt-1.5 line-clamp-3 text-[12.5px] leading-[1.75] text-ink-muted">{{ submittedQuestion || question || demoQuestion }}</p>
                </div>
              </div>

              <!-- 相似案例 -->
              <div v-reveal class="card p-6">
                <div class="flex items-center justify-between gap-3">
                  <div class="flex shrink-0 items-center gap-2">
                    <span class="grid h-7 w-7 place-items-center rounded-[8px] bg-brand-50 text-brand-700"><Layers :size="14" /></span>
                    <h2 class="whitespace-nowrap text-[16px]">相似案例</h2>
                  </div>
                  <span class="text-[11.5px] text-ink-faint">按相似度排序 · 类别 30 + 标签 36 + 关键词 34</span>
                </div>

                <div v-if="!result.similarCases.length" class="mt-4 rounded-[10px] border border-dashed border-line bg-canvas/40 p-5">
                  <p class="text-[13px] font-medium text-ink">未找到相似案例</p>
                  <p class="mt-1.5 text-[12.5px] leading-[1.8] text-ink-muted">
                    本次检索在 {{ result.retrieval.candidates }} 个案例中没有命中。请补充购买渠道、金额、时间以及商家原话后重新分析。
                  </p>
                </div>

                <div v-else class="mt-4 space-y-2.5">
                  <div
                    v-for="(s, i) in result.similarCases"
                    :key="s.id"
                    class="overflow-hidden rounded-[11px] border transition-colors duration-300"
                    :class="expanded === i ? 'border-brand-200 bg-brand-50/20' : 'border-line hover:border-brand-100'"
                  >
                    <button class="flex w-full items-start gap-4 p-4 text-left" @click="expanded = expanded === i ? null : i">
                      <div class="w-[52px] shrink-0">
                        <p class="text-[16px] font-semibold tabular text-brand">{{ s.similarity }}<span class="text-[11px] font-normal">分</span></p>
                        <div class="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-canvas">
                          <div class="h-full rounded-full bg-brand/70" :style="{ width: `${s.similarity}%` }" />
                        </div>
                      </div>
                      <div class="min-w-0 flex-1">
                        <p class="text-[13.5px] font-medium leading-[1.6] text-ink">{{ s.title }}</p>
                        <div class="mt-2 flex flex-wrap gap-1.5">
                          <span v-for="p in s.points.slice(0, 3)" :key="p" class="rounded-md bg-canvas px-1.5 py-[3px] text-[11px] text-ink-muted">
                            {{ p }}
                          </span>
                        </div>
                      </div>
                      <ChevronDown
                        :size="16"
                        class="mt-1 shrink-0 text-ink-faint transition-transform duration-300"
                        :class="expanded === i ? 'rotate-180' : ''"
                      />
                    </button>

                    <div
                      class="grid transition-all duration-500 ease-out-quart"
                      :class="expanded === i ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'"
                    >
                      <div class="overflow-hidden">
                        <div class="border-t border-line/80 px-4 py-3.5">
                          <p class="text-[12px] leading-[1.75] text-ink-muted">
                            <span class="font-medium text-ink">关键差异：</span>{{ s.difference }}
                          </p>
                          <p class="mt-2 text-[11.5px] leading-relaxed text-ink-faint">
                            计分：类别 {{ s.scoreBreakdown.category }} 分 · 标签 {{ s.scoreBreakdown.tag }} 分 · 关键词 {{ s.scoreBreakdown.keyword }} 分
                          </p>
                          <div class="mt-2.5 flex items-center gap-4 text-[11.5px] text-ink-faint">
                            <span>结果：<span class="text-emerald-700">{{ s.result }}</span></span>
                            <RouterLink :to="`/cases/${s.id}`" class="ml-auto inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-brand hover:gap-2 transition-all">
                              看原案例 <ArrowRight :size="12" />
                            </RouterLink>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- 社区里也有人遇到过：用户分享，非官方案例，仅供参考 -->
              <div v-if="result.communityMatches?.length" v-reveal class="card p-6">
                <div class="flex items-center gap-2">
                  <span class="grid h-7 w-7 place-items-center rounded-[8px] bg-brand-50 text-brand-700"><Users :size="14" /></span>
                  <h2 class="text-[16px]">社区里也有人遇到过</h2>
                </div>
                <p class="mt-2 text-[11.5px] leading-relaxed text-ink-faint">
                  以下来自社区用户的真实分享，不是官方案例，仅供参考；别人的处理结果不等于你的结果。
                </p>
                <ul class="mt-4 space-y-3">
                  <li v-for="m in result.communityMatches" :key="m.id" class="rounded-[10px] border border-line p-4">
                    <RouterLink :to="m.link || `/posts/${m.id}`" class="text-[13.5px] font-medium leading-[1.6] text-brand hover:underline underline-offset-4">
                      {{ m.title }}
                    </RouterLink>
                    <p v-if="m.excerpt" class="mt-1.5 text-[12.5px] leading-[1.8] text-ink-muted">{{ m.excerpt }}</p>
                    <p class="mt-2 flex flex-wrap items-center gap-2 text-[11.5px] text-ink-faint">
                      <span v-if="m.authorName">{{ m.authorName }}</span>
                      <span v-if="m.similarity">相似度 {{ m.similarity }} 分</span>
                      <span class="rounded-md border border-amber-200 bg-amber-50 px-1.5 py-[2px] text-[10.5px] text-amber-800">
                        {{ m.note || '用户分享，非官方，仅供参考' }}
                      </span>
                    </p>
                  </li>
                </ul>
              </div>

              <!-- 解决方案 -->
              <div v-reveal class="card p-6">
                <div class="flex items-center justify-between">
                  <div class="flex items-center gap-2">
                    <span class="grid h-7 w-7 place-items-center rounded-[8px] bg-brand-50 text-brand-700"><ListChecks :size="14" /></span>
                    <h2 class="text-[16px]">解决方案</h2>
                  </div>
                  <span class="text-[11.5px] text-ink-faint">建议按顺序推进</span>
                </div>

                <ol class="mt-5 space-y-0">
                  <li v-for="(s, i) in result.solutions" :key="s.step" class="relative flex gap-4 pb-6 last:pb-0">
                    <span
                      v-if="i < result.solutions.length - 1"
                      class="absolute left-[13px] top-8 h-[calc(100%-20px)] w-px bg-line"
                    />
                    <span class="relative z-10 grid h-7 w-7 shrink-0 place-items-center rounded-full border border-brand-200 bg-white text-[11.5px] font-medium text-brand-700">
                      {{ s.step }}
                    </span>
                    <div class="min-w-0 flex-1">
                      <p class="text-[13.5px] font-medium text-ink">{{ s.title }}</p>
                      <p class="mt-1.5 text-[12.5px] leading-[1.85] text-ink-muted">{{ s.desc }}</p>
                      <p class="mt-2 rounded-md border-l-2 border-brand-100 bg-canvas/50 px-3 py-2 text-[11.5px] leading-relaxed text-ink-muted">
                        {{ s.tip }}
                      </p>
                    </div>
                  </li>
                </ol>
              </div>

              <!-- 投诉渠道 -->
              <div v-reveal class="card p-6">
                <div class="flex items-center gap-2">
                  <span class="grid h-7 w-7 place-items-center rounded-[8px] bg-brand-50 text-brand-700"><Landmark :size="14" /></span>
                  <h2 class="text-[16px]">推荐投诉渠道</h2>
                </div>
                <div class="mt-4 divide-y divide-line/80">
                  <div v-for="c in result.channels" :key="c.name" class="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-3">
                    <span class="w-[104px] text-[13px] font-medium text-ink">{{ c.name }}</span>
                    <span
                      class="rounded-md border px-1.5 py-[2px] text-[10.5px]"
                      :class="c.level === '首选' ? 'border-brand-100 bg-brand-50 text-brand-700' : 'border-line text-ink-muted'"
                    >
                      {{ c.level }}
                    </span>
                    <span class="flex-1 text-[12px] leading-relaxed text-ink-muted">{{ c.desc }}</span>
                  </div>
                </div>
              </div>

              <!-- 协商话术 -->
              <div v-reveal class="card p-6">
                <div class="flex items-center gap-2">
                  <span class="grid h-7 w-7 place-items-center rounded-[8px] bg-brand-50 text-brand-700"><MessageSquareQuote :size="14" /></span>
                  <h2 class="text-[16px]">协商话术</h2>
                  <button
                    class="ml-auto inline-flex min-h-[36px] items-center gap-1 rounded-[8px] border border-line px-3 text-[12px] text-ink-muted transition-colors hover:border-brand-200 hover:text-brand"
                    @click="copyAllScripts"
                  >
                    <component :is="copied === 99 ? Check : Copy" :size="13" />
                    {{ copied === 99 ? '已复制全部话术' : '复制全部话术' }}
                  </button>
                </div>
                <div class="mt-4 space-y-3">
                  <div v-for="(s, i) in result.scripts" :key="s.scene" class="rounded-[10px] border border-line bg-canvas/40 p-4">
                    <div class="flex items-center justify-between">
                      <span class="text-[11.5px] font-medium text-ink-muted">
                        {{ s.scene }}
                        <span v-if="s.modelGenerated" class="ml-1 rounded-md bg-brand-50 px-1.5 py-[2px] text-[10.5px] text-brand-700">大模型改写</span>
                      </span>
                      <button class="inline-flex items-center gap-1 text-[11.5px] text-ink-faint transition-colors hover:text-brand" @click="copy(s.text, i)">
                        <component :is="copied === i ? Check : Copy" :size="13" />
                        {{ copied === i ? '已复制' : '复制' }}
                      </button>
                    </div>
                    <p class="mt-2 text-[13px] leading-[1.85] text-ink/80">{{ s.text }}</p>
                  </div>
                </div>
              </div>

              <!-- 法律条文 -->
              <div v-reveal class="card p-6">
                <div class="flex items-center gap-2">
                  <span class="grid h-7 w-7 place-items-center rounded-[8px] bg-brand-50 text-brand-700"><Landmark :size="14" /></span>
                  <h2 class="text-[16px]">适用法律条文</h2>
                </div>
                <div v-if="!result.laws.length" class="mt-4 rounded-[10px] border border-dashed border-line bg-canvas/40 p-4">
                  <p class="text-[12.5px] leading-[1.8] text-ink-muted">{{ result.lawsNote }}</p>
                </div>
                <div v-else class="mt-4 space-y-3">
                  <div v-for="l in result.laws" :key="l.id" class="rounded-[10px] border border-line p-4">
                    <RouterLink :to="`/legal?focus=${l.id}`" class="block text-[12.5px] font-medium text-ink hover:text-brand hover:underline underline-offset-4">《{{ l.lawName }}》{{ l.articleNo }} · {{ l.articleTitle }}</RouterLink>
                    <p class="mt-2 border-l-2 border-line pl-3 text-[12.5px] leading-[1.8] text-ink-muted">{{ l.quote }}</p>
                    <p class="mt-2 text-[11.5px] leading-relaxed text-brand-700/80">→ {{ l.apply }}</p>
                    <RouterLink :to="`/legal?focus=${l.id}`" class="mt-2 inline-block text-[11.5px] text-brand hover:underline underline-offset-4">
                      在法条库查看
                    </RouterLink>
                  </div>
                </div>
              </div>

              <!-- 证据清单 -->
              <div v-reveal class="card p-6">
                <div class="flex items-center gap-2">
                  <span class="grid h-7 w-7 place-items-center rounded-[8px] bg-brand-50 text-brand-700"><ClipboardList :size="14" /></span>
                  <h2 class="text-[16px]">证据清单</h2>
                </div>
                <p v-if="result.evidenceSourceCaseId" class="mt-2 text-[11.5px] text-ink-faint">
                  来自最相似案例 {{ result.evidenceSourceCaseId }} 的真实证据清单
                </p>
                <ul v-if="result.evidenceList.length" class="mt-4 space-y-2">
                  <li v-for="e in result.evidenceList" :key="e" class="flex items-start gap-2 text-[12.5px] leading-relaxed text-ink-muted">
                    <Check :size="14" class="mt-0.5 shrink-0 text-brand" /> {{ e }}
                  </li>
                </ul>
                <p v-else class="mt-4 text-[12.5px] leading-relaxed text-ink-muted">未找到相似案例，暂无可参考的证据清单。</p>
              </div>

              <!-- 正式投诉函：直接下载打印 -->
              <div v-reveal class="card overflow-hidden p-6">
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <div class="flex items-center gap-2">
                    <span class="grid h-7 w-7 place-items-center rounded-[8px] bg-brand-50 text-brand-700"><FileText :size="14" /></span>
                    <h2 class="text-[16px]">正式投诉函</h2>
                    <span class="rounded-full border border-emerald-100 bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700">已解锁</span>
                  </div>
                  <span class="text-[11.5px] text-ink-faint">按本次分析结果生成</span>
                </div>

                <!-- 函件版式切换（第四轮新增，R5b）：致商家 / 致 12315，内容相同，只是收件方与格式不同 -->
                <div class="mt-4 flex flex-wrap items-center gap-2">
                  <span class="text-[12px] text-ink-faint">函件版式：</span>
                  <div class="inline-flex items-center gap-1 rounded-full border border-line bg-white p-1">
                    <button
                      class="min-h-[36px] rounded-full px-3 text-[12px] transition-all"
                      :class="letterFormat === 'merchant' ? 'bg-brand text-white' : 'text-ink-muted hover:text-ink'"
                      @click="letterFormat = 'merchant'"
                    >
                      致商家
                    </button>
                    <button
                      class="min-h-[36px] rounded-full px-3 text-[12px] transition-all"
                      :class="letterFormat === 'regulator' ? 'bg-brand text-white' : 'text-ink-muted hover:text-ink'"
                      @click="letterFormat = 'regulator'"
                    >
                      致 12315
                    </button>
                  </div>
                </div>

                <!-- 生成前逐项核对：只来自本次诊断与你提供的信息，标黄的是缺项；系统不替你提交 -->
                <div class="mt-4 rounded-[10px] border border-amber-100 bg-amber-50/60 p-4">
                  <p class="text-[12.5px] font-medium text-ink">生成前请逐项核对</p>
                  <p class="mt-1 text-[11.5px] leading-relaxed text-ink-muted">
                    以下内容只来自本次诊断返回的真实事实与你提供的信息；标黄的请先补齐再下载。系统只帮你整理成函，不会替你提交到任何平台。
                  </p>
                  <dl class="mt-3 space-y-1.5 text-[12.5px] leading-relaxed">
                    <div v-for="row in letterChecklist" :key="row.label" class="flex gap-2">
                      <dt class="shrink-0 text-ink-faint">{{ row.label }}</dt>
                      <dd class="min-w-0" :class="row.missing ? 'font-medium text-amber-800' : 'text-ink'">{{ row.value }}</dd>
                    </div>
                  </dl>
                </div>

                <div class="relative mt-4">
                  <div>
                    <ComplaintLetter
                      :merchant="letterFields.merchant"
                      :summary="result.summary"
                      :solutions="result.solutions"
                      :laws="result.laws"
                      :desired-outcome="desiredText.trim() || desiredOutcome"
                      :date-str="todayStrLetter"
                      :format="letterFormat"
                      :evidence-list="result.evidenceList"
                      :amount-text="letterFields.amount"
                      :happen-date-text="letterFields.date"
                      :fact-points="letterFields.facts"
                      :demands="letterFields.demands"
                    />
                  </div>
                </div>

                <div class="mt-5 flex flex-col gap-3 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between">
                  <p class="text-[12.5px] leading-relaxed text-ink-muted">
                    已包含在本次报告中，可直接下载打印。
                  </p>
                  <div class="flex shrink-0 flex-wrap gap-2">
                    <button
                      class="btn-primary !min-h-[44px] !text-[12.5px]"
                      :disabled="pdfBusy"
                      @click="downloadPdf"
                    >
                      <Printer :size="14" />
                      {{ pdfBusy ? '处理中…' : '下载投诉函（PDF）' }}
                    </button>
                  </div>
                </div>
                <p v-if="pdfError" class="mt-3 flex items-start gap-1.5 rounded-md bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-900/80">
                  <Info :size="12" class="mt-0.5 shrink-0" /> {{ pdfError }}
                </p>
                <p class="mt-3 text-[11px] leading-relaxed text-ink-faint">
                  下载通过浏览器打印另存为 PDF。
                </p>
              </div>

              <!-- 底部 CTA -->
              <div v-reveal class="flex flex-col gap-3 rounded-[14px] border border-line bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p class="text-[13px] font-medium">需要更完整的材料？</p>
                  <p class="mt-1 text-[12px] text-ink-muted">导出报告 PDF、获取投诉信模板与客服话术。</p>
                </div>
                <div class="flex gap-2">
                  <button class="btn-secondary !min-h-[44px] !text-[12.5px]" :disabled="pdfBusy" @click="downloadPdf">
                    <Download :size="14" /> 下载投诉函（PDF）
                  </button>
                </div>
              </div>

              <p class="pb-4 text-center text-[11px] leading-relaxed text-ink-faint">
                {{ result.disclaimer }}本次分析基于资料库检索{{ result.model.configured ? '与大模型改写' : '，未接入大模型' }}，耗时约 {{ elapsed }} 秒。
              </p>
            </div>

            <!-- 侧栏 -->
            <aside class="space-y-4 lg:sticky lg:top-[92px] lg:self-start">
              <div class="card p-5">
                <div class="flex items-center gap-2">
                  <ClipboardList :size="14" class="text-brand" />
                  <h3 class="text-[13px] font-semibold">本次分析概要</h3>
                </div>
                <dl class="mt-4 space-y-3 text-[12.5px]">
                  <div class="flex justify-between gap-3">
                    <dt class="text-ink-faint">消费类别</dt>
                    <dd class="text-ink">{{ result.category.name }}</dd>
                  </div>
                  <div class="flex justify-between gap-3">
                    <dt class="text-ink-faint">争议焦点</dt>
                    <dd class="text-ink">{{ result.focus }}</dd>
                  </div>
                  <div class="flex justify-between gap-3">
                    <dt class="text-ink-faint">相似案例</dt>
                    <dd class="text-ink">{{ result.similarCases.length }} 个</dd>
                  </div>
                  <div class="flex justify-between gap-3">
                    <dt class="text-ink-faint">适用法条</dt>
                    <dd class="text-ink">{{ result.laws.length }} 条</dd>
                  </div>
                </dl>
              </div>

              <div class="rounded-[14px] border border-brand-100 bg-brand-50/60 p-5">
                <div class="flex items-center gap-2">
                  <CircleCheck :size="14" class="text-brand-700" />
                  <p class="text-[12.5px] font-medium text-brand-900">下一步建议</p>
                </div>
                <p class="mt-2 text-[12px] leading-[1.75] text-brand-900/70">
                  {{ result.solutions[0] ? `${result.solutions[0].title}：${result.solutions[0].desc}` : '请先补充问题描述。' }}
                </p>
                <RouterLink
                  v-if="result.similarCases[0]"
                  :to="`/cases/${result.similarCases[0].id}`"
                  class="mt-3 inline-flex items-center gap-1.5 text-[12px] font-medium text-brand-700 hover:gap-2.5 transition-all"
                >
                  看同类案例 <ArrowRight :size="13" />
                </RouterLink>
              </div>

              <div class="rounded-[14px] border border-line bg-white p-5">
                <p class="text-[12px] font-medium text-ink">事情后来怎么样了？</p>
                <p class="mt-1.5 text-[11.5px] leading-relaxed text-ink-faint">反馈维权结果：退了多少钱、走了哪些步骤，帮更多人少走弯路。</p>
                <RouterLink
                  to="/profile?tab=analysis"
                  class="mt-3 inline-flex items-center gap-1.5 text-[12px] font-medium text-brand-700 hover:gap-2.5 transition-all"
                >
                  反馈维权结果 <ArrowRight :size="13" />
                </RouterLink>
              </div>

              <div class="rounded-[14px] border border-line bg-white p-5">
                <p class="text-[12px] font-medium text-ink">继续分析其他问题</p>
                <p class="mt-1.5 text-[11.5px] leading-relaxed text-ink-faint">{{ quotaText }}</p>
              </div>
            </aside>
          </div>

          <!-- 还可以继续问：点一下直接发出去，接着聊 -->
          <div v-reveal class="mt-6 rounded-[14px] border border-line bg-white p-5">
            <p class="text-[13px] font-medium text-ink">还可以继续问</p>
            <p class="mt-1 text-[12px] leading-relaxed text-ink-muted">点一下直接发送，不用重新打字：</p>
            <div class="mt-3 flex flex-wrap gap-2">
              <button
                v-for="q in ['去哪投诉最管用', '帮我算算能赔多少', '再找几个相似案例']"
                :key="q"
                class="rounded-[10px] border border-brand-200 bg-brand-50/60 px-3 py-2 text-[12.5px] leading-relaxed text-brand-900 transition-colors hover:bg-brand-50"
                @click="answerFollowUp(q)"
              >
                {{ q }}
              </button>
            </div>
          </div>

          <!-- 打印专用投诉函 -->
          <div id="print-letter" class="hidden print:block" aria-hidden="true">
            <ComplaintLetter
              :merchant="letterFields.merchant"
              :summary="result.summary"
              :solutions="result.solutions"
              :laws="result.laws"
              :desired-outcome="desiredText.trim() || desiredOutcome"
              :date-str="todayStrLetter"
              :format="letterFormat"
              :evidence-list="result.evidenceList"
              :amount-text="letterFields.amount"
              :happen-date-text="letterFields.date"
              :fact-points="letterFields.facts"
              :demands="letterFields.demands"
            />
          </div>
        </div>
        </div>

        <div class="chat-inputbar mt-4 shrink-0">
          <div
            class="rounded-[24px] border border-line bg-white px-3 pb-2 pt-1 shadow-[0_2px_14px_-6px_rgba(15,23,42,0.18)] transition-all focus-within:border-brand-300 focus-within:shadow-[0_4px_20px_-6px_rgba(37,99,235,0.28)]"
          >
            <textarea
              ref="chatInputEl"
              v-model="chatInput"
              rows="2"
              maxlength="800"
              class="max-h-[160px] min-h-[46px] w-full resize-none border-0 bg-transparent px-1.5 pt-2.5 text-[15px] leading-[1.7] text-ink outline-none placeholder:text-ink-faint"
              placeholder="接着说：补充事实、纠正说法，或回答上面的追问…"
              aria-label="在聊天里继续补充"
              @keydown.enter.exact.prevent="sendChatMessage(chatInput)"
            />
            <div class="mt-1 flex items-center justify-between">
              <button
                class="grid h-9 w-9 place-items-center rounded-full text-ink-muted transition-colors hover:bg-canvas hover:text-brand"
                :class="showPhoto ? 'bg-brand-50 text-brand-700' : ''"
                :aria-label="showPhoto ? '收起拍照即查' : '拍照即查'"
                :title="showPhoto ? '收起拍照即查' : '拍照即查：拍商品、单据或合同'"
                @click="showPhoto = !showPhoto"
              >
                <Camera :size="18" />
              </button>
              <button
                class="grid h-9 w-9 place-items-center rounded-full bg-brand text-white transition-all hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-35"
                :disabled="!chatInput.trim() || !canAnalyze || traceIsThinking"
                aria-label="发送"
                title="发送"
                @click="sendChatMessage(chatInput)"
              >
                <Send :size="16" />
              </button>
            </div>
          </div>
        </div>
        <p class="mt-1 shrink-0 px-1 pb-3 text-[11.5px] leading-relaxed text-ink-faint">
          聊天记录只保存在本次会话内存中，关闭或刷新页面即消失。AI 生成内容仅供参考，不构成法律建议。
        </p>
      </div>
    </section>

    <!-- 分析失败：明确原因与下一步，不回退到写死示例 -->
    <section v-else-if="phase === 'error'" class="page-wrap flex min-h-0 flex-1 items-center justify-center py-8">
      <div class="mx-auto w-full max-w-[560px]">
        <div class="card p-5 sm:p-7">
          <div class="flex gap-2.5">
            <TriangleAlert :size="18" class="mt-0.5 shrink-0 text-amber-600" />
            <div>
              <h1 class="text-[17px] font-semibold">{{ errorMsg || '分析失败' }}</h1>
              <p class="mt-2 text-[13px] leading-[1.85] text-ink-muted">{{ errorHint }}</p>
            </div>
          </div>
          <div class="mt-6 flex flex-wrap gap-2">
            <button class="btn-primary !min-h-[44px] !text-[12.5px]" @click="reset">
              <RotateCcw :size="14" /> 返回修改描述
            </button>
            <button class="btn-secondary !min-h-[44px] !text-[12.5px]" @click="retryAnalyze">重新分析</button>
          </div>
          <p class="mt-5 text-[11.5px] leading-relaxed text-ink-faint">
            未找到相似案例时也会如实提示，请补充购买渠道、金额、时间以及商家原话后重新分析。
          </p>
        </div>
      </div>
    </section>

  </div>
</template>

<style scoped>
/* 对话滚动区不再用 max-height 定高：它是全屏 flex 布局的子项（flex-1 + min-h-0），
 * 高度由主区（100dvh − 顶栏 68px − 底栏 60px）分配，内部滚动。 */

/* 输入栏是 flex 子项，钉在对话区底部（底部导航上方），不再用 sticky 定位；
 * 消息区在它上方内部滚动，输入框始终可见。 */
.chat-inputbar {
  padding: 10px 2px;
  background: var(--canvas);
  box-shadow: 0 -10px 18px -12px rgba(15, 23, 42, 0.18);
}
</style>
