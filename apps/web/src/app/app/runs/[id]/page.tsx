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
  const [copiedOutput, setCopiedOutput] = useState(false);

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

  function downloadReport() {
    if (!run?.summary) return;
    const blob = new Blob([run.summary], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sealedrun-${run.id}-report.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function renderFormattedOutput(raw: string) {
    return raw.split("\n").map((line, i) => {
      const trimmed = line.trim();
      if (!trimmed) return <div key={i} style={{ height: "0.55rem" }} />;
      if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
        return (
          <div
            key={i}
            className="mono"
            style={{
              fontSize: "0.74rem",
              fontWeight: 600,
              color: "#52525b",
              background: "#f4f4f5",
              padding: "0.3rem 0.6rem",
              borderRadius: 6,
              margin: "0.5rem 0 0.35rem",
              display: "inline-block",
            }}
          >
            {trimmed}
          </div>
        );
      }
      const parts = line.split(/(\*\*[^*]+\*\*)/g);
      return (
        <div key={i} style={{ margin: "0.2rem 0", lineHeight: 1.65, color: "#18181b" }}>
          {parts.map((part, j) =>
            part.startsWith("**") && part.endsWith("**") ? (
              <strong key={j} style={{ color: "#09090b" }}>
                {part.slice(2, -2)}
              </strong>
            ) : (
              <span key={j}>{part}</span>
            ),
          )}
        </div>
      );
    });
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
              <h2>Agent Output &amp; Analysis</h2>
              <div style={{ display: "flex", gap: "0.45rem", alignItems: "center" }}>
                {run.summary ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        void navigator.clipboard.writeText(run.summary || "");
                        setCopiedOutput(true);
                        setTimeout(() => setCopiedOutput(false), 1500);
                      }}
                    >
                      {copiedOutput ? "Copied" : "Copy Output"}
                    </button>
                    <button type="button" className="btn btn-dark btn-sm" onClick={downloadReport}>
                      Download Report (.md)
                    </button>
                  </>
                ) : (
                  <span className="mono muted">{run.agent_template}</span>
                )}
              </div>
            </div>
            <div className="dash-panel-body">
              {run.summary ? (
                <div
                  style={{
                    background: "#ffffff",
                    border: "1px solid #e4e4e7",
                    borderRadius: 8,
                    padding: "1.1rem 1.25rem",
                    fontSize: "0.9rem",
                  }}
                >
                  {renderFormattedOutput(run.summary)}
                </div>
              ) : (
                <p className="muted" style={{ margin: 0 }}>
                  Output will appear once escrow is funded and execution completes.
                </p>
              )}

              <details style={{ marginTop: "1rem" }}>
                <summary
                  className="mono muted"
                  style={{ cursor: "pointer", fontSize: "0.74rem", userSelect: "none" }}
                >
                  View Encrypted Input Envelope ({run.task.startsWith("sealed:v1:") ? "sealed:v1 · zero-trust ciphertext" : "task"})
                </summary>
                <pre
                  className="mono"
                  style={{
                    margin: "0.5rem 0 0",
                    padding: "0.75rem",
                    background: "#f4f4f5",
                    borderRadius: 6,
                    fontSize: "0.7rem",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-all",
                    maxHeight: 160,
                    overflowY: "auto",
                  }}
                >
                  {run.task}
                </pre>
              </details>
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
