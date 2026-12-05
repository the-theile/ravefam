// Builds the Rave Wrapped 2026 launch posts with Playwright:
//   ../slide1.png … ../slide6.png  — 4:5 feed carousel (1080×1350)
//   ../story.png                   — 9:16 Story (1080×1920)
// The phone screens are the real Wrapped slides: the CSS block and the slide /
// poster functions are pulled out of app.html at build time and fed a demo
// raver (DEMO below; no real user data), so the posts always match the app.
// Run from the repo root: node marketing/rave-wrapped-2026/_build/slides.cjs
const { writeFileSync, mkdirSync, rmSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const HERE = __dirname;
const OUT = path.resolve(HERE, '..');
const ROOT = path.resolve(HERE, '../../..');
const APP = readFileSync(path.join(ROOT, 'app.html'), 'utf8');

// ---- Pull the Wrapped code out of app.html ----
function grab(re, label) {
  const m = re.exec(APP);
  if (!m) throw new Error('Could not find ' + label + ' in app.html');
  return m[0];
}
const fn = (name) => grab(new RegExp(`\\n  function ${name}\\([\\s\\S]*?\\n  }\\n`), name);
const konst = (name) => grab(new RegExp(`\\n  const ${name} = [\\s\\S]*?\\n  [\\]}];\\n`), name);
const line = (name) => grab(new RegExp(`\\n  const ${name} = .*\\n`), name);
const WR_CSS = grab(/\/\* ===== Rave Wrapped — story viewer[\s\S]*?\.wr-poster-export \{[^}]*\}/, 'Wrapped CSS');
const ROOT_VARS = grab(/:root\s*\{[\s\S]*?\n  \}/, ':root vars');
const WR_JS = [
  fn('escHtml'), fn('initials'), fn('titleCaseGenre'), konst('GENRE_FAMILY_COLORS'), fn('genreColor'),
  konst('VIBE_PRESETS'), fn('getPreset'), konst('PERSONALITY_MAP'), fn('getPersonalityLabel'),
  line('WR_MONTHS'), line('WR_MONTH_NAMES'), konst('WR_GENRE_FAMILY'), konst('WR_FAMILY_WORDS'),
  fn('wrFirstName'), fn('wrSoundLabel'), line('WR_ACCENT'), line('wrNum'), fn('wrSlideHTML'), fn('wrPosterHTML')
].join('\n');

// ---- Demo raver: a Florida bass-head's 2026 (sample data only) ----
const DEMO = String.raw`
  const festDate = f => new Date(f.date + 'T12:00:00');
  const A = (name, genres, count) => ({ artist: { name, genres }, count });
  const seen = [
    A('Subtronics', ['dubstep','riddim'], 4), A('Zeds Dead', ['dubstep','bass'], 3), A('John Summit', ['techhouse','house'], 2),
    A('Excision', ['dubstep'], 2), A('Knock2', ['basshouse','trap'], 2), A('Odd Mob', ['techhouse'], 2),
    A('Fred again..', ['house','melodic'], 1), A('Levity', ['dubstep','riddim'], 1), A('Sara Landry', ['techno'], 1),
    A('Illenium', ['melodic','future'], 1), A('Svdden Death', ['riddim','dubstep'], 1), A('Chris Lake', ['techhouse'], 1),
    A('NGHTMRE', ['trap','dubstep'], 1), A('Seven Lions', ['melodic','trance'], 1), A('Wooli', ['dubstep'], 1),
    A('Dom Dolla', ['techhouse'], 1), A('Kaskade', ['house','progressive'], 1), A('LSDREAM', ['dubstep','experimental'], 1),
    A('Ganja White Night', ['dubstep'], 1), A('Mau P', ['techhouse'], 1), A('Isoxo', ['trap','bass'], 1),
    A('Hamdi', ['dubstep','halftime'], 1), A('Vampa', ['dubstep'], 1)
  ];
  const genreCounts = {};
  seen.forEach(({ artist, count }) => artist.genres.forEach(g => { genreCounts[g] = (genreCounts[g] || 0) + count; }));
  const genreTotal = Object.values(genreCounts).reduce((s, n) => s + n, 0);
  const months = [0,1,2,1,2,1,0,1,1,3,2,1];
  const fests = Array.from({ length: 15 }, (_, i) => ({ name: i ? 'Rave ' + i : 'Okeechobee', date: '2026-03-05' }));
  const tags = ['vt-bassface', 'vt-glittergremlin', 'vt-afterspirate'];
  const D = {
    year: 2026, you: { name: 'Jordan' }, fests, days: 24, cities: Array(7).fill('x'), multiDay: 6,
    months, peak: 3, peakMonths: [9], seen, genreCounts, genreTotal, sound: wrSoundLabel(genreCounts),
    travel: { total: 2340, counted: 15, totalFests: 15 }, longest: { f: { name: 'EDC Las Vegas' }, mi: 2180 },
    twins: [{ r: { name: 'Maya' }, n: 9 }, { r: { name: 'Dev' }, n: 9 }], crewmates: 14,
    plur: { total: 3420, peace: 620, love: 1280, unity: 940, respect: 580 },
    profileGenres: ['Dubstep', 'Riddim', 'Tech House', 'Melodic Bass'],
    profileTags: tags.map(t => getPreset(t).label),
    personality: getPersonalityLabel(['Dubstep'], tags.map(t => getPreset(t).label))
  };
  D.profileTags = tags;
  const ACC = WR_ACCENT;
  // A frozen story screen: what the app shows mid-slide (progress bar part-filled).
  function story(kind, i, n) {
    const segs = Array.from({ length: n }, (_, k) => '<div class="wr-seg' + (k < i ? ' done' : '') + '"><div class="wr-seg-fill" style="width:' + (k === i ? 45 : 0) + '%"></div></div>').join('');
    const beams = [-64,-48,-32,-16,0,16,32,48,64].map(a => '<div class="wr-beam" style="transform:rotate(' + a + 'deg)"></div>').join('') + '<div class="wr-glow"></div>';
    return '<div class="wr-story" style="--wr-accent:' + ACC[kind] + '"><div class="wr-lasers">' + beams + '</div>'
      + '<div class="wr-progress">' + segs + '</div>'
      + '<div class="wr-top"><span class="wr-mark">RAVE WRAPPED <b>' + D.year + '</b></span><span class="wr-close" style="display:flex;align-items:center;justify-content:center">✕</span></div>'
      + '<div class="wr-slide">' + wrSlideHTML(kind, D) + '</div>'
      + (kind !== 'intro' ? '<div class="wr-foot">MYRAVEFAM.COM</div>' : '') + '</div>';
  }
  const ORDER = ['intro','raves','rhythm','artists','sound','vibe','miles','twins','plur','share'];
  document.querySelectorAll('[data-wr]').forEach(el => { const k = el.dataset.wr; el.innerHTML = story(k, ORDER.indexOf(k), ORDER.length); });
  document.querySelectorAll('[data-poster]').forEach(el => { el.innerHTML = wrPosterHTML(D); });
`;

