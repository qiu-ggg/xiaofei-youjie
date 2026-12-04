/**
 * 批量整页截图：给外部（GPT / 评审）看真实渲染效果用。
 * 用法：node scripts/shoot-all.mjs [baseUrl] [outDir]
 * 依赖本机 Chrome，通过 CDP 直连，不需要 puppeteer。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const BASE = process.argv[2] ?? 'http://127.0.0.1:3010';
const OUT = path.resolve(process.argv[3] ?? '.shots/pages');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9336;

mkdirSync(OUT, { recursive: true });

const child = spawn(CHROME, [
  '--headless=new',
  '--disable-gpu',
  '--hide-scrollbars',
  `--remote-debugging-port=${PORT}`,
  '--user-data-dir=D:/黑客松/xiaofei-youjie/.chrome-shoot',
  'about:blank',
]);

let wsUrl;
for (let i = 0; i < 40; i++) {
  await sleep(250);
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
    const list = await r.json();
    const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (page) {
      wsUrl = page.webSocketDebuggerUrl;
      break;
    }
  } catch {}
}
if (!wsUrl) {
  console.error('no devtools target');
  child.kill();
  process.exit(1);
}

const ws = new WebSocket(wsUrl);
await new Promise((res) => (ws.onopen = res));
let id = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
};
function send(method, params = {}) {
  const mid = ++id;
  ws.send(JSON.stringify({ id: mid, method, params }));
  return new Promise((res) => pending.set(mid, res));
}

await send('Page.enable');
await send('Runtime.enable');

async function evaluate(expression, awaitPromise = false) {
  const r = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise,
  });
  if (r.result?.exceptionDetails) {
    return { __error: r.result.exceptionDetails.text };
  }
  return r.result?.result?.value;
}

const SHOTS = [
  { file: '01-home', route: '/', note: '首页' },
  { file: '02-cases', route: '/cases', note: '案例大厅' },
  { file: '03-case-detail', route: '/cases/CASE-001', note: '案例详情' },
  { file: '04-legal', route: '/legal', note: '法律条文库' },
  { file: '05-assistant-input', route: '/assistant', note: 'AI 匹配 · 输入态' },
  { file: '06-assistant-result', route: '/assistant?demo=result', note: 'AI 匹配 · 结果态' },
  { file: '07-publish', route: '/publish', note: '发布案例' },
  { file: '09-profile', route: '/profile', note: '我的（未登录）' },
  { file: '10-login', route: '/login', note: '登录 / 注册' },
];

const VIEWPORTS = [
  { tag: 'desktop', width: 1440, height: 900, mobile: false, dpr: 1 },
  { tag: 'mobile', width: 390, height: 844, mobile: true, dpr: 2 },
].filter((v) => !process.env.ONLY_TAG || process.env.ONLY_TAG === v.tag);

const ONLY_FILES = process.env.ONLY_FILES ? new Set(process.env.ONLY_FILES.split(',')) : null;

// 手机上只截关键几页（底部导航、单列信息流的形态在这些页面最明显）
const MOBILE_ONLY = new Set(['01-home', '02-cases', '03-case-detail', '04-legal', '09-profile']);

async function capture(shot, vp) {
  const isMobile = vp.mobile;
  // 移动端首帧偶发被 Chrome 夹到 494 宽，先空跑一次让 override 稳定下来
  if (isMobile) {
    await send('Emulation.setDeviceMetricsOverride', {
      width: vp.width,
      height: vp.height,
      deviceScaleFactor: vp.dpr,
      mobile: true,
      screenWidth: vp.width,
      screenHeight: vp.height,
    });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await send('Page.navigate', { url: `${BASE}/?motion=off` });
    await sleep(900);
  }
  const override = await send('Emulation.setDeviceMetricsOverride', {
    width: vp.width,
    height: vp.height,
    deviceScaleFactor: vp.dpr,
    mobile: isMobile,
    screenWidth: vp.width,
    screenHeight: vp.height,
  });
  if (isMobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true });

  // 先落到站点根，清掉登录态，保证所有截图都是"新访客"看到的默认状态
  await send('Page.navigate', { url: `${BASE}/?motion=off` });
  await sleep(1200);
  await evaluate(`localStorage.clear()`);

  const url = `${BASE}/?motion=off#${shot.route}`;
  await send('Page.navigate', { url });
  await sleep(2200);

  // 滚到底再回顶，触发所有按滚动位置出现的块。
  // 关键：站点 html 有 scroll-behavior:smooth，不清掉的话滚动是动画，
  // 截图会拍到中途状态，fixed 头部会被画在页面中间，出现条带错位。
  await evaluate(`document.documentElement.style.scrollBehavior = 'auto'`);
  await evaluate(`window.scrollTo(0, document.documentElement.scrollHeight)`);
  await sleep(600);
  await evaluate(`window.scrollTo(0, 0)`);
  for (let i = 0; i < 20; i++) {
    if ((await evaluate('Math.round(window.scrollY)')) === 0) break;
    await sleep(100);
  }
  await sleep(500);

  // Chrome 在移动端偶发把 innerWidth 夹到 494，跟视口设置不符，重设一次再量
  let m = {};
  for (let attempt = 0; attempt < 3; attempt++) {
    const meta = await evaluate(
      `JSON.stringify({vw:innerWidth, sw:document.documentElement.scrollWidth, sh:document.documentElement.scrollHeight, title:document.title})`,
    );
    m = JSON.parse(meta ?? '{}');
    if (!isMobile || Math.abs(m.vw - vp.width) <= 1) break;
    await send('Emulation.setDeviceMetricsOverride', {
      width: vp.width,
      height: vp.height,
      deviceScaleFactor: vp.dpr,
      mobile: true,
      screenWidth: vp.width,
      screenHeight: vp.height,
    });
    await send('Page.navigate', { url });
    await sleep(1800);
    await evaluate(`document.documentElement.style.scrollBehavior = 'auto'`);
  }

  // 超长页（法条库 59 条）整页拼图会超过 Chrome 纹理上限，截上限内的部分
  const MAX_H = 11000;
  const capH = Math.min(m.sh, MAX_H);
  const truncated = m.sh > MAX_H;

  const img = await send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: m.vw, height: capH, scale: 1 },
  });

  if (!img.result?.data) {
    console.error(`✗ ${shot.file} ${vp.tag}`, JSON.stringify(img).slice(0, 200));
    return null;
  }
  const file = path.join(OUT, `${shot.file}-${vp.tag}.png`);
  writeFileSync(file, Buffer.from(img.result.data, 'base64'));
  const kb = Math.round(Buffer.from(img.result.data, 'base64').length / 1024);
  console.log(
    `${path.basename(file).padEnd(34)} ${String(m.vw).padStart(4)}x${String(capH).padStart(5)}  ${kb}KB  ${shot.note}${truncated ? `  [整页 ${m.sh}px，截前 ${MAX_H}]` : ''}`,
  );
  return {
    file: path.basename(file),
    note: shot.note,
    w: m.vw,
    h: capH,
    fullH: m.sh,
    truncated,
    tag: vp.tag,
    fileFull: file,
  };
}

const manifest = [];
for (const vp of VIEWPORTS) {
  console.log(`\n== ${vp.tag} ${vp.width}px ==`);
  for (const shot of SHOTS) {
    if (vp.mobile && !MOBILE_ONLY.has(shot.file)) continue;
    if (ONLY_FILES && !ONLY_FILES.has(shot.file)) continue;
    const r = await capture(shot, vp);
    if (r) manifest.push(r);
  }
}

if (!ONLY_FILES && !process.env.ONLY_TAG) {
  writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
}
console.log(`\n共 ${manifest.length} 张 → ${OUT}`);

ws.close();
child.kill();
