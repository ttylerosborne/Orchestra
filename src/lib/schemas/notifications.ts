import { z } from "zod";

export const NOTIFY_EVENTS = ["request", "reply", "mention", "failed"] as const;
export type NotifyEvent = (typeof NOTIFY_EVENTS)[number];

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a time for both ends of the quiet hours");

export const notificationSettingsSchema = z
  .object({
    events: z.array(z.enum(NOTIFY_EVENTS)).max(NOTIFY_EVENTS.length),
    quiet: z.object({ on: z.boolean(), from: time, to: time }),
  })
  .refine((s) => !s.quiet.on || s.quiet.from !== s.quiet.to, { path: ["quiet"], message: "Quiet hours need to start and end at different times" });
export type NotificationSettings = z.infer<typeof notificationSettingsSchema>;

export const DEFAULT_NOTIFICATIONS: NotificationSettings = { events: [...NOTIFY_EVENTS], quiet: { on: true, from: "22:00", to: "07:00" } };

/** https, or http on this computer for tests. */
const pushAddress = z.string().max(2000).refine((v) => {
  if (!URL.canParse(v)) return false;
  const { protocol, hostname } = new URL(v);
  return protocol === "https:" || (protocol === "http:" && ["localhost", "127.0.0.1"].includes(hostname));
});

/** What a browser hands over when notifications are turned on. */
export const pushDeviceSchema = z.object({
  address: pushAddress,
  // An uncompressed P-256 point and 16 random bytes, which is all the encryption takes.
  keys: z.object({ p256dh: z.string().regex(/^[\w-]{87}=?$/), auth: z.string().regex(/^[\w-]{22}(==)?$/) }),
  label: z.string().trim().min(1).max(60),
});
/** The addresses a browser has or had. */
export const pushStateSchema = z.object({ addresses: z.array(pushAddress).max(2) });
/** A browser's old address, and the one that takes its place. */
export const pushRenewSchema = pushDeviceSchema.omit({ label: true }).extend({ was: pushAddress });
export type PushRenewal = z.infer<typeof pushRenewSchema>;
export type PushDeviceInput = z.infer<typeof pushDeviceSchema>;
