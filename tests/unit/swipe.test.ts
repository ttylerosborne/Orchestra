import { expect, test } from "vitest";
import { direction, PULL_AT, pullDistance, SWIPE_AT, swipeResult } from "@/lib/swipe";

test("a small wobble is not a gesture, and a slanted scroll is still a scroll", () => {
  expect(direction(6, 5)).toBeNull();
  expect(direction(30, 5)).toBe("sideways");
  expect(direction(-30, 5)).toBe("sideways");
  expect(direction(20, 20)).toBe("down");
  expect(direction(5, -30)).toBe("up");
});

test("a swipe only counts when it goes far enough", () => {
  expect(swipeResult(SWIPE_AT - 1)).toBeNull();
  expect(swipeResult(SWIPE_AT)).toBe("done");
  expect(swipeResult(1 - SWIPE_AT)).toBeNull();
  expect(swipeResult(-SWIPE_AT)).toBe("more");
});

test("pulling follows the finger at half speed and stops at a limit", () => {
  expect(pullDistance(-50)).toBe(0);
  expect(pullDistance(100)).toBe(50);
  expect(pullDistance(PULL_AT * 2)).toBe(PULL_AT);
  expect(pullDistance(5000)).toBe(pullDistance(6000));
});
