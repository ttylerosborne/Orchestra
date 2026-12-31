// The picture an iPhone shows while the home-screen app opens. It only uses one that fits its screen exactly,
// so there is one per screen size: width and height in points, then pixels per point.
// After a change here, run `node scripts/make-icons.mjs`. tests/unit/icons.test.ts checks that the files match.
export const LAUNCH_SCREENS = [
  [440, 956, 3], // 16, 17 and 18 Pro Max
  [402, 874, 3], // 16 Pro, 17, 17 Pro, 18 Pro
  [420, 912, 3], // Air
  [430, 932, 3], // 14 and 15 Pro Max, 15 and 16 Plus
  [393, 852, 3], // 14 Pro, 15, 15 Pro, 16
  [428, 926, 3], // 12 and 13 Pro Max, 14 Plus
  [390, 844, 3], // 12, 13, 14, 16e, 17e
  [375, 812, 3], // X, XS, 11 Pro, 12 and 13 mini
  [414, 896, 3], // XS Max, 11 Pro Max
  [414, 896, 2], // XR, 11
  [375, 667, 2], // SE
] as const;

export const launchScreenUrl = (width: number, height: number, scale: number) => `/icons/launch-${width * scale}x${height * scale}.png`;

export const startupImage = LAUNCH_SCREENS.map(([w, h, scale]) => ({
  url: launchScreenUrl(w, h, scale),
  media: `(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${scale}) and (orientation: portrait)`,
}));
