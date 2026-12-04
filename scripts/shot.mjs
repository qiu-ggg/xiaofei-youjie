import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { writeFileSync } from 'node:fs';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.argv[2];
const width = Number(process.argv[3] ?? 1440);
const height = Number(process.argv[4] ?? 900);
const out = process.argv[5];
const mobile = width < 700;
const clipY = Number(process.argv[6] ?? -1);
const clickSel = process.argv[7];

const child = spawn(CHROME, [
  '--headless=new',
  '--disable-gpu',
  '--hide-scrollbars',
  '--remote-debugging-port=9334',
  '--user-data-dir=D:/黑客松/xiaofei-youjie/.chrome-cdp',
  'about:blank',
]);

let wsUrl;
for (let i = 0; i < 40; i++) {
  await sleep(250);
  try {
    const r = await fetch('http://127.0.0.1:9334/json/list');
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
const emu = await send('Emulation.setDeviceMetricsOverride', {
  width,
  height,
  deviceScaleFactor: mobile ? 2 : 1,
  mobile,
  screenWidth: width,
  screenHeight: height,
});
console.log('emulation:', JSON.stringify(emu).slice(0, 300));
if (mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true });
await send('Page.navigate', { url });
await sleep(Number(process.env.WAIT_MS ?? 2600));

if (clickSel) {
  const expr = clickSel.startsWith('js:')
    ? clickSel.slice(3)
    : `document.querySelector(${JSON.stringify(clickSel)})?.click()`;
  await send('Runtime.evaluate', { expression: expr });
  await sleep(800);
}

const info = await send('Runtime.evaluate', {
  expression: `JSON.stringify({vw: innerWidth, sw: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight})`,
  returnByValue: true,
});
const meta = JSON.parse(info.result?.result?.value ?? '{}');

const shot = await send('Page.captureScreenshot', {
  format: 'png',
  captureBeyondViewport: true,
  ...(clipY >= 0 ? { clip: { x: 0, y: clipY, width, height, scale: 1 } } : {}),
});

if (!shot.result?.data) {
  console.error('capture failed', JSON.stringify(shot).slice(0, 300));
  ws.close();
  child.kill();
  process.exit(1);
}

writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
console.log(`${out}  vw=${meta.vw} scrollW=${meta.sw} height=${meta.h}`);

ws.close();
child.kill();
