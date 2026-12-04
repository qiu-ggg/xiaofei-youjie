import express from 'express';
import { getUserIdFromRequest } from '../supabase.js';
import { extractFacts } from '../lib/retrieval.js';

/**
 * 消费有解 · 拍照即查（2026-11-24）
 *
 * POST /api/vision/analyze：把商品 / 单据 / 合同的照片发给视觉模型，
 * 只描述图片里看得见的事实（商家名、金额、日期、关键条款），再把描述
 * 文本过一遍 extractFacts，交给 AI 诊断当事实输入。
 *
 * 视觉模型只走环境变量（LLM_VISION_BASE_URL / LLM_VISION_API_KEY /
 * LLM_VISION_MODEL），OpenAI 兼容 /chat/completions，messages 里用
 * image_url 传图。任一变量缺失不报错、不假装识别成功，只返回
 * VISION_NOT_CONFIGURED 的降级提示。密钥绝不写进代码或文件。
 *
 * 研究结论（2026-11-24，见总协调回报）：
 * - DeepSeek：deepseek-chat 是纯文本；deepseek-flash 支持图片输入
 *   （官方 Vision 指南 api-docs.deepseek.com/guides/vision/），同
 *   一个 key、同个 base 走 image_url 就能通，是最简单的一条路。
 * - UCloud 星图：api.modelverse.cn/v1，OpenAI 兼容，模型库含 Qwen-VL；
 *   需要领 ¥50 算力金（可领至 2026-12-01）后拿 key，image_url 尚未实测。
 * - ModelScope：api-inference.modelscope.cn/v1，OpenAI 兼容，Qwen2.5-VL
 *   等模型支持 image_url；需魔搭 access token + 绑定阿里云账号，
 *   免费额度约 2000 次/天（未实测）。
 * 三家都是同一套 OpenAI 兼容调用，换环境变量即可切换，本路由不写死
 * 任何一家。
 *
 * 注意：app.js 的全局 express.json({ limit: '64kb' }) 装不下 base64
 * 图片。本路由自带 3MB 解析（1.5MB 图的 base64 约 2MB，加 JSON 壳后
 * 2MB 会卡在临界点），但只有在挂载位置先于全局解析时才生效；
 * 挂载时请给 /api/vision 单独配 3MB 解析，或调大全局限制（见回报）。
 */

const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024; // base64 解码后超过 1.5MB 直接 400
const VISION_TIMEOUT_MS = 20000;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

const NOT_CONFIGURED = {
  ok: false,
  reason: 'VISION_NOT_CONFIGURED',
  message: '拍照识别还没接通，先用文字描述，我一样能帮你分析。',
};

const VISION_FAILED = {
  ok: false,
  reason: 'VISION_FAILED',
  message: '这次没认出来，换张清楚点的照片或直接用文字描述。',
};

/** 视觉模型配置：LLM_VISION_API_KEY 未设时复用 LLM_API_KEY（同一把 DeepSeek key）；三个值缺任一都不调用（照抄 analyze.js 的 modelConfig 写法）。 */
function visionConfig() {
  const apiKey = (process.env.LLM_VISION_API_KEY || process.env.LLM_API_KEY || '').trim();
  const baseUrl = (process.env.LLM_VISION_BASE_URL || '').trim();
  const model = (process.env.LLM_VISION_MODEL || '').trim();
  if (!apiKey || !baseUrl || !model) return { configured: false };
  return { configured: true, apiKey, baseUrl, model };
}

/** 从 data URL 里拆出 mime 与 base64，并算解码后字节数（不真的解码）。 */
function parseDataUrl(image) {
  const match = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/=]+)$/.exec(image);
  if (!match) return null;
  const [, mime, b64] = match;
  const padding = (b64.match(/=+$/) || [''])[0].length;
  const bytes = Math.floor((b64.length * 3) / 4) - padding;
  return { mime, b64, bytes };
}

