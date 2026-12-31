import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { startupImage } from "@/lib/launch-screens";

const size = (path: string) => {
  const png = readFileSync(`public${path}`);
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
};

test("every launch screen exists and is exactly as big as the screen it is for", () => {
  expect(startupImage.length).toBeGreaterThan(0);
  for (const { url, media } of startupImage) {
    const [, w, h, scale] = /width: (\d+)px\) and \(device-height: (\d+)px\) and \(-webkit-device-pixel-ratio: (\d)/.exec(media)!.map(Number);
    expect(size(url), url).toEqual([w * scale, h * scale]);
  }
});

test("the icons are as big as the manifest says", () => {
  const { icons } = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8"));
  for (const { src, sizes } of icons) expect(size(src).join("x")).toBe(sizes);
  expect(size("/apple-touch-icon.png")).toEqual([180, 180]);
});