// ---- Post frame ----
const PINK = '#FF2D78', CYAN = '#00F5FF', GREEN = '#39FF14', YELLOW = '#FFE600', PURPLE = '#BF00FF';
const CSS = `
* { box-sizing: border-box; margin: 0; }
body { position: relative; overflow: hidden; background: #050509; color: #fff; font-family: 'Outfit', sans-serif; }
.bg { position: absolute; inset: 0; background:
  radial-gradient(900px 700px at 0% 0%, rgba(255,45,120,0.26), transparent 60%),
  radial-gradient(900px 750px at 100% 100%, rgba(0,245,255,0.20), transparent 60%), #050509; }
.beams { position: absolute; inset: 0; overflow: hidden; }
.beams i { position: absolute; left: 50%; bottom: -60px; width: 3px; height: 150%; transform-origin: 50% 100%; opacity: 0.16;
  background: linear-gradient(to top, var(--c), transparent 70%); }
.top { position: absolute; top: 56px; left: 64px; right: 64px; display: flex; justify-content: space-between; align-items: center; z-index: 3; }
.brand { display: flex; align-items: center; gap: 14px; font-family: 'Urbanist'; font-weight: 800; font-size: 34px; }
.brand img { width: 52px; height: 52px; }
.brand .g { color: ${GREEN}; }
.tag { font-family: 'Urbanist'; font-weight: 800; font-size: 24px; letter-spacing: 0.16em; padding: 12px 22px; border-radius: 999px;
  border: 1.5px solid rgba(255,255,255,0.35); background: rgba(12,8,24,0.6); }
.tag.hot { border: 0; background: ${PINK}; color: #050509; }
.eyebrow { font-family: 'Urbanist'; font-weight: 800; font-size: 28px; letter-spacing: 0.24em; text-transform: uppercase; color: var(--e, ${CYAN}); }
h1 { font-family: 'Urbanist'; font-weight: 900; line-height: 0.96; letter-spacing: -0.02em; font-size: 96px; }
h1 em { font-style: normal; color: var(--h, ${PINK}); }
.sub { font-size: 33px; line-height: 1.35; color: rgba(255,255,255,0.82); }
.sub b { color: #fff; }
.copy { position: absolute; left: 64px; right: 64px; top: 160px; display: flex; flex-direction: column; gap: 18px; z-index: 3; }
.phone { position: absolute; border-radius: 64px; padding: 14px; background: #0d0a18; z-index: 2;
  border: 2px solid rgba(255,255,255,0.18); box-shadow: 0 40px 120px -20px var(--g, rgba(255,45,120,0.5)), 0 0 0 10px rgba(255,255,255,0.03); }
.phone .screen { position: relative; width: 390px; height: 800px; border-radius: 50px; overflow: hidden; transform-origin: 0 0; }
.phone .screen .wr-story { padding-top: 74px; padding-bottom: 56px; }
.foot { position: absolute; left: 0; right: 0; bottom: 0; height: 100px; display: flex; align-items: center; justify-content: space-between; padding: 0 64px; z-index: 4;
  background: linear-gradient(0deg, rgba(5,5,9,0.97), rgba(5,5,9,0.82)); border-top: 1px solid rgba(255,255,255,0.12); font-size: 26px; color: rgba(255,255,255,0.75); }
.foot b { color: ${GREEN}; font-weight: 700; }
.dots { display: flex; gap: 10px; }
.dots i { width: 14px; height: 14px; border-radius: 50%; background: rgba(255,255,255,0.25); }
.dots i.on { background: ${PINK}; box-shadow: 0 0 14px ${PINK}; }
.wr-beam, .wr-slide { animation: none !important; }
.sample { position: absolute; z-index: 4; font-size: 18px; letter-spacing: 0.14em; text-transform: uppercase; color: rgba(255,255,255,0.4); }
`;
const beams = (c) => `<div class="beams">${[-60, -40, -20, 0, 20, 40, 60].map((a) => `<i style="--c:${c};transform:rotate(${a}deg)"></i>`).join('')}</div>`;
// A phone showing one real Wrapped slide. scale sizes the 390×800 screen.
const phone = (kind, { left, top, scale = 1.1, rot = 0, glow = 'rgba(255,45,120,0.5)', z = 2 }) =>
  `<div class="phone" style="left:${left}px;top:${top}px;width:${390 * scale + 28}px;height:${800 * scale + 28}px;transform:rotate(${rot}deg);--g:${glow};z-index:${z}">
     <div class="screen" style="transform:scale(${scale})" data-wr="${kind}"></div></div>`;
