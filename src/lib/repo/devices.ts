// Tyler's own devices that are signed in with a token, like the iPhone app. Never an agent: those have keys (auth.ts).
import { createHash, randomBytes } from "node:crypto";
import { db, tx } from "../db";
import { getOwner } from "./actors";
import { cancelWaitingApprovals } from "./oauth";
import type { Actor } from "./types";

/** Long enough for a holiday. After that a device in a drawer has to sign in again. */
export const DEVICE_IDLE_DAYS = 90;

export type OwnerDevice = { id: string; name: string; created_at: string; last_used_at: string };

const hashToken = (raw: string) => createHash("sha256").update(raw).digest("hex");
const usable = () => db()`revoked_at is null and last_used_at > now() - make_interval(days => ${DEVICE_IDLE_DAYS})`;

/** To the minute is plenty, and saves a write on most calls. */
const noteUse = (id: string) => db()`update owner_devices set last_used_at = now() where id = ${id} and last_used_at < now() - interval '1 minute'`;

/** Only call this once the password was right. The token is only ever returned here. */
export async function addOwnerDevice(name: string): Promise<{ device: OwnerDevice; token: string }> {
  const token = `ord_${randomBytes(32).toString("base64url")}`;
  const [device] = await tx("api", (sql) => sql<OwnerDevice[]>`
    insert into owner_devices (name, token_hash) values (${name}, ${hashToken(token)}) returning id, name, created_at, last_used_at`);
  return { device, token };
}

/** The owner and the device a token belongs to, or null if it is made up, revoked or was left unused too long. */
export async function ownerForDeviceToken(raw: string | null | undefined): Promise<{ owner: Actor; deviceId: string } | null> {
  if (!raw?.startsWith("ord_")) return null;
  const sql = db();
  const [device] = await sql<{ id: string }[]>`select id from owner_devices where token_hash = ${hashToken(raw)} and ${usable()}`;
  if (!device) return null;
  await noteUse(device.id);
  return { owner: await getOwner(), deviceId: device.id };
}

/** For a session that was made from a token. Opening a screen counts as using the device. */
export async function isDeviceSignedIn(id: string): Promise<boolean> {
  const [device] = await db()`select 1 from owner_devices where id = ${id} and ${usable()}`;
  if (!device) return false;
  await noteUse(id);
  return true;
}

/** The ones that can still get in, last used first. */
export async function listOwnerDevices(): Promise<OwnerDevice[]> {
  return db()<OwnerDevice[]>`select id, name, created_at, last_used_at from owner_devices where ${usable()} order by last_used_at desc, id`;
}

/** Ends its token, the browser session that was made from it, and app approvals not picked up yet. Doing it twice is fine. */
export async function revokeOwnerDevice(id: string) {
  await tx("web", async (sql) => {
    await cancelWaitingApprovals(sql); // first, as in signOutEverywhere, so the two can't lock each other out
    await sql`update owner_devices set revoked_at = now() where id = ${id} and revoked_at is null`;
  });
}
