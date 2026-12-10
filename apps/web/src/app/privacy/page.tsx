import { AdaptiveShell } from "../../components/AdaptiveShell";

export default function PrivacyPage() {
  return (
    <AdaptiveShell publicMainClass="pub-container">
      <div className="dash-header" style={{ marginBottom: "1.5rem" }}>
        <div>
          <p className="dash-eyebrow">Security &amp; Confidentiality</p>
          <h1 className="dash-title">Privacy Architecture</h1>
        </div>
        <span className="status-badge status-badge--ok">Zero-Knowledge Control Plane</span>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))",
          gap: "1rem",
          marginBottom: "1.25rem",
        }}
      >
        <div className="dash-panel">
          <div className="dash-panel-head">
            <h3>Client-Side Sealing</h3>
            <span className="mono muted" style={{ fontSize: "0.74rem" }}>RSA-OAEP + AES-GCM</span>
          </div>
          <div className="dash-panel-body">
            <p className="muted" style={{ margin: 0, fontSize: "0.85rem", lineHeight: 1.6 }}>
              Tasks, API keys, and A2A bids are encrypted in your browser to the Phala enclave&apos;s
              ephemeral public key (<span className="mono">sealed:v1</span>) before transmission. The
              API server never holds decryption keys.
            </p>
          </div>
        </div>

        <div className="dash-panel">
          <div className="dash-panel-head">
            <h3>Hardware Enclave Isolation</h3>
            <span className="mono muted" style={{ fontSize: "0.74rem" }}>Intel TDX</span>
          </div>
          <div className="dash-panel-body">
            <p className="muted" style={{ margin: 0, fontSize: "0.85rem", lineHeight: 1.6 }}>
              Unsealing and execution happen exclusively inside the Phala dstack CVM. Losing bids,
              reserve prices, and private votes are discarded in enclave memory and never logged.
            </p>
          </div>
        </div>

        <div className="dash-panel">
          <div className="dash-panel-head">
            <h3>Public Proofs Only</h3>
            <span className="mono muted" style={{ fontSize: "0.74rem" }}>Arc · Morse</span>
          </div>
          <div className="dash-panel-body">
            <p className="muted" style={{ margin: 0, fontSize: "0.85rem", lineHeight: 1.6 }}>
              On-chain Arc settlements and Morse receipts record only cryptographic hashes
              (<span className="mono">action_log_root</span>,{" "}
              <span className="mono">transcript_root</span>,{" "}
              <span className="mono">report_data</span>) — never plaintext prompts or bids.
            </p>
          </div>
        </div>
      </div>

      <div className="dash-panel">
        <div className="dash-panel-head">
          <h3>Data Handling Matrix</h3>
          <span className="mono muted" style={{ fontSize: "0.74rem" }}>Fail-Closed</span>
        </div>
        <div className="dash-panel-body">
          <div className="kv-list">
            <div className="kv-row">
              <span className="kv-label">User Identity</span>
              <span style={{ fontSize: "0.84rem" }}>
                Circle Email OTP &amp; User-Controlled Wallet (Arc Testnet)
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Task Prompts &amp; Bids</span>
              <span style={{ fontSize: "0.84rem" }}>
                Browser-sealed ciphertext only; rejected if unencrypted
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">API Keys (e.g. OpenAI)</span>
              <span style={{ fontSize: "0.84rem" }}>
                Sealed at rest; unsealed solely inside the TDX worker
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Auction Assets</span>
              <span style={{ fontSize: "0.84rem" }}>
                Hidden while auction is open; revealed to winner upon settlement
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Attestation &amp; Receipts</span>
              <span style={{ fontSize: "0.84rem" }}>
                Publicly verifiable via Phala TDX quote, Arc Explorer, and Morse
              </span>
            </div>
          </div>
        </div>
      </div>
    </AdaptiveShell>
  );
}
