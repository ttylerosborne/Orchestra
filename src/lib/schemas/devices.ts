import { z } from "zod";

/** What the iPhone app sends to sign in. The longest password is only there to refuse a flood of text. */
export const deviceSignInSchema = z.object({
  password: z.string().min(1).max(1000),
  name: z.string().trim().min(1).max(60).describe("What to call this device in Settings and in history"),
});
