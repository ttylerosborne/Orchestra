/** Loads JSON from one of the app's own pages, in the browser. */
export async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  // Signed out: the server sent us to the sign-in page. Reload so the browser goes there too.
  if (res.redirected) window.location.reload();
  if (!res.ok || res.redirected) throw new Error("could not load");
  return res.json();
}
