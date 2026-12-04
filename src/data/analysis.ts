export interface AnalysisStep {
  key: string;
  label: string;
  desc: string;
  detail: string[];
  duration: number;
}

/**
 * 分析流程骨架（2026-11-17 改进）：三步只对应真实阶段，步骤下的数字
 * 不再写死，由 AssistantView 在请求进行中按 /api/analyze 的实际返回填写。
 * 写死的示例结果 analysisResult 已删除，结果必须来自 POST /api/analyze。
 */
export const analysisSteps: AnalysisStep[] = [
  {
    key: 'submit',
    label: '发送请求',
    desc: '把你的问题描述发给分析接口',
    detail: [],
    duration: 0,
  },
  {
    key: 'retrieve',
    label: '检索资料库',
    desc: '在真实案例库中按类别、场景标签与关键词计分',
    detail: [],
    duration: 0,
  },
  {
    key: 'compose',
    label: '整理结果',
    desc: '归并相似案例、法条、应对步骤与话术',
    detail: [],
    duration: 0,
  },
];

export const demoQuestion =
  '今年 7 月买的笔记本，10 月屏幕右侧出现一条绿色竖线。外观没有磕碰也没有进液，送售后检测说是「人为挤压」不给保修，换屏要 4200 元。我该怎么处理？';
