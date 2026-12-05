# Rave Wrapped 2026 launch

- **Feed:** 4:5 carousel, 1080×1350 PNG, `slide1.png` to `slide6.png`
- **Story:** 9:16, 1080×1920, `story.png` (add a link sticker to myravefam.com; text is kept clear of the top and bottom 250 px)
- **When:** now, while it's early December and people are posting their year-end recaps. Evening (6–8 PM ET). Re-share the Story when people start tagging their posters.
- **Link in bio:** `https://myravefam.com`

## Where the screens come from
Every phone screen and poster is the real Wrapped code: `_build/slides.cjs` pulls the Wrapped CSS and `wrSlideHTML` / `wrPosterHTML` out of `app.html` at build time and fills them with a **sample raver ("Jordan")**. The stats are made up; no real user's data is shown. The artist names are real (text only, no artwork or logos).

## Caption

> Your 2026, replayed. 🔊 RAVE WRAPPED IS LIVE.
>
> How many raves did you hit this year? Who did you catch the most? Turns out we kept count.
>
> Tap through your year: every rave, your busiest month, every artist you caught live, your sound DNA, the miles you put in, your rave twins and your PLUR points.
>
> Then it all drops into one lineup poster where YOU are the headliner. Share it straight to your Story. 🎤
>
> How to get yours:
> 1️⃣ Open RaveFAM → Stats
> 2️⃣ Tap ✨ See My Rave Wrapped 2026
> 3️⃣ Share your poster and tag us
>
> Only here for December. Unlocks once you've logged 5 raves, so go RSVP the ones you hit this year. 👀
>
> Free on the App Store and at myravefam.com. Link in bio.
>
> Drop your most-caught artist in the comments 👇 and tag your rave twin.

**Hashtags:** #RaveWrapped #RaveFam #PLUR #EDMFamily #RaveLife #Ravers #FestivalSeason #EDM #BassHead #HouseMusic #Wrapped2026 #YearInReview

**Short version (Story / Threads):**
> Rave Wrapped 2026 is live ✨ Your raves, your artists, your rave twins, and a lineup poster where you're the headliner. Stats → See My Rave Wrapped. Free at myravefam.com

## Alt text
1. "Rave Wrapped 2026": your year, replayed. A phone shows the Wrapped intro ("2026 got loud") in front of a lineup-poster share card.
2. "Every rave. Every month." Two Wrapped screens: "This year you raved 15 times" (24 days, 7 cities, 6 multi-day fests) and a monthly bar chart where October peaks at 3 raves.
3. "Who you caught. What you're made of." Two Wrapped screens: 23 artists caught live, Subtronics caught 4 times, and a sound DNA bar labeled "Bass-head with a house heart."
4. "Meet your rave twins." Two Wrapped screens: rave twins Maya and Dev at 9 of 15 raves, and 3,420 PLUR points split across Peace, Love, Unity and Respect.
5. "You're the headliner." A 9:16 lineup poster: RaveFAM presents Jordan, the 2026 run, with Subtronics headlining the most-caught artists.
6. "Get your Rave Wrapped." Steps: open RaveFAM, go to Stats, tap See My Rave Wrapped 2026, share your poster. December only, unlocks at 5 raves. App Store badge and myravefam.com.

Story: "Rave Wrapped 2026, it's live" over a sample lineup poster, with "Stats → See My Rave Wrapped" and myravefam.com.

## Rebuild
From the repo root: `node marketing/rave-wrapped-2026/_build/slides.cjs` (uses the preinstalled Playwright and Chromium). Because it reads `app.html`, rebuilding after a Wrapped redesign picks up the new look automatically.

`_build/appstore-badge.svg` is Apple's official badge from developer.apple.com. Don't modify it.
