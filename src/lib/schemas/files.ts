import { z } from "zod";

export const uploadStartSchema = z.object({
  filename: z.string().trim().min(1).max(500),
  size_bytes: z.number().int().positive(),
});

export const uploadFinishSchema = z.object({ upload_token: z.string().min(1).max(4000) });
