/**
 * 法定索赔规则表（2026-11-19 第四轮新增，R1 / R5 共用）。
 *
 * 每条规则都只引用 kb/library/legal.json 里真实存在的条文，计算只用“退还已付
 * 价款 + 惩罚性赔偿”的公开公式，不编造任何规则、金额或条文号。
 * - 区间型：低 = 退还已付价款；高 = 价款 + 惩罚性赔偿上限。
 * - 单值型：只能主张退还已付金额（及利息），没有惩罚性赔偿区间。
 * 所有结果都是“预估区间，不构成承诺”。
 */

export interface ClaimRule {
  key: string;
  /** 纠纷类型芯片文案 */
  label: string;
  /** 规则简称，如“退一赔三” */
  title: string;
  /** 引用条文，如“《消法》第五十五条” */
  article: string;
  /** 一句话依据，来自法条原文的通俗表述 */
  basis: string;
  kind: 'range' | 'single';
  /** 低：退还已付价款 */
  low: (amount: number) => number;
  /** 高：价款 + 惩罚性赔偿；单值型返回 null */
  high: (amount: number) => number | null;
}

export const claimRules: ClaimRule[] = [
  {
    key: 'fraud',
    label: '虚假宣传',
    title: '退一赔三',
    article: '《消法》第五十五条',
    basis: '经营者有欺诈行为的，增加赔偿为价款或服务费用的三倍；不足五百元的，为五百元。',
    kind: 'range',
    low: (a) => a,
    high: (a) => a + Math.max(3 * a, 500),
  },
  {
    key: 'quality',
    label: '质量问题',
    title: '退货退款，欺诈可退一赔三',
    article: '《消法》第二十四条、第五十五条',
    basis: '商品不符合质量要求的，可退货或要求更换、修理；构成欺诈的，另按第五十五条退一赔三。',
    kind: 'range',
    low: (a) => a,
    high: (a) => a + Math.max(3 * a, 500),
  },
  {
    key: 'food',
    label: '食品安全',
    title: '价款十倍赔偿',
    article: '《食品安全法》第一百四十八条',
    basis: '除要求赔偿损失外，还可要求支付价款十倍或损失三倍的赔偿金；增加赔偿不足一千元的，为一千元。',
    kind: 'range',
    low: (a) => a,
    high: (a) => a + Math.max(10 * a, 1000),
  },
  {
    key: 'autorenew',
    label: '自动续费',
    title: '退还已扣费用',
    article: '《消保条例》第十条',
    basis: '采取自动续费的，应在接受服务前和续费日期前以显著方式提请注意；未显著提醒的，可主张退还已扣费用。',
    kind: 'single',
    low: (a) => a,
    high: () => null,
  },
  {
    key: 'prepaid',
    label: '预付卡未兑现',
    title: '退回预付款及利息',
    article: '《消法》第五十三条、《消保条例》第二十二条',
    basis: '未按约定提供的，应按要求履行约定或退回预付款，并承担预付款利息。',
    kind: 'single',
    low: (a) => a,
    high: () => null,
  },
  {
    key: 'deposit',
    label: '押金不退',
    title: '退还押金',
    article: '《消保条例》第二十条',
    basis: '收取押金应约定退还方式、程序和时限，不得设置不合理条件；符合退还条件的，应及时退还。',
    kind: 'single',
    low: (a) => a,
    high: () => null,
  },
  {
    key: 'noreason',
    label: '7天无理由退货',
    title: '七日无理由退货退款',
    article: '《消法》第二十五条',
    basis: '网络等方式销售商品，消费者有权自收到商品之日起七日内退货且无需说明理由。',
    kind: 'single',
    low: (a) => a,
    high: () => null,
  },
];

export function getClaimRule(key: string): ClaimRule | undefined {
  return claimRules.find((r) => r.key === key);
}

export interface ClaimEstimate {
  rule: ClaimRule;
  low: number;
  high: number | null;
  isRange: boolean;
}

/** 按规则与金额算预估区间；金额无效时返回 null。 */
export function estimateClaim(key: string, amount: number): ClaimEstimate | null {
  const rule = getClaimRule(key);
  if (!rule || !Number.isFinite(amount) || amount <= 0) return null;
  const low = rule.low(amount);
  const high = rule.high(amount);
  return { rule, low, high, isRange: rule.kind === 'range' && high !== null && high > low };
}

export function formatYuan(n: number): string {
  const s = Number.isInteger(n)
    ? n.toLocaleString('zh-CN')
    : n.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  return `¥${s}`;
}

/**
 * 从自由文本里解析金额（以 server/routes/analyze.js 的 extractFacts 为基准，
 * 前端多认口语“块/块钱”：用户常写“3000块钱”，服务端只认“元”，
 * 但向导字段会把金额以“3000元”的形式拼进提交文本（见 composeQuestion），
 * 所以服务端最终仍能提取到，不会漏。）。
 * “3000元”/“3000块钱”/“¥3,000”取精确值；“约3万元”取约数（approx=true）。
 */
export function parseAmountText(text: string): { value: number; approx: boolean } | null {
  if (!text) return null;
  const yuan = text.match(/(\d+(?:,\d{3})*(?:\.\d+)?)\s*元/);
  if (yuan) return { value: Number(yuan[1].replace(/,/g, '')), approx: false };
  const kuai = text.match(/(\d+(?:,\d{3})*(?:\.\d+)?)\s*块(?:钱)?/);
  if (kuai) return { value: Number(kuai[1].replace(/,/g, '')), approx: false };
  const sign = text.match(/[¥￥]\s*(\d+(?:,\d{3})*(?:\.\d+)?)/);
  if (sign) return { value: Number(sign[1].replace(/,/g, '')), approx: false };
  const wan = text.match(/(\d+(?:\.\d+)?)\s*万/);
  if (wan) return { value: Number(wan[1]) * 10000, approx: true };
  return null;
}

/**
 * 从分析结果推断适用的索赔规则（R5 用）。
 * 只在有把握时返回规则 key，否则返回 null，调用方改用通用表述，绝不硬套规则。
 */
export function matchRuleKey(input: {
  disputeType?: string;
  categoryKey?: string | null;
  focus?: string;
}): string | null {
  if (input.disputeType === '虚假宣传') return 'fraud';
  if (input.disputeType === '质量问题') return 'quality';
  if (input.categoryKey === 'prepaid') return 'prepaid';
  if (input.categoryKey === 'food' && /异物|过期|变质|发霉|食品安全/.test(input.focus ?? '')) return 'food';
  return null;
}
