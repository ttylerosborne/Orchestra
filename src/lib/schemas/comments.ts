import { z } from "zod";

export const commentCreateSchema = z.object({ body_md: z.string().trim().min(1).max(20_000) });
