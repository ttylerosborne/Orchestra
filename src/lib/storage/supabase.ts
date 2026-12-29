import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { FILE_MIMES, MAX_FILE_BYTES } from "../file-types";
import { DOWNLOAD_SECONDS, type FileStore, type UploadTarget } from "./index";

export const BUCKET = "orchestra-files";
export const LIST_PAGE = 1000;

export class SupabaseStore implements FileStore {
  private client: SupabaseClient;
  private ready: Promise<void> | undefined;

  constructor(url: string, key: string) {
    this.client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  /** The private bucket, made on first use so there is no setup step. It enforces size and type too. */
  private async bucket() {
    this.ready ??= this.ensureBucket().catch((e) => {
      this.ready = undefined;
      throw e;
    });
    await this.ready;
    return this.client.storage.from(BUCKET);
  }

  private async ensureBucket() {
    const { data } = await this.client.storage.getBucket(BUCKET);
    if (!data) {
      const { error } = await this.client.storage.createBucket(BUCKET, {
        public: false,
        fileSizeLimit: MAX_FILE_BYTES,
        allowedMimeTypes: FILE_MIMES,
      });
      // Two first uploads at once: the other one made it.
      if (error && !(await this.client.storage.getBucket(BUCKET)).data) throw error;
    } else if (data.public) {
      throw new Error(`The ${BUCKET} bucket is public. Make it private in Supabase before using files.`);
    }
  }

  async put(path: string, bytes: Uint8Array, mime: string) {
    const { error } = await (await this.bucket()).upload(path, bytes, { contentType: mime, upsert: false });
    if (error) throw error;
  }

  async read(path: string) {
    const { data, error } = await (await this.bucket()).download(path);
    if (error) {
      // Supabase reports a missing object as a 404, as a 400 with "404" in the body, or by code.
      const e = error as { status?: number; statusCode?: string; code?: string };
      if (e.status === 404 || e.statusCode === "404" || e.code === "NoSuchKey") return null;
      throw error;
    }
    return new Uint8Array(await data.arrayBuffer());
  }

  async remove(...paths: string[]) {
    const { error } = await (await this.bucket()).remove(paths);
    if (error) throw error;
  }

  async savedBefore(when: Date) {
    const found: string[] = [];
    // Files are in one folder per year. A folder in the answer has no id.
    for (const folder of await this.list("")) {
      if (folder.id) continue;
      for (const file of await this.list(folder.name)) {
        if (file.id && file.created_at && new Date(file.created_at) < when) found.push(`${folder.name}/${file.name}`);
      }
    }
    return found;
  }

  private async list(folder: string) {
    const bucket = await this.bucket();
    const all: { id: string | null; name: string; created_at: string | null }[] = [];
    for (;;) {
      const { data, error } = await bucket.list(folder, { limit: LIST_PAGE, offset: all.length, sortBy: { column: "name", order: "asc" } });
      if (error) throw error;
      all.push(...data);
      if (data.length < LIST_PAGE) return all;
    }
  }

  async uploadTarget(path: string, mime: string): Promise<UploadTarget> {
    const { data, error } = await (await this.bucket()).createSignedUploadUrl(path);
    if (error) throw error;
    return { url: data.signedUrl, method: "PUT", headers: { "content-type": mime } };
  }

  async downloadUrl(path: string, _mime: string, downloadAs?: string) {
    const { data, error } = await (await this.bucket()).createSignedUrl(path, DOWNLOAD_SECONDS);
    if (error) throw error;
    // Added here because the client library encodes the name twice, which mangles accents.
    return downloadAs ? `${data.signedUrl}&download=${encodeURIComponent(downloadAs)}` : data.signedUrl;
  }
}
