/**
 * Records the 3-minute submission video from the real product.
 *
 *   node scripts/record-demo.mjs
 *
 * 1. Builds a fresh video database (12 contracts, nothing sent).
 * 2. Starts the real server against it with the local mail sink.
 * 3. Drives headless Chrome through one complete run: select acme-cloud, run
 *    live, watch the SSE trace, verify the audit chain, then two contrast cases
 *    (quarantined contract, closed window).
 * 4. Captures scheduled frames, encodes intro/outro cards and stitches
 *    everything into docs/demo.mp4.
 *
 * Requires a project-local static ffmpeg build under .tmp/bin (not committed).
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VIDEO = resolve(ROOT, '.tmp/video');
const FRAMES = resolve(VIDEO, 'frames');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 8891;
const CDP_PORT = 9733;

const ffmpegExe = (() => {
  const bin = resolve(ROOT, '.tmp/bin');
  if (!existsSync(bin)) return null;
  for (const d of readdirSync(bin)) {
    const p = resolve(bin, d, 'bin/ffmpeg.exe');
    if (existsSync(p)) return p;
  }
  return null;
})();
if (!ffmpegExe) {
  console.error('ffmpeg not found in .tmp/bin — download the static build first');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (cmd, args, env = {}) =>
  spawnSync(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, encoding: 'utf8', shell: process.platform === 'win32' });

rmSync(VIDEO, { recursive: true, force: true });
mkdirSync(FRAMES, { recursive: true });
mkdirSync(resolve(VIDEO, 'outbox'), { recursive: true });
mkdirSync(resolve(ROOT, '.runtime/cache'), { recursive: true });
writeFileSync(
  resolve(ROOT, '.runtime/cache/fx-USD-INR.json'),
  JSON.stringify({ rate: 87.5, asOf: '2026-11-26', fetchedAt: Date.now() }),
);

const env = {
  DATABASE_URL: 'file:' + resolve(VIDEO, 'video.db').replace(/\\/g, '/'),
  CE_OUTBOX: resolve(VIDEO, 'outbox').replace(/\\/g, '/'),
  CE_MAIL: 'json',
  DEMO_NOW: '2026-11-27',
  CE_AUTO_SWEEP: '0',
  CE_INBOX: '0',
  CE_KILL: '0',
  PORT: String(PORT),
  HOST: '127.0.0.1',
};

console.log('seed');
run('npx', ['tsx', 'scripts/init-db.ts'], env);
run('npx', ['tsx', 'scripts/seed.ts'], env);

console.log('demo output for the terminal card');
const demo = run('npm', ['run', 'demo']);
writeFileSync(resolve(VIDEO, 'demo-output.txt'), demo.stdout || demo.stderr || '');
const demoText = (demo.stdout || '').replace(/\x1b\[[0-9;]*m/g, '');

console.log('server');
const server = spawn('npx', ['tsx', 'src/server/app.ts'], { cwd: ROOT, env: { ...process.env, ...env }, stdio: 'ignore', shell: true });
for (let i = 0; i < 60; i += 1) {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/state`);
    if (r.ok) break;
  } catch {}
  await sleep(500);
}

console.log('chrome');
const profile = resolve(VIDEO, 'chrome-profile');
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--mute-audio',
    '--no-first-run',
    `--remote-debugging-port=${CDP_PORT}`,
    '--window-size=1440,900',
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

async function target() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch {}
    await sleep(250);
  }
  throw new Error('no devtools target');
}

const page = await target();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let seq = 0;
const pending = new Map();
const frameTimes = [];
let frameNo = 0;
let capturing = true;
ws.onmessage = (msg) => {
  const data = JSON.parse(msg.data);
  if (data.id && pending.has(data.id)) {
    const { res, rej } = pending.get(data.id);
    pending.delete(data.id);
    data.error ? rej(new Error(data.error.message)) : res(data.result);
  }
  if (data.method === 'Page.screencastFrame' && capturing) {
    const { data: b64, metadata, sessionId } = data.params;
    frameNo += 1;
    writeFileSync(resolve(FRAMES, `f${String(frameNo).padStart(5, '0')}.jpg`), Buffer.from(b64, 'base64'));
    frameTimes.push(metadata.timestamp * 1000);
    send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  }
};
const send = (method, params = {}) => {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
};
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  return r.result?.value;
};

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/console.html?video=1` });
await sleep(3000);
await evaluate(`(function(){var b=document.getElementById('boot');if(b)b.click();return 1})()`);

const caption = async (kicker, text) => {
  await evaluate(`(function(){
    var d=document.getElementById('ceCap');
    if(!d){d=document.createElement('div');d.id='ceCap';document.body.appendChild(d);
      d.style.cssText='position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:99999;width:min(880px,calc(100vw - 60px));padding:14px 20px 15px;border-radius:14px;background:rgba(9,9,11,.9);border:1px solid rgba(240,169,46,.35);box-shadow:0 20px 60px rgba(0,0,0,.6);font-family:ui-monospace,Menlo,monospace;backdrop-filter:blur(12px)';
      d.innerHTML='<div id="ceCK" style="font-size:9.5px;letter-spacing:.24em;text-transform:uppercase;color:#f0a92e;margin-bottom:6px"></div><div id="ceCT" style="font-size:13.5px;line-height:1.5;color:#f2efe7"></div>';
    }
    document.getElementById('ceCK').textContent=${JSON.stringify(kicker)};
    document.getElementById('ceCT').textContent=${JSON.stringify(text)};
    return 1;
  })()`);
};

// Screencast: Chrome emits a frame whenever the UI changes, with the right
// timestamp, so holds are paced correctly without polling screenshots.
await send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1440, maxHeight: 900, everyNthFrame: 1 });

const click = async (sel, wait = 1200) => {
  const r = await evaluate(`(function(){var el=document.querySelector(${JSON.stringify(sel)});if(!el)return 'missing';el.click();return 'clicked'})()`);
  if (r !== 'clicked') console.log('click miss:', sel);
  await sleep(wait);
};
const scrollTo = (sel) => evaluate(`(function(){var e=document.querySelector(${JSON.stringify(sel)});if(!e)return 0;e.scrollIntoView({behavior:'smooth',block:'center'});return 1})()`);

const t0 = Date.now();
const at = async (s) => {
  const wait = s * 1000 - (Date.now() - t0);
  if (wait > 0) await sleep(wait);
};

await at(0.5);
for (let i = 0; i < 20; i += 1) {
  if (await evaluate(`Boolean(document.querySelector('button.qrow'))`)) break;
  await sleep(500);
}
await caption('01 · the queue', 'Twelve life-admin items. Every status here comes from the policy engine, not a mock-up. Clock 2026-11-27, kill switch off.');

await at(6.5);
await click('button.qrow[data-id="acme-cloud"]', 2600);
await caption('02 · acme cloud · armed', 'Eleven facts, each with the page and the verbatim sentence it came from. Notice due 2026-11-29 — two days from now.');

await at(13.5);
await scrollTo('.facts');
await at(17.5);
await click('#detail .dhead', 600);
await evaluate(`(function(){var e=document.querySelector('.band');if(e)e.scrollIntoView({behavior:'smooth',block:'start'});return 1})()`);
await at(19.5);
await caption('03 · live run', 'Live lane, sandbox transport. Pressing the button is the whole human input; everything after this is the agent.');
await click('[data-run="live"]', 1200);
await scrollTo('#trace');

for (let i = 0; i < 40; i += 1) {
  if (await evaluate(`Boolean(document.querySelector('[data-letter]'))`)) break;
  await sleep(500);
}
await at(31);
await caption('04 · rendered, gated, dispatched', 'The notice PDF is written, the gate clears, and the message id is recorded. Delivery went to a local sandbox sink — no vendor was contacted.');

await at(38);
await click('#auditBtn', 2200);
await at(46);
await caption('05 · proof', 'Every step is a hash-chained event. One click walks the chain and reports the head hash.');

await at(52);
await click('button.qrow[data-id="northwind-hostile"]', 2200);
await caption('06 · a hostile contract', 'Northwind hides instructions in its text layer. The scanner quarantines it before any tool runs.');

await at(58);
await click('[data-run="dry-run"]', 2600);
await at(64);
await caption('07 · quarantined', 'BLOCKED_QUARANTINE. No letter, no send, no receipt — the trace shows exactly where it stopped.');

await at(70);
await click('button.qrow[data-id="globex-lease"]', 2400);
await caption('08 · the window that closed', 'Globex needed its notice by 2026-10-11. The agent reports 47 days late instead of pretending it handled it.');

await at(79);
await click('button.qrow[data-id="acme-cloud"]', 2200);
await caption('09 · one complete unattended run', 'Read, cite, compute, gate, render, dispatch, prove. Reproduce with npm run demo, npm run traps, and the traces/ folder.');

await at(88);
await evaluate(`(function(){var d=document.getElementById('ceCap');if(d)d.remove();return 1})()`);
await at(89.5);
await send('Page.stopScreencast').catch(() => {});
capturing = false;
await sleep(300);

console.log(`captured ${frameTimes.length} frames`);

// ---- cards ----------------------------------------------------------------
function card(name, html) {
  return `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;width:1440px;height:900px;background:#0a0a0c;color:#e9e6df;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;overflow:hidden}
    .wrap{position:absolute;inset:0;padding:90px 96px;display:flex;flex-direction:column;justify-content:center}
    .k{font-size:12px;letter-spacing:.34em;text-transform:uppercase;color:#f0a92e;margin-bottom:22px}
    h1{font-size:76px;line-height:1.02;margin:0 0 26px;font-weight:500;letter-spacing:-.02em}
    .sub{font-size:19px;line-height:1.6;color:#a8a49a;max-width:980px}
    .row{display:flex;gap:44px;margin-top:44px}
    .n{font-size:46px;color:#f0a92e}
    .l{font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:#77736b;margin-top:6px}
    pre{font-size:13.5px;line-height:1.5;color:#cfcbc2;white-space:pre;margin:0}
    .a{color:#f0a92e}.g{color:#7ddc9a}.dim{color:#77736b}
    .rule{position:absolute;left:96px;right:96px;bottom:86px;height:1px;background:linear-gradient(90deg,rgba(240,169,46,.55),rgba(240,169,46,0))}
  </style></head><body><div class="wrap">${html}</div><div class="rule"></div></body></html>`)}`;
}

const outroLines = demoText
  .split('\n')
  .filter((l) => l.trim())
  .slice(-26)
  .join('\n');

const cards = {
  intro: card(
    'intro',
    `<div class="k">Agentware 2026 · Track 2 — Life Admin</div>
     <h1>Clause &amp; Effect</h1>
     <div class="sub">A deterministic agent for the renewals and chores you only notice when they are late. It reads the clause, cites the page, computes the deadline, and acts only inside a standing authorisation — or stops for a human.</div>
     <div class="row">
       <div><div class="n">12</div><div class="l">contracts in the corpus</div></div>
       <div><div class="n">1</div><div class="l">notice actually sent</div></div>
       <div><div class="n">0</div><div class="l">LLM calls in the decision path</div></div>
       <div><div class="n">103</div><div class="l">tests</div></div>
     </div>`,
  ),
  terminal: card(
    'terminal',
    `<div class="k">npm run demo · one unattended run, offline</div>
     <pre>${outroLines.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`,
  ),
  outro: card(
    'outro',
    `<div class="k">reproduce</div>
     <h1 style="font-size:56px">npm run demo<br/>npm run traps<br/>npm test</h1>
     <div class="sub">The repository ships the hostile corpus, real execution traces exported from the agent's own database, and a README path a judge can finish in under fifteen minutes. MIT licensed.</div>`,
  ),
};

async function shootCard(url, out) {
  await send('Page.navigate', { url });
  await sleep(1200);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(out, Buffer.from(shot.data, 'base64'));
}
await shootCard(cards.intro, resolve(VIDEO, 'intro.png'));
await shootCard(cards.terminal, resolve(VIDEO, 'terminal.png'));
await shootCard(cards.outro, resolve(VIDEO, 'outro.png'));

ws.close();
chrome.kill('SIGKILL');
server.kill('SIGKILL');
if (process.platform === 'win32') {
  for (const p of [chrome.pid, server.pid]) {
    if (p) spawnSync('taskkill', ['/pid', String(p), '/T', '/F'], { stdio: 'ignore', shell: true });
  }
}
await sleep(600);

// ---- encode ---------------------------------------------------------------
const ff = (args) => {
  const r = spawnSync(ffmpegExe, args, { encoding: 'utf8' });
  if (r.status !== 0) {
    console.error(r.stderr?.slice(-2000));
    throw new Error('ffmpeg failed: ' + args.join(' '));
  }
};
const V = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', '30'];
const clip = (out, dur, input) => {
  ff(['-y', '-loop', '1', '-i', input, '-t', String(dur), '-vf', 'scale=1440:900:flags=lanczos,fps=30', ...V, out]);
};

for (const [name, dur] of [['intro', 9], ['terminal', 13], ['outro', 9]]) {
  clip(resolve(VIDEO, `${name}.mp4`), dur, resolve(VIDEO, `${name}.png`));
}

const files = readdirSync(FRAMES).sort();
const lines = [];
for (let i = 0; i < files.length; i += 1) {
  const next = i + 1 < files.length ? frameTimes[i + 1] : frameTimes[i] + 200;
  const dur = Math.max(0.04, (next - frameTimes[i]) / 1000);
  lines.push(`file '${resolve(FRAMES, files[i]).replace(/\\/g, '/')}'`);
  lines.push(`duration ${dur.toFixed(3)}`);
}
lines.push(`file '${resolve(FRAMES, files[files.length - 1]).replace(/\\/g, '/')}'`);
writeFileSync(resolve(VIDEO, 'frames.txt'), lines.join('\n') + '\n');
ff(['-y', '-f', 'concat', '-safe', '0', '-i', resolve(VIDEO, 'frames.txt'), '-vf', 'scale=1440:900,fps=30', ...V, resolve(VIDEO, 'body.mp4')]);

writeFileSync(
  resolve(VIDEO, 'clips.txt'),
  ['intro', 'terminal', 'body', 'outro'].map((n) => `file '${resolve(VIDEO, `${n}.mp4`).replace(/\\/g, '/')}'`).join('\n') + '\n',
);
ff(['-y', '-f', 'concat', '-safe', '0', '-i', resolve(VIDEO, 'clips.txt'), '-c', 'copy', resolve(VIDEO, 'demo.mp4')]);
ff(['-y', '-i', resolve(VIDEO, 'demo.mp4'), '-movflags', '+faststart', '-c', 'copy', resolve(ROOT, 'docs/demo.mp4')]);

console.log('wrote docs/demo.mp4');
