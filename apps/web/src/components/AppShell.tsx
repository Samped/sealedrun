"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, clearSession, getToken, getUserEmail, type CircleWalletMe, type PaymentConfig } from "../lib/api";
import { BrandMark } from "./BrandMark";

const NAV_GROUPS = [
  {
    label: "Operations",
    links: [
      { href: "/app", label: "Overview" },
      { href: "/app/runs", label: "Runs" },
      { href: "/app/rooms", label: "A2A Rooms" },
      { href: "/app/agents", label: "My Agents" },
    ],
  },
  {
    label: "Network",
    links: [
      { href: "/agents", label: "Agent Store" },
    ],
  },
  {
    label: "Trust",
    links: [
      { href: "/verify", label: "Verify" },
      { href: "/docs", label: "Docs" },
      { href: "/privacy", label: "Privacy" },
    ],
  },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [allowed, setAllowed] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [payCfg, setPayCfg] = useState<PaymentConfig | null>(null);
  const [wallet, setWallet] = useState<CircleWalletMe | null>(null);
  const [copiedAddr, setCopiedAddr] = useState(false);
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    setEmail(getUserEmail());
    setAllowed(true);
    void api<PaymentConfig>("/v1/payments/config", { auth: false })
      .then(setPayCfg)
      .catch(() => null);
    void api<CircleWalletMe>("/v1/wallet/me")
      .then(setWallet)
      .catch(() => null);
  }, [router, pathname]);

  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);

  async function logout() {
    try {
      await api("/v1/auth/logout", { method: "POST" });
    } catch {
      /* ignore */
    }
    clearSession();
    router.replace("/login");
  }

  if (!allowed) {
    return (
      <div className="page-grid" style={{ alignItems: "center", justifyContent: "center" }}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.75rem" }}>
          <BrandMark tone="dark" size={28} href={null} />
          <span className="muted" style={{ fontSize: "0.84rem" }}>
            Loading workspace…
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className={`shell${navOpen ? " is-nav-open" : ""}`}>
      <header className="shell-top">
        <div className="shell-top-inner">
          <div className="shell-top-left">
            <button
              type="button"
              className="shell-menu-btn"
              aria-expanded={navOpen}
              aria-label="Toggle navigation"
              onClick={() => setNavOpen((v) => !v)}
            >
              <span className="shell-menu-icon" aria-hidden>
                <span />
                <span />
                <span />
              </span>
            </button>
            <BrandMark tone="dark" size={24} href="/app" />
            {email ? (
              <>
                <span className="shell-divider" />
                <span className="shell-org">{email}</span>
              </>
            ) : null}
          </div>

          <div className="shell-top-right">
            {wallet?.wallet_address ? (
              <button
                type="button"
                className="shell-net-pill"
                style={{ cursor: "pointer" }}
                title={wallet.wallet_address}
                onClick={() => {
                  void navigator.clipboard.writeText(wallet.wallet_address!);
                  setCopiedAddr(true);
                  setTimeout(() => setCopiedAddr(false), 1400);
                }}
              >
                <span className="shell-net-dot" />
                <span className="mono">
                  {copiedAddr
                    ? "Copied"
                    : `${wallet.wallet_address.slice(0, 6)}…${wallet.wallet_address.slice(-4)} · $${wallet.usdc_balance_display}`}
                </span>
              </button>
            ) : (
              <span className="shell-net-pill">
                <span className={`shell-net-dot${payCfg?.mode === "live" ? "" : " is-mock"}`} />
                Arc · {payCfg?.mode === "live" ? "Live" : "Unconfigured"}
              </span>
            )}
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => void logout()}>
              Sign out
            </button>
          </div>
        </div>
      </header>

      <button
        type="button"
        className="shell-nav-backdrop"
        aria-label="Close navigation"
        hidden={!navOpen}
        onClick={() => setNavOpen(false)}
      />

      <div className="shell-body">
        <aside className={`shell-nav${navOpen ? " is-open" : ""}`} aria-label="Console navigation">
          <div className="shell-nav-mobile-head">
            <BrandMark tone="dark" size={22} href="/app" />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNavOpen(false)}>
              Close
            </button>
          </div>
          <nav>
            {NAV_GROUPS.map((group) => (
              <div key={group.label} className="shell-nav-group">
                <p className="shell-nav-label">{group.label}</p>
                {group.links.map((l) => {
                  const active =
                    pathname === l.href || (l.href !== "/app" && pathname.startsWith(l.href));
                  return (
                    <Link
                      key={l.href}
                      href={l.href}
                      className={`shell-nav-link${active ? " is-active" : ""}`}
                    >
                      {l.label}
                    </Link>
                  );
                })}
              </div>
            ))}
          </nav>
        </aside>

        <main className="shell-main">{children}</main>
      </div>
    </div>
  );
}
