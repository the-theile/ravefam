# AI phone testers for RaveFAM

Drafts for running [mobile-agent-testers](https://github.com/pierridotite/mobile-agent-testers)
on RaveFAM. Each tester is a Claude Code agent on its own iOS Simulator (or a phone browser),
playing a new solo raver, and writes an encrypted bug report with screenshots.

## What's here
- `personas-ravefam.json`: six personas to add to the testers repo's `personas.json`
  (4 iPhone/iPad, 2 phone browsers), all new to RaveFAM and raving solo in Florida.
- `fixtures/ravefam.json`: tells the run to sign the iOS testers in before they start.
- `briefs/ravefam_setup.md`: the sign-in pass (test account only, stops at a human check).
- `briefs/ravefam.md`: what each tester does: find a rave and RSVP, lineup and set
  reminders, Rave Plan, Huddle, relaunch. Includes the safety rules below.

Checked with the template's own validators (fixture check and persona matrix).

## How RaveFAM fits
- **iOS:** the template builds Capacitor apps by itself (`npm ci`, `npx cap sync ios`,
  then an unsigned Simulator build of `ios/App`). The app is a shell around
  myravefam.com/app, so the testers use the live site inside the real iOS app.
- **Android:** RaveFAM has no Android project yet, so `android_personas=none`.
- **Web:** two phone-browser personas test myravefam.com/app on free Linux runners,
  including the signed-out first look and sign-in screen.
- **Source repo:** the-theile/ravefam is public, so no `SOURCE_REPO_TOKEN` is needed.

## Safety rules built into the briefs
- Testers type only the phone number and code from the `TEST_ACCOUNT` secret. Sign-up
  sends a real text to any other number, so trying "another number" is forbidden.
- They don't try to pass the Cloudflare human check; they report it.
- They work on production, so they stay in the test account's crews: at most two
  "[test]" Huddle messages, no Beacons, invites, DMs, photos, claims or account changes,
  and they undo their RSVP at the end. Their visits will show in RaveFAM's own analytics
  under the test account.

## Risks to know before the first run
1. The template builds with the newest Xcode on GitHub's `macos-15` runner. RaveFAM's own
   TestFlight build uses Xcode 26. If the runner's Xcode is older, the iOS build may fail;
   the web testers still run.
2. Cloudflare's human check on sign-in may stop the iOS testers at the sign-in screen.
   That shows up as `setup-blocked.png` in the reports.

## First run (after setup)
```bash
gh workflow run agent-testers.yml \
  -f source_repo=the-theile/ravefam -f app_id=com.myravefam.app -f framework=capacitor \
  -f android_personas=none -f ios_personas=rf_kayla,rf_marcus \
  -f web_personas=rf_web_sam -f web_url=https://myravefam.com/app \
  -f brief=briefs/ravefam.md
gh run watch
bash scripts/collect.sh <run id>   # decrypts on your Mac, writes runs/<id>/SUMMARY.md
```
Cost of this run: 3 testers at about $0.15 to $0.50 each in model use, so roughly
$0.50 to $1.50, with a hard cap of $3 per tester ($9 worst case). On a Claude
subscription token it counts against the plan instead. On a public testers repo the
runner minutes are free. About 30 to 40 minutes including the iOS build.
