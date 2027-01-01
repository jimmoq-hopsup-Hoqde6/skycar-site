# Opening screen

The first screen is the Skycar logo as a metal sign on a smooth, deep black wall. After a touch it plays like a 1990s
games console starting up, which is what the owner asked for: darkness, a deep sound that swells while light builds behind
the sign and circles it faster and faster, a held breath, then one warm chord as the sign lights up. "Smart. Simple. Shine."
arrives note by note. The mood is borrowed; the sound, the animation and the logo are Skycar's own. Never copy a console's
sound, melody or logo.

"Get started" and "Sign in" send a slanted band of light across the screen, with the next page behind it. It is silent. After
a successful sign-in the light breaks over the sign once more. There used to be a garage door behind the logo that rolled up;
the owner had it removed because nobody would recognise it. Don't bring back garage or car sounds either.

- It takes 3.6 seconds until the buttons are there. Another tap skips straight to them. The first version took 4.9 and the owner asked for it to be quicker.
- Shown once per visit, on `/`, and on `/garage` when Skycar is opened from the phone's home screen. Links to other pages open straight away.
- Browsers block sound until the person touches the screen, so it waits for a touch. After 4.5 seconds it starts without sound. Where sound is already allowed it starts by itself.
- The speaker button turns sound off and is remembered on that device. While it is off, "Sound off" is written beside it.
- iPhones can mute a page's own sounds while its videos still play. So after a touch the opening plays its sound the way a video does, also in silent mode. The reply sound respects silent mode.
- A touch before the app has loaded starts the sound from the small script in the page (`launch.ts`), and the light joins in.
- If the app's scripts don't arrive, for example on a weak signal, the small script in the page takes the opening away by itself: at once when a script fails, 1.5 seconds after an unanswered touch, or after 8 seconds. The links behind it work without scripts.
- With "reduce motion" on, there is no light show or sweep. Without WebGL the plain logo artwork is shown. Neither delays anyone.
- The pictures in `public/images/opening` are renders of one 3D scene, one light per picture, made by `scripts/opening/render-sign.py`. The app mixes them live, which is how the light moves. The layout they assume is `STACK` in `src/components/skycar-logo.tsx`; if the logo changes, render them again.
- The light keeps the time of the sound. A phone needs a moment before a sound is heard, so the light waits for it, for 1.5 seconds at most. After that the light goes ahead and the sound joins in where the light is.
- `src/features/opening/timeline.ts` holds the timing; `scripts/sounds/make-signature.py` makes the sound. Change them together.
- The sound is calculated, not recorded, and contains no third-party material. The lettering outlines come from Archivo (SIL Open Font License 1.1).

## The logo everywhere else

There is one Skycar logo. Its outlines are in `src/domain/brand/logo.mjs`.

- Page headers use `SkycarHome` (the logo as a link home); other places use `SkycarLogo`. Both are in `src/components/skycar-logo.tsx`. Never type the name in place of the logo: `tests/unit/brand.test.mjs` fails if a page does.
- It is polished steel on dark pages. Light pages set `--logo-top` and `--logo-bottom` to make it black.
- Emails show `public/images/brand/skycar-email.png`, made by `scripts/brand/make-email-logo.mjs`. Run that again if the logo changes.
- Invoices draw the outlines straight into the PDF.

## Colours

The whole app is black, silver and white. Use the variables in `src/app/globals.css` (`--bg`, `--panel`, `--line`, `--text`, `--muted`, `--accent`) instead of fixed colours. White pages (the staff pages) use `#15181b` for buttons and links. Technician pages share their parts with the staff pages and get their dark colours from `src/app/technician/technician.css`; a new part that sets its own colours needs a line there. Colour is kept for meaning: green for good, amber for careful, red for a problem, yellow rings and the blue marker for damage.

## The shared finish

`src/app/finish.css` gives every page the same details: light headings on dark pages, pill buttons with one solid main action, and room to tap. New pages get it by using the existing class names. Writing is never smaller than 12px.

Dark pages use four greys so areas stand apart (the owner's choice, 29 December 2026): the page `--bg`, a card `--panel`, a box inside a card `--inset`, and the most important box, such as the price or the booked time, `--raised`. Use the variables, not new greys.

Times are written by `src/domain/care/when.mjs`: "Mon 28 Dec, 9:39 pm", always in Adelaide. Don't format dates in a page.
