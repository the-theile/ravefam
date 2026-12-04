# Eternal NYE 2026 × RaveFAM: set-times release carousel

- **Format:** 4:5 feed carousel, 1080×1350 PNG, `slide1.png` to `slide5.png`
- **When:** as soon as possible while the set-times news is fresh. Evening (6–8 PM ET).
- **Link in bio:** `https://myravefam.com/lineup-explorer/eternal-nye-2026`

## Where the data comes from
- **Set times:** the official in-app schedule (screenshots shared Dec 4 2026), recorded in `lineup-explorer/ETERNAL_NYE_2026_SET_TIMES.md` and in the explorer page's ACTS. Slides 2–3 are generated from that ACTS block, so they match the explorer exactly. Start times only, as published; no end times are printed on the slides.
- **Slide 4:** the real Eternal NYE 2026 Lineup Explorer page, logged out. The left phone is the Dec 31 filter. The right phone is "My schedule" with 8 demo Dec 31 picks seeded into the capture browser's localStorage (no account, no real user data); the overlap warnings are the page's own.
- No Eternal / Sacred Hive / Primal logos or artwork are used: the event is named in text only, in RaveFAM's own style.

## Caption

> ETERNAL NYE SET TIMES ARE OUT ⏰ Orlando, 12.30–12.31.
>
> Night 1: Treble Tina opens the Nexus at 1, Zomboy 6:10, RL Grime 7:15, Knock2 closes at 8:30. Limbo goes b2b all day, from Scum Wubz b2b Lizrd at 1 to Detox Unit b2b Opiuo at 7:30.
>
> Night 2: G Jones b2b EPROM at 6:30, NGHTMRE 8:30, LSDREAM 9:45, and Zeds Dead's farewell set at 11 to take us into 2027. Whipped Cream, Habstrakt and Dr. Fresch hold down Limbo.
>
> Hardest calls: RL Grime (7:15) vs Detox Unit b2b Opiuo (7:30). Space Laces (7:30) vs Whipped Cream (7). 😵‍💫
>
> Save this, then build your night on the RaveFAM Lineup Explorer: pick your sets, see your clashes, plan it with the crew. Free on the App Store or at myravefam.com. Link in bio.
>
> Tag who you're ringing in 2027 with 👇

**Hashtags:** #EternalNYE #EternalFestival #ZedsDead #Knock2 #RLGrime #NGHTMRE #LSDREAM #OrlandoRaves #FloridaRaves #NYE2027 #RaveFam #PLUR

## Alt text
1. Neon title card: "Eternal NYE: Set times are out", Dec 30–31, Orlando Amphitheater.
2. Wed Dec 30 timetable. Nexus Stage: Treble Tina 1 PM, Novembr 1:40, Austeria 2:30, No Signal 3:20, Super Future 4:10, LYNY 5:10, Zomboy 6:10, RL Grime 7:15, Knock2 8:30. Limbo Stage: Scum Wubz b2b Lizrd 1 PM, Lotus Tape b2b Brohaun 2, Medicine Place b2b Salty 2:50, Hydraulix b2b Shanghai Doom 3:40, SubDocta b2b Shlump 4:30, Jantsen b2b Hairitage 5:30, Caspa b2b The Widdler 6:30, Detox Unit b2b Opiuo 7:30.
3. Thu Dec 31 timetable. Nexus Stage: Fractal Bloom b2b Valleria 2 PM, Blaow! 2:50, Neotek 3:40, Vincent Antone 4:30, Elohim 5:30, G Jones b2b EPROM 6:30, Space Laces 7:30, NGHTMRE 8:30, LSDREAM 9:45, Zeds Dead 11. Limbo Stage: Side Trakd 2 PM, Kyliente 3, Drkr 4, Shöckface 5, Shima 6, Whipped Cream 7, Bolo 8, Habstrakt 9, Dr. Fresch 10.
4. "Pick your sets. See the clashes." Two phones: the Eternal Lineup Explorer showing Dec 31 set times, and a personal schedule with overlap warnings.
5. "Your crew. One NYE plan." Download on the App Store badge and myravefam.com.

## Before posting
- "Medicine Place b2b S…" was cut off in the official schedule; the slides read **Salty** (the only other Limbo act billed that day). Confirm before posting.

## Rebuild
From the repo root (needs `@playwright/test` installed: `npm install --no-save @playwright/test@1.56.0`):
1. `node marketing/eternal-nye-2026/_build/capture.js` (starts its own static server; pass a shot name to redo just one)
2. `node marketing/eternal-nye-2026/_build/slides.mjs`

`_build/appstore-badge.svg` is Apple's official badge from developer.apple.com. Don't modify it.
