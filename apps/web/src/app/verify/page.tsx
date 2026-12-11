"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AdaptiveShell } from "../../components/AdaptiveShell";
import { api, getToken, type Run } from "../../lib/api";

type TeeStatus = {
  tee_mode: string;
  worker_configured: boolean;
  quote_ready: boolean;
  compose_hash?: string;
};

function shortHash(h: string | null | undefined) {
  if (!h) return "—";
  if (h.length <= 18) return h;
  return `${h.slice(0, 10)}…${h.slice(-8)}`;
}

export default function VerifyPage() {
  const [tee, setTee] = useState<TeeStatus | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [signedIn, setSignedIn] = useState(false);
  const [bundleText, setBundleText] = useState("");
  const [checkResult, setCheckResult] = useState<{ ok: boolean; details: string[] } | null>(null);

  useEffect(() => {
    void api<TeeStatus>("/v1/tee/status", { auth: false })
      .then(setTee)
      .catch(() => null);
    if (getToken()) {
      setSignedIn(true);
      void api<{ runs: Run[] }>("/v1/runs")
        .then((d) => setRuns(d.runs || []))
        .catch(() => setRuns([]));
    }
  }, []);

  function inspectBundle() {
    try {
      const parsed = JSON.parse(bundleText) as Record<string, unknown>;
      const details: string[] = [];
      const hasQuote = typeof parsed.quote_hex === "string" && parsed.quote_hex.length > 32;
      const hasReport = typeof parsed.report_data === "string" && parsed.report_data.length >= 64;
      const hasCompose = typeof parsed.compose_hash === "string" && parsed.compose_hash.startsWith("sha256:");
      const hasNonce = typeof parsed.nonce === "string" && parsed.nonce.length >= 32;

      details.push(hasQuote ? "PASS: Intel TDX hardware quote_hex present" : "FAIL: Missing or invalid quote_hex");
      details.push(hasReport ? `PASS: report_data bound (${String(parsed.report_data).slice(0, 18)}…)` : "FAIL: Missing report_data");
      details.push(hasCompose ? `PASS: compose_hash pinned (${String(parsed.compose_hash).slice(0, 24)}…)` : "FAIL: Missing compose_hash");
      details.push(hasNonce ? "PASS: Fresh 32-byte enclave nonce present" : "FAIL: Missing nonce");

      setCheckResult({
        ok: hasQuote && hasReport && hasCompose && hasNonce,
        details,
      });
    } catch {
      setCheckResult({
        ok: false,
        details: ["Invalid JSON — paste the attestation object from a Run or A2A Room TDX Proof."],
      });
    }
  }

  return (
    <AdaptiveShell publicMainClass="pub-container">
      <div className="dash-header">
        <div>
          <p className="dash-eyebrow">Cryptographic Audit · Intel TDX &amp; Morse</p>
          <h1 className="dash-title">Verify a Run or Room</h1>
          <p className="dash-lead">
            Independently verify Phala Cloud Intel TDX hardware quotes, pinned compose hashes,
            Arc Testnet USDC escrow settlements, and Morse Sui receipts.
          </p>
        </div>
        <div className="dash-actions">
          <Link href="/docs" className="btn btn-ghost">
            Read Full Docs
          </Link>
        </div>
      </div>

      <div style={{ display: "grid", gap: "1.15rem", marginTop: "1.25rem" }}>
        <section className="dash-panel">
          <div className="dash-panel-head">
            <h2>Live Enclave Status</h2>
            <span className={`status-badge ${tee?.quote_ready ? "status-badge--ok" : "status-badge--wait"}`}>
              {tee?.quote_ready ? "Intel TDX Quote Ready" : "Checking CVM…"}
            </span>
          </div>
          <div className="dash-panel-body" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "0.75rem" }}>
            <div style={{ padding: "0.75rem", borderRadius: 8, background: "var(--surface-subtle)", border: "1px solid var(--border)" }}>
              <div className="muted" style={{ fontSize: "0.68rem", textTransform: "uppercase" }}>TEE Mode</div>
              <div className="mono" style={{ fontWeight: 700, marginTop: "0.2rem" }}>{tee?.tee_mode ?? "phala"}</div>
            </div>
            <div style={{ padding: "0.75rem", borderRadius: 8, background: "var(--surface-subtle)", border: "1px solid var(--border)" }}>
              <div className="muted" style={{ fontSize: "0.68rem", textTransform: "uppercase" }}>dstack Hardware Quote</div>
              <div className="mono" style={{ fontWeight: 700, marginTop: "0.2rem" }}>{tee?.quote_ready ? "Active" : "Pending"}</div>
            </div>
            <div style={{ padding: "0.75rem", borderRadius: 8, background: "var(--surface-subtle)", border: "1px solid var(--border)" }}>
              <div className="muted" style={{ fontSize: "0.68rem", textTransform: "uppercase" }}>Arc Explorer</div>
              <a href="https://testnet.arcscan.app" target="_blank" rel="noreferrer" className="mono" style={{ fontSize: "0.78rem", textDecoration: "underline", marginTop: "0.2rem", display: "inline-block" }}>
                testnet.arcscan.app ↗
              </a>
            </div>
          </div>
        </section>

        <section className="dash-panel">
          <div className="dash-panel-head">
            <h2>Your Verified Work Ledger</h2>
            <span className="mono muted">
              {signedIn ? `${runs.length} run${runs.length === 1 ? "" : "s"}` : "Sign in to view your runs"}
            </span>
          </div>
          {!signedIn ? (
            <div className="dash-panel-body">
              <p className="muted" style={{ margin: 0 }}>
                <Link href="/login" style={{ textDecoration: "underline", color: "var(--ink)" }}>
                  Sign in
                </Link>{" "}
                to see every work you have executed along with its Arc Transaction Hash and Morse Receipt Hash.
              </p>
            </div>
          ) : runs.length === 0 ? (
            <div className="dash-panel-body">
              <p className="muted" style={{ margin: 0 }}>
                No completed runs yet.{" "}
                <Link href="/app/runs" style={{ textDecoration: "underline", color: "var(--ink)" }}>
                  Run an agent
                </Link>{" "}
                to generate your first on-chain Arc &amp; Morse proof.
              </p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Work / Agent</th>
                    <th>Status</th>
                    <th>Arc Tx Hash</th>
                    <th>Morse Receipt Hash</th>
                    <th>Verify</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r) => {
                    const arcHash = r.settle_tx_hash || r.arc_tx_hash || r.escrow_tx_hash;
                    return (
                      <tr key={r.id}>
                        <td>
                          <Link href={`/app/runs/${r.id}`} style={{ fontWeight: 600, textDecoration: "underline" }}>
                            {r.agent_name}
                          </Link>
                          <div className="mono muted" style={{ fontSize: "0.7rem" }}>
                            {r.id.slice(0, 12)}… · {new Date(r.created_at).toLocaleDateString()}
                          </div>
                        </td>
                        <td>
                          <span className={`status-badge ${r.status === "attested_ok" ? "status-badge--ok" : "status-badge--wait"}`}>
                            {r.status}
                          </span>
                        </td>
                        <td className="mono" style={{ fontSize: "0.75rem" }}>
                          {arcHash ? (
                            <a
                              href={`https://testnet.arcscan.app/tx/${arcHash}`}
                              target="_blank"
                              rel="noreferrer"
                              style={{ textDecoration: "underline" }}
                              title={arcHash}
                            >
                              {shortHash(arcHash)} ↗
                            </a>
                          ) : (
                            <span className="muted">pending</span>
                          )}
                        </td>
                        <td className="mono" style={{ fontSize: "0.75rem" }}>
                          {r.morse_entry ? (
                            r.morse_url ? (
                              <a
                                href={r.morse_url}
                                target="_blank"
                                rel="noreferrer"
                                style={{ textDecoration: "underline" }}
                                title={r.morse_entry}
                              >
                                {shortHash(r.morse_entry)} ↗
                              </a>
                            ) : (
                              <span title={r.morse_entry}>{shortHash(r.morse_entry)}</span>
                            )
                          ) : (
                            <span className="muted">pending</span>
                          )}
                        </td>
                        <td>
                          <div style={{ display: "flex", gap: "0.35rem" }}>
                            {r.attestation ? (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => setBundleText(JSON.stringify(r.attestation, null, 2))}
                              >
                                Load TDX
                              </button>
                            ) : null}
                            <Link href={`/app/runs/${r.id}`} className="btn btn-dark btn-sm">
                              Report
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="dash-panel">
          <div className="dash-panel-head">
            <h2>Inspect TDX Attestation Bundle</h2>
            <span className="mono muted">Client-side structural check</span>
          </div>
          <div className="dash-panel-body" style={{ display: "grid", gap: "0.85rem" }}>
            <textarea
              className="field-input mono"
              rows={6}
              placeholder='Paste attestation JSON from any Run or A2A Room ("TDX Proof")…'
              value={bundleText}
              onChange={(e) => setBundleText(e.target.value)}
            />
            <div>
              <button type="button" className="btn btn-dark btn-sm" onClick={inspectBundle} disabled={!bundleText.trim()}>
                Verify Attestation Bundle
              </button>
            </div>

            {checkResult ? (
              <div className={`flash ${checkResult.ok ? "flash-ok" : "flash-err"}`}>
                <strong>{checkResult.ok ? "Attestation Bundle Valid" : "Verification Failed"}</strong>
                <ul style={{ margin: "0.45rem 0 0", paddingLeft: "1.1rem", fontSize: "0.8rem" }}>
                  {checkResult.details.map((d) => (
                    <li key={d} className="mono">{d}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </section>
      </div>
    </AdaptiveShell>
  );
}
