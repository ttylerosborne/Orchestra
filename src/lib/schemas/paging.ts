import { z } from "zod";

/** The two query parameters every list takes. The answer has next_cursor, which is null on the last page. */
export const paging = (byDefault: number, max: number) => ({
  limit: z.coerce.number().int().min(1).max(max).default(byDefault),
  cursor: z.string().min(1).max(500).optional().describe("next_cursor from the previous page. Keep the other parameters the same"),
});

/** For lists that take nothing else. */
export const pageQuerySchema = z.object(paging(200, 500));
