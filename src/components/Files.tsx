"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { deleteFileAction, finishUploadAction, startUploadAction } from "@/app/actions";
import { ActionForm, useSaving } from "@/components/ActionForm";
import { formatBytes } from "@/lib/file-types";
import type { Attachment, FileOwner } from "@/lib/repo";

type Upload = { key: number; name: string; percent: number; error?: string };

/** Sends the bytes with XMLHttpRequest, because fetch can't report upload progress. */
function send(target: { url: string; method: string; headers: Record<string, string> }, file: File, onProgress: (percent: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(target.method, target.url);
    for (const [k, v] of Object.entries(target.headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(`upload failed (${xhr.status})`)));
    xhr.onerror = () => reject(new Error("upload failed"));
    xhr.send(file);
  });
}

/** The file may be attached even when the answer gets lost, so ask again. The same token never attaches it twice. */
async function finish(token: string) {
  for (let tries = 1; ; tries++) {
    try {
      return await finishUploadAction(token);
    } catch (e) {
      if (tries === 3) throw e;
      await new Promise((done) => setTimeout(done, tries * 1000));
    }
  }
}

function RemoveButton({ filename }: { filename: string }) {
  const pending = useSaving();
  return (
    <button className="btn-danger disabled:opacity-40" aria-label={`Remove ${filename}`} disabled={pending}>
      Remove
    </button>
  );
}

const carriesFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;

/** The files on a task or a doc: pick, drag onto the page, or paste a picture to add one. */
export function Files({ owner: { type, id }, files }: { owner: FileOwner; files: Attachment[] }) {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const nextKey = useRef(0);

  const add = useCallback(
    (picked: File[]) => {
      const uploadOne = async (file: File) => {
        const key = nextKey.current++;
        const change = (patch: Partial<Upload>) => setUploads((all) => all.map((u) => (u.key === key ? { ...u, ...patch } : u)));
        setUploads((all) => [...all, { key, name: file.name, percent: 0 }]);
        try {
          const start = await startUploadAction({ type, id }, { filename: file.name, size_bytes: file.size });
          if ("error" in start) return change({ error: start.error });
          await send(start.upload, file, (percent) => change({ percent }));
          const { error } = await finish(start.upload_token);
          if (error) return change({ error });
          setUploads((all) => all.filter((u) => u.key !== key));
        } catch {
          change({ error: "The upload didn't finish. Check your connection and try again." });
        }
      };
      picked.forEach((f) => void uploadOne(f));
    },
    [type, id],
  );

  // The whole page takes drops and pastes, so there's no small target to aim for.
  useEffect(() => {
    // Dragging a preview that is already on the page also counts as carrying a file. Leave those alone.
    let fromThisPage = false;
    const reset = () => (fromThisPage = false);
    const startDrag = () => (fromThisPage = true);
    const over = (e: DragEvent) => {
      if (fromThisPage || !carriesFiles(e)) return;
      e.preventDefault();
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (fromThisPage || !carriesFiles(e)) return;
      e.preventDefault();
      setDragging(false);
      add([...e.dataTransfer!.files]);
    };
    const paste = (e: ClipboardEvent) => {
      const data = e.clipboardData;
      if (!data?.files.length) return;
      // Office apps copy text together with a picture of it. That paste is meant as text.
      // Finder also adds text, but only the names of the files.
      const names = [...data.files].map((f) => f.name.normalize());
      const lines = data.getData("text/plain").normalize().split(/[\r\n]+/).filter(Boolean);
      if (!lines.every((line) => names.includes(line.split("/").pop()!))) return;
      e.preventDefault();
      add([...data.files]);
    };
    window.addEventListener("pointerdown", reset);
    window.addEventListener("dragend", reset);
    window.addEventListener("dragstart", startDrag);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("pointerdown", reset);
      window.removeEventListener("dragend", reset);
      window.removeEventListener("dragstart", startDrag);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      window.removeEventListener("paste", paste);
    };
  }, [add]);

  return (
    <section
      className={`mt-8 rounded-xl ${dragging ? "outline-2 outline-offset-8 outline-dashed outline-indigo-500" : ""}`}
      data-testid="files"
    >
      <h2 className="section-title">Files</h2>
      <ul className="space-y-2">
        {files.map((f) => {
          const picture = f.mime.startsWith("image/") && f.mime !== "image/heic";
          const opens = picture || f.mime === "application/pdf";
          return (
            <li key={f.id} className="card p-3" data-testid="file">
              <div className="flex items-center justify-between gap-2">
                <div className="relative min-w-0 flex-1">
                  <a
                    href={`/files/${f.id}`}
                    {...(opens ? { target: "_blank", rel: "noreferrer" } : {})}
                    className="stretched block truncate text-sm font-medium hover:underline"
                  >
                    {f.filename}
                  </a>
                  <div className="text-xs text-zinc-500">
                    {formatBytes(f.size_bytes)} · {f.uploaded_by.display_name}
                  </div>
                </div>
                <ActionForm action={deleteFileAction}>
                  <input type="hidden" name="id" value={f.id} />
                  <RemoveButton filename={f.filename} />
                </ActionForm>
              </div>
              {picture && (
                <a href={`/files/${f.id}`} target="_blank" rel="noreferrer">
                  {/* A private, short-lived link, so Next's image optimizer can't fetch it. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/files/${f.id}`} alt={f.filename} loading="lazy" className="mt-2 max-h-80 max-w-full rounded-lg" />
                </a>
              )}
            </li>
          );
        })}
        {uploads.map((u) => (
          <li key={u.key} className="card p-3 text-sm" data-testid="upload">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate font-medium">{u.name}</span>
              {u.error ? (
                <button type="button" className="btn-ghost" onClick={() => setUploads((all) => all.filter((x) => x.key !== u.key))}>
                  Dismiss
                </button>
              ) : (
                <span className="text-xs text-zinc-500">{u.percent < 100 ? `${u.percent}%` : "Checking"}</span>
              )}
            </div>
            {u.error ? (
              <p role="alert" className="text-red-600 dark:text-red-400">
                {u.error}
              </p>
            ) : (
              <progress className="mt-2 h-1.5 w-full accent-indigo-600" max={100} value={u.percent} aria-label={`Uploading ${u.name}`} />
            )}
          </li>
        ))}
      </ul>
      <input
        ref={picker}
        type="file"
        multiple
        // On the iPhone this offers the camera, the photo library and Files.
        accept="image/*,application/pdf,.md,.markdown,.txt"
        aria-label="Choose files"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          add([...(e.target.files ?? [])]);
          e.target.value = ""; // so the same file can be picked again
        }}
      />
      <button type="button" className="btn-ghost mt-2" onClick={() => picker.current?.click()}>
        Add files
      </button>
      <span className="hidden text-xs text-zinc-500 sm:inline">or drop them on the page, or paste a picture</span>
    </section>
  );
}
