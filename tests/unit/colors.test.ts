import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COLOR_SETS, colorSet, isColorSetId } from "@/lib/colors";

const css = readFileSync("src/app/globals.css", "utf8");

function block(re: RegExp): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of css.matchAll(re)) for (const v of m[1].matchAll(/--color-([\w-]+):\s*(#[0-9a-f]{6})/gi)) out[v[1]] = v[2].toLowerCase();
  return out;
}

const base: Record<string, string> = { white: "#ffffff", "amber-50": "#fffbeb", ...block(/@theme \{([^}]*)\}/g) };
const values = (id: string): Record<string, string> => (id === "jam" ? base : { ...base, ...block(new RegExp(`html\\[data-colors="${id}"\\] \\{([^}]*)\\}`, "g")) });

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Text color first, then what it sits on. These are the pairs the screens really use.
const PAIRS: [string, string][] = [
  ["ink", "lilac"],
  ["ink", "white"],
  ["ink", "tomato"],
  ["ink", "sun"],
  ["ink", "mint"],
  ["ink", "sky-soft"],
  ["ink", "bubblegum"],
  ["white", "ink"],
  ["zinc-400", "lilac"],
  ["zinc-400", "white"],
  ["zinc-500", "lilac"],
  ["indigo-600", "white"],
  ["indigo-600", "lilac"],
  ["white", "indigo-600"],
  ["indigo-100", "indigo-600"],
  ["red-600", "white"],
  ["red-600", "lilac"],
  ["zinc-500", "white"],
  ["amber-700", "white"],
  ["amber-700", "lilac"],
  ["amber-700", "amber-50"],
  ["emerald-700", "white"],
  ["emerald-700", "lilac"],
];

// Night also changes these shades, which the other sets leave as Tailwind's own.
const NIGHT_PAIRS: [string, string][] = [
  ["violet-600", "white"],
  ["violet-600", "lilac"],
  ["violet-700", "violet-100"],
  ["red-600", "red-50"],
  ["zinc-900", "amber-200"],
];

describe("color sets", () => {
  it("falls back to Jam for a missing or unknown choice", () => {
    expect(colorSet(undefined).id).toBe("jam");
    expect(colorSet("no-such-set").id).toBe("jam");
    expect(colorSet("night").id).toBe("night");
    expect(isColorSetId("night")).toBe(true);
    expect(isColorSetId("no-such-set")).toBe(false);
    expect(isColorSetId(undefined)).toBe(false);
  });

  it("keeps Night's page dimmer dark, so the Cmd-K box doesn't sit on a pale haze", () => {
    expect(luminance(values("night")["zinc-950"])).toBeLessThan(0.01);
  });

  for (const set of COLOR_SETS) {
    describe(set.name, () => {
      const v = values(set.id);

      it("has its colors in globals.css, and the same page color in both places", () => {
        expect(v.lilac).toBe(set.ground);
        expect(set.swatches[0]).toBe(set.ground);
      });

      it("gives a value to every name the Jam set changes", () => {
        if (set.id === "jam") return;
        const own = block(new RegExp(`html\\[data-colors="${set.id}"\\] \\{([^}]*)\\}`, "g"));
        const missing = Object.keys(block(/@theme \{([^}]*)\}/g)).filter((k) => !(k in own));
        expect(missing).toEqual([]);
      });

      it.each(set.id === "night" ? [...PAIRS, ...NIGHT_PAIRS] : PAIRS)("%s is readable on %s", (text, ground) => {
        expect(contrast(v[text], v[ground])).toBeGreaterThanOrEqual(4.5);
      });
    });
  }
});