const poster = ({ left, top, scale, rot = 0 }) =>
  `<div style="position:absolute;left:${left}px;top:${top}px;width:360px;height:640px;transform-origin:0 0;transform:scale(${scale}) rotate(${rot}deg);z-index:2;
     box-shadow:0 0 0 1px rgba(255,255,255,0.1);border-radius:22px;filter:drop-shadow(0 30px 80px rgba(255,45,120,0.45))" data-poster></div>`;

const SLIDES = [];
const slide = (id, tag, body, opts = {}) => SLIDES.push({ id, tag, body, w: 1080, h: 1350, foot: true, beam: PINK, ...opts });

// 1. Cover
slide('slide1', 'NEW', `${beams(PINK)}
  <div class="copy" style="top:170px">
    <div class="eyebrow" style="--e:${CYAN}">Your year, replayed</div>
    <h1 style="font-size:124px;line-height:0.88">Rave<br>Wrapped<br><em>2026</em></h1>
    <div class="sub" style="max-width:470px;margin-top:10px">Every rave. Every set you caught. Every mile with your crew. <b>It's live.</b></div>
  </div>
  ${poster({ left: 700, top: 170, scale: 0.6, rot: 7 })}
  ${phone('intro', { left: 590, top: 470, scale: 0.9, rot: -5, z: 3 })}`, { tagHot: true });

// 2. Raves + rhythm
slide('slide2', 'THE YEAR', `${beams(CYAN)}
  <div class="copy"><div class="eyebrow">Tap through your year</div>
    <h1>Every rave.<br><em style="--h:${YELLOW}">Every month.</em></h1></div>
  ${phone('raves', { left: 64, top: 470, scale: 1.0, rot: -3, glow: 'rgba(0,245,255,0.45)' })}
  ${phone('rhythm', { left: 568, top: 430, scale: 1.0, rot: 3, glow: 'rgba(255,230,0,0.40)' })}`, { beam: CYAN });

// 3. Artists + sound
slide('slide3', 'THE SOUND', `${beams(GREEN)}
  <div class="copy"><div class="eyebrow" style="--e:${GREEN}">Built from the sets you caught</div>
    <h1>Who you caught.<br><em style="--h:${PURPLE}">What you're made of.</em></h1></div>
  ${phone('artists', { left: 64, top: 470, scale: 1.0, rot: -3, glow: 'rgba(57,255,20,0.40)' })}
  ${phone('sound', { left: 568, top: 430, scale: 1.0, rot: 3, glow: 'rgba(191,0,255,0.50)' })}`, { beam: GREEN });

