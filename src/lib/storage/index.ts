// Where file bytes live. Supabase Storage in production, a folder on disk for local work and tests.
import { StorageNotReadyError } from "../repo/errors";
import { LocalStore } from "./local";
import { SupabaseStore } from "./supabase";

export type UploadTarget = { url: string; method: "PUT"; headers: Record<string, string> };

export interface FileStore {
  /** Saves a new object. Never replaces one that exists. */
  put(path: string, bytes: Uint8Array, mime: string): Promise<void>;
  /** The bytes, or null if there is nothing at that path. */
  read(path: string): Promise<Uint8Array | null>;
  /** Only for uploads that failed their checks or were never finished. Files people attached are never removed. */
  remove(...paths: string[]): Promise<void>;
  /** Everything saved before this moment, attached or not. */
  savedBefore(when: Date): Promise<string[]>;
  /** A link the client can send a file to directly. Vercel stops request bodies at 4.5 MB, so bigger files can't pass through the server. */
  uploadTarget(path: string, mime: string): Promise<UploadTarget>;
  /** A short-lived link to the file. With a filename it downloads, without one the browser shows it. */
  downloadUrl(path: string, mime: string, downloadAs?: string): Promise<string>;
}

export const DOWNLOAD_SECONDS = 60;

let store: FileStore | undefined;

export function fileStore(): FileStore {
  if (store) return store;
  const localDir = process.env.LOCAL_FILES_DIR;
  if (localDir && !process.env.VERCEL) return (store = new LocalStore(localDir));
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new StorageNotReadyError("File storage isn't set up yet. Connect Supabase to the Vercel project so SUPABASE_URL and SUPABASE_SECRET_KEY are set, then redeploy.");
  }
  return (store = new SupabaseStore(url, key));
}
