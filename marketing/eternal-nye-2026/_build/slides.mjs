// Builds the Eternal NYE set-times feed carousel (5 slides, 1080×1350) as HTML,
// then renders it to ../slideN.png with Playwright. The two timetable slides
// read the official times straight from the page's ACTS
// (lineup-explorer/eternal-nye-2026.html), so they always match the explorer.
// Screens in ./shots come from capture.js (the real explorer page).
// Run from the repo root: node marketing/eternal-nye-2026/_build/slides.mjs
import { writeFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '..');
mkdirSync(path.join(HERE, 'html'), { recursive: true }); // scratch, removed after render

const PINK = '#ff2d95', CYAN = '#00f5ff', GREEN = '#39FF14';
const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;700&family=Urbanist:wght@700;800;900&display=swap');
* { box-sizing: border-box; margin: 0; }
html, body { width: 1080px; height: 1350px; }
body { position: relative; overflow: hidden; background: #07050c; color: #f3eefb; font-family: 'Space Grotesk', sans-serif; }
.bg { position: absolute; inset: 0; background:
  radial-gradient(900px 700px at 0% 0%, rgba(255,45,149,0.30), transparent 60%),
  radial-gradient(900px 750px at 100% 100%, rgba(0,245,255,0.22), transparent 60%), #07050c; }
.grid { position: absolute; inset: 0; background-image: linear-gradient(rgba(160,140,220,0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(160,140,220,0.06) 1px, transparent 1px);
  background-size: 54px 54px; -webkit-mask-image: radial-gradient(120% 90% at 50% 0%, #000 30%, transparent 80%); }
.top { position: absolute; top: 56px; left: 64px; right: 64px; display: flex; justify-content: space-between; align-items: center; }
.brand { display: flex; align-items: center; gap: 14px; font-family: 'Urbanist'; font-weight: 800; font-size: 34px; }
.brand img { width: 52px; height: 52px; }
.brand .g { color: ${GREEN}; }
.tag { font-family: 'Urbanist'; font-weight: 800; font-size: 24px; letter-spacing: 0.16em; padding: 12px 22px; border-radius: 999px;
  border: 1.5px solid rgba(243,238,251,0.35); background: rgba(12,8,24,0.6); }
.eyebrow { font-family: 'Urbanist'; font-weight: 800; font-size: 28px; letter-spacing: 0.24em; text-transform: uppercase; color: ${CYAN}; }
h1 { font-family: 'Urbanist'; font-weight: 900; line-height: 0.98; letter-spacing: -0.01em; font-size: 100px;
  background: linear-gradient(100deg, ${PINK} 0%, #c85cff 50%, ${CYAN} 100%); -webkit-background-clip: text; background-clip: text; color: transparent;
  filter: drop-shadow(0 0 28px rgba(255,45,149,0.35)); }
.sub { font-size: 34px; line-height: 1.34; color: #cfc6ea; }
.sub b { color: #fff; }
.copy { position: absolute; left: 64px; right: 64px; top: 170px; display: flex; flex-direction: column; gap: 20px; }
.phone { position: absolute; width: 520px; border-radius: 68px; padding: 15px; background: #0d0a18;
  border: 2px solid rgba(243,238,251,0.18); box-shadow: 0 40px 120px -20px rgba(255,45,149,0.45), 0 0 0 10px rgba(255,255,255,0.03); }
.phone.c { box-shadow: 0 40px 120px -20px rgba(0,245,255,0.40), 0 0 0 10px rgba(255,255,255,0.03); }
.phone .screen { border-radius: 54px; overflow: hidden; background: #07050c; }
.phone .screen img { display: block; width: 100%; object-fit: cover; height: 100%; }
.cap { position: absolute; font-family: 'Urbanist'; font-weight: 800; font-size: 26px; letter-spacing: 0.14em; text-transform: uppercase; color: #cfc6ea; text-align: center; }
.foot { position: absolute; left: 0; right: 0; bottom: 0; height: 104px; display: flex; align-items: center; justify-content: space-between; padding: 0 64px;
  background: linear-gradient(0deg, rgba(7,5,12,0.97), rgba(7,5,12,0.8)); border-top: 1px solid rgba(243,238,251,0.12); font-size: 26px; color: #cfc6ea; }
.foot b { color: ${GREEN}; font-weight: 700; }
.dots { display: flex; gap: 10px; }
.dots i { width: 14px; height: 14px; border-radius: 50%; background: rgba(243,238,251,0.25); }
.dots i.on { background: ${CYAN}; box-shadow: 0 0 14px ${CYAN}; }
.note { font-size: 26px; color: #a79fc4; }
`;

const SLIDES = [];
const slide = (id, tag, body, { foot = true } = {}) => SLIDES.push({ id, tag, body, foot });
function frame(s, idx, count) {
  const dots = Array.from({ length: count }, (_, i) => `<i class="${i === idx ? 'on' : ''}"></i>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>
<div class="bg"></div><div class="grid"></div>
<div class="top"><div class="brand"><img src="../brand-mark.svg" alt=""><span>Rave<span class="g">FAM</span></span></div>${s.tag ? `<div class="tag">${s.tag}</div>` : ''}</div>
${s.body}
${s.foot ? `<div class="foot"><span>Plan it free at <b>myravefam.com</b></span><span class="dots">${dots}</span></div>` : ''}
</body></html>`;
}
// Phone frame: shot is cropped to h px of screen height, starting at object-position pos.
const phone = (shot, { left, top, w = 520, h = 900, pos = 'top', cls = '' }) =>
  `<div class="phone ${cls}" style="left:${left}px;top:${top}px;width:${w}px"><div class="screen" style="height:${h}px"><img src="../shots/${shot}" style="object-position:${pos}"></div></div>`;

// Official times from the explorer page's ACTS block.
const pageSrc = readFileSync(path.resolve(HERE, '../../../lineup-explorer/eternal-nye-2026.html'), 'utf8');
const actsSrc = /const ACTS = (\[[\s\S]*?\n  \]);/.exec(pageSrc)[1];
const ACTS = new Function('return ' + actsSrc)();
const fmt = (iso) => { const [h, m] = iso.slice(11, 16).split(':').map(Number); return { t: ((h + 11) % 12 + 1) + (m ? ':' + String(m).padStart(2, '0') : ''), ap: h < 12 ? 'AM' : 'PM' }; };
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
function stageCol(day, stage, color) {
  const sets = ACTS.filter((a) => a.start && a.start.startsWith(day) && a.stage === stage).sort((a, b) => a.start < b.start ? -1 : 1);
  const rows = sets.map((a) => {
    const { t, ap } = fmt(a.start);
    const [lead, ...rest] = a.name.split(/\s+b2b\s+/i);
    const name = rest.length ? `${esc(lead)} <span class="b2b">b2b</span> ${rest.map(esc).join(' <span class="b2b">b2b</span> ')}` : esc(a.name);
    return `<div class="row${a.hl ? ' hl' : ''}"><div class="t">${t}<small>${ap}</small></div><div class="n">${name}</div></div>`;
  }).join('');
  return `<div class="col"><div class="stage" style="--sc:${color}"><i></i>${stage}</div>${rows}</div>`;
}
const TT_CSS = `<style>
.tt { position: absolute; left: 48px; right: 48px; top: 300px; bottom: 128px; display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }
.col { background: rgba(12,8,24,0.62); border: 1.5px solid rgba(243,238,251,0.12); border-radius: 28px; padding: 22px 22px 10px; }
.stage { display: flex; align-items: center; gap: 12px; font-family: Urbanist; font-weight: 900; font-size: 30px; letter-spacing: 0.1em; text-transform: uppercase; margin-bottom: 8px; color: #fff; }
.stage i { width: 16px; height: 16px; border-radius: 50%; background: var(--sc); box-shadow: 0 0 14px var(--sc); }
.row { display: grid; grid-template-columns: 96px 1fr; gap: 12px; align-items: center; padding: 15px 0; border-top: 1px solid rgba(243,238,251,0.08); }
.row .t { font-family: Urbanist; font-weight: 800; font-size: 30px; color: ${CYAN}; line-height: 1; }
.row .t small { display: block; font-size: 15px; letter-spacing: 0.18em; color: #a79fc4; margin-top: 4px; }
.row .n { font-weight: 700; font-size: 27px; line-height: 1.16; color: #f3eefb; }
.row .b2b { font-weight: 500; font-size: 20px; color: #a79fc4; }
.row.hl .n { color: #fff; text-shadow: 0 0 18px rgba(255,45,149,0.8); }
.row.hl .t { color: ${PINK}; }
</style>`;
const timetable = (day, title, eyebrow) => `${TT_CSS}<div class="copy" style="top:150px;gap:10px">
  <div class="eyebrow">${eyebrow}</div><h1 style="font-size:96px">${title}</h1></div>
  <div class="tt">${stageCol(day, 'Nexus Stage', '#ff9f1c')}${stageCol(day, 'Limbo Stage', '#2ee6c5')}</div>`;

// 1. Title card
slide('slide1', null, `
  <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:34px">
    <div class="eyebrow" style="font-size:30px">Dec 30–31 · Orlando Amphitheater</div>
    <div style="font-family:Urbanist;font-weight:900;line-height:0.9;letter-spacing:-0.02em">
      <div style="font-size:190px;color:#fff;text-shadow:0 0 12px ${PINK},0 0 40px ${PINK},0 0 90px rgba(255,45,149,0.7)">Eternal</div>
      <div style="font-size:190px;color:#fff;text-shadow:0 0 12px ${PINK},0 0 40px ${PINK},0 0 90px rgba(255,45,149,0.7)">NYE</div>
      <div style="font-size:120px;margin-top:40px;color:#fff;text-shadow:0 0 12px ${CYAN},0 0 44px ${CYAN},0 0 100px rgba(0,245,255,0.7)">Set times<br>are out</div>
    </div>
    <div class="sub" style="font-size:36px">Swipe for both nights, both stages. ⏰</div>
  </div>`);

// 2–3. Timetables
slide('slide2', 'NIGHT 1', timetable('2026-12-30', 'Wed · Dec 30', 'Knock2 closes the Nexus'));
slide('slide3', 'NIGHT 2', timetable('2026-12-31', 'Thu · Dec 31', 'Zeds Dead takes us into 2027'));

// 4. Explorer + My schedule (real page)
slide('slide4', 'LINEUP EXPLORER', `<div class="copy">
  <div class="eyebrow">Build your night</div>
  <h1 style="font-size:84px">Pick your sets.<br>See the clashes.</h1>
  <div class="sub">Tap 📋 on every set you want. <b>My schedule</b> lines up your night and flags every overlap.</div></div>
  ${phone('explorer.png', { left: 64, top: 590, w: 460, h: 820, pos: 'center 8%' })}
  ${phone('schedule.png', { left: 556, top: 550, w: 460, h: 860, pos: 'center 4%', cls: 'c' })}`);

// 5. CTA
slide('slide5', null, `
  <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:44px;padding:0 80px">
    <img src="../brand-mark.svg" style="width:170px;height:170px;filter:drop-shadow(0 0 30px rgba(57,255,20,0.45))" alt="">
    <h1 style="font-size:104px">Your crew.<br>One NYE plan.</h1>
    <div class="sub">Set times, crew picks, RSVPs and polls. Free for the FAM.</div>
    <img src="../appstore-badge.svg" style="height:120px;margin-top:10px" alt="Download on the App Store">
    <div style="font-family:Urbanist;font-weight:900;font-size:84px;color:${GREEN};text-shadow:0 0 14px ${GREEN},0 0 46px rgba(57,255,20,0.6)">myravefam.com</div>
    <div class="note">Full set times · link in bio</div>
  </div>`, { foot: false });

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const page = await browser.newPage({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 1 });
for (const [i, s] of SLIDES.entries()) {
  const file = path.join(HERE, 'html', s.id + '.html');
  writeFileSync(file, frame(s, i, SLIDES.length));
  await page.goto('file://' + file, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const ok = await page.evaluate(() => document.fonts.check('900 40px Urbanist'));
  if (!ok) console.warn('WARN: Urbanist 900 did not load for', s.id);
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(OUT, s.id + '.png') });
}
await browser.close();
rmSync(path.join(HERE, 'html'), { recursive: true, force: true });
console.log(`Rendered ${SLIDES.length} slides to ${OUT}`);