/** 去掉模型常包的 ```json fences，再解析 JSON；解析失败返回 null。 */
function parseModelJson(text) {
  const clean = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(clean);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // 模型可能在 JSON 前后多写了半句解释：取最外层 {…} 再试一次，
    // 免得整段原文（含 description 里的“一X的照片”）原样当成 factsText
    // 发给诊断，把“这是一张图”误读成纠纷内容（2026-11-26 用户手机实测）。
    const start = clean.indexOf('{');
    const end = clean.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(clean.slice(start, end + 1));
        if (parsed && typeof parsed === 'object') return parsed;
      } catch {
        return null;
      }
    }
    return null;
  }
  return null;
}

/** 调视觉模型：只描述看得见的事实，绝不编造；返回 { description, factsText }，失败返回 null。 */
async function describeImageWithModel(config, image, question) {
  try {
    const response = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0.2,
        max_tokens: 1000,
        messages: [
          {
            role: 'system',
            content: `你是「消费有解」的拍照识别助手。用户拍的是商品、单据、合同、聊天记录截图或价签，只描述图片里看得见的事实。

只返回 JSON：{"description": "图片内容的一句话描述", "factsText": "从图片里看到的事实，用分号连成一段话"}。

必须遵守：
1. factsText 只写图片上真实出现的内容：商家名、商品名、金额、日期、关键条款原文、单据编号。看不清的字写"看不清"，不要猜。
2. 绝不编造图片上没有的商家名、金额、日期、条款或结论；没有看到的事实就不要写。
3. 不要下法律结论，不要说"一定能赢""包赔"；你只负责把图片里的事实念出来，分析和建议交给后面的诊断。
4. description 一句话说清这是什么图（比如"一张健身房办卡合同的照片"）。`,
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: question
                  ? `用户补充说明：${question}。请按要求描述这张图片。`
                  : '请按要求描述这张图片。',
              },
              { type: 'image_url', image_url: { url: image } },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(VISION_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const data = await response.json();
    const text = data?.choices?.[0]?.message?.content ?? '';
    if (typeof text !== 'string' || !text.trim()) return null;
    const parsed = parseModelJson(text);
    if (parsed && typeof parsed.description === 'string' && typeof parsed.factsText === 'string') {
      return { description: parsed.description.trim(), factsText: parsed.factsText.trim() };
    }
    // 模型没按 JSON 回，但给了文字：退化使用原文，不丢掉这次识别。
    return { description: text.trim().slice(0, 200), factsText: text.trim() };
  } catch {
    return null;
  }
}

const router = express.Router();

// 自带 3MB 解析：1.5MB 图的 base64 约 2MB，加上 JSON 壳，2MB 会卡在
// 临界点；挂载在全局 64kb 解析之前时生效。若挂载在后，全局解析会先
// 拦下大 body，挂载方仍需给 /api/vision 单独配解析。
router.use(express.json({ limit: '3mb' }));

router.post('/analyze', async (req, res) => {
  const userId = await getUserIdFromRequest(req);
  if (!userId) {
    return res.status(401).json({ ok: false, reason: 'UNAUTHORIZED', message: '请先登录再用拍照识别。' });
  }

  const image = typeof req.body?.image === 'string' ? req.body.image.trim() : '';
  const question = typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 200) : '';
  if (!image) {
    return res.status(400).json({ ok: false, reason: 'INVALID_IMAGE', message: '请先选一张照片。' });
  }
  const parsed = parseDataUrl(image);
  if (!parsed || !ALLOWED_MIME.has(parsed.mime)) {
    return res.status(400).json({ ok: false, reason: 'INVALID_IMAGE', message: '只支持 JPG、PNG、GIF、WebP 格式的照片。' });
  }
  if (parsed.bytes > MAX_IMAGE_BYTES) {
    return res.status(400).json({
      ok: false,
      reason: 'IMAGE_TOO_LARGE',
      message: '照片太大了，请压缩到 1.5MB 以内再传（换张小图或截小一点）。',
    });
  }

  const config = visionConfig();
  if (!config.configured) return res.json(NOT_CONFIGURED);

  const result = await describeImageWithModel(config, image, question);
  if (!result || !result.factsText) return res.json(VISION_FAILED);

  const facts = extractFacts(result.factsText);
  return res.json({
    ok: true,
    description: result.description,
    factsText: result.factsText,
    extracted: { amounts: facts.amounts, dates: facts.dates, merchantClaims: facts.merchantClaims },
  });
});

export default router;
