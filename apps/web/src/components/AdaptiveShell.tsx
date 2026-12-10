"use client";

import { useEffect, useState, type ReactNode } from "react";
import { getToken } from "../lib/api";
import { AppShell } from "./AppShell";
import { SiteHeader } from "./SiteHeader";

/**
 * Renders inside the authenticated dashboard (`AppShell`) when signed in,
 * and inside the public layout (`SiteHeader` + `<main>`) for logged-out visitors.
 */
export function AdaptiveShell({
  children,
  publicMainClass = "pub-container",
}: {
  children: ReactNode;
  publicMainClass?: string;
}) {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    setSignedIn(Boolean(getToken()));
  }, []);

  if (signedIn) {
    return <AppShell>{children}</AppShell>;
  }

  return (
    <div>
      <SiteHeader />
      <main className={publicMainClass}>{children}</main>
    </div>
  );
}
