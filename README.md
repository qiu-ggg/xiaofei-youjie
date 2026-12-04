# 消费有解

帮助普通消费者识别消费陷阱、寻找解决方案、降低维权成本的 AI 消费权益助手。社区型 Web App：Vue 3 + TypeScript + Tailwind CSS + Vite 前端，Express 后端，Supabase 存社区与账号数据，桌面优先、兼容移动端。
案例与法条来自项目内的真实资料库（`kb/`），不是占位文本。

## 运行

```bash
npm install
npm run dev      # 前端 http://127.0.0.1:5180
npm run dev:server   # 后端接口，默认 3000（/api）
npm run build    # 类型检查 + 产出 dist/
```

演示开关：URL 加 `?motion=off` 关闭入场动效（截图 / 低性能设备预览用）。
分析结果页可直接访问 `#/assistant?demo=result`。

## 页面

| 路由 | 页面 | 说明 |
| --- | --- | --- |
| `/` | AI 维权助手 | 首页即智能体：描述问题 → 三步分析 → 问题分析 / 相似案例 / 关键差异 / 解决方案 / 投诉渠道 / 协商话术 / 法条 |
| `/home` | 首页 | Hero、搜索、资料库统计、热门案例、最近案例、已有结果案例、领域分类、法条入口 |
| `/cases` | 案例大厅 | 200 个真实案例，搜索、分类筛选、最新 / 参考价值排序、加载更多 |
| `/cases/:id` | 案例详情 | 事件经过、三段式处理过程、适用法条（可跳条文库定位）、消费者提示、证据清单、原始来源 |
| `/legal` | 法律条文库 | 79 条法条，覆盖 13 部法律法规，关键词搜索、逐条展开原文 / 解释 / 可主张 / 证据 |
| `/publish` | 发布案例 | 六段式编辑器、完成度、AI 整理（可选）、匿名开关 |
| `/posts/:id` | 帖子详情 | 社区帖子正文、评论、收藏、私信作者 |
| `/messages` | 消息 | 私信列表与对话 |
| `/profile` | 个人中心 | 案例 / 收藏 / 评论 / 分析记录 / 会员信息 |
| `/login` | 登录 | 邮箱 + 密码登录，注册需邮箱验证码 |

## 静态文本版（对外可读）

交互版是 SPA，正文由 JS 渲染，外部抓取工具（GPT 读网页、爬虫、RAG 索引）拿到的是空壳。所以构建时会另外生成一套纯静态、无 JS 依赖的文本页，产物在 `dist/read/`：

```
/llms.txt                  LLM 索引（llmstxt.org 格式）
/read/                     总览：规模、结构、各页链接
/read/cases.html           200 个案例全文（单页）
/read/case/CASE-001.html   单个案例，含同类案例
/read/legal.html           79 条法条，带 #LAW-xx 锚点
/read/guides.html          8 篇场景指引
/read/all.txt              全量纯文本，最适合直接喂给模型
```

由 `scripts/gen-static.mjs` 从 `kb/library/*.json` 生成，`npm run build` 与 `start:cloud` 都会跑它，也可以单独 `npm run gen:static`。页面自带浅色/深色两套配色，正文 820px 宽，可直接打印。站内页脚有「文本版（供 AI 读取）」入口。

## 目录

```
src/
  components/      共享组件（页头、页脚、案例卡、搜索、数字滚动…）
  views/           10 个页面
  data/            kb.ts 读资料库；cases.ts 做视图适配；analysis.ts 为示例分析文本
  composables/     useAuth（登录态）
  directives/      v-reveal（IntersectionObserver 入场）
  style.css        设计令牌 + 基础组件类
```

## 数据来源

案例与法条放在项目根的 `kb/`，前端通过 `src/data/kb.ts` 读取 `kb/library/*.json`。

