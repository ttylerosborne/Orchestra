import { describe, expect, it } from "vitest";
import { checkClaim, checkFile, cleanFilename, formatBytes, MAX_FILE_BYTES } from "@/lib/file-types";

const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const PDF = bytes("%PDF-1.7\n...");
const PNG = bytes("\x89PNG\r\n\x1a\n....");
const JPEG = bytes("\xff\xd8\xff\xe0....");
const HEIC = bytes("\0\0\0\x18ftypheic....");

describe("checkFile", () => {
  it.each([
    ["report.pdf", PDF, "application/pdf"],
    ["shot.PNG", PNG, "image/png"],
    ["photo.jpeg", JPEG, "image/jpeg"],
    ["loop.gif", bytes("GIF89a...."), "image/gif"],
    ["pic.webp", bytes("RIFF\0\0\0\0WEBPVP8 "), "image/webp"],
    ["IMG_1.HEIC", HEIC, "image/heic"],
    ["notes.md", new TextEncoder().encode("# Café"), "text/markdown"],
    ["log.txt", bytes("hello"), "text/plain"],
  ])("accepts %s", (name, body, mime) => {
    expect(checkFile(name, body)).toEqual({ filename: name, mime });
  });

  it("fixes the name of an iPhone JPEG that is still called .HEIC", () => {
    expect(checkFile("IMG_1.HEIC", JPEG)).toEqual({ filename: "IMG_1.jpg", mime: "image/jpeg" });
  });

  it.each([
    ["a program named .pdf", "invoice.pdf", bytes("MZ\x90\0")],
    ["a picture named .pdf", "scan.pdf", PNG],
    ["a web page named .png", "x.png", bytes("<html>")],
    ["a PDF named .txt", "x.txt", PDF],
    ["binary data named .md", "x.md", bytes("a\0b")],
    ["text that isn't UTF-8", "x.txt", bytes("caf\xe9")],
    ["an SVG, which can carry scripts", "x.svg", bytes("<svg/>")],
    ["a name with no type", "README", bytes("hi")],
  ])("refuses %s", (_label, name, body) => {
    expect(() => checkFile(name, body)).toThrow(expect.objectContaining({ status: 415, code: "unsupported_file_type" }));
  });
});

describe("checkClaim", () => {
  it("allows exactly the limit and refuses one byte more", () => {
    expect(checkClaim("a.pdf", MAX_FILE_BYTES)).toBe("application/pdf");
    expect(() => checkClaim("a.pdf", MAX_FILE_BYTES + 1)).toThrow(expect.objectContaining({ status: 413 }));
  });
  it("refuses an empty file", () => {
    expect(() => checkClaim("a.txt", 0)).toThrow("empty");
  });
});

describe("names and sizes", () => {
  it("drops folders and control characters", () => {
    expect(cleanFilename("../../etc/pass\nwd.txt")).toBe("passwd.txt");
    expect(cleanFilename("C:\\Users\\t\\Résumé.pdf")).toBe("Résumé.pdf");
  });
  it("shortens long names but keeps the type", () => {
    const name = cleanFilename(`${"a".repeat(400)}.pdf`);
    expect(name).toHaveLength(154);
    expect(name.endsWith(".pdf")).toBe(true);
  });
  it("formats sizes", () => {
    expect([900, 2048, MAX_FILE_BYTES, 12.34 * 1024 * 1024].map(formatBytes)).toEqual(["900 B", "2 KB", "10 MB", "12.3 MB"]);
  });
});
