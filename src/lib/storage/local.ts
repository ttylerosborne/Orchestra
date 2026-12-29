import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { signToken } from "../signed";
import { DOWNLOAD_SECONDS, type FileStore, type UploadTarget } from "./index";

export type LocalLink = { op: "put" | "get"; path: string; mime: string; downloadAs?: string };
export const LOCAL_LINK = "local-file";

/** Files in a folder, with signed links served by /api/local-files. Behaves like the Supabase store. */
export class LocalStore implements FileStore {
  constructor(private dir: string) {}

  private file(p: string) {
    return path.join(/* turbopackIgnore: true */ process.cwd(), this.dir, p);
  }

  async put(p: string, bytes: Uint8Array) {
    await mkdir(path.dirname(this.file(p)), { recursive: true });
    await writeFile(this.file(p), bytes, { flag: "wx" });
  }

  async read(p: string) {
    try {
      return new Uint8Array(await readFile(this.file(p)));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }

  async remove(...paths: string[]) {
    await Promise.all(paths.map((p) => rm(this.file(p), { force: true })));
  }

  async savedBefore(when: Date) {
    const entries = await readdir(this.file("."), { recursive: true, withFileTypes: true }).catch((e) => {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return []; // nothing was ever saved
      throw e;
    });
    const files = entries.filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
    const old = await Promise.all(files.map(async (f) => (await stat(f)).mtime < when));
    return files.filter((_, i) => old[i]).map((f) => path.relative(this.file("."), f));
  }

  private async link(data: LocalLink, ttl: number) {
    return `/api/local-files?token=${await signToken(LOCAL_LINK, data, ttl)}`;
  }

  async uploadTarget(p: string, mime: string): Promise<UploadTarget> {
    return { url: await this.link({ op: "put", path: p, mime }, 7200), method: "PUT", headers: { "content-type": mime } };
  }

  async downloadUrl(p: string, mime: string, downloadAs?: string) {
    return this.link({ op: "get", path: p, mime, downloadAs }, DOWNLOAD_SECONDS);
  }
}
