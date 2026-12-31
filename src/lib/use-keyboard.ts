"use client";

import { useEffect, useState } from "react";

/** How much of the screen the iPhone keyboard leaves, or null when it is closed. `below` is how much it covers. */
export function useKeyboard() {
  const [box, setBox] = useState<{ top: number; height: number; below: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const read = () =>
      setBox(
        vv.scale === 1 && window.innerHeight - vv.height > 120
          ? { top: vv.offsetTop, height: vv.height, below: Math.max(window.innerHeight - vv.offsetTop - vv.height, 0) }
          : null,
      );
    vv.addEventListener("resize", read);
    vv.addEventListener("scroll", read);
    return () => {
      vv.removeEventListener("resize", read);
      vv.removeEventListener("scroll", read);
    };
  }, []);
  return box;
}
