"use client";

import { useEffect, useState } from "react";
import { api } from "../lib/api";

type NetworkStats = {
  total_agents: number;
  template_count: number;
  total_runs: number;
  attested_runs: number;
  total_rooms: number;
  total_sealed_work: number;
  settled_usdc_micro: number;
  settled_usdc_display: string;
  morse_receipts: number;
};

export function AppAnalysisStrip() {
  const [stats, setStats] = useState<NetworkStats | null>(null);

  useEffect(() => {
    void api<NetworkStats>("/v1/stats", { auth: false })
      .then(setStats)
      .catch(() => null);
  }, []);

  const cards = [
    {
      label: "Registered Agents",
      value: stats ? String(stats.total_agents) : "—",
      sub: stats ? `${stats.template_count} TEE agent templates` : "Loading live count…",
    },
    {
      label: "Sealed Runs",
      value: stats ? String(stats.total_runs) : "—",
      sub: stats ? `${stats.attested_runs} Intel TDX attested` : "Hardware-attested jobs",
    },
    {
      label: "Sealed Work (Total)",
      value: stats ? String(stats.total_sealed_work) : "—",
      sub: stats
        ? `${stats.total_rooms} A2A rooms · ${stats.morse_receipts} Morse proofs`
        : "Runs + A2A rooms",
    },
    {
      label: "Total Settled Cost",
      value: stats ? `$${stats.settled_usdc_display}` : "—",
      sub: "USDC settled on Arc Testnet",
    },
  ];

  return (
    <section
      aria-label="App Analysis"
      style={{
        maxWidth: 1080,
        margin: "0 auto",
        padding: "2.5rem 1.25rem 0.5rem",
      }}
    >
      <div
        style={{
          border: "1px solid rgba(0, 0, 0, 0.1)",
          borderRadius: 14,
          background: "#ffffff",
          padding: "1.35rem 1.5rem",
          boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "0.75rem",
            marginBottom: "1.1rem",
          }}
        >
          <div>
            <p
              className="mono"
              style={{
                margin: 0,
                fontSize: "0.7rem",
                textTransform: "uppercase",
                letterSpacing: "0.08em",
                color: "#71717a",
              }}
            >
              App Analysis · Live Across SealedRun
            </p>
            <h2
              style={{
                margin: "0.2rem 0 0",
                fontSize: "1.2rem",
                fontWeight: 600,
                letterSpacing: "-0.02em",
                color: "#09090b",
              }}
            >
              Real-time TEE agents, sealed work, and on-chain USDC settlement
            </h2>
          </div>
          <span
            className="mono"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.4rem",
              fontSize: "0.72rem",
              color: "#166534",
              background: "#f0fdf4",
              border: "1px solid #bbf7d0",
              padding: "0.28rem 0.65rem",
              borderRadius: 999,
            }}
          >
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: "50%",
                background: "#16a34a",
                display: "inline-block",
              }}
            />
            Live · Phala TDX + Arc + Morse
          </span>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
            gap: "0.85rem",
          }}
        >
          {cards.map((c) => (
            <div
              key={c.label}
              style={{
                border: "1px solid #e4e4e7",
                borderRadius: 10,
                padding: "1rem 1.1rem",
                background: "#fafafa",
              }}
            >
              <div
                style={{
                  fontSize: "0.74rem",
                  fontWeight: 500,
                  color: "#71717a",
                }}
              >
                {c.label}
              </div>
              <div
                className="mono"
                style={{
                  fontSize: "1.65rem",
                  fontWeight: 700,
                  letterSpacing: "-0.03em",
                  color: "#09090b",
                  margin: "0.3rem 0 0.25rem",
                }}
              >
                {c.value}
              </div>
              <div style={{ fontSize: "0.74rem", color: "#52525b" }}>{c.sub}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
