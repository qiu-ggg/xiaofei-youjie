# 消费有解：接大模型 + 真数据库接线单

> 背景：邱帅 2026-11-19 14:01 问了两个问题——登录后用户数据怎么存、匹配应该内置什么 AI。
> 现状（已核对代码）：后端已部署在 Vercel，`/api/analyze` 实测可用，但 `model.configured: false`（规则匹配，未接大模型）；
> 登录是假登录（`src/composables/useAuth.ts`，只写 `localStorage`，换设备就没了）；
> 订单存在 `server/data/orders.json`（`server/store.js`），Vercel 无服务器文件系统是临时的，重部署会丢。

## A. 接 DeepSeek：最快，改 3 个环境变量就行

代码里已经留好口子（`server/routes/analyze.js` 的 `modelConfig()`，`README.md` 第 157 行也有说明）：
只改写“问题分析摘要”和“协商话术”，案例、法条、分数一律不动；
大模型失败时自动回落到现在的关键词版本，不影响使用；密钥只从环境变量读，不进代码。

**邱帅要做的（密钥别发聊天里，自己填）：**

1. 打开 platform.deepseek.com，登录后进 API keys，点 Create new API key，得到 `sk-` 开头的 key，只显示一次，保存好；再充一点点余额（按量计费，`deepseek-chat` 大约每百万输入 $0.27、每百万输出 $1.10，以官网价为准，一次诊断用量很小）。
2. 打开 Vercel 项目 `qiuggg/xiaofei-youjie` → Settings → Environment Variables（选 Production），加 3 个：

   | 变量名 | 值 |
   | --- | --- |
   | `LLM_API_KEY` | 刚才的 `sk-...` |
   | `LLM_BASE_URL` | `https://api.deepseek.com/v1` |
   | `LLM_MODEL` | `deepseek-chat` |

   （DeepSeek 是 OpenAI 兼容接口，`POST {baseUrl}/chat/completions`，和代码里的调用方式完全对得上，已核对。）
3. 告诉秋秋一声，秋秋重新部署，并用“健身房跑路”那个问题实测一次，确认返回里 `modelConfigured: true`、`modelGenerated: true`。

## B. 真数据库 + 真登录：Supabase，是一次小改造，不是改配置

**为什么必须做：** 没有它，评委注册登录后换个设备账号就没了，订单也可能在重部署时丢掉；
Payathon 评审要看真实付费用户，这一步值得做。

**方案：** Supabase 免费版，数据库 + 登录一套都有。登录用手机号 + 密码（短信验证码要另外花钱接，先不搞）。

**要改的代码（秋秋做）：**

- `src/composables/useAuth.ts`：接 Supabase Auth，替换现在的 `localStorage` 假登录；
- `server/store.js`：订单读写从 `orders.json` 改成 Supabase 的 orders 表，按 `user_id` 查；
- 免费每日 1 次的计数（现在也是 `localStorage`，在 `AssistantView.vue`）改成按用户查表。

**邱帅要做的：** 去 supabase.com 建一个免费项目，把 Project URL 和 anon key 发给秋秋（这两个是前端可用的公开 key；
`service_role` 那把是最高权限的，绝不能发出来）。

## 建议顺序

1. **先做 A**（今天就能做完，接上就能在诊断页看到大模型改写的摘要和话术）；
2. **再做 B**（需要秋秋改几处代码 + 一起测一轮登录和下单）；
3. 沙箱支付仍是另外一件事：支付宝沙箱账号要邱帅自己那边弄（见 `docs/PAYMENT-SANDBOX.md`），拿到 APPID 和两把密钥后再配。
