# Cyclops Cove 4 × RaveFAM: 3-days-out lead-up carousel

- **Format:** 4:5 feed carousel, 1080×1350 JPEG, `slide-1.jpg` to `slide-5.jpg` (each under 0.25 MB)
- **When:** Tue Dec 1 2026 (3 days before Fri Dec 4). Evening (6–8 PM ET).
- **Link in bio:** `https://myravefam.com/lineup-explorer/cyclops-cove-4-2026`

## Where the data comes from
- **Cyclops Cove 4:** the live `festivals` row (Fri Dec 4 2026, 3 days, Boca Raton, Florida, slug `cyclops-cove-4-2026`). It matches the Explorer page: Dec 4–6, Sunset Cove Amphitheatre.
- **Slide 1:** the real Lineup Explorer hub (`lineup-explorer/index.html`), logged out, filtered with its own search box ("Cyclops") down to the one Cyclops Cove 4 card. The "Cyclops is playing at Metamorphosis 2026" line is the hub's real artist match.
- **Slide 2:** the real Cyclops Cove 4 Lineup Explorer page (`lineup-explorer/cyclops-cove-4-2026.html`), logged out, no picks, scrolled to the act list. "49 artists" and "Fri · Sat · Sun" come from that page.
- **Slides 3–4:** real `app.html` UI on the stubbed harness from `scripts/capture-landing-screenshots.js`. The crew (Vibe Tribe), names and avatars are the fictional demo crew the landing page and guide already use (no real user data). The crew's upcoming rave is the real Cyclops Cove 4 row; the only artists loaded are the 4 headliners the Explorer page stars (Subtronics, RL Grime, Peekaboo, Seven Lions). The Game Plan tasks and the "Where do we meet?" poll, its options and its votes are demo content, the same way the guide shows a demo poll.

## Caption

> 3 days to the Cove 👁️ Cyclops Cove 4, Dec 4–6, Boca Raton.
>
> Subtronics, RL Grime, Seven Lions, Peekaboo and 45 more. The whole lineup is on the Lineup Explorer, sorted by day. Free, no login.
>
> Then get the crew on one Game Plan: who's going, who's got the passes, and where you meet when you get split up. One poll, not 200 texts.
>
> Free on the App Store or at myravefam.com. Link in bio.
>
> Tag who you're locking in with 👇

**Hashtags:** #CyclopsCove #CyclopsCove4 #Subtronics #Bassrush #RLGrime #SevenLions #Peekaboo #BocaRaton #FloridaRaves #Dubstep #RaveCrew #RaveFam #PLUR

## Alt text
1. "3 days to the Cove. Is your crew locked?" over a phone showing the RaveFAM Lineup Explorer searched for "Cyclops", with the Cyclops Cove 4 card: Dec 4–6 2026, Sunset Cove Amphitheatre, Boca Raton FL, 49 artists.
2. "The whole lineup. By day." A phone showing the Cyclops Cove 4 Lineup Explorer act list with day tags, and a green callout: "Free. No login."
3. "Plan the weekend together." Two phones: the crew's Cyclops Cove 4 rave card with a 3-day countdown and 8 going, and the Game Plan task list.
4. "Where do we meet?" A crew poll with four meetup spots and live vote results.
5. "Lock in your crew." Download on the App Store badge, myravefam.com, "Link in bio."

## Rebuild
From the repo root, after `npm ci` (needs `@playwright/test` from package.json; Chromium at `/opt/pw-browsers/chromium`):
1. `node marketing/cyclops-cove-2026/leadup/_build/capture.js` (starts its own static server; pass a shot name to redo just one)
2. `node marketing/cyclops-cove-2026/leadup/_build/slides.mjs` (Urbanist from `webfonts/`, JetBrains Mono from Google Fonts; fails if either font or the 8 MB limit is off)

`_build/appstore-badge.svg` is Apple's official badge from developer.apple.com. Don't modify it.
