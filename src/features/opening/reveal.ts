// Lets any screen show the lit Skycar sign on its way to the next one, for example after a successful sign-in.
export const REVEAL_EVENT = "skycar:reveal";

/**
 * Lights up the sign over the page, then runs `then`.
 * It never holds anyone up when the sign can't be shown or they prefer less movement.
 */
export function revealThen(then: () => void) {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // The sign answers by cancelling the event; without an answer there is nothing to wait for.
  const answered = !still && !window.dispatchEvent(new CustomEvent(REVEAL_EVENT, { cancelable: true }));
  if (answered) window.setTimeout(then, 900); else then();
}
