"use client";

import { useEffect } from "react";

/** Load supplemental fonts after the initial page has rendered with its own fonts and fallbacks. */
export function FontStylesheet({ href }: { href: string }) {
  useEffect(() => {
    if (document.head.querySelector(`link[rel="stylesheet"][href="${href}"]`)) return;

    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = href;
    document.head.appendChild(stylesheet);
  }, [href]);

  return null;
}
