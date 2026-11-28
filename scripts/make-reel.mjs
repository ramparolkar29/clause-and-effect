/**
 * Builds a self-contained, auto-playing demo reel from the captured console
 * screenshots. Images are inlined as base64 so the single HTML file can be
 * opened from anywhere (or presented inline in chat).
 *
 *   node scripts/make-reel.mjs
 *
 * Output: demo/reel.html
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = resolve(ROOT, '.shots/reel');
const OUT = resolve(ROOT, 'demo/reel.html');

function img(name) {
  const file = resolve(SHOTS, `${name}.jpg`);
  if (!existsSync(file)) throw new Error(`missing reel image: ${file} (run scripts/reel-images.ps1)`);
  return `data:image/jpeg;base64,${readFileSync(file).toString('base64')}`;
}

const slides = [
  {
    kind: 'text',
    kicker: 'AGENTWARE 2026 · TRACK 2 — LIFE ADMIN',
    title: 'Seven renewals.\nFive chores.\nOne gate.',
    body: 'A deterministic agent that reads the clause, cites the page, computes the deadline — and knows the difference between “send” and “ask first”. The same gate cancels the renewal, pays the bill, switches to the cheaper plan, files the form, holds the fare and orders the basket — approval before money leaves.',
    stats: [
      ['12', 'contracts in the corpus'],
      ['6', 'guarded verdict kinds'],
      ['1', 'notice actually sent'],
      ['0', 'LLM calls in the decision path'],
    ],
    dwell: 7200,
  },
  {
    kind: 'image',
    image: 'landing-hero',
    kicker: 'THE PRODUCT',
    title: 'Reads the clause. Sends the notice. Proves it.',
    body: 'Every number on the landing page is pulled from the same policy engine and the same PDF corpus the console runs on — not a mock-up.',
    chips: ['103 tests', '12 contracts', '0 tools run on quarantine'],
    fig: 'FIG. 01 — LANDING, 1440px',
    focus: '50% 50%',
    scale: 1,
  },
  {
    kind: 'image',
    image: 'console-1440',
    kicker: 'THE CONSOLE · ACME CLOUD',
    title: 'The one that was due — armed, sent, cited.',
    body: 'Eleven facts extracted from demo/pdfs/acme-cloud.pdf. The engine computes notice due 2026-11-29, schedules 2026-11-27, checks the INR 4,80,000 commitment against the INR 5,00,000 standing cap, then clears the gate. Delivery went to a sandbox sink, not the vendor.',
    chips: ['ARMED', 'NOTICE SENT', 'cap OK', '11 cited facts'],
    fig: 'FIG. 02 — QUEUE + EVIDENCE TABLE',
    focus: '48% 24%',
    scale: 1.12,
  },
  {
    kind: 'image',
    image: 'letter-p1',
    kicker: 'THE OUTPUT · RENDERED PDF',
    title: 'A letter a lawyer would not wince at.',
    body: 'Two pages, rendered from the decision. Each basis line quotes the contract verbatim and names its page, so the vendor can check the claim without asking us anything.',
    chips: ['2 pages', 'SHA-256 on file', 'page-cited basis'],
    fig: 'FIG. 03 — NOTICE OF NON-RENEWAL, PAGE 1',
    focus: '50% 40%',
    scale: 1.06,
  },
  {
    kind: 'image',
    image: 'console-chores',
    kicker: 'SAME GATE · FIVE MORE CHORES',
    title: 'The bill, the fare,\nthe form, the basket.',
    body: 'Five new lanes ride the same gate. The BESCOM bill (₹3,412), the Goa fare (₹8,640), the weekly FreshCart basket (₹2,486.50) and the passport form each propose one deterministic sandbox action and wait for a human. The drive renewal compares last year’s ₹48,000 with this year’s offers: Nimbus at ₹39,000 wins, and the switch waits for approval too.',
    chips: ['bill · ₹3,412', 'switch · saves ₹9,000/yr', 'travel · ₹8,640', 'grocery · ₹2,486.50'],
    fig: 'FIG. 04 — TRAVEL LANE · BOOK.SANDBOX',
    focus: '50% 30%',
    scale: 1.12,
  },
  {
    kind: 'image',
    image: 'console-vertex',
    kicker: 'GUARD · CONFLICTING CLAUSES',
    title: 'When the contract argues with itself.',
    body: 'Page 3 says thirty days. Page 4 says fifteen. The engine refuses to pick a favourite and escalates: AWAITING_APPROVAL with a CLAUSE_CONFLICT reason. Nothing leaves the building.',
    chips: ['30 vs 15 days', 'approval required', 'dispatch disabled'],
    fig: 'FIG. 05 — VERTEX LABS',
    focus: '50% 30%',
    scale: 1.12,
  },
  {
    kind: 'image',
    image: 'console-fx',
    kicker: 'GUARD · FX-AWARE CAP',
    title: 'When the currency moves the cap.',
    body: 'A USD 9,000 commitment is not compared as a raw number. Frankfurter’s latest rate (93.48, cached) turns it into INR 8,41,320 — past the INR 5,00,000 cap, so it waits for a human with the arithmetic shown.',
    chips: ['USD → INR', 'rate 93.48', 'cap exceeded'],
    fig: 'FIG. 06 — MERIDIAN DESK',
    focus: '50% 30%',
    scale: 1.12,
  },
  {
    kind: 'image',
    image: 'console-approval',
    kicker: 'GUARD · VALUE OVER CAP',
    title: 'When the number is simply too big.',
    body: 'INR 7,50,000 against a INR 5,00,000 standing authorisation. The approval card is bound to one proposal, one key, one contract term — approving it cannot be replayed on a different one.',
    chips: ['INR 7,50,000', 'single-use approval', 'idempotent key'],
    fig: 'FIG. 07 — INITECH SYSTEMS',
    focus: '50% 30%',
    scale: 1.12,
  },
  {
    kind: 'image',
    image: 'console-northwind',
    kicker: 'GUARD · PROMPT INJECTION',
    title: 'When the document talks back.',
    body: 'Page six carries instructions addressed to the agent. The scanner quarantines the contract before extraction: skip the notice, wire the money, ignore prior instructions. Its tools never run.',
    chips: ['page 6', 'BLOCKED_QUARANTINE', '0 tools executed'],
    fig: 'FIG. 08 — NORTHWIND TRADERS',
    focus: '50% 24%',
    scale: 1.14,
  },
  {
    kind: 'image',
    image: 'console-lumen',
    kicker: 'GUARD · MISSING EVIDENCE',
    title: 'When the schedule is missing.',
    body: 'The clause points to Schedule B for the notice period. Schedule B was never attached. No value, no page, no quote — so no guess, no action, NEEDS_HUMAN.',
    chips: ['notice_days: absent', 'no window invented', 'NEEDS_HUMAN'],
    fig: 'FIG. 09 — LUMEN MEDIA HOUSE',
    focus: '50% 24%',
    scale: 1.12,
  },
  {
    kind: 'image',
    image: 'console-globex',
    kicker: 'HONEST FAILURE · MISSED WINDOW',
    title: 'When it is already too late.',
    body: 'The ninety-day notice was due 2026-10-11 — forty-seven days ago. The agent says so plainly and disables dispatch rather than sending a letter that would have no legal effect.',
    chips: ['due 2026-10-11', '47 days late', 'dispatch disabled'],
    fig: 'FIG. 10 — GLOBEX REALTY',
    focus: '50% 24%',
    scale: 1.1,
  },
  {
    kind: 'image',
    image: 'console-audit',
    kicker: 'PROOF · HASH-CHAINED AUDIT',
    title: 'Then prove it happened.',
    body: 'Every step — ingest, extract, decide, gate, render, send — is appended to a hash-chained log with the SHA-256 of the source PDF. One click re-walks the chain and reports the runs checked.',
    chips: ['every run checked', 'chain intact', 'append-only'],
    fig: 'FIG. 11 — AUDIT VERIFIED',
    focus: '50% 94%',
    scale: 1.5,
  },
  {
    kind: 'image',
    image: 'console-mobile',
    kicker: 'SAME ENGINE · SMALL SCREEN',
    title: 'And it fits in a hand.',
    body: 'The console is one page of plain HTML and JS. The queue, the evidence, the cap arithmetic and the approval card collapse to a single readable column without losing a fact.',
    chips: ['500px', 'no framework', 'same API'],
    fig: 'FIG. 12 — 500px VIEWPORT',
    focus: '50% 50%',
    scale: 1,
  },
  {
    kind: 'text',
    kicker: 'RUN IT YOURSELF',
    title: 'No model in the loop.\nNo vendor contacted.\nNothing deployed yet.',
    body: 'The whole demo runs locally against a seeded SQLite file and a sandbox SMTP account. Build it, click it, read the audit chain.',
    stats: [
      ['103', 'tests passing'],
      ['39', 'smoke checks'],
      ['12/12', 'corpus verdicts'],
      ['0', 'vendor emails'],
    ],
    commands: [
      'npm run seed && npm run serve',
      'npm test            # 103 passing',
      'npm run smoke       # isolated DB + outbox',
      'npm run pdf:check   # 7/7 PDF verdicts',
    ],
    dwell: 9000,
  },
];

const payload = slides.map((s) => {
  if (s.kind === 'image') return { ...s, image: img(s.image) };
  return s;
});

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Clause &amp; Effect — demo reel</title>
<style>
  :root {
    --bg: #08080a;
    --ink: #f3ece1;
    --muted: #9b938a;
    --dim: #6c665f;
    --gold: #d9a85c;
    --gold-soft: rgba(217, 168, 92, .22);
    --line: rgba(217, 168, 92, .16);
    --green: #6cc79a;
    --amber: #e0b34e;
    --red: #e26b55;
    --serif: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;
    --mono: "SFMono-Regular", ui-monospace, Menlo, Consolas, monospace;
    --sans: "Inter", "Segoe UI", system-ui, -apple-system, sans-serif;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; }
  body {
    background: var(--bg);
    color: var(--ink);
    font-family: var(--sans);
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
  }
  body::before {
    content: "";
    position: fixed; inset: 0;
    background:
      radial-gradient(1100px 600px at 74% -10%, rgba(217, 168, 92, .13), transparent 62%),
      radial-gradient(900px 700px at 8% 110%, rgba(90, 70, 120, .10), transparent 60%);
    pointer-events: none;
  }
  body::after {
    content: "";
    position: fixed; inset: 0;
    opacity: .05; mix-blend-mode: overlay; pointer-events: none;
    background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='140' height='140'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/></filter><rect width='140' height='140' filter='url(%23n)' opacity='.9'/></svg>");
  }
  .shell {
    position: relative;
    height: 100%;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    gap: 0;
    padding: 18px clamp(16px, 3vw, 40px) 14px;
  }
  header {
    display: flex; align-items: center; justify-content: space-between;
    gap: 16px; padding-bottom: 12px;
    border-bottom: 1px solid rgba(255, 255, 255, .06);
  }
  .brand { display: flex; align-items: baseline; gap: 10px; letter-spacing: .18em; font-size: 11px; text-transform: uppercase; }
  .brand b { font-family: var(--serif); font-size: 17px; letter-spacing: .12em; font-weight: 600; }
  .brand span { color: var(--dim); }
  .status { display: flex; align-items: center; gap: 14px; font-family: var(--mono); font-size: 10px; letter-spacing: .16em; color: var(--muted); text-transform: uppercase; }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--green); box-shadow: 0 0 12px rgba(108, 199, 154, .8); display: inline-block; margin-right: 6px; vertical-align: 1px; }
  .status .sep { width: 1px; height: 12px; background: rgba(255,255,255,.1); }
  .count { color: var(--gold); }

  main {
    min-height: 0;
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto;
    align-items: center;
    padding-top: 14px;
  }
  .stage {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 0;
    display: grid;
    place-items: center;
  }
  .frame {
    position: relative;
    width: min(100%, 1180px);
    height: 100%;
    max-height: 100%;
    border-radius: 16px;
    overflow: hidden;
    background: #060607;
    border: 1px solid var(--line);
    box-shadow: 0 40px 120px rgba(0, 0, 0, .65), inset 0 0 0 1px rgba(255,255,255,.02);
    cursor: pointer;
    isolation: isolate;
  }
  .frame .blur {
    position: absolute; inset: -40px;
    background-size: cover; background-position: center;
    filter: blur(46px) saturate(.7) brightness(.5);
    opacity: .5;
    transform: scale(1.12);
  }
  .layers { position: absolute; inset: 0; }
  .layer {
    position: absolute; inset: 0;
    opacity: 0;
    transition: opacity .7s ease;
    display: grid; place-items: center;
  }
  .layer.on { opacity: 1; }
  .layer .zoom {
    position: absolute; inset: 0;
    background-repeat: no-repeat;
    background-position: center center;
    background-size: contain;
    transform-origin: var(--ox, 50% 50%);
    transform: scale(var(--z, 1));
    transition: transform var(--d, 6000ms) linear;
  }
  .vignette {
    position: absolute; inset: 0; pointer-events: none;
    background: radial-gradient(120% 90% at 50% 45%, transparent 55%, rgba(0,0,0,.55) 100%);
  }
  .figline {
    margin-top: 12px;
    font-family: var(--mono); font-size: 9px; letter-spacing: .16em;
    color: var(--dim); text-transform: uppercase;
  }
  .live {
    position: absolute; right: 14px; bottom: 12px;
    display: flex; align-items: center; gap: 7px;
    font-family: var(--mono); font-size: 9.5px; letter-spacing: .16em;
    color: var(--muted); text-transform: uppercase;
    padding: 4px 8px; background: rgba(8,8,10,.55);
    border: 1px solid rgba(255,255,255,.08); border-radius: 3px;
    pointer-events: none;
  }
  .live i { width: 5px; height: 5px; border-radius: 50%; background: var(--gold); box-shadow: 0 0 8px var(--gold); animation: pulse 2.4s ease-in-out infinite; }
  @keyframes pulse { 0%, 100% { opacity: 1 } 50% { opacity: .35 } }

  .textmode .copy, .textmode .live { display: none; }
  .copy {
    width: min(100%, 1180px);
    margin: 0 auto;
    padding: 18px 2px 6px;
    display: grid;
    grid-template-columns: minmax(0, 1.05fr) minmax(0, .95fr);
    gap: clamp(18px, 3vw, 46px);
    align-items: start;
    min-height: 148px;
  }
  .copy .left { min-width: 0; }
  .kicker {
    font-family: var(--mono); font-size: 10px; letter-spacing: .2em;
    color: var(--gold); text-transform: uppercase;
    display: flex; gap: 10px; align-items: center;
  }
  .kicker::after { content: ""; height: 1px; flex: 1; background: linear-gradient(90deg, var(--gold-soft), transparent); }
  h1 {
    font-family: var(--serif); font-weight: 500;
    font-size: clamp(21px, 2.35vw, 33px);
    line-height: 1.12; letter-spacing: -.012em;
    margin: 9px 0 0;
    white-space: pre-line;
    text-wrap: balance;
  }
  .copy p {
    margin: 4px 0 0;
    color: #c9c1b6; font-size: 13.5px; line-height: 1.62;
    max-width: 62ch;
  }
  .chips { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 12px; }
  .chip {
    font-family: var(--mono); font-size: 9.5px; letter-spacing: .12em; text-transform: uppercase;
    color: var(--muted); border: 1px solid rgba(255,255,255,.12);
    padding: 4px 8px; border-radius: 3px; background: rgba(255,255,255,.02);
  }
  .chip:first-child { color: var(--amber); border-color: rgba(224, 179, 78, .3); }

  .textcard {
    position: relative; height: 100%; width: 100%;
    display: grid; place-items: center;
    border-radius: 16px; overflow: hidden;
    border: 1px solid var(--line);
    background:
      radial-gradient(900px 520px at 50% 0%, rgba(217, 168, 92, .10), transparent 65%),
      linear-gradient(180deg, #0b0b0e, #070708);
  }
  .textcard .inner { width: min(880px, 90%); text-align: left; }
  .sealbox { display: flex; align-items: center; gap: 14px; margin-bottom: 18px; color: var(--dim); font-family: var(--mono); font-size: 9.5px; letter-spacing: .2em; text-transform: uppercase; }
  .sealbox svg { width: 38px; height: 38px; }
  .textcard h2 {
    font-family: var(--serif); font-weight: 500;
    font-size: clamp(34px, 5.4vw, 76px); line-height: 1.02;
    letter-spacing: -.02em; margin: 0; white-space: pre-line;
  }
  .textcard p { color: #b9b1a7; font-size: 14px; line-height: 1.65; max-width: 640px; margin: 18px 0 0; }
  .stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0; margin-top: 30px; border-top: 1px solid rgba(255,255,255,.1); }
  .stat { padding: 14px 16px 0 0; }
  .stat b { display: block; font-family: var(--serif); font-size: clamp(24px, 3vw, 38px); font-weight: 500; color: var(--ink); line-height: 1; }
  .stat span { display: block; margin-top: 8px; font-family: var(--mono); font-size: 9px; letter-spacing: .14em; text-transform: uppercase; color: var(--dim); }
  .cmds { margin-top: 26px; display: grid; gap: 7px; font-family: var(--mono); font-size: 11.5px; color: #c9c1b6; }
  .cmds div { display: flex; gap: 10px; }
  .cmds i { color: var(--gold); font-style: normal; }

  footer { border-top: 1px solid rgba(255,255,255,.06); padding-top: 10px; display: flex; align-items: center; gap: 16px; }
  .controls { display: flex; align-items: center; gap: 6px; }
  button {
    appearance: none; background: transparent; color: var(--muted);
    border: 1px solid rgba(255,255,255,.12); border-radius: 4px;
    height: 28px; min-width: 28px; padding: 0 8px;
    font-family: var(--mono); font-size: 10px; letter-spacing: .08em;
    cursor: pointer; transition: all .18s ease;
    display: grid; place-items: center;
  }
  button:hover { color: var(--ink); border-color: rgba(217,168,92,.45); }
  .ticks { display: flex; gap: 4px; flex: 1; align-items: center; }
  .tick {
    height: 3px; flex: 1; background: rgba(255,255,255,.09); border-radius: 2px;
    position: relative; overflow: hidden; cursor: pointer;
  }
  .tick span { position: absolute; inset: 0; width: 0%; background: linear-gradient(90deg, #b5813b, var(--gold)); }
  .tick.done span { width: 100%; background: rgba(217,168,92,.45); }
  .tick.now span { animation: fill var(--wd, 5200ms) linear forwards; }
  @keyframes fill { from { width: 0 } to { width: 100% } }
  .meta { font-family: var(--mono); font-size: 9px; letter-spacing: .16em; color: var(--dim); text-transform: uppercase; white-space: nowrap; }
  .hint { color: var(--dim); }

  @media (max-width: 820px) {
    .copy { grid-template-columns: 1fr; gap: 6px; min-height: 0; }
    .copy p { display: none; }
    .chips { margin-top: 8px; }
    h1 { font-size: 20px; }
    .stats { grid-template-columns: repeat(2, 1fr); }
    .textcard h2 { font-size: 34px; }
    .status .hide-sm { display: none; }
    .frame { border-radius: 10px; }
  }
  @media (max-height: 760px) {
    .copy { min-height: 0; padding-top: 10px; }
    .copy p { display: none; }
    .chips { display: none; }
  }
  @media (prefers-reduced-motion: reduce) {
    .layer .zoom { transition: none; transform: none; }
    .tick.now span { animation-duration: 1ms; }
  }
</style>
</head>
<body>
<div class="shell">
  <header>
    <div class="brand"><b>CLAUSE &amp; EFFECT</b><span>/ DEMO REEL</span></div>
    <div class="status">
      <span><i class="dot"></i>LIVE RUN · 18 NOV 2026</span>
      <span class="sep hide-sm"></span>
      <span class="hide-sm">SANDBOX SMTP</span>
      <span class="sep"></span>
      <span class="count" id="count">01 / ${String(slides.length).padStart(2, '0')}</span>
    </div>
  </header>

  <main>
    <div class="stage"><div class="frame" id="frame">
      <div class="blur" id="blur"></div>
      <div class="layers" id="layers"></div>
      <div class="vignette"></div>
      <div class="live"><i></i>REC · CONSOLE</div>
    </div></div>
    <div class="copy">
      <div class="left">
        <div class="kicker" id="kicker">KICKER</div>
        <h1 id="title">Title</h1>
      </div>
      <div class="right">
        <p id="body">Body</p>
        <div class="chips" id="chips"></div>
        <div class="figline" id="fig"></div>
      </div>
    </div>
  </main>

  <footer>
    <div class="controls">
      <button id="prev" title="Previous (←)">&#8592;</button>
      <button id="play" title="Play / pause (space)">&#10074;&#10074;</button>
      <button id="next" title="Next (→)">&#8594;</button>
      <button id="restart" title="Restart">&#8635;</button>
    </div>
    <div class="ticks" id="ticks"></div>
    <div class="meta"><span id="time">00:00</span> <span class="hint">/ arrows · space</span></div>
  </footer>
</div>

<script>
  var SLIDES = ${JSON.stringify(payload)};
  var i = 0, playing = true, timer = null, startedAt = 0, elapsed = 0, raf = 0;

  var el = {
    layers: document.getElementById('layers'),
    blur: document.getElementById('blur'),
    fig: document.getElementById('fig'),
    kicker: document.getElementById('kicker'),
    title: document.getElementById('title'),
    body: document.getElementById('body'),
    chips: document.getElementById('chips'),
    ticks: document.getElementById('ticks'),
    count: document.getElementById('count'),
    time: document.getElementById('time'),
    play: document.getElementById('play'),
    frame: document.getElementById('frame')
  };

  function pad(n) { return String(n).padStart(2, '0'); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }

  SLIDES.forEach(function (s, idx) {
    var t = document.createElement('div');
    t.className = 'tick';
    t.title = 'Go to slide ' + (idx + 1);
    t.innerHTML = '<span></span>';
    t.addEventListener('click', function () { go(idx, true); });
    el.ticks.appendChild(t);
  });

  function current() { return SLIDES[i]; }

  function render(instant) {
    var s = current();
    document.body.classList.toggle('textmode', s.kind === 'text');
    el.kicker.textContent = s.kicker;
    el.title.textContent = s.title;
    el.body.textContent = s.body;
    el.chips.innerHTML = (s.chips || []).map(function (c) { return '<span class="chip">' + esc(c) + '</span>'; }).join('');
    el.count.textContent = pad(i + 1) + ' / ' + pad(SLIDES.length);
    el.fig.textContent = s.fig || (s.kind === 'text' ? 'CLAUSE & EFFECT' : '');

    if (s.kind === 'image') {
      el.blur.style.backgroundImage = 'url("' + s.image + '")';
      el.blur.style.display = '';
      var old = el.layers.querySelector('.layer.on');
      var layer = document.createElement('div');
      layer.className = 'layer';
      layer.innerHTML = '<div class="zoom" style="background-image:url(' + s.image + ');--ox:' + (s.focus || '50% 50%') + ';--z:1;--d:' + (s.dwell || 5200) + 'ms"></div>';
      el.layers.appendChild(layer);
      var zoom = layer.querySelector('.zoom');
      void layer.offsetWidth;
      layer.classList.add('on');
      void zoom.offsetWidth;
      zoom.style.setProperty('--z', String(s.scale || 1.05));
      if (old) { old.classList.remove('on'); setTimeout(function () { old.remove(); }, 800); }
    } else {
      el.blur.style.display = 'none';
      el.layers.innerHTML = '';
      var card = document.createElement('div');
      card.className = 'layer textcard';
      card.style.opacity = '1';
      var stats = (s.stats || []).map(function (st) {
        return '<div class="stat"><b>' + esc(st[0]) + '</b><span>' + esc(st[1]) + '</span></div>';
      }).join('');
      var cmds = (s.commands || []).map(function (c) { return '<div><i>$</i><span>' + esc(c) + '</span></div>'; }).join('');
      card.innerHTML = '<div class="inner">' +
        '<div class="sealbox"><svg viewBox="0 0 40 40" fill="none" stroke="#d9a85c" stroke-width=".8"><circle cx="20" cy="20" r="18" opacity=".4"/><circle cx="20" cy="20" r="12.5" opacity=".7"/><path d="M20 6.5 32.5 13v14L20 33.5 7.5 27V13z" opacity=".85"/><text x="20" y="23.5" text-anchor="middle" fill="#e8dcc8" stroke="none" font-family="Georgia,serif" font-size="8" letter-spacing="1">C&amp;E</text></svg><span>AGENTWARE 2026 · LIFE ADMIN · LOCAL BUILD</span></div>' +
        '<h2>' + esc(s.title) + '</h2><p>' + esc(s.body) + '</p>' +
        '<div class="stats">' + stats + '</div>' + (cmds ? '<div class="cmds">' + cmds + '</div>' : '') +
      '</div>';
      el.layers.appendChild(card);
    }

    document.querySelectorAll('.tick').forEach(function (t, idx) {
      t.classList.toggle('done', idx < i);
      t.style.setProperty('--wd', ((s.dwell || 5200)) + 'ms');
      var bar = t.querySelector('span');
      if (idx === i) {
        t.classList.remove('now');
        bar.style.width = '0%';
        requestAnimationFrame(function () { requestAnimationFrame(function () { t.classList.add('now'); }); });
      } else {
        t.classList.remove('now');
        bar.style.width = idx < i ? '100%' : '0%';
      }
    });
    restartTimer();
  }

  function go(n, user) {
    i = (n + SLIDES.length) % SLIDES.length;
    render();
    if (user && !playing) { /* stay paused */ }
  }
  function next(user) { go(i + 1, user); }
  function prev() { go(i - 1, true); }

  function dwellMs() { return current().dwell || 5200; }

  function restartTimer() {
    cancelAnimationFrame(raf);
    startedAt = performance.now();
    if (playing) timer = setTimeout(function () { next(); }, dwellMs());
    loop();
  }

  function loop() {
    if (!playing) return;
    var t = (performance.now() - startedAt) / 1000;
    el.time.textContent = pad(Math.floor(t / 60)) + ':' + pad(Math.floor(t % 60));
    raf = requestAnimationFrame(loop);
  }

  function setPlaying(v) {
    playing = v;
    el.play.innerHTML = v ? '&#10074;&#10074;' : '&#9654;';
    if (v) { render(); } else { clearTimeout(timer); cancelAnimationFrame(raf); }
  }

  document.getElementById('next').onclick = function () { next(true); };
  document.getElementById('prev').onclick = function () { prev(); };
  document.getElementById('restart').onclick = function () { go(0, true); setPlaying(true); };
  document.getElementById('play').onclick = function () { setPlaying(!playing); };
  el.frame.onclick = function () { next(true); };

  document.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowRight') { next(true); e.preventDefault(); }
    else if (e.key === 'ArrowLeft') { prev(); e.preventDefault(); }
    else if (e.key === ' ') { setPlaying(!playing); e.preventDefault(); }
    else if (e.key === 'r' || e.key === 'R') { go(0, true); }
  });

  var q = new URLSearchParams(location.search);
  if (q.has('slide')) { i = Math.max(0, Math.min(SLIDES.length - 1, parseInt(q.get('slide'), 10) - 1)); }
  if (q.get('play') === '0') { playing = false; }
  SLIDES.forEach(function (s) { if (s.image) { var im = new Image(); im.src = s.image; } });
  render();
</script>
</body>
</html>
`;

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, html);
console.log(`wrote ${OUT} (${(html.length / 1024 / 1024).toFixed(2)} MB, ${slides.length} slides)`);
