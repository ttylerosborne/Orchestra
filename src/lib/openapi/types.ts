import { z } from "zod";

type Success = 200 | 201 | 204 | 302;
type Failure = 400 | 404 | 409 | 413 | 415 | 429 | 503;

/** One endpoint. 401 and 500 are added to all of them, 404 to any path with an :id, and 400 to any with a query or a body. */
export type Operation = {
  /** Unique, camelCase. Generated clients use it as the function name. */
  id: string;
  tag: string;
  summary: string;
  description?: string;
  /** What :id takes. Required when the path has one. */
  ref?: string;
  query?: z.ZodObject;
  /** The same schema the route parses the body with. "file" is a multipart form with one field, file. */
  body?: z.ZodType | "file";
  /** What comes back. null means no body. Use strictObject, so the contract tests notice a field that isn't described. */
  success: Partial<Record<Success, z.ZodType | null>>;
  /** Failures this endpoint has on top of the ones added for it. */
  errors?: Failure[];
};

export type Operations = Record<`${"GET" | "POST" | "PUT" | "PATCH" | "DELETE"} /api/v1${string}`, Operation>;
