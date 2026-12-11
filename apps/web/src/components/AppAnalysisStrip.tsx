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

  const metrics = [
    {
      kicker: "AGENTS",
      value: stats ? String(stats.total_agents) : "—",
      detail: stats ? `${stats.template_count} TEE templates` : "Loading…",
    },
    {
      kicker: "SEALED RUNS",
      value: stats ? String(stats.total_runs) : "—",
      detail: stats ? `${stats.attested_runs} TDX attested` : "Loading…",
    },
    {
      kicker: "SEALED WORK",
      value: stats ? String(stats.total_sealed_work) : "—",
      detail: stats ? `${stats.total_rooms} A2A rooms · ${stats.morse_receipts} Morse` : "Loading…",
    },
    {
      kicker: "SETTLED COST",
      value: stats ? `$${stats.settled_usdc_display}` : "—",
      detail: "USDC on Arc Testnet",
    },
  ];

  return (
    <section
      aria-label="App Analysis"
      style={{
        maxWidth: 1080,
        margin: "2.25rem auto 0",
        padding: "0 1.25rem",
      }}
    >
      <div
        style={{
          background: "#0b0b0d",
          color: "#fafafa",
          borderRadius: 16,
          padding: "1.6rem 1.75rem",
          border: "1px solid #27272a",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "0.75rem",
            paddingBottom: "1.25rem",
            borderBottom: "1px solid rgba(255,255,255,0.08)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: "50%",
                background: "#22c55e",
                boxShadow: "0 0 10px rgba(34,197,94,0.7)",
                display: "inline-block",
              }}
            />
            <span
              className="mono"
              style={{
                fontSize: "0.74rem",
                letterSpacing: "0.09em",
                textTransform: "uppercase",
                color: "#a1a1aa",
              }}
            >
              App Analysis · Live Protocol Telemetry
            </span>
          </div>
          <span
            className="mono"
            style={{
              fontSize: "0.72rem",
              color: "#a1a1aa",
            }}
          >
            Intel TDX · Arc USDC · Morse Sui
          </span>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
            gap: "1.25rem",
            paddingTop: "1.35rem",
          }}
        >
          {metrics.map((m, i) => (
            <div
              key={m.kicker}
              style={{
                paddingLeft: i > 0 ? "0.25rem" : 0,
                display: "flex",
                flexDirection: "column",
                gap: "0.3rem",
              }}
            >
              <span
                className="mono"
                style={{
                  fontSize: "0.68rem",
                  letterSpacing: "0.08em",
                  color: "#71717a",
                }}
              >
                {m.kicker}
              </span>
              <span
                className="mono"
                style={{
                  fontSize: "2rem",
                  fontWeight: 700,
                  letterSpacing: "-0.03em",
                  color: "#ffffff",
                  lineHeight: 1.1,
                }}
              >
                {m.value}
              </span>
              <span
                style={{
                  fontSize: "0.76rem",
                  color: "#a1a1aa",
                }}
              >
                {m.detail}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
