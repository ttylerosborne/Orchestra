// The content security policy for pages. Scripts only run with this request's nonce, and
// pictures, frames and connections only go to Orchestra itself and its file storage, so
// text an agent wrote can't make the browser call out to somewhere else.

function origin(url: string | undefined): string | null {
  try {
    return url ? new URL(url).origin : null;
  } catch {
    return null;
  }
}

export function buildCsp(nonce: string, opts: { dev?: boolean; storageUrl?: string } = {}): string {
  const storage = origin(opts.storageUrl);
  const withStorage = (base: string) => (storage ? `${base} ${storage}` : base);
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${opts.dev ? " 'unsafe-eval'" : ""}`,
    // React writes style attributes, which a nonce can't cover.
    "style-src 'self' 'unsafe-inline'",
    withStorage("img-src 'self' data: blob:"),
    withStorage("media-src 'self' blob:"),
    withStorage("frame-src 'self'"),
    // Files over 4 MB go from the browser straight to storage.
    withStorage("connect-src 'self'"),
    "font-src 'self' data:",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
