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

  const items = [
    { label: "Agents", value: stats ? String(stats.total_agents) : "—" },
    { label: "Sealed Runs", value: stats ? String(stats.total_runs) : "—" },
    { label: "Sealed Work", value: stats ? String(stats.total_sealed_work) : "—" },
    { label: "Settled Cost", value: stats ? `$${stats.settled_usdc_display} USDC` : "—" },
  ];

  return (
    <section
      aria-label="App Analysis"
      style={{
        maxWidth: 1180,
        margin: "2.25rem auto 0.5rem",
        padding: "0 1.25rem",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: "1rem 2rem",
          background: "#0b0b0d",
          color: "#fafafa",
          borderRadius: 16,
          padding: "1.45rem 2rem",
          border: "1px solid #27272a",
        }}
      >
        <div style={{ display: "inline-flex", alignItems: "center", gap: "0.6rem" }}>
          <span
            style={{
              width: 9,
              height: 9,
              borderRadius: "50%",
              background: "#22c55e",
              boxShadow: "0 0 10px rgba(34,197,94,0.8)",
              display: "inline-block",
            }}
          />
          <span
            className="mono"
            style={{
              fontSize: "0.82rem",
              fontWeight: 600,
              letterSpacing: "0.09em",
              textTransform: "uppercase",
              color: "#d4d4d8",
            }}
          >
            Live Analysis
          </span>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "1rem 2.25rem",
            flex: "1 1 auto",
            justifyContent: "space-around",
          }}
        >
          {items.map((item) => (
            <div
              key={item.label}
              style={{
                display: "inline-flex",
                alignItems: "baseline",
                gap: "0.55rem",
              }}
            >
              <span
                className="mono"
                style={{
                  fontSize: "1.6rem",
                  fontWeight: 700,
                  color: "#ffffff",
                  letterSpacing: "-0.03em",
                  lineHeight: 1.1,
                }}
              >
                {item.value}
              </span>
              <span
                style={{
                  fontSize: "0.88rem",
                  fontWeight: 500,
                  color: "#a1a1aa",
                }}
              >
                {item.label}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
