"use client";

import { useEffect, useState } from "react";
import { api, type CircleWalletMe, type PaymentConfig, type Run } from "../lib/api";

export function PaymentStepper({
  run,
  onUpdated,
}: {
  run: Run;
  onUpdated: (run: Run) => void;
}) {
  const [cfg, setCfg] = useState<PaymentConfig | null>(null);
  const [wallet, setWallet] = useState<CircleWalletMe | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void api<PaymentConfig>("/v1/payments/config", { auth: false })
      .then(setCfg)
      .catch(() => setCfg(null));
    void api<CircleWalletMe>("/v1/wallet/me")
      .then(setWallet)
      .catch(() => setWallet(null));
  }, []);

  const unpaid = run.payment_status === "unpaid";
  const funded = ["funded", "settled", "refunded"].includes(run.payment_status);
  const settled = run.payment_status === "settled";
  const attested = run.status === "attested_ok";

  async function executeChallenge(sdk: { execute: (id: string, cb: (e: unknown) => void) => void }, challengeId: string) {
    await new Promise<void>((resolve, reject) => {
      sdk.execute(challengeId, (error) => {
        if (error) reject(new Error(typeof error === "object" && error && "message" in error ? String((error as { message: unknown }).message) : "Circle challenge failed"));
        else resolve();
      });
    });
  }

  async function liveFundWithCircle() {
    setBusy(true);
    setErr(null);
    setStatusMsg("Funding RunEscrow from your autonomous Agent Wallet on Arc Testnet…");
    try {
      await api(`/v1/runs/${run.id}/fund-autonomous`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      const next = await api<Run>(`/v1/runs/${run.id}`);
      onUpdated(next);
      void api<CircleWalletMe>("/v1/wallet/me").then(setWallet).catch(() => null);
      setStatusMsg(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Agent wallet funding failed");
      setStatusMsg(null);
    } finally {
      setBusy(false);
    }
  }

  const explorer = cfg?.explorer || "https://explorer.testnet.arc.io";

  return (
    <div className="dash-panel">
      <div className="dash-panel-head">
        <h3>Arc USDC Escrow</h3>
        <span className={`status-badge ${settled ? "status-badge--ok" : unpaid ? "status-badge--wait" : ""}`}>
          {run.payment_status}
        </span>
      </div>

      <div className="dash-panel-body">
        <div className="kv-list" style={{ marginBottom: "1rem" }}>
          <div className="kv-row">
            <span className="kv-label">Run price</span>
            <strong className="mono">{run.price_usdc_display} USDC</strong>
          </div>
          <div className="kv-row">
            <span className="kv-label">Settlement mode</span>
            <span className="mono">{cfg?.mode || "…"} · Chain 5042002</span>
          </div>
          {wallet?.wallet_address ? (
            <div className="kv-row">
              <span className="kv-label">Circle wallet</span>
              <span className="mono">
                {wallet.wallet_address.slice(0, 6)}…{wallet.wallet_address.slice(-4)} · ${wallet.usdc_balance_display}
              </span>
            </div>
          ) : null}
        </div>

        <div className="stepper">
          <div className="step">
            <div className="step-dot" data-done={!unpaid || undefined}>
              1
            </div>
            <div>
              <strong style={{ fontSize: "0.85rem" }}>Lock USDC in RunEscrow</strong>
              <p className="muted" style={{ margin: "0.15rem 0 0", fontSize: "0.78rem" }}>
                Approve ERC-20 USDC and fund run ID via your Circle wallet.
              </p>
            </div>
          </div>

          <div className="step">
            <div className="step-dot" data-done={funded && run.status !== "pending_payment" ? true : undefined}>
              2
            </div>
            <div>
              <strong style={{ fontSize: "0.85rem" }}>Execute in Phala TEE</strong>
              <p className="muted" style={{ margin: "0.15rem 0 0", fontSize: "0.78rem" }}>
                Runtime status: <span className="mono">{run.status}</span>
              </p>
            </div>
          </div>

          <div className="step">
            <div className="step-dot" data-done={settled || undefined}>
              3
            </div>
            <div>
              <strong style={{ fontSize: "0.85rem" }}>Settle &amp; Morse receipt</strong>
              <p className="muted" style={{ margin: "0.15rem 0 0", fontSize: "0.78rem" }}>
                {settled ? "Settled on Arc Testnet." : "Pending attestation completion."}
                {run.settle_tx_hash ? (
                  <>
                    {" "}
                    <a
                      href={`${explorer}/tx/${run.settle_tx_hash}`}
                      target="_blank"
                      rel="noreferrer"
                      className="mono"
                      style={{ textDecoration: "underline" }}
                    >
                      View tx →
                    </a>
                  </>
                ) : null}
              </p>
            </div>
          </div>
        </div>

        {unpaid ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", marginTop: "1.15rem" }}>
            <button
              type="button"
              className="btn btn-dark w-full"
              disabled={busy || cfg?.mode !== "live" || !cfg.run_escrow}
              onClick={() => void liveFundWithCircle()}
            >
              {busy
                ? statusMsg || "Confirming in Circle wallet…"
                : `Pay ${run.price_usdc_display} USDC with Circle Wallet`}
            </button>
          </div>
        ) : null}

        {attested && run.morse_url ? (
          <div style={{ marginTop: "1rem" }}>
            <a
              href={run.morse_url}
              target="_blank"
              rel="noreferrer"
              className="btn btn-ghost w-full btn-sm"
            >
              Open Morse receipt →
            </a>
          </div>
        ) : null}

        {err ? (
          <div className="flash flash-err" style={{ marginTop: "0.9rem" }}>
            {err}
          </div>
        ) : null}
      </div>
    </div>
  );
}
