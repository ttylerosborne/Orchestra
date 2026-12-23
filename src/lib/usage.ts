// Supabase's free plan limits, checked against supabase.com/pricing on 2026-12-22.
// The page doesn't say if a GB is 1000 or 1024 MB, so these take the smaller reading and warn a little early.
export const FREE_LIMITS = { files: 1_000_000_000, database: 500_000_000 };

/** Counts in thousands, like the limits, so the numbers on the bar agree with its percentage. */
export function formatUsage(bytes: number): string {
  const [size, unit] = bytes >= 1e9 ? [bytes / 1e9, "GB"] : bytes >= 1e6 ? [bytes / 1e6, "MB"] : [bytes / 1e3, "KB"];
  return `${size.toFixed(unit === "GB" ? 2 : 1).replace(/\.?0+$/, "")} ${unit}`;
}

/** Warn from here, while there is still room to do something about it. */
export const WARN_PERCENT = 80;

export type Usage = { used_bytes: number; limit_bytes: number; percent: number; level: "ok" | "warning" | "full" };

export function measure(used: number, limit: number): Usage {
  // Rounded down, so 100% always means the limit was really reached.
  const percent = Math.floor((used / limit) * 100);
  return { used_bytes: used, limit_bytes: limit, percent, level: percent >= 100 ? "full" : percent >= WARN_PERCENT ? "warning" : "ok" };
}
