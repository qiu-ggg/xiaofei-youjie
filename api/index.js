import app from '../server/app.js';

/**
 * Vercel Serverless Function 入口：把 Express 应用作为请求处理函数导出。
 * 只有 /api/* 的请求会被 vercel.json 的 rewrite 转到这里（见根目录 vercel.json），
 * 静态资源仍由 Vercel 的静态托管直接提供。
 */
export default app;
