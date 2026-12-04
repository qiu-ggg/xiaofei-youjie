/**
* 消费有解 · 智能体内置技能（single source of truth）
*
* 智能体落地页的技能卡片全部从这里取：加一个技能只加一条，不改视图；
* 删一个技能只删一条。每个技能只做两件事之一——
* - action: 'photo'：打开拍照即查（拍商品、单据或合同，走 /api/vision）。
* - action: 'prompt'：把 prompt 填进一句话输入框并聚焦，等用户把里的
* 内容补全再点“开始分析”，走现有的智能体流程（/api/agent）；不自动发送，
* 不替用户编商家、金额、问题。
* prompt 里的是留给用户填的空，不是发出去的原样问题。
*/

export type AgentSkillAction = 'photo' | 'prompt';

/** icon 取值见 AssistantView 的 SKILL_ICONS（lucide 图标映射）。 */
export type AgentSkillIcon = 'camera' | 'calculator' | 'file-text' | 'search-cases' | 'scale' | 'users';

export interface AgentSkill {
id: string;
title: string;
desc: string;
icon: AgentSkillIcon;
action: AgentSkillAction;
/** 仅 action 为 'prompt' 时有效：填进输入框的模板，留给用户补全。 */
prompt?: string;
}

export const AGENT_SKILLS: AgentSkill[] = [
{
id: 'photo',
title: '拍照即查',
desc: '拍商品、单据或合同，自动认出商家和金额',
icon: 'camera',
action: 'photo',
},
{
id: 'compensation',
title: '算算能赔多少',
desc: '按法条规则估算这次能主张的赔偿区间',
icon: 'calculator',
action: 'prompt',
prompt: '帮我算算这次能赔多少钱：我在花了元，遇到了，按法律能要求赔多少？',
},
{
id: 'letter',
title: '生成投诉函',
desc: '事实确认后一键生成投诉函与 12315 版式',
icon: 'file-text',
action: 'prompt',
prompt: '请帮我生成一份投诉函：我在消费元，问题是，我希望。',
},
{
id: 'cases',
title: '找相似案例',
desc: '从 200 个官方案例里找和你最像的经历',
icon: 'search-cases',
action: 'prompt',
prompt: '帮我找和我情况最相似的官方案例：',
},
{
id: 'laws',
title: '查相关法条',
desc: '看看哪些法条能帮你维权',
icon: 'scale',
action: 'prompt',
prompt: '我遇到了，有哪些法条能帮我维权？请按我的情况列出适用的法条。',
},
{
id: 'community',
title: '看看大家怎么维权',
desc: '社区里真实用户的维权经历与结果',
icon: 'users',
action: 'prompt',
prompt: '社区里大家遇到都是怎么维权的？有没有和我类似的经历和结果？',
},
{
id: 'contract',
title: '查合同霸王条款',
desc: '贴进合同条款，逐条标出可能无效的霸王条款',
icon: 'file-text',
action: 'prompt',
prompt: '帮我看看这份合同/条款有没有霸王条款：【把合同条款原文贴进来】，有问题的条款请逐条指出、说明为什么可能无效、依据哪条法律。',
},
{
id: 'deadline',
title: '算算维权时效',
desc: '按购买日期算清七日退货和三年起诉时效',
icon: 'calculator',
action: 'prompt',
prompt: '帮我算算维权还剩多少天：我是【购买/收货日期】在【哪家店/平台】买的【东西】，【问题】，七日退货和三年起诉时效分别到哪天？',
},
{
id: 'channels',
title: '去哪投诉最管用',
desc: '按顺序告诉你先找谁、再找谁、带什么材料',
icon: 'scale',
action: 'prompt',
prompt: '我这种情况去哪投诉最管用：【在哪买的】【问题】，请按顺序告诉我先找谁、再找谁，每个渠道要准备什么、注意什么。',
},
];
