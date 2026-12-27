// The color sets Tyler can switch between in Settings. The colors themselves live in
// globals.css under html[data-colors="..."], and `ground` here repeats each set's page
// color for the browser's own bar. tests/unit/colors.test.ts keeps the two in step.
export const COLOR_SETS = [
  { id: "jam", name: "Jam", ground: "#ede6ff", swatches: ["#ede6ff", "#ff5a3c", "#ffc93c", "#1c1530"] },
  { id: "lagoon", name: "Lagoon", ground: "#d9f3ec", swatches: ["#d9f3ec", "#ff7a59", "#ffd25e", "#0f2a2e"] },
  { id: "sorbet", name: "Sorbet", ground: "#ffe6d1", swatches: ["#ffe6d1", "#ff6f91", "#ffd166", "#2b1a12"] },
  { id: "night", name: "Night", ground: "#130e24", swatches: ["#130e24", "#b9351d", "#8a5c00", "#f3eeff"] },
] as const;

export type ColorSet = (typeof COLOR_SETS)[number];
export type ColorSetId = ColorSet["id"];

export const DEFAULT_COLORS: ColorSetId = "jam";

// The choice is kept in a cookie on each device, so a phone and a Mac can differ.
export const COLORS_COOKIE = "orchestra_colors";

export const COLORS_COOKIE_AGE = 60 * 60 * 24 * 365;

export function isColorSetId(id: string | undefined | null): id is ColorSetId {
  return COLOR_SETS.some((s) => s.id === id);
}

export function colorSet(id: string | undefined | null): ColorSet {
  return COLOR_SETS.find((s) => s.id === id) ?? COLOR_SETS[0];
}
