# Opening screen

The first screen is a closed garage door with the Skycar logo on it as a metal sign, lit from behind. Light travels once
around the logo, the sign lights up, and "Smart. Simple. Shine." arrives with the notes of the signature sound.
"Get started" and "Sign in" roll the door up, silently: a garage motor and a car starting were both tried and the owner
preferred no sound there. The door also rolls up after a successful sign-in.

- Shown once per visit, on `/`, and on `/garage` when Skycar is opened from the phone's home screen. Links to other pages open straight away.
- Browsers block sound until the person touches the screen, so the door waits for a touch. After 4.5 seconds it starts without sound. Where sound is already allowed it starts by itself. A phone on silent stays silent.
- The speaker button turns sound off and is remembered on that device.
- With "reduce motion" on, there is no light show or lift. Without WebGL the plain logo artwork is shown. Neither delays anyone.
- The pictures in `public/images/opening` are renders of one 3D scene, one light per picture, made by `scripts/opening/render-door.py`. The app mixes them live, which is how the light moves. The layout they assume is `STACK` in `src/components/skycar-logo.tsx`; if the logo changes, render them again.
- `src/features/opening/timeline.ts` holds the timing; `scripts/sounds/make-signature.py` makes the sound. Change them together.
- The sound is calculated, not recorded, and contains no third-party material. The lettering outlines come from Archivo (SIL Open Font License 1.1).
