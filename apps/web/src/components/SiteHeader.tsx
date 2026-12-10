"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { BrandMark } from "./BrandMark";

export function SiteHeader() {
  const path = usePathname();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [path]);

  return (
    <header className="pub-header">
      <div className="pub-header-inner">
        <BrandMark tone="dark" size={24} href="/" />

        <nav className="pub-nav" aria-label="Primary navigation">
          <Link href="/agents" className="pub-link" data-active={path.startsWith("/agents")}>
            Agent Store
          </Link>
          <Link href="/docs" className="pub-link" data-active={path.startsWith("/docs")}>
            Docs
          </Link>
          <Link href="/privacy" className="pub-link" data-active={path.startsWith("/privacy")}>
            Privacy
          </Link>
          <Link href="/login" className="pub-link" data-active={path.startsWith("/login")}>
            Sign in
          </Link>
          <Link href="/app" className="btn btn-dark btn-sm">
            Console
          </Link>
        </nav>

        <div className="pub-mobile-actions">
          <Link href="/app" className="btn btn-dark btn-sm">
            Console
          </Link>
          <button
            type="button"
            className="pub-menu-btn"
            aria-expanded={open}
            aria-label="Toggle menu"
            onClick={() => setOpen((v) => !v)}
          >
            <span className="shell-menu-icon" aria-hidden>
              <span />
              <span />
              <span />
            </span>
          </button>
        </div>
      </div>

      {open ? (
        <nav className="pub-mobile-drawer" aria-label="Mobile navigation">
          <Link href="/agents" className="pub-mobile-link" data-active={path.startsWith("/agents")}>
            Agent Store
          </Link>
          <Link href="/docs" className="pub-mobile-link" data-active={path.startsWith("/docs")}>
            Docs
          </Link>
          <Link href="/verify" className="pub-mobile-link" data-active={path.startsWith("/verify")}>
            Verify Attestation
          </Link>
          <Link href="/privacy" className="pub-mobile-link" data-active={path.startsWith("/privacy")}>
            Privacy
          </Link>
          <Link href="/login" className="pub-mobile-link" data-active={path.startsWith("/login")}>
            Sign in
          </Link>
        </nav>
      ) : null}
    </header>
  );
}
