// The decisions behind the finger gestures, kept apart from the screen so they can be tested.

/** How far a finger moves before it counts as going somewhere. */
const SLOP = 10;
/** How far a row must be pulled for letting go to do something. */
export const SWIPE_AT = 80;
/** A swipe that starts this close to the left edge is the iPhone's own "go back". */
export const EDGE = 24;
export const PULL_AT = 70;
const PULL_MAX = 110;

export function direction(dx: number, dy: number): "sideways" | "down" | "up" | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return null;
  if (Math.abs(dx) > Math.abs(dy) * 1.2) return "sideways";
  return dy > 0 ? "down" : "up";
}

export function swipeResult(dx: number): "done" | "more" | null {
  return dx >= SWIPE_AT ? "done" : dx <= -SWIPE_AT ? "more" : null;
}

/** Follows the finger at half speed, up to a limit, so it feels like pulling something. */
export function pullDistance(dy: number): number {
  return Math.min(Math.max(dy / 2, 0), PULL_MAX);
}