- 200 个真实案例，来自中消协及地方消协、消保委公开案例、法院判决与行政查处公开报道，已脱敏改写，每条保留 `sourceUrl`
- 79 条法律条文，覆盖消法、消法实施条例、民法典、电子商务法、食品安全法、产品质量法、价格法、广告法、个人信息保护法等 13 部法律法规
- 8 个场景维权指引

案例在界面上一律署名「官方」，具体来源机构只保留在数据里供溯源。改了 `kb/data/` 后执行 `python kb/scripts/build_library.py` 重新生成 `kb/library/`，前端会自动跟着变。

详细说明见 `kb/README.md`。

## 移动端导航

≥1024px 用顶部导航；<1024px 收为底部三项：大厅（案例）/ AI 匹配 / 我的。登录页不显示底部导航。次级入口（法条库、会员、发布）放在首页卡片与个人中心。

## 设计令牌

颜色、字体、圆角、阴影集中在 `tailwind.config.js` 与 `src/style.css` 的 `:root`。
主蓝 `#2563EB`、深蓝 `#123B70`、浅蓝底 `#EFF6FF`、页面底 `#F8FAFC`、主文字 `#172B4D`、边框 `#E5EAF2`。

基础类：`.btn-primary` `.btn-secondary` `.btn-quiet` `.card` `.card-hover` `.field` `.chip` `.eyebrow` `.nav-link`。

## 后端现状

- 数据源：案例与法条读 `kb/library/*.json`（前端直读）；社区数据（帖子、评论、收藏、私信）走 Supabase，服务端接口在 `server/routes/`。
- AI 分析：`POST /api/analyze` 做资料库检索（见下方「AI 分析真实化」），大模型改写仅在配置密钥时启用；智能体多步任务走 `POST /api/agent`。
- 支付：已按支付宝 AI 网页应用收款实现，见下方「支付宝支付接入」。
- 登录：Supabase 邮箱 + 密码，注册需邮箱验证码，见 `useAuth` 与 `server/routes/auth-proxy.js`。
- 图片上传：`PublishView` / `AssistantView` 目前用 `URL.createObjectURL` 本地预览，尚未接预签名上传。

## 支付宝支付接入

支付产品为「AI 网页应用收款」，下单接口 `alipay.trade.page.pay`，服务端代码在 `server/`。

```
server/
  index.js           Express 入口：静态托管 dist + 挂载接口，监听 PORT（默认 3000）
  config.js          读取支付配置，缺失或不合法时明确失败
  alipay.js          alipay-sdk 实例（RSA2 / PKCS#1 / 公钥模式）与配置状态
  store.js           订单与通知事件持久化（server/data/*.json，原子写入）
  routes/pay.js      下单、查询、退款、退款查询、关闭、同步回跳结果页
  routes/notify.js   异步通知：验签、字段校验、幂等、返回 success
```

