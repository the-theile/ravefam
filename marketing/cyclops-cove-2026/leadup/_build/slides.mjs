// Builds the Cyclops Cove 4 lead-up feed carousel (5 slides, 1080×1350) as HTML,
// then renders it to ../slide-N.jpg with Playwright. Screens in ./shots come from
// capture.js (real Lineup Explorer pages + real app UI on the demo-crew harness).
// Run from the repo root: node marketing/cyclops-cove-2026/leadup/_build/slides.mjs
import { writeFileSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '..');
const WEBFONTS = pathToFileURL(path.resolve(HERE, '../../../../webfonts')).href;
mkdirSync(path.join(HERE, 'html'), { recursive: true }); // scratch, removed after render

const BG = '#050509', PINK = '#FF2D78', CYAN = '#00F5FF', GREEN = '#39FF14';
const glow = (c, a = '0.6') => `text-shadow:0 0 12px ${c},0 0 38px ${c},0 0 80px rgba(${hexRgb(c)},${a})`;
function hexRgb(h) { const n = parseInt(h.slice(1), 16); return `${n >> 16},${(n >> 8) & 255},${n & 255}`; }

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@500;700&display=swap');
@font-face { font-family: 'Urbanist'; font-weight: 800 900; src: url(${WEBFONTS}/urbanist-latin-800-900.woff2) format('woff2'); }
* { box-sizing: border-box; margin: 0; }
html, body { width: 1080px; height: 1350px; }
body { position: relative; overflow: hidden; background: ${BG}; color: #f4f2fa; font-family: 'Urbanist', sans-serif; }
.bg { position: absolute; inset: 0; background:
  radial-gradient(820px 640px at 0% 0%, rgba(${hexRgb(PINK)},0.20), transparent 62%),
  radial-gradient(860px 720px at 100% 100%, rgba(${hexRgb(CYAN)},0.16), transparent 62%), ${BG}; }
.grid { position: absolute; inset: 0; background-image: linear-gradient(rgba(255,255,255,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.035) 1px, transparent 1px);
  background-size: 54px 54px; -webkit-mask-image: radial-gradient(120% 90% at 50% 0%, #000 30%, transparent 80%); }
.top { position: absolute; top: 54px; left: 64px; right: 64px; display: flex; justify-content: space-between; align-items: center; z-index: 3; }
.brand { display: flex; align-items: center; gap: 14px; font-weight: 900; font-size: 34px; }
.brand img { width: 50px; height: 50px; }
.g { color: ${GREEN}; }
.mono { font-family: 'JetBrains Mono', monospace; font-weight: 700; text-transform: uppercase; letter-spacing: 0.14em; }
.tag { font-size: 21px; padding: 11px 20px; border-radius: 999px; border: 1.5px solid rgba(${hexRgb(CYAN)},0.55); color: ${CYAN}; background: rgba(5,5,9,0.7); }
.label { font-size: 24px; color: ${CYAN}; }
h1 { font-weight: 900; line-height: 0.95; letter-spacing: -0.015em; color: #fff; }
.copy { position: absolute; left: 64px; right: 64px; top: 158px; display: flex; flex-direction: column; gap: 22px; z-index: 2; }
.phone { position: absolute; border-radius: 64px; padding: 14px; background: #0c0b14;
  border: 2px solid rgba(255,255,255,0.16); box-shadow: 0 40px 120px -24px rgba(${hexRgb(PINK)},0.5), 0 0 0 10px rgba(255,255,255,0.025); }
.phone.c { box-shadow: 0 40px 120px -24px rgba(${hexRgb(CYAN)},0.45), 0 0 0 10px rgba(255,255,255,0.025); }
.phone.gr { box-shadow: 0 40px 120px -24px rgba(${hexRgb(GREEN)},0.35), 0 0 0 10px rgba(255,255,255,0.025); }
.phone .screen { border-radius: 51px; overflow: hidden; background: ${BG}; }
.phone .screen img { display: block; width: 100%; height: 100%; object-fit: cover; }
.callout { position: absolute; z-index: 4; font-weight: 900; color: ${BG}; background: ${GREEN}; border-radius: 22px; padding: 18px 30px;
  box-shadow: 0 0 0 4px rgba(5,5,9,0.9), 0 0 40px rgba(${hexRgb(GREEN)},0.7); transform: rotate(-4deg); }
.cap { position: absolute; font-size: 20px; color: #b9b4cc; text-align: center; }
.foot { position: absolute; left: 0; right: 0; bottom: 0; height: 96px; display: flex; align-items: center; justify-content: space-between; padding: 0 64px; z-index: 5;
  background: linear-gradient(0deg, rgba(5,5,9,0.98), rgba(5,5,9,0.85)); border-top: 1px solid rgba(255,255,255,0.1); font-size: 20px; color: #b9b4cc; }
.foot b { color: ${GREEN}; }
.dots { display: flex; gap: 10px; }
.dots i { width: 13px; height: 13px; border-radius: 50%; background: rgba(255,255,255,0.22); }
.dots i.on { background: ${PINK}; box-shadow: 0 0 14px ${PINK}; }
`;

const SLIDES = [];
const slide = (body, { tag = null, foot = true } = {}) => SLIDES.push({ body, tag, foot });
function frame(s, idx, count) {
  const dots = Array.from({ length: count }, (_, i) => `<i class="${i === idx ? 'on' : ''}"></i>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>
<div class="bg"></div><div class="grid"></div>
<div class="top"><div class="brand"><img src="../brand-mark.svg" alt=""><span>Rave<span class="g">FAM</span></span></div>${s.tag ? `<div class="tag mono">${s.tag}</div>` : ''}</div>
${s.body}
${s.foot ? `<div class="foot"><span class="mono">myravefam.com</span><span class="dots">${dots}</span></div>` : ''}
</body></html>`;
}
// Phone frame; the 390×844 shot is cropped to h px of screen height at object-position pos.
const phone = (shot, { left, top, w = 500, h = 860, pos = 'top', cls = '' }) =>
  `<div class="phone ${cls}" style="left:${left}px;top:${top}px;width:${w}px"><div class="screen" style="height:${h}px"><img src="../shots/${shot}" style="object-position:${pos}"></div></div>`;

// 1. Hook over the Explorer hub, searched down to Cyclops Cove 4
slide(`<div class="copy" style="top:150px">
  <div class="label mono">Cyclops Cove 4 · Dec 4–6 · Boca Raton, FL</div>
  <h1 style="font-size:116px"><span style="color:${PINK};${glow(PINK)}">3 DAYS</span> TO<br>THE COVE.</h1>
  <h1 style="font-size:78px;color:${CYAN};${glow(CYAN, '0.5')}">IS YOUR CREW LOCKED?</h1></div>
  ${phone('explorer-search.png', { left: 270, top: 640, w: 540, h: 760, pos: 'center 52%', cls: 'c' })}`, { tag: 'Lineup Explorer' });

// 2. The Cyclops Cove 4 lineup list + "Free. No login."
slide(`<div class="copy">
  <div class="label mono">49 artists · Fri · Sat · Sun</div>
  <h1 style="font-size:96px">The whole lineup.<br><span style="color:${CYAN};${glow(CYAN, '0.45')}">By day.</span></h1></div>
  ${phone('explorer-list.png', { left: 250, top: 470, w: 580, h: 900, pos: 'top' })}
  <div class="callout" style="left:610px;top:430px;font-size:52px">Free. No login.</div>`, { tag: 'Lineup Explorer' });

// 3. Game Plan: the rave card + the crew's task list
slide(`<div class="copy">
  <div class="label mono">Game Plan · Cyclops Cove 4</div>
  <h1 style="font-size:92px">Plan the weekend<br><span style="color:${PINK};${glow(PINK, '0.45')}">together.</span></h1></div>
  ${phone('gameplan.png', { left: 56, top: 470, w: 470, h: 700, pos: 'center 0%' })}
  <div class="cap mono" style="left:56px;width:470px;top:1236px">Who's going · countdown</div>
  ${phone('gameplan-tasks.png', { left: 554, top: 470, w: 470, h: 700, pos: 'center 35%', cls: 'c' })}
  <div class="cap mono" style="left:554px;width:470px;top:1236px">Tasks · roles · rides</div>`, { tag: 'Game Plan', foot: false });

// 4. "Where do we meet?" crew poll
slide(`<div class="copy">
  <div class="label mono">Fam Poll · crew decisions</div>
  <h1 style="font-size:104px">“Where do<br>we meet?”</h1>
  <div style="font-size:36px;font-weight:800;color:#c9c4dc">Drop a poll. The crew votes. Settled.</div></div>
  ${phone('poll.png', { left: 250, top: 600, w: 580, h: 800, pos: 'center 30%', cls: 'gr' })}`, { tag: 'Polls' });

// 5. CTA
slide(`
  <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:40px;padding:0 80px">
    <img src="../brand-mark.svg" style="width:160px;height:160px;filter:drop-shadow(0 0 30px rgba(57,255,20,0.45))" alt="">
    <div class="label mono" style="color:${PINK}">Cyclops Cove 4 · Dec 4–6</div>
    <h1 style="font-size:108px">Lock in<br>your crew.</h1>
    <img src="../appstore-badge.svg" style="height:116px;margin-top:6px" alt="Download on the App Store">
    <div style="font-weight:900;font-size:86px;color:${GREEN};${glow(GREEN, '0.55')}">myravefam.com</div>
    <div class="mono" style="font-size:30px;color:${CYAN}">Link in bio.</div>
  </div>`, { foot: false });

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const page = await browser.newPage({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 1 });
for (const [i, s] of SLIDES.entries()) {
  const id = `slide-${i + 1}`;
  const file = path.join(HERE, 'html', id + '.html');
  writeFileSync(file, frame(s, i, SLIDES.length));
  await page.goto(pathToFileURL(file).href, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const fonts = await page.evaluate(() => [document.fonts.check('900 40px Urbanist'), document.fonts.check('700 20px "JetBrains Mono"')]);
  if (!fonts.every(Boolean)) throw new Error(`Fonts missing on ${id} (Urbanist, JetBrains Mono): ${fonts}`);
  await page.waitForTimeout(150);
  const out = path.join(OUT, id + '.jpg');
  await page.screenshot({ path: out, type: 'jpeg', quality: 92 });
  const mb = statSync(out).size / 1e6;
  if (mb >= 8) throw new Error(`${id}.jpg is ${mb.toFixed(2)} MB (limit 8 MB)`);
  console.log(`${id}.jpg ${mb.toFixed(2)} MB`);
}
await browser.close();
rmSync(path.join(HERE, 'html'), { recursive: true, force: true });
console.log(`Rendered ${SLIDES.length} slides to ${OUT}`);
