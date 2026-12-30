// Turns a device's token into the cookie the screens use, so an app that shows them in a web view is signed in there too.
import { NextResponse } from "next/server";
import { withOwnerDevice } from "@/lib/api";
import { createSessionToken, SESSION_COOKIE, SESSION_COOKIE_OPTIONS, SESSION_DAYS } from "@/lib/session";

export const POST = withOwnerDevice(async (deviceId) => {
  const res = new NextResponse(null, { status: 204 });
  res.cookies.set(SESSION_COOKIE, await createSessionToken(Date.now(), deviceId), { ...SESSION_COOKIE_OPTIONS, maxAge: SESSION_DAYS * 86400 });
  return res;
});