接口：

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/pay/create` | 创建订单，返回 HTML 支付表单，前端渲染并自动提交 |
| POST | `/api/pay/query` | 交易查询，支付结果的最终依据 |
| POST | `/api/pay/refund` | 退款，校验累计金额不超过实付 |
| POST | `/api/pay/refund-query` | 退款查询，`REFUND_SUCCESS` 才算成功 |
| POST | `/api/pay/close` | 关闭未支付交易 |
| GET | `/api/pay/orders` | 本地订单列表 |
| GET | `/api/pay/return` | 同步回跳结果页，不把回跳参数当成功依据 |
| POST | `/api/alipay/notify` | 异步通知入口 |
| GET | `/api/pay/status` | 支付配置是否就绪（不返回密钥） |

配置二选一，都放在本机、不要提交到仓库（`.gitignore` 已忽略）：

1. 项目根目录 `.alipay-sandbox.json`，读取 `appIds[0]` 的 `appId`、`alipayPublicKey`、`appPrivatePkcsKey`。
2. 环境变量 `ALIPAY_APP_ID`、`ALIPAY_APP_PRIVATE_KEY`、`ALIPAY_PUBLIC_KEY`（可选 `ALIPAY_SELLER_ID`、`ALIPAY_GATEWAY`、`ALIPAY_NOTIFY_URL`、`PUBLIC_BASE_URL`）。

私钥必须是 PKCS#1 原始字符串，不含 PEM 头尾；非 Java 语言不做格式转换。

本地运行：

```bash
npm run dev          # 前端 5180，/api 代理到 3000
npm run dev:server   # 支付服务 3000
```

生产/部署运行：

```bash
npm run build
npm start
```

服务单端口同时提供页面与接口，`return_url` 取 `PUBLIC_BASE_URL` 加 `/api/pay/return`，部署到公网时用该变量指定真实域名。

托管环境的构建产物不会随源码上传，因此云端启动命令用 `npm run start:cloud`（先 `vite build` 再启动服务），依赖安装需包含 devDependencies（`npm install --include=dev`）。监听 `PORT` 环境变量，默认 3000。

## 已知限制

- 案例与法条均为真实资料（每条保留原始来源）；分析结果来自资料库检索，大模型改写仅在配置密钥时启用。
- 账号体系已接 Supabase（邮箱 + 密码，注册需邮箱验证码）；社区后端（发帖、评论、收藏、私信）已部署。
- 支付代码已完成（支付宝 AI 网页应用收款），沙箱全链路尚未真实跑通，正式收款待接入。
- 构建体积未优化，图标按需引入（`lucide-vue-next`）。

## AI 分析真实化（2026-11-17 改进）

`AssistantView` 的“定时器假分析”已改为真实检索分析，写死的示例结果已删除。

- **接口**：`POST /api/analyze`（`server/routes/analyze.js`，挂载于 `server/index.js`），输入 `{question, categoryKey?}`，读取 `kb/library/*.json` 做确定性检索。
- **检索方式**：关键词推断争议焦点（退费 / 质量瑕疵 / 霸王条款 / 跑路 / 保修 / 定金等，推断不出写“未明确，需补充信息”）；按关键词 + 用户所选类别匹配消费类别，匹配不到写“未确定”并给出最可能的 1 个；相似案例取 top3，法条只引用相似案例 `legalBases` 能在法条库对上的条文；解决方案 4 步与协商话术为模板，但会引用输入中真实抽取到的金额 / 时间 / 商家说法，抽不到用“[请补充购买日期]”这类占位符，绝不编造。
- **计分规则**（总分 100，响应里逐案例返回 `scoreBreakdown`）：类别命中 30 分；场景标签命中 12 分/个，上限 36 分；地图关键词命中 5 分/个、普通分词命中 2 分/个，合计上限 34 分。响应还返回 `retrieval` 统计（候选案例数、命中数、返回数）。
- **模型钩子**：仅当环境变量 `LLM_API_KEY`、`LLM_BASE_URL`、`LLM_MODEL` 三个都配置时，才调用 OpenAI 兼容的 `chat/completions` 接口改写“问题分析摘要”和“协商话术”，改写内容标注 `modelGenerated: true`；缺任一变量时不调用、不报错，响应返回 `{modelConfigured: false, model: null}`，前端明确显示“未接入大模型，本次为资料库检索结果”。密钥只从环境变量读取，不写进代码或提交文件。
- **前端**：`AssistantView.start()` 改为先按权益（专业会员不限次 → 已付费单次先调 `consumeSingle()` → 每日 1 次免费）放行，再调 `/api/analyze`；分析中三步（发送请求 → 检索资料库 → 整理结果）对应真实阶段，显示的数字来自本次返回的统计；结果页渲染接口返回的真实结果；出错（接口失败 / 无匹配案例 / 权益不足）时明确提示原因与下一步，不回退到写死示例。`?demo=result` 入口保留，用示例问题走真实接口。免费次数为演示级本地计数（`localStorage`，key `xy_free_analysis_date`），真实账号体系未接。
- **示例结果已删除**：`src/data/analysis.ts` 的写死 `analysisResult` 已删除，只保留 `demoQuestion` 与三步流程骨架；`ProfileView` 对它的引用已改为字面量标题。
