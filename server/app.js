import express from 'express';
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { PROJECT_ROOT } from './config.js';
import { isSupabaseConfigured } from './supabase.js';
import analyzeRouter from './routes/analyze.js';
import agentRouter from './routes/agent.js';
import visionRouter from './routes/vision.js';
import feedbackRouter from './routes/feedback.js';
import authProxyRouter from './routes/auth-proxy.js';
import communityRouter from './routes/community.js';

/**
 * Express 应用本体（不监听端口）。
 * 本地用 server/index.js 启动；部署到 Vercel 时由 api/index.js 以
 * Serverless Function 形式导出，见根目录 vercel.json。
 */
const app = express();
const DIST_DIR = path.join(PROJECT_ROOT, 'dist');

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// 拍照识别（/api/vision）必须挂在全局 64kb 解析之前：它自带 3mb 解析
// （base64 图片约 2MB），否则大图会被全局解析先以 413 拦下。
app.use('/api/vision', visionRouter);

app.use(express.json({ limit: '64kb' }));

// 前端运行期配置：只下发 Supabase 的公开连接信息（publishable key 本就公开），
// 不返回任何密钥内容。前端据此懒创建 Supabase 客户端；未配置时前端回落本地演示。
// AI 免费（登录后直接用，不限次数），不设任何额度或付费字段。
app.get('/api/config', (req, res) => {
  res.json({
    supabaseUrl: (process.env.SUPABASE_URL || '').trim(),
    supabaseAnonKey: (process.env.SUPABASE_ANON_KEY || '').trim(),
    supabaseConfigured: isSupabaseConfigured(),
  });
});

app.use('/api/analyze', analyzeRouter);
app.use('/api/agent', agentRouter);
app.use('/api/feedback', feedbackRouter);
app.use('/api/auth', authProxyRouter);
app.use('/api/community', communityRouter);

if (existsSync(DIST_DIR)) {
  const READ_DIR = path.join(DIST_DIR, 'read');

  /**
   * 分享码只用于标识分享来源，不是访问权限：无 sharecode 也能正常阅读。
   * 请求带了 sharecode 就把它补进正文所有站内链接，读者点下一页不会丢分享来源。
   */
  app.get(/^\/read(\/.*\.html)?$/, (req, res, next) => {
    const rel = req.path.replace(/^\/read\/?/, '') || 'index.html';
    const file = path.resolve(READ_DIR, rel);
    if (!file.startsWith(READ_DIR) || !existsSync(file)) return next();

    let html = readFileSync(file, 'utf8');
    const sc = typeof req.query.sharecode === 'string' ? req.query.sharecode : '';
    if (sc) {
      const suffix = `?sharecode=${encodeURIComponent(sc)}`;
      html = html.replace(/href="(\/(?!\/)[^"?#]*)(#[^"]*)?"/g, (_m, p, hash = '') => `href="${p}${suffix}${hash}"`);
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(html);
  });

  app.get(['/read', '/read/'], (req, res) => {
    res.redirect(302, `/read/index.html${req.url.includes('?') ? `?${req.url.split('?')[1]}` : ''}`);
  });

  app.use(
    express.static(DIST_DIR, {
      index: false,
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html') || filePath.endsWith('.txt')) res.setHeader('Cache-Control', 'no-cache');
      },
    }),
  );

  // SPA 入口与 hash 路由刷新都回落到 index.html
  app.get(/^\/(?!api\/).*/, (req, res) => {
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res
      .status(503)
      .type('text/plain')
      .send('前端资源尚未构建，请先执行 npm run build，再启动服务。');
  });
}

app.use((req, res) => {
  res.status(404).json({ error: 'NOT_FOUND', message: '接口不存在' });
});

export default app;
