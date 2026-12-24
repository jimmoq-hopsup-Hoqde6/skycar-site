// Lets any screen roll up the Skycar garage door, for example after a successful sign-in.
export const DOOR_EVENT = "skycar:door";

/**
 * Plays the garage door over the page, then runs `then` while the door is rising.
 * It never holds anyone up when the door can't be shown or they prefer less movement.
 */
export function openDoorThen(then: () => void) {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // The door answers by cancelling the event; without an answer there is no door to wait for.
  const answered = !still && !window.dispatchEvent(new CustomEvent(DOOR_EVENT, { cancelable: true }));
  if (answered) window.setTimeout(then, 1150); else then();
}
