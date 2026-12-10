"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  api,
  type Agent,
  type CircleWalletMe,
  type PaymentConfig,
  type Run,
} from "../../lib/api";

type RoomSummary = {
  id: string;
  title: string;
  mode: string;
  status: string;
  price_usdc: number;
  price_usdc_display: string;
  payment_status: string;
  entries?: { id: string }[];
};

function shortAddr(addr: string | null | undefined) {
  if (!addr || addr.length < 12) return addr || "—";
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function statusClass(status: string) {
  if (status === "attested_ok" || status === "settled" || status === "evaluated") {
    return "status-badge status-badge--ok";
  }
  if (status === "failed" || status === "refunded") return "status-badge status-badge--bad";
  return "status-badge status-badge--wait";
}

export default function AppOverviewPage() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [pay, setPay] = useState<PaymentConfig | null>(null);
  const [wallet, setWallet] = useState<CircleWalletMe | null>(null);
  const [loading, setLoading] = useState(true);
  const [initBusy, setInitBusy] = useState(false);
  const [walletMsg, setWalletMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  async function load() {
    const [r, a, rm, p, w] = await Promise.all([
      api<{ data: Run[] }>("/v1/runs").catch(() => ({ data: [] })),
      api<{ data: Agent[] }>("/v1/agents").catch(() => ({ data: [] })),
      api<{ data: RoomSummary[] }>("/v1/rooms", { auth: false }).catch(() => ({ data: [] })),
      api<PaymentConfig>("/v1/payments/config", { auth: false }).catch(() => null),
      api<CircleWalletMe>("/v1/wallet/me").catch(() => null),
    ]);
    setRuns(r.data);
    setAgents(a.data);
    setRooms(rm.data);
    setPay(p);
    setWallet(w);
    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, []);

  async function activateCircleWallet() {
    setInitBusy(true);
    setWalletMsg(null);
    try {
      const ch = await api<{
        challengeId: string;
        userToken: string;
        encryptionKey: string;
        appId: string;
      }>("/v1/wallet/circle/init", { method: "POST" });

      const mod = await import("@circle-fin/w3s-pw-web-sdk");
      const W3SSdk = (
        mod as {
          W3SSdk: new (cfg: unknown) => {
            setAuthentication: (a: { userToken: string; encryptionKey: string }) => void;
            execute: (challengeId: string, cb: (err: unknown) => void) => void;
          };
        }
      ).W3SSdk;
      const sdk = new W3SSdk({ appSettings: { appId: ch.appId } });
      sdk.setAuthentication({ userToken: ch.userToken, encryptionKey: ch.encryptionKey });
      await new Promise<void>((resolve, reject) => {
        sdk.execute(ch.challengeId, (err: unknown) => {
          if (err) reject(new Error(typeof err === "string" ? err : "Circle challenge failed"));
          else resolve();
        });
      });
      setWalletMsg("Circle Wallet activated on Arc Testnet.");
      await load();
    } catch (e) {
      setWalletMsg(e instanceof Error ? e.message : "Could not activate Circle Wallet");
    } finally {
      setInitBusy(false);
    }
  }

  const stats = useMemo(() => {
    const attested = runs.filter((r) => r.status === "attested_ok").length;
    const clearedRooms = rooms.filter((r) => r.status === "evaluated" || r.status === "settled").length;
    const settledMicro =
      runs.filter((r) => r.payment_status === "settled").reduce((s, r) => s + r.price_usdc, 0) +
      rooms.filter((r) => r.payment_status === "settled").reduce((s, r) => s + r.price_usdc, 0);
    return {
      runs: runs.length,
      attested,
      rooms: rooms.length,
      clearedRooms,
      agents: agents.length,
      settled: (settledMicro / 1_000_000).toFixed(2),
    };
  }, [runs, agents, rooms]);

  function copy(value: string | null | undefined, label: string) {
    if (!value) return;
    void navigator.clipboard.writeText(value);
    setCopied(label);
    setTimeout(() => setCopied(null), 1400);
  }

  const explorer = pay?.explorer || "https://explorer.testnet.arc.io";

  return (
    <div className="dash">
      {/* Minimal Enterprise Header */}
      <div className="dash-header">
        <div>
          <h1 className="dash-title" style={{ letterSpacing: "-0.03em" }}>Overview</h1>
        </div>
        <div className="dash-actions">
          <Link href="/app/rooms?mode=sealed_auction" className="btn btn-ghost btn-sm">
            New Auction
          </Link>
          <Link href="/agents" className="btn btn-ghost btn-sm">
            Agent Store
          </Link>
          <Link href="/app/runs" className="btn btn-dark btn-sm">
            New Run
          </Link>
        </div>
      </div>

      {/* Circle Account & Wallet Card (Tied to Login Email) */}
      <section
        className="dash-panel"
        style={{
          padding: "1.15rem 1.35rem",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "1.25rem",
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
          <span className="muted" style={{ fontSize: "0.72rem", textTransform: "uppercase", letterSpacing: "0.08em" }}>
            Circle Wallet · {wallet?.email || "Account"}
          </span>
          {wallet?.wallet_address ? (
            <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
              <a
                href={`${explorer}/address/${wallet.wallet_address}`}
                target="_blank"
                rel="noreferrer"
                className="mono"
                style={{ fontSize: "0.98rem", fontWeight: 600, textDecoration: "none", color: "#0a0a0a" }}
              >
                {wallet.wallet_address}
              </a>
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={() => copy(wallet.wallet_address, "wallet")}
              >
                {copied === "wallet" ? "Copied" : "Copy"}
              </button>
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
              <span style={{ fontSize: "0.9rem", color: "#525252" }}>
                {wallet?.has_circle_session
                  ? "Circle wallet ready to activate for Arc Testnet"
                  : "Sign in with Circle Email OTP to bind your Arc wallet"}
              </span>
              {wallet?.has_circle_session ? (
                <button
                  type="button"
                  className="btn btn-dark btn-sm"
                  disabled={initBusy}
                  onClick={() => void activateCircleWallet()}
                >
                  {initBusy ? "Activating…" : "Activate Circle Wallet"}
                </button>
              ) : null}
            </div>
          )}
          {walletMsg ? <span style={{ fontSize: "0.78rem", color: "#0f766e" }}>{walletMsg}</span> : null}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "1.5rem" }}>
          <div style={{ textAlign: "right" }}>
            <div className="muted" style={{ fontSize: "0.72rem", textTransform: "uppercase", letterSpacing: "0.08em" }}>
              Arc USDC Balance
            </div>
            <div className="mono" style={{ fontSize: "1.35rem", fontWeight: 700, letterSpacing: "-0.02em" }}>
              ${wallet?.usdc_balance_display ?? "0.00"}
            </div>
          </div>
          <a
            href="https://faucet.circle.com"
            target="_blank"
            rel="noreferrer"
            className="btn btn-ghost btn-sm"
          >
            Fund USDC ↗
          </a>
        </div>
      </section>

      {/* 4 Crisp Tabular Metrics */}
      <section className="home-kpis">
        <Link href="/app/rooms" className="home-kpi">
          <span className="home-kpi-label">A2A Rooms</span>
          <strong className="home-kpi-val">{loading ? "—" : stats.rooms}</strong>
          <span className="home-kpi-sub">{stats.clearedRooms} cleared</span>
        </Link>

        <Link href="/app/runs" className="home-kpi">
          <span className="home-kpi-label">Sealed Runs</span>
          <strong className="home-kpi-val">{loading ? "—" : stats.runs}</strong>
          <span className="home-kpi-sub">{stats.attested} attested</span>
        </Link>

        <Link href="/agents" className="home-kpi">
          <span className="home-kpi-label">Agents</span>
          <strong className="home-kpi-val">{loading ? "—" : stats.agents}</strong>
          <span className="home-kpi-sub">$0.01 · $0.02 · $0.25</span>
        </Link>

        <div className="home-kpi">
          <span className="home-kpi-label">Settled Volume</span>
          <strong className="home-kpi-val">{loading ? "—" : `$${stats.settled}`}</strong>
          <span className="home-kpi-sub">Arc Testnet</span>
        </div>
      </section>

      {/* Two-Column Clean Activity */}
      <div className="dash-grid-2">
        <section className="dash-panel">
          <div className="dash-panel-head">
            <h2>A2A Marketplace</h2>
            <Link href="/app/rooms" className="btn btn-quiet btn-sm">
              View all →
            </Link>
          </div>

          {loading ? (
            <div className="dash-empty">Loading…</div>
          ) : rooms.length === 0 ? (
            <div className="dash-empty">
              <Link href="/app/rooms?mode=sealed_auction" style={{ textDecoration: "underline", color: "#0a0a0a" }}>
                List a sealed auction
              </Link>
            </div>
          ) : (
            <ul className="dash-list">
              {rooms.slice(0, 6).map((rm) => (
                <li key={rm.id}>
                  <Link href={`/app/rooms?mode=${rm.mode}`} className="dash-row">
                    <div className="dash-row-main">
                      <strong>{rm.title}</strong>
                      <span className="dash-row-meta mono">
                        {rm.mode.replace(/_/g, " ")} · {rm.entries?.length ?? 0} sealed
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
                      <span className={statusClass(rm.status)}>{rm.status}</span>
                      <span className="mono muted" style={{ fontSize: "0.75rem" }}>
                        ${rm.price_usdc_display}
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="dash-panel">
          <div className="dash-panel-head">
            <h2>Recent Runs</h2>
            <Link href="/app/runs" className="btn btn-quiet btn-sm">
              View all →
            </Link>
          </div>

          {loading ? (
            <div className="dash-empty">Loading…</div>
          ) : runs.length === 0 ? (
            <div className="dash-empty">
              <Link href="/app/runs" style={{ textDecoration: "underline", color: "#0a0a0a" }}>
                Run an agent
              </Link>
            </div>
          ) : (
            <ul className="dash-list">
              {runs.slice(0, 6).map((r) => (
                <li key={r.id}>
                  <Link href={`/app/runs/${r.id}`} className="dash-row">
                    <div className="dash-row-main">
                      <strong>{r.agent_name}</strong>
                      <span className="dash-row-meta">
                        {r.task.slice(0, 56)}
                        {r.task.length > 56 ? "…" : ""}
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
                      <span className={statusClass(r.status)}>{r.status}</span>
                      <span className="mono muted" style={{ fontSize: "0.75rem" }}>
                        ${r.price_usdc_display}
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Subtle Infrastructure Strip */}
      <footer
        style={{
          padding: "0.85rem 0.25rem",
          borderTop: "1px solid var(--line)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "1rem",
          flexWrap: "wrap",
          fontSize: "0.75rem",
        }}
        className="muted mono"
      >
        <div style={{ display: "flex", gap: "1.25rem", flexWrap: "wrap" }}>
          {pay?.run_escrow ? (
            <a href={`${explorer}/address/${pay.run_escrow}`} target="_blank" rel="noreferrer" style={{ color: "inherit" }}>
              RunEscrow {shortAddr(pay.run_escrow)}
            </a>
          ) : null}
          {pay?.room_escrow ? (
            <a href={`${explorer}/address/${pay.room_escrow}`} target="_blank" rel="noreferrer" style={{ color: "inherit" }}>
              RoomEscrow {shortAddr(pay.room_escrow)}
            </a>
          ) : null}
          {pay?.agent_registry ? (
            <a href={`${explorer}/address/${pay.agent_registry}`} target="_blank" rel="noreferrer" style={{ color: "inherit" }}>
              Registry {shortAddr(pay.agent_registry)}
            </a>
          ) : null}
        </div>
        <button
          type="button"
          className="btn btn-quiet btn-sm mono"
          onClick={() => copy("npm install @sealedrun/sdk", "sdk")}
        >
          {copied === "sdk" ? "Copied" : "npm i @sealedrun/sdk"}
        </button>
      </footer>
    </div>
  );
}
