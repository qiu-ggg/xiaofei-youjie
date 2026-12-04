import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url = process.argv[2];
const W = Number(process.argv[3] ?? 1440);
const H = Number(process.argv[4] ?? 900);
const port = 9333;

const profile = await mkdtemp(join(tmpdir(), 'cdp-'));
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`,
  'about:blank',
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);

const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = list.find((t) => t.type === 'page');
const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const logs = [];

ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg.result ?? msg.error);
    pending.delete(msg.id);
    return;
  }
  if (msg.method === 'Runtime.consoleAPICalled') {
    logs.push(`[console.${msg.params.type}] ` + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    logs.push('[exception] ' + (d.exception?.description ?? d.text));
  }
  if (msg.method === 'Network.loadingFailed') {
    logs.push('[net-fail] ' + msg.params.errorText + ' ' + (msg.params.blockedReason ?? ''));
  }
  if (msg.method === 'Network.responseReceived') {
    const r = msg.params.response;
    if (r.status >= 400) logs.push(`[http ${r.status}] ${r.url}`);
  }
});

await new Promise((r) => ws.addEventListener('open', r));
const send = (method, params = {}) =>
  new Promise((res) => {
    const i = ++id;
    pending.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params }));
  });

await send('Page.enable');
await send('Runtime.enable');
await send('Network.enable');
await send('Emulation.setDeviceMetricsOverride', {
  width: W,
  height: H,
  deviceScaleFactor: 1,
  mobile: W < 700,
});
await send('Page.navigate', { url });
await sleep(4000);

const info = await send('Runtime.evaluate', {
  expression: `(() => {
    const app = document.querySelector('#app');
    const html = app ? app.innerHTML : '';
    return JSON.stringify({
      href: location.href,
      appLen: html.length,
      bodyH: document.body.scrollHeight,
      text: (app ? app.innerText : '').slice(0, 160),
      htmlClass: document.documentElement.className,
      h1: (() => {
        const el = document.querySelector('h1');
        if (!el) return 'no h1';
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return { text: el.innerText.slice(0, 40), opacity: cs.opacity, top: Math.round(r.top), h: Math.round(r.height) };
      })(),
      revealCount: document.querySelectorAll('.reveal, .reveal-soft').length,
      revealOff: [...document.querySelectorAll('.reveal, .reveal-soft')].filter(e => getComputedStyle(e).opacity === '0').length,
      cookies: document.cookie,
    });
  })()`,
  returnByValue: true,
});

console.log(info.result.value);
console.log('--- logs ---');
console.log(logs.slice(0, 40).join('\n') || '(none)');

ws.close();
chrome.kill();
process.exit(0);
