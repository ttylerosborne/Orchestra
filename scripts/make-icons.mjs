// Draws the app icon and the iPhone launch screens into public/, and the same art for the iPhone app into ios/. Run it by hand after changing the drawing:
//   node scripts/make-icons.mjs
// In a cloud container, set PW_CHROMIUM_PATH=/opt/pw-browsers/chromium first.
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

// The Jam colors from src/app/globals.css.
const LILAC = "#ede6ff";
const bar = (x, y, color) => `<rect x="${x}" y="${y}" width="84" height="${388 - y}" rx="42" fill="${color}" stroke="#1c1530" stroke-width="16"/>`;
const bars = bar(100, 258, "#ff5a3c") + bar(214, 192, "#ffc93c") + bar(328, 124, "#bff3df");
const svg = (size, box = "0 0 512 512") => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${box}">${bars}</svg>`;

// The screen sizes live in one place, which the page uses too.
const sizes = [...readFileSync("src/lib/launch-screens.ts", "utf8").matchAll(/^ {2}\[(\d+), (\d+), (\d)\]/gm)].map((m) => m.slice(1).map(Number));

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined });
const page = await browser.newPage();
async function draw(path, width, height, art, background = LILAC) {
  await page.setViewportSize({ width, height });
  await page.setContent(`<body style="margin:0;height:100vh;display:grid;place-items:center;background:${background}">${art}</body>`);
  await page.screenshot({ path, omitBackground: background === "none" });
}
mkdirSync("public/icons", { recursive: true });
await draw("public/icons/icon-512.png", 512, 512, svg(512));
await draw("public/icons/icon-192.png", 192, 192, svg(192));
await draw("public/apple-touch-icon.png", 180, 180, svg(180));
await draw("public/favicon.png", 32, 32, svg(32, "76 92 360 328"));
for (const [w, h, scale] of sizes) await draw(`public/icons/launch-${w * scale}x${h * scale}.png`, w * scale, h * scale, svg(160 * scale));
const ios = "ios/App/App/Assets.xcassets";
await draw(`${ios}/AppIcon.appiconset/icon-1024.png`, 1024, 1024, svg(1024));
for (const scale of [2, 3]) await draw(`${ios}/Splash.imageset/splash-${scale}x.png`, 160 * scale, 160 * scale, svg(160 * scale), "none");
await browser.close();
