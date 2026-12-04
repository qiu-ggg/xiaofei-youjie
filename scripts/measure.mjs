import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.argv[2] ?? 'http://127.0.0.1:5180/?motion=off#/';
const width = Number(process.argv[3] ?? 390);
const height = Number(process.argv[4] ?? 844);

const child = spawn(CHROME, [
  '--headless=new',
  '--disable-gpu',
  '--hide-scrollbars',
  '--remote-debugging-port=9333',
  '--user-data-dir=D:/黑客松/xiaofei-youjie/.chrome-cdp',
  `--window-size=${width},${height}`,
  url,
]);

let wsUrl;
for (let i = 0; i < 40; i++) {
  await sleep(250);
  try {
    const r = await fetch('http://127.0.0.1:9333/json/list');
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

await sleep(1200);
await send('Emulation.setDeviceMetricsOverride', {
  width,
  height,
  deviceScaleFactor: 1,
  mobile: width < 700,
});
await send('Page.enable');
await send('Page.reload', { ignoreCache: true });
await sleep(2400);

const expr = `(() => {
  const vw = window.innerWidth;
  const bad = [...document.querySelectorAll('body *')]
    .map(el => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0 && r.right > vw + 1)
    .slice(0, 12)
    .map(({ el, r }) => el.tagName.toLowerCase() + ' [' + (el.className && el.className.toString ? el.className.toString().slice(0, 70) : '') + '] w=' + Math.round(r.width) + ' right=' + Math.round(r.right));
  return JSON.stringify({
    vw,
    scrollWidth: document.documentElement.scrollWidth,
    bodyScroll: document.body.scrollWidth,
    bad
  }, null, 2);
})()`;

const out = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
console.log(out.result?.result?.value ?? JSON.stringify(out));

ws.close();
child.kill();
