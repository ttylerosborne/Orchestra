"use client";

import { useEffect } from "react";

/**
 * Brings the part of the page named after # in the address into view and marks it with data-focused,
 * for links that point at one comment. The browser's own :target doesn't follow in-app navigation, so this does it.
 */
export function HashFocus({ prefix }: { prefix: string }) {
  useEffect(() => {
    const focus = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      document.querySelectorAll("[data-focused]").forEach((el) => el.removeAttribute("data-focused"));
      if (!id.startsWith(prefix)) return;
      const el = document.getElementById(id);
      if (!el) return;
      el.setAttribute("data-focused", "true");
      el.scrollIntoView({ block: "center" });
    };
    focus();
    window.addEventListener("hashchange", focus);
    return () => window.removeEventListener("hashchange", focus);
  }, [prefix]);
  return null;
}