// 4. Twins + PLUR
slide('slide4', 'THE FAM', `${beams(PINK)}
  <div class="copy"><div class="eyebrow" style="--e:${PINK}">The miles, the people, the PLUR</div>
    <h1>Meet your<br><em style="--h:${CYAN}">rave twins.</em></h1></div>
  ${phone('twins', { left: 64, top: 470, scale: 1.0, rot: -3 })}
  ${phone('plur', { left: 568, top: 430, scale: 1.0, rot: 3, glow: 'rgba(0,245,255,0.45)' })}`);

// 5. Poster
slide('slide5', 'SHARE IT', `${beams(PINK)}
  <div class="copy" style="top:150px;align-items:center;text-align:center"><div class="eyebrow" style="--e:${YELLOW}">Your lineup poster</div>
    <h1>You're the <em>headliner.</em></h1></div>
  ${poster({ left: 540 - 180 * 1.38, top: 360, scale: 1.38 })}`);

// 6. CTA
slide('slide6', null, `${beams(GREEN)}
  <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:38px;padding:0 80px;z-index:3">
    <img src="brand-mark.svg" style="width:150px;height:150px;filter:drop-shadow(0 0 30px rgba(57,255,20,0.45))" alt="">
    <h1 style="font-size:104px">Get your<br><em>Rave Wrapped.</em></h1>
    <div style="display:flex;flex-direction:column;gap:18px;font-size:34px;text-align:left">
      <div><b style="color:${CYAN}">1.</b> Open RaveFAM → <b>Stats</b></div>
      <div><b style="color:${YELLOW}">2.</b> Tap <b>✨ See My Rave Wrapped 2026</b></div>
      <div><b style="color:${PINK}">3.</b> Share your poster to your Story</div>
    </div>
    <div class="sub" style="font-size:28px;color:rgba(255,255,255,0.6)">December only · unlocks at 5 raves</div>
    <img src="appstore-badge.svg" style="height:110px" alt="Download on the App Store">
    <div style="font-family:Urbanist;font-weight:900;font-size:76px;color:${GREEN};text-shadow:0 0 14px ${GREEN},0 0 46px rgba(57,255,20,0.6)">myravefam.com</div>
  </div>`, { foot: false });

// Story (9:16)
slide('story', null, `${beams(PINK)}
  <div class="copy" style="top:250px;align-items:center;text-align:center">
    <div class="eyebrow" style="--e:${CYAN};font-size:34px">It's live</div>
    <h1 style="font-size:130px">Rave Wrapped<br><em>2026</em></h1>
  </div>
  ${poster({ left: 540 - 180 * 1.42, top: 595, scale: 1.42, rot: -2 })}
  <div style="position:absolute;left:0;right:0;bottom:230px;text-align:center;z-index:3">
    <div style="font-family:Urbanist;font-weight:900;font-size:58px">Stats → ✨ See My Rave Wrapped</div>
    <div style="margin-top:16px;font-size:34px;color:rgba(255,255,255,0.75)">Free on the App Store · <b style="color:${GREEN}">myravefam.com</b></div>
  </div>`, { w: 1080, h: 1920, foot: false });

const FEED = SLIDES.filter((s) => s.id !== 'story');
function frame(s) {
  const idx = FEED.indexOf(s);
  const dots = FEED.map((_, i) => `<i class="${i === idx ? 'on' : ''}"></i>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="${path.join(ROOT, 'webfonts/fonts.css')}">
<style>${ROOT_VARS}\n${WR_CSS}\n${CSS} html, body { width: ${s.w}px; height: ${s.h}px; }</style></head><body>
<div class="bg"></div>
<div class="top"><div class="brand"><img src="brand-mark.svg" alt=""><span>Rave<span class="g">FAM</span></span></div>${s.tag ? `<div class="tag${s.tagHot ? ' hot' : ''}">${s.tag}</div>` : ''}</div>
${s.body}
${s.foot ? `<div class="foot"><span>Free at <b>myravefam.com</b> · App Store</span><span class="dots">${dots}</span></div>` : ''}
<script>${WR_JS}\n${DEMO}</script>
</body></html>`;
}

(async () => {
  const browser = await chromium.launch();
  for (const s of SLIDES) {
    const page = await browser.newPage({ viewport: { width: s.w, height: s.h }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => { throw e; });
    const file = path.join(HERE, '_' + s.id + '.html');
    writeFileSync(file, frame(s));
    await page.goto('file://' + file, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    for (const f of ['900 40px Urbanist', '700 20px Outfit']) {
      if (!(await page.evaluate((f) => document.fonts.check(f), f))) console.warn('WARN: font', f, 'not loaded for', s.id);
    }
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(OUT, s.id + '.png') });
    await page.close();
    rmSync(file);
    console.log('wrote', s.id + '.png');
  }
  await browser.close();
})();
