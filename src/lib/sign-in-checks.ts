// Checks on how this deployment's sign-in is set up. No secrets leave this file, only advice.

export const MIN_PASSWORD_LENGTH = 16;

/** Things about this deployment's sign-in setup the owner should fix. Shown in Settings. Empty when all is well. */
export function signInWarnings(env: Record<string, string | undefined> = process.env): string[] {
  const warnings: string[] = [];
  const password = env.ORCHESTRA_PASSWORD ?? "";
  if (password.length < MIN_PASSWORD_LENGTH) {
    warnings.push(
      `Your sign-in password is ${password.length} characters long. Use at least ${MIN_PASSWORD_LENGTH}, made by a password manager. Change ORCHESTRA_PASSWORD in Vercel, then redeploy.`,
    );
  }
  if (!env.SESSION_SECRET) {
    warnings.push(
      "SESSION_SECRET isn't set, so sessions are signed with another key that has a different job. Add a long random SESSION_SECRET in Vercel, then redeploy. Changing it later signs out every device.",
    );
  }
  return warnings;
}
