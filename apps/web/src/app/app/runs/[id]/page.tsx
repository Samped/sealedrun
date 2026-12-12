"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { PaymentStepper } from "../../../../components/PaymentStepper";
import { api, type Run } from "../../../../lib/api";
import {
  decryptReport,
  encryptReport,
  getOrCreateReportKey,
  hasReportKey,
  importReportKey,
} from "../../../../lib/reportCrypto";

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
  const [morseMsg, setMorseMsg] = useState<string | null>(null);
  const morseRequested = useRef(false);
  const [reportBusy, setReportBusy] = useState(false);
  const [reportMsg, setReportMsg] = useState<string | null>(null);
  const [decryptedReport, setDecryptedReport] = useState<string | null>(null);
  const [decryptedSummary, setDecryptedSummary] = useState<string | null>(null);
  const [summaryDecryptErr, setSummaryDecryptErr] = useState<string | null>(null);
  const [keyReady, setKeyReady] = useState(false);
  useEffect(() => {
    setKeyReady(hasReportKey());
  }, []);

  useEffect(() => {
    if (!run?.summary) {
      setDecryptedSummary(null);
      setSummaryDecryptErr(null);
      return;
    }
    if (!run.summary.startsWith("sealedrun-report:v1:")) {
      setDecryptedSummary(run.summary);
      setSummaryDecryptErr(null);
      return;
    }
    if (!hasReportKey()) {
      setDecryptedSummary(null);
      setSummaryDecryptErr("Encrypted in Intel TDX — restore your report key to decrypt locally.");
      return;
    }
    void decryptReport(run.summary, getOrCreateReportKey())
      .then((pt) => {
        setDecryptedSummary(pt);
        setSummaryDecryptErr(null);
      })
      .catch(() => {
        setDecryptedSummary(null);
        setSummaryDecryptErr("This browser's report key could not decrypt this run. Restore the matching report key.");
      });
  }, [run?.summary, keyReady]);

  const effectiveSummary = decryptedSummary ?? (run?.summary && !run.summary.startsWith("sealedrun-report:v1:") ? run.summary : null);

  function buildReportPlaintext(r: Run): string {
    return JSON.stringify(
      {
        schema: "sealedrun-report:v1",
        run_id: r.id,
        agent: r.agent_name,
        template: r.agent_template,
        status: r.status,
        payment_status: r.payment_status,
        price_usdc: r.price_usdc_display,
        summary: r.summary,
        arc_settle_tx: r.settle_tx_hash,
        arc_escrow_tx: r.escrow_tx_hash,
        compose_hash: r.compose_hash,
        attestation: r.attestation,
        action_log: r.action_log,
        generated_at: new Date().toISOString(),
      },
      null,
      2,
    );
  }

  async function publishEncryptedToWalrus() {
    if (!run) return;
    setReportBusy(true);
    setReportMsg("Encrypting report in your browser…");
    try {
      const key = getOrCreateReportKey();
      setKeyReady(true);
      const envelope = await encryptReport(buildReportPlaintext(run), key);
      setReportMsg("Publishing ciphertext to Walrus through Morse…");
      await api(`/v1/runs/${run.id}/publish-report`, {
        method: "POST",
        body: JSON.stringify({ ciphertext: envelope }),
      });
      await load();
      setReportMsg("Encrypted report published to Walrus.");
    } catch (e) {
      setReportMsg(e instanceof Error ? e.message : "Encrypted publish failed");
    } finally {
      setReportBusy(false);
    }
  }

  async function decryptFromWalrus() {
    if (!run?.report_morse_url) return;
    setReportBusy(true);
    setReportMsg("Fetching ciphertext from Walrus…");
    try {
      const blobRes = await fetch(run.report_morse_url);
      if (!blobRes.ok) throw new Error(`Walrus fetch failed (HTTP ${blobRes.status})`);
      const entry = (await blobRes.json()) as { ciphertext?: string };
      if (!entry.ciphertext) throw new Error("Blob is not an encrypted report");
      const plaintext = await decryptReport(entry.ciphertext, getOrCreateReportKey());
      setDecryptedReport(plaintext);
      setReportMsg("Decrypted locally with your report key.");
    } catch (e) {
      setReportMsg(e instanceof Error ? e.message : "Decrypt failed");
    } finally {
      setReportBusy(false);
    }
  }

  function downloadReportKey() {
    const key = getOrCreateReportKey();
    const blob = new Blob([key], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sealedrun-report-key.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  function restoreReportKey() {
    const input = window.prompt("Paste your sealedrun report key backup (base64):");
    if (!input) return;
    try {
      importReportKey(input);
      setKeyReady(true);
      setReportMsg("Report key restored in this browser.");
    } catch (e) {
      setReportMsg(e instanceof Error ? e.message : "Invalid key");
    }
  }

  const load = useCallback(async () => {
    if (!id) return;
    const r = await api<Run>(`/v1/runs/${id}`);
    setRun(r);
  }, [id]);

  async function publishMorseReceipt(opts?: { force?: boolean }) {
    if (!id || !run) return;
    if (run.morse_entry) return;
    if (!opts?.force && morseRequested.current) return;
    morseRequested.current = true;
    const maxAttempts = 4;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      setMorseMsg(`Publishing Morse receipt… (${attempt}/${maxAttempts}, Walrus may take ~30s)`);
      try {
        const r = await api<{ ok: boolean; error?: string }>(`/v1/runs/${id}/publish-morse`, {
          method: "POST",
          signal: AbortSignal.timeout(55_000),
        });
        if (r.ok) {
          setMorseMsg(null);
          await load().catch(() => {});
          return;
        }
        const err = r.error || "Morse publish failed";
        if (attempt === maxAttempts) {
          setMorseMsg(err);
          break;
        }
        setMorseMsg(`Walrus busy — retry ${attempt + 1}/${maxAttempts}…`);
        await new Promise((r) => setTimeout(r, 2_000 * attempt));
      } catch (e) {
        const err =
          e instanceof Error
            ? e.name === "TimeoutError" || e.name === "AbortError"
              ? "Walrus upload timed out"
              : e.message
            : "Morse publish failed";
        if (attempt === maxAttempts) {
          setMorseMsg(err);
          break;
        }
        setMorseMsg(`Walrus busy — retry ${attempt + 1}/${maxAttempts}…`);
        await new Promise((r) => setTimeout(r, 2_000 * attempt));
      }
    }
    await load().catch(() => {});
  }

  // Publish the Morse receipt once the run is attested, in its own API invocation.
  useEffect(() => {
    if (!run || !id) return;
    if (run.status !== "attested_ok" || run.morse_entry || morseRequested.current) return;
    void publishMorseReceipt();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, id]);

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
    if (!effectiveSummary || !run) return;
    const blob = new Blob([effectiveSummary], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sealedrun-${run.id}-report.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function parseReport(raw: string) {
    const lines = raw.split("\n");
    const metaBadges: string[] = [];
    const bodyLines: string[] = [];
    for (const line of lines) {
      const t = line.trim();
      if (t.startsWith("[") && t.endsWith("]") && t.length < 180) {
        metaBadges.push(t.slice(1, -1));
      } else {
        bodyLines.push(line);
      }
    }
    return { metaBadges, body: bodyLines.join("\n").trim() };
  }

  function inlineBold(text: string) {
    const parts = text.split(/(\*\*[^*]+\*\*)/g);
    return parts.map((part, j) =>
      part.startsWith("**") && part.endsWith("**") ? (
        <strong key={j} style={{ color: "#09090b", fontWeight: 600 }}>
          {part.slice(2, -2)}
        </strong>
      ) : (
        <span key={j}>{part}</span>
      ),
    );
  }

  function renderFormattedOutput(raw: string) {
    const { metaBadges, body } = parseReport(raw);
    const lines = body.split("\n");
    return (
      <div>
        {metaBadges.length > 0 ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginBottom: "1rem", paddingBottom: "0.75rem", borderBottom: "1px solid #f4f4f5" }}>
            {metaBadges.map((badge, idx) => (
              <span
                key={idx}
                className="mono"
                style={{
                  fontSize: "0.7rem",
                  color: "#52525b",
                  background: "#f4f4f5",
                  padding: "0.2rem 0.55rem",
                  borderRadius: 999,
                }}
              >
                {badge}
              </span>
            ))}
          </div>
        ) : null}

        <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
          {lines.map((line, i) => {
            const t = line.trim();
            if (!t) return <div key={i} style={{ height: "0.45rem" }} />;
            if (/^#{1,3}\s+/.test(t)) {
              const level = (t.match(/^#+/)?.[0].length || 2);
              const text = t.replace(/^#{1,3}\s+/, "");
              return (
                <h3
                  key={i}
                  style={{
                    margin: "0.75rem 0 0.25rem",
                    fontSize: level === 1 ? "1.12rem" : level === 2 ? "1rem" : "0.92rem",
                    fontWeight: 700,
                    color: "#09090b",
                    letterSpacing: "-0.01em",
                  }}
                >
                  {inlineBold(text)}
                </h3>
              );
            }
            if (/^[-*•]\s+/.test(t)) {
              return (
                <div key={i} style={{ display: "flex", gap: "0.55rem", paddingLeft: "0.35rem", lineHeight: 1.65, color: "#27272a" }}>
                  <span style={{ color: "#71717a", fontWeight: 700 }}>•</span>
                  <span>{inlineBold(t.replace(/^[-*•]\s+/, ""))}</span>
                </div>
              );
            }
            if (/^\d+\.\s+/.test(t)) {
              const num = t.match(/^\d+\./)?.[0] || "";
              return (
                <div key={i} style={{ display: "flex", gap: "0.5rem", paddingLeft: "0.35rem", lineHeight: 1.65, color: "#27272a" }}>
                  <span style={{ color: "#52525b", fontWeight: 600, minWidth: "1.3rem" }}>{num}</span>
                  <span>{inlineBold(t.replace(/^\d+\.\s+/, ""))}</span>
                </div>
              );
            }
            return (
              <p key={i} style={{ margin: "0.15rem 0", lineHeight: 1.7, color: "#27272a" }}>
                {inlineBold(t)}
              </p>
            );
          })}
        </div>
      </div>
    );
  }

  function downloadPdf() {
    if (!effectiveSummary || !run) return;
    const { metaBadges, body } = parseReport(effectiveSummary);
    const escapeHtml = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const fmtInline = (s: string) =>
      escapeHtml(s).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

    const htmlBody = body
      .split("\n")
      .map((line) => {
        const t = line.trim();
        if (!t) return "<div class='sp'></div>";
        if (/^#{1,3}\s+/.test(t)) return `<h2>${fmtInline(t.replace(/^#{1,3}\s+/, ""))}</h2>`;
        if (/^[-*•]\s+/.test(t)) return `<li>${fmtInline(t.replace(/^[-*•]\s+/, ""))}</li>`;
        if (/^\d+\.\s+/.test(t)) return `<p class='num'>${fmtInline(t)}</p>`;
        return `<p>${fmtInline(t)}</p>`;
      })
      .join("\n");

    const win = window.open("", "_blank", "width=860,height=920");
    if (!win) return;
    win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>SealedRun Report — ${escapeHtml(run.id)}</title>
  <style>
    @page { margin: 20mm 18mm; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #18181b; line-height: 1.65; font-size: 13px; margin: 0; padding: 28px; }
    .hdr { border-bottom: 2px solid #09090b; padding-bottom: 14px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: flex-end; }
    .brand { font-size: 18px; font-weight: 700; letter-spacing: -0.02em; }
    .sub { font-size: 11px; color: #52525b; margin-top: 2px; }
    .meta { text-align: right; font-size: 11px; color: #52525b; font-family: ui-monospace, SFMono-Regular, monospace; }
    .badges { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 18px; }
    .badge { font-size: 10px; font-family: ui-monospace, monospace; background: #f4f4f5; color: #3f3f46; padding: 3px 8px; border-radius: 999px; border: 1px solid #e4e4e7; }
    h2 { font-size: 15px; font-weight: 700; margin: 16px 0 6px; color: #09090b; border-bottom: 1px solid #f4f4f5; padding-bottom: 4px; }
    p { margin: 5px 0; }
    li { margin: 4px 0 4px 18px; }
    .sp { height: 8px; }
    .ftr { margin-top: 28px; padding-top: 12px; border-top: 1px solid #e4e4e7; font-size: 10px; color: #71717a; display: flex; justify-content: space-between; }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <div class="brand">SealedRun · Confidential TEE Report</div>
      <div class="sub">${escapeHtml(run.agent_name)} (${escapeHtml(run.agent_template)})</div>
    </div>
    <div class="meta">
      <div>Run ID: ${escapeHtml(run.id)}</div>
      <div>Status: ${escapeHtml(run.status)} · ${escapeHtml(run.payment_status)}</div>
      <div>${new Date().toLocaleString()}</div>
    </div>
  </div>
  ${metaBadges.length ? `<div class="badges">${metaBadges.map((b) => `<span class="badge">${escapeHtml(b)}</span>`).join("")}</div>` : ""}
  <div class="content">${htmlBody}</div>
  <div class="ftr">
    <div>
      <div><strong>Arc Tx:</strong> ${escapeHtml(run.settle_tx_hash || run.arc_tx_hash || run.escrow_tx_hash || "pending")}</div>
      <div><strong>Morse Receipt:</strong> ${escapeHtml(run.morse_entry || "pending")}</div>
    </div>
    <div style="text-align:right">
      <div>Verified Hardware TEE · sealedrun.site</div>
      <div>Attestation: ${escapeHtml((run.attestation as { tee_type?: string } | null)?.tee_type || "pending")}</div>
    </div>
  </div>
  <script>window.onload = function(){ setTimeout(function(){ window.print(); }, 250); };</script>
</body>
</html>`);
    win.document.close();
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

      <div style={{ marginBottom: "1.25rem", minWidth: 0 }}>
      <section className="dash-panel" style={{ minWidth: 0, overflow: "hidden" }}>
        <div className="dash-panel-head" style={{ flexWrap: "wrap", gap: "0.5rem" }}>
          <h2>Agent Output &amp; Analysis</h2>
              <div style={{ display: "flex", gap: "0.45rem", alignItems: "center", flexWrap: "wrap" }}>
                {effectiveSummary ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        void navigator.clipboard.writeText(effectiveSummary || "");
                        setCopiedOutput(true);
                        setTimeout(() => setCopiedOutput(false), 1500);
                      }}
                    >
                      {copiedOutput ? "Copied" : "Copy Output"}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={downloadReport}>
                      .md
                    </button>
                    <button type="button" className="btn btn-dark btn-sm" onClick={downloadPdf}>
                      Download PDF
                    </button>
                  </>
                ) : (
                  <span className="mono muted">{run.agent_template}</span>
                )}
              </div>
            </div>
            <div className="dash-panel-body">
              {effectiveSummary ? (
                <div
                  style={{
                    background: "#ffffff",
                    border: "1px solid #e4e4e7",
                    borderRadius: 8,
                    padding: "1.1rem 1.25rem",
                    fontSize: "0.9rem",
                    maxWidth: "100%",
                    overflowWrap: "anywhere",
                    wordBreak: "break-word",
                  }}
                >
                  {renderFormattedOutput(effectiveSummary)}
                </div>
              ) : summaryDecryptErr ? (
                <div className="flash flash-err" style={{ margin: 0 }}>
                  {summaryDecryptErr}
                </div>
              ) : (
                <p className="muted" style={{ margin: 0 }}>
                  Output will appear once escrow is funded and execution completes.
                </p>
              )}

          <div
            style={{
              marginTop: "1rem",
              padding: "0.75rem 0.9rem",
              borderRadius: 8,
              background: "#fafafa",
              border: "1px solid #e4e4e7",
              display: "grid",
              gap: "0.45rem",
              fontSize: "0.76rem",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: "0.75rem", flexWrap: "wrap" }}>
              <span className="muted" style={{ fontWeight: 600 }}>Arc Transaction Hash</span>
              {run.settle_tx_hash || run.arc_tx_hash || run.escrow_tx_hash ? (
                <a
                  href={`https://testnet.arcscan.app/tx/${run.settle_tx_hash || run.arc_tx_hash || run.escrow_tx_hash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="mono"
                  style={{ color: "#18181b", textDecoration: "underline", wordBreak: "break-all" }}
                >
                  {run.settle_tx_hash || run.arc_tx_hash || run.escrow_tx_hash} ↗
                </a>
              ) : (
                <span className="mono muted">pending</span>
              )}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: "0.75rem", flexWrap: "wrap" }}>
              <span className="muted" style={{ fontWeight: 600 }}>Morse Receipt Hash</span>
              {run.morse_entry ? (
                run.morse_url ? (
                  <a
                    href={run.morse_url}
                    target="_blank"
                    rel="noreferrer"
                    className="mono"
                    style={{ color: "#18181b", textDecoration: "underline", wordBreak: "break-all" }}
                  >
                    {run.morse_entry} ↗
                  </a>
                ) : (
                  <span className="mono" style={{ color: "#18181b", wordBreak: "break-all" }}>
                    {run.morse_entry}
                  </span>
                )
              ) : (
                <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                  <span className="mono muted" title={morseMsg || undefined}>
                    {morseMsg &&
                    !morseMsg.startsWith("Publishing") &&
                    !morseMsg.startsWith("Walrus busy")
                      ? `failed: ${morseMsg.slice(0, 140)}`
                      : morseMsg || "pending"}
                  </span>
                  {morseMsg &&
                  !morseMsg.startsWith("Publishing") &&
                  !morseMsg.startsWith("Walrus busy") ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void publishMorseReceipt({ force: true })}
                    >
                      Retry Morse
                    </button>
                  ) : null}
                </span>
              )}
            </div>
          </div>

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
      </div>

      <section className="dash-panel" style={{ marginBottom: "1.25rem" }}>
        <div className="dash-panel-head" style={{ flexWrap: "wrap", gap: "0.5rem" }}>
          <h2>Encrypted Report on Walrus (Morse)</h2>
          <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
            {run.report_morse_url ? (
              <a href={run.report_morse_url} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">
                View ciphertext ↗
              </a>
            ) : null}
            <button type="button" className="btn btn-ghost btn-sm" onClick={downloadReportKey} disabled={!keyReady}>
              Download report key
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={restoreReportKey}>
              Restore key
            </button>
            {run.status === "attested_ok" && !run.report_morse_url ? (
              <button type="button" className="btn btn-dark btn-sm" onClick={publishEncryptedToWalrus} disabled={reportBusy}>
                Encrypt & publish to Walrus
              </button>
            ) : null}
            {run.report_morse_url ? (
              <button type="button" className="btn btn-dark btn-sm" onClick={decryptFromWalrus} disabled={reportBusy}>
                Decrypt from Walrus
              </button>
            ) : null}
          </div>
        </div>
        <div className="dash-panel-body" style={{ display: "grid", gap: "0.6rem" }}>
          <p className="muted" style={{ margin: 0, fontSize: "0.8rem" }}>
            The report is encrypted in your browser with AES-256-GCM before upload. Walrus stores only ciphertext.
            The key stays in this browser. Download a backup, or you will lose access to the encrypted report.
          </p>
          {reportMsg ? <div className="mono" style={{ fontSize: "0.78rem" }}>{reportMsg}</div> : null}
          {run.report_morse_entry ? (
            <div className="mono muted" style={{ fontSize: "0.74rem", wordBreak: "break-all" }}>
              Walrus entry: {run.report_morse_entry}
            </div>
          ) : null}
          {decryptedReport ? (
            <pre
              className="mono"
              style={{
                margin: 0,
                padding: "0.75rem",
                background: "#f4f4f5",
                borderRadius: 6,
                fontSize: "0.75rem",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
                maxHeight: 360,
                overflowY: "auto",
              }}
            >
              {decryptedReport}
            </pre>
          ) : null}
        </div>
      </section>

      <div className="dash-grid-2">
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>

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
                      href={`https://testnet.arcscan.app/tx/${run.escrow_tx_hash}`}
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
                      href={`https://testnet.arcscan.app/tx/${run.settle_tx_hash}`}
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
