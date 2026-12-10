"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BrandMark } from "./BrandMark";

export function SiteHeader() {
  const path = usePathname();

  return (
    <header className="pub-header">
      <div className="pub-header-inner">
        <BrandMark tone="dark" size={24} href="/" />
        <nav className="pub-nav">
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
      </div>
    </header>
  );
}
