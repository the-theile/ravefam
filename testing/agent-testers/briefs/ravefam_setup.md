# Pre-run setup: RaveFAM, signed in as the test account

Move the open RaveFAM app to its signed-in home screen so the tester's `01.png`
starts there. Do not evaluate UX or write any report.

## Controller (one command per call, full script path as given in your prompt)
Every action command prints the updated visible UI elements (`centre=(X,Y)` and
`bounds=(x,y,w,h)`):
- Inspect the screen once at start:
  `python3 scripts/setup_ctl.py --platform ios inspect`
- Tap: `python3 scripts/setup_ctl.py --platform ios tap X Y`
- Tap a field and type: `python3 scripts/setup_ctl.py --platform ios tap-type X Y "text"`
- Type into the focused field: `python3 scripts/setup_ctl.py --platform ios type "text"`
- `python3 scripts/setup_ctl.py --platform ios scroll down` (or `scroll up` | `back` | `dismiss-sheet` | `enter` | `wait 2`)
- Done: `python3 scripts/setup_ctl.py --platform ios done "Home"`
- Blocked: `python3 scripts/setup_ctl.py --platform ios blocked "short reason"`

## Hard rules
- The ONLY phone number you may type anywhere is the one in `test_account.md`, and the
  ONLY code is the one listed there. Never type any other number, never guess or
  change digits: RaveFAM texts a real code to any other number, which reaches a stranger.
- If the code is refused, run `blocked "code refused"`. Do not ask for a new code more
  than once.
- If a Cloudflare "verify you are human" box or puzzle appears, do not tap it or try to
  pass it: run `blocked "human check"`.
- Never tap Delete account, Sign out of all devices, or change the phone number.

## Steps
1. `inspect` the first screen. If the app shows a dark screen or a "No signal" page,
   `wait 2` up to three times, then `blocked "app did not load"`.
2. Accept or dismiss system prompts (notifications, location) with "Allow" for
   notifications and "Allow While Using App" for location.
3. On the landing or sign-in screen, choose sign in with phone, type the phone number
   from `test_account.md`, request the code, then type the code from `test_account.md`.
4. Close any what's-new, tour or coachmark overlay until the main screen is clear.
5. Run `done "Home"` and stop.
