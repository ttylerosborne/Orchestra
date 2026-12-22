// Which files Orchestra takes. The type comes from the bytes, never from the name alone.
import { FileRefusedError } from "./repo/errors";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;

const MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heic",
};
export const FILE_MIMES = [...new Set(Object.values(MIME_BY_EXT))];

/** Types every browser can show by itself. Anything else downloads. */
export const canShowInline = (mime: string) =>
  ["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"].includes(mime);

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace(/\.0$/, "")} MB`;
}

/** Drops folders, control characters and extra length, and keeps the extension. */
export function cleanFilename(raw: string): string {
  const base = raw
    .split(/[\\/]/)
    .pop()!
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim();
  const ext = extension(base);
  const stem = ext ? base.slice(0, -(ext.length + 1)) : base;
  return ext ? `${stem.slice(0, 150)}.${base.slice(-ext.length)}` : stem.slice(0, 150);
}

function extension(name: string): string {
  return /\.([a-z0-9]{1,10})$/i.exec(name)?.[1].toLowerCase() ?? "";
}

/** What can be refused before the bytes arrive. Returns the type the name claims. */
export function checkClaim(filename: string, size: number): string {
  if (size > MAX_FILE_BYTES) {
    throw new FileRefusedError(413, "file_too_large", `That file is ${formatBytes(size)}. The limit is ${formatBytes(MAX_FILE_BYTES)}.`);
  }
  if (size <= 0) throw new FileRefusedError(400, "invalid_file", "That file is empty.");
  const mime = MIME_BY_EXT[extension(filename)];
  if (!mime) {
    throw new FileRefusedError(415, "unsupported_file_type", "Orchestra takes PDF, markdown (.md), plain text (.txt) and images (PNG, JPEG, GIF, WebP, HEIC).");
  }
  return mime;
}

/** Checks the real contents. Returns the name to show and the true type. */
export function checkFile(filename: string, bytes: Uint8Array): { filename: string; mime: string } {
  const claimed = checkClaim(filename, bytes.length);
  const actual = sniff(bytes);
  if (claimed.startsWith("text/")) {
    if (actual || !isText(bytes)) {
      throw new FileRefusedError(415, "unsupported_file_type", `"${filename}" isn't a plain text file. Text files need to be saved as UTF-8.`);
    }
    return { filename, mime: claimed };
  }
  if (actual === claimed) return { filename, mime: actual };
  // An iPhone can hand over a JPEG that is still named .HEIC. Any real image is fine, with the name put right.
  if (claimed.startsWith("image/") && actual?.startsWith("image/")) {
    return { filename: filename.replace(/\.[^.]+$/, `.${actual === "image/jpeg" ? "jpg" : actual.slice(6)}`), mime: actual };
  }
  throw new FileRefusedError(415, "unsupported_file_type", `"${filename}" isn't really a ${claimed.startsWith("image/") ? "picture" : "PDF"}. Its contents don't match its name.`);
}

function sniff(b: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (ascii(0, 5) === "%PDF-") return "application/pdf";
  if (ascii(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp" && ["heic", "heix", "heim", "heis", "mif1", "msf1"].includes(ascii(8, 12))) return "image/heic";
  return null;
}

function isText(b: Uint8Array): boolean {
  if (b.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(b);
    return true;
  } catch {
    return false;
  }
}
