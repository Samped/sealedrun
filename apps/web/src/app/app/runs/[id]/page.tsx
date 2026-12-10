"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { PaymentStepper } from "../../../../components/PaymentStepper";
import { api, type Run } from "../../../../lib/api";

function statusClass(status: string) {
  if (status === "attested_ok" || status === "settled") return "status-badge status-badge--ok";
  if (status === "failed" || status === "refunded") return "status-badge status-badge--bad";
  return "status-badge status-badge--wait";
}

export default function RunDetailPage() {
  const params = useParams();
  const id = String(params.id || "");
  const [run, setRun] = useState<Run | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    const r = await api<Run>(`/v1/runs/${id}`);
    setRun(r);
  }, [id]);

  useEffect(() => {
    void load().catch((e) => setErr(e instanceof Error ? e.message : "Failed to load run"));
  }, [load]);

  useEffect(() => {
    if (!run) return;
    if (
      ["attested_ok", "failed"].includes(run.status) &&
      ["settled", "refunded"].includes(run.payment_status)
    ) {
      return;
    }
    const t = setInterval(() => {
      void load().catch(() => {});
    }, 2000);
    return () => clearInterval(t);
  }, [run, load]);

  if (!run) {
    return <div className="dash-empty">{err || "Loading run details…"}</div>;
  }

  function downloadAttestation() {
    if (!run?.attestation) return;
    const blob = new Blob([JSON.stringify(run.attestation, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sealedrun-${run.id}-attestation.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="dash">
      <div className="dash-header">
        <div>
          <p className="dash-eyebrow">
            <Link href="/app/runs" style={{ textDecoration: "underline" }}>
              Runs
            </Link>{" "}
            / {run.id}
          </p>
          <h1 className="dash-title">{run.agent_name}</h1>
          <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", marginTop: "0.6rem" }}>
            <span className={statusClass(run.status)}>{run.status}</span>
            <span className={statusClass(run.payment_status)}>{run.payment_status}</span>
            <span className="status-badge">{run.price_usdc_display} USDC</span>
          </div>
        </div>
        <div className="dash-actions">
          {run.attestation ? (
            <button type="button" className="btn btn-dark" onClick={downloadAttestation}>
              Download attestation JSON
            </button>
          ) : null}
          <Link href="/docs" className="btn btn-ghost">
            Verify guide
          </Link>
        </div>
      </div>

      {err ? <div className="flash flash-err">{err}</div> : null}

      <div className="dash-grid-2">
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <section className="dash-panel">
            <div className="dash-panel-head">
              <h2>Task &amp; output</h2>
              <span className="mono muted">{run.agent_template}</span>
            </div>
            <div className="dash-panel-body">
              <p style={{ margin: "0 0 1rem", fontWeight: 500 }}>{run.task}</p>
              {run.summary ? (
                <div
                  style={{
                    borderTop: "1px solid var(--line-soft)",
                    paddingTop: "0.85rem",
                    marginTop: "0.85rem",
                  }}
                >
                  <p className="dash-eyebrow" style={{ marginBottom: "0.35rem" }}>
                    Execution summary
                  </p>
                  <p style={{ margin: 0, color: "#262626" }}>{run.summary}</p>
                </div>
              ) : (
                <p className="muted" style={{ margin: 0 }}>
                  Output will appear once escrow is funded and execution completes.
                </p>
              )}
              <p className="mono muted" style={{ margin: "1rem 0 0", fontSize: "0.72rem", wordBreak: "break-all" }}>
                compose_hash: {run.compose_hash}
              </p>
            </div>
          </section>

          {run.action_log && run.action_log.length > 0 ? (
            <section className="dash-panel">
              <div className="dash-panel-head">
                <h2>Action log</h2>
                <span className="mono muted">{run.action_log.length} calls</span>
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Tool</th>
                      <th>Input hash</th>
                      <th>Output hash</th>
                    </tr>
                  </thead>
                  <tbody>
                    {run.action_log.map((entry) => (
                      <tr key={entry.seq}>
                        <td className="mono">{entry.seq}</td>
                        <td className="mono">{entry.tool}</td>
                        <td className="mono muted">{entry.input_hash.slice(0, 14)}…</td>
                        <td className="mono muted">{entry.output_hash.slice(0, 14)}…</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          {run.attestation ? (
            <section className="dash-panel">
              <div className="dash-panel-head">
                <h2>Attestation bundle</h2>
                <button type="button" className="btn btn-ghost btn-sm" onClick={downloadAttestation}>
                  Download
                </button>
              </div>
              <div className="dash-panel-body">
                <pre className="code-block">{JSON.stringify(run.attestation, null, 2)}</pre>
              </div>
            </section>
          ) : null}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <PaymentStepper run={run} onUpdated={setRun} />

          <section className="dash-panel">
            <div className="dash-panel-head">
              <h3>Verification &amp; receipts</h3>
            </div>
            <div className="dash-panel-body">
              <div className="kv-list">
                <div className="kv-row">
                  <span className="kv-label">Morse receipt</span>
                  {run.morse_url ? (
                    <a
                      href={run.morse_url}
                      target="_blank"
                      rel="noreferrer"
                      className="mono"
                      style={{ textDecoration: "underline" }}
                    >
                      {run.morse_entry || "Open →"}
                    </a>
                  ) : (
                    <span className="mono muted">{run.morse_entry || "Not published"}</span>
                  )}
                </div>
                <div className="kv-row">
                  <span className="kv-label">Escrow tx</span>
                  {run.escrow_tx_hash ? (
                    <a
                      href={`https://explorer.testnet.arc.io/tx/${run.escrow_tx_hash}`}
                      target="_blank"
                      rel="noreferrer"
                      className="mono"
                      style={{ textDecoration: "underline" }}
                    >
                      {run.escrow_tx_hash.slice(0, 14)}…
                    </a>
                  ) : (
                    <span className="mono muted">—</span>
                  )}
                </div>
                <div className="kv-row">
                  <span className="kv-label">Settle tx</span>
                  {run.settle_tx_hash ? (
                    <a
                      href={`https://explorer.testnet.arc.io/tx/${run.settle_tx_hash}`}
                      target="_blank"
                      rel="noreferrer"
                      className="mono"
                      style={{ textDecoration: "underline" }}
                    >
                      {run.settle_tx_hash.slice(0, 14)}…
                    </a>
                  ) : (
                    <span className="mono muted">—</span>
                  )}
                </div>
                <div className="kv-row">
                  <span className="kv-label">On-chain run ID</span>
                  <span className="mono muted">{run.on_chain_run_id.slice(0, 14)}…</span>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
