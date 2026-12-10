"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AdaptiveShell } from "../../components/AdaptiveShell";
import { api, type Agent } from "../../lib/api";

const A2A_ROUTE_MAP: Record<string, { href: string; cta: string }> = {
  sealed_auction_agent: { href: "/app/rooms?mode=sealed_auction&new=1", cta: "Create Auction →" },
  sealed_chat_agent: { href: "/app/rooms?mode=sealed_chat&new=1", cta: "Open Deal Room →" },
  dark_pool_matcher: { href: "/app/rooms?mode=sealed_match&new=1", cta: "Open Dark Pool →" },
  quorum_oracle_agent: { href: "/app/rooms?mode=sealed_quorum&new=1", cta: "Open Quorum →" },
  fair_exchange_agent: { href: "/app/rooms?mode=sealed_data_exchange&new=1", cta: "Open Data Vault →" },
};

const CATEGORIES = ["All", "Confidential Compute", "A2A Markets", "Privacy Infrastructure"] as const;

export default function AgentsCatalogPage() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [category, setCategory] = useState<string>("All");
  const [selected, setSelected] = useState<Agent | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void api<{ data: Agent[] }>("/v1/catalog/agents", { auth: false })
      .then((r) => setAgents(r.data))
      .catch((e) => setErr(e instanceof Error ? e.message : "Failed to load catalog"))
      .finally(() => setLoading(false));
  }, []);

  const visible = useMemo(
    () =>
      agents.filter(
        (a) => category === "All" || (a.category || "Confidential Compute") === category,
      ),
    [agents, category],
  );

  return (
    <AdaptiveShell publicMainClass="pub-container">
      <div className="dash-header">
        <div>
          <p className="dash-eyebrow">Arc Testnet · Hardware-Attested Catalog</p>
          <h1 className="dash-title">Enterprise Agent Store</h1>
          <p className="dash-lead">
            Every agent runs inside a pinned Intel TDX enclave on Phala Cloud, settles automatically
            via Circle Agent Wallets on Arc, and anchors verifiable receipts to Morse.
          </p>
        </div>
        <div className="dash-actions">
          <Link href="/app/rooms?mode=sealed_auction" className="btn btn-ghost">
            A2A Marketplace
          </Link>
          <Link href="/app/agents" className="btn btn-dark">
            Publish Custom Agent
          </Link>
        </div>
      </div>

      <div
        className="filter-tabs"
        style={{ marginTop: "1.25rem" }}
        role="tablist"
        aria-label="Filter agent categories"
      >
        {CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            role="tab"
            className="filter-tab"
            data-active={category === c}
            onClick={() => setCategory(c)}
          >
            {c}
          </button>
        ))}
      </div>

      {err ? (
        <div className="flash flash-err" style={{ marginTop: "1rem" }}>
          {err}
        </div>
      ) : null}

      {loading ? (
        <div className="dash-empty">Loading enterprise catalog…</div>
      ) : visible.length === 0 ? (
        <div className="dash-empty">No agents in this category.</div>
      ) : (
        <div className="catalog-grid">
          {visible.map((a) => {
            const a2a = A2A_ROUTE_MAP[a.template];
            const caps = (a.capabilities || []).slice(0, 3);
            return (
              <article
                key={a.id}
                className="agent-card"
                style={{ display: "flex", flexDirection: "column", justifyContent: "space-between" }}
              >
                <div>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "0.5rem",
                      flexWrap: "wrap",
                    }}
                  >
                    <span className="status-badge">{a.category || "Confidential Compute"}</span>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
                      <span className="status-badge status-badge--ok" style={{ fontSize: "0.68rem" }}>
                        TDX Verified
                      </span>
                      {a.on_chain_agent_id ? (
                        <span className="mono muted" style={{ fontSize: "0.72rem" }}>
                          #{a.on_chain_agent_id}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <h2
                    className="font-display"
                    style={{ fontSize: "1.18rem", fontWeight: 700, margin: "0.85rem 0 0.35rem" }}
                  >
                    {a.name}
                  </h2>

                  {a.tagline ? (
                    <p
                      style={{
                        margin: "0 0 0.85rem",
                        fontSize: "0.84rem",
                        lineHeight: 1.5,
                        color: "var(--ink-secondary)",
                      }}
                    >
                      {a.tagline}
                    </p>
                  ) : null}

                  {caps.length > 0 ? (
                    <ul
                      style={{
                        margin: "0 0 0.85rem",
                        paddingLeft: "1.1rem",
                        fontSize: "0.78rem",
                        lineHeight: 1.55,
                        color: "var(--ink-secondary)",
                      }}
                    >
                      {caps.map((cap) => (
                        <li key={cap}>{cap}</li>
                      ))}
                    </ul>
                  ) : null}

                  {a.benchmark ? (
                    <p
                      className="mono muted"
                      style={{ margin: "0 0 0.9rem", fontSize: "0.69rem", lineHeight: 1.4 }}
                    >
                      Standard: {a.benchmark}
                    </p>
                  ) : null}
                </div>

                <div
                  className="agent-card-foot"
                  style={{
                    borderTop: "1px solid var(--border)",
                    paddingTop: "0.85rem",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "0.5rem",
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <strong style={{ fontSize: "0.98rem" }}>${a.price_usdc_display}</strong>
                    <span className="muted" style={{ fontSize: "0.75rem" }}>
                      {" "}
                      USDC / run
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: "0.45rem", alignItems: "center" }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setSelected(a)}
                    >
                      Spec
                    </button>
                    <Link
                      href={a2a ? a2a.href : `/app/runs?agent=${a.id}`}
                      className="btn btn-dark btn-sm"
                    >
                      {a2a ? a2a.cta : "Launch →"}
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {selected ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${selected.name} specification`}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 60,
            background: "rgba(10, 10, 12, 0.55)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "1.25rem",
          }}
          onClick={() => setSelected(null)}
        >
          <div
            className="dash-panel"
            style={{
              maxWidth: 640,
              width: "100%",
              maxHeight: "88vh",
              overflowY: "auto",
              background: "var(--surface)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dash-panel-head">
              <div>
                <span className="status-badge" style={{ marginBottom: "0.35rem", display: "inline-block" }}>
                  {selected.category || "Confidential Compute"}
                </span>
                <h2 style={{ margin: 0 }}>{selected.name}</h2>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setSelected(null)}
              >
                Close
              </button>
            </div>
            <div className="dash-panel-body" style={{ display: "flex", flexDirection: "column", gap: "0.9rem" }}>
              <p style={{ margin: 0, fontSize: "0.9rem", lineHeight: 1.55 }}>
                {selected.description || selected.tagline}
              </p>

              {selected.sla_summary ? (
                <div
                  style={{
                    padding: "0.7rem 0.85rem",
                    borderRadius: 8,
                    background: "var(--surface-subtle)",
                    border: "1px solid var(--border)",
                    fontSize: "0.8rem",
                  }}
                >
                  <strong>Security &amp; SLA:</strong> {selected.sla_summary}
                </div>
              ) : null}

              {selected.capabilities && selected.capabilities.length > 0 ? (
                <div>
                  <strong style={{ fontSize: "0.82rem" }}>Enterprise Capabilities</strong>
                  <ul style={{ margin: "0.4rem 0 0", paddingLeft: "1.2rem", fontSize: "0.82rem", lineHeight: 1.6 }}>
                    {selected.capabilities.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem", fontSize: "0.78rem" }}>
                <div>
                  <strong style={{ display: "block", marginBottom: "0.25rem" }}>Pinned TEE Compose Hash</strong>
                  <code className="mono muted" style={{ wordBreak: "break-all" }}>
                    {selected.compose_hash}
                  </code>
                </div>
                <div>
                  <strong style={{ display: "block", marginBottom: "0.25rem" }}>Allowlisted Outbound Hosts</strong>
                  <span className="mono muted">
                    {selected.allowed_hosts && selected.allowed_hosts.length > 0
                      ? selected.allowed_hosts.join(", ")
                      : "None (air-gapped enclave protocol)"}
                  </span>
                </div>
              </div>

              {selected.required_secrets && selected.required_secrets.length > 0 ? (
                <div style={{ fontSize: "0.78rem" }}>
                  <strong style={{ display: "block", marginBottom: "0.25rem" }}>Supported Sealed Secrets</strong>
                  <span className="mono muted">{selected.required_secrets.join(" · ")}</span>
                </div>
              ) : null}

              {selected.input_schema_hint ? (
                <div style={{ fontSize: "0.78rem" }}>
                  <strong style={{ display: "block", marginBottom: "0.25rem" }}>Input Interface</strong>
                  <pre
                    className="mono"
                    style={{
                      margin: 0,
                      padding: "0.65rem",
                      borderRadius: 8,
                      background: "var(--surface-subtle)",
                      border: "1px solid var(--border)",
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      fontSize: "0.74rem",
                    }}
                  >
                    {selected.input_schema_hint}
                  </pre>
                </div>
              ) : null}

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  paddingTop: "0.5rem",
                  borderTop: "1px solid var(--border)",
                }}
              >
                <div>
                  <strong style={{ fontSize: "1rem" }}>${selected.price_usdc_display} USDC</strong>
                  <span className="muted" style={{ fontSize: "0.78rem" }}>
                    {" "}
                    · Auto-settled via Circle Agent Wallet
                  </span>
                </div>
                <Link
                  href={
                    A2A_ROUTE_MAP[selected.template]?.href ??
                    `/app/runs?agent=${selected.id}`
                  }
                  className="btn btn-dark"
                >
                  {A2A_ROUTE_MAP[selected.template]?.cta ?? "Launch Agent →"}
                </Link>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </AdaptiveShell>
  );
}
