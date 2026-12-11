"use client";

import { useRef, useState } from "react";

export type SealedAttachment = {
  name: string;
  mimeType: string;
  size: number;
  sha256: string;
  encoding: "utf8" | "base64";
  content: string;
};

export type EnclaveFetchConfig = {
  url: string;
  method: "GET" | "POST";
  bearerToken?: string;
  headers?: Record<string, string>;
};

const ACCEPTED =
  ".pdf,.doc,.docx,.txt,.csv,.md,.json,.png,.jpg,.jpeg,.webp,application/pdf,application/json,text/plain,text/csv,image/png,image/jpeg,image/webp";

// Vercel caps request bodies at ~4.5 MB; sealing adds base64 + RSA/AES overhead,
// so keep the combined raw attachments well under that.
const MAX_BYTES = 1.5 * 1024 * 1024; // 1.5 MB per file
const MAX_TOTAL_BYTES = 1.8 * 1024 * 1024; // 1.8 MB across all files in one run
const MAX_FILES = 3;

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function isTextFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return (
    name.endsWith(".txt") ||
    name.endsWith(".csv") ||
    name.endsWith(".md") ||
    name.endsWith(".json") ||
    file.type.startsWith("text/") ||
    file.type === "application/json"
  );
}

export function SealedFileDropzone({
  attachments,
  onChangeAttachments,
  enclaveFetch,
  onChangeEnclaveFetch,
  showApiFetch = true,
  label = "Sealed Dataset & File Upload (PDF, Word, TXT, CSV, JSON, PNG)",
}: {
  attachments: SealedAttachment[];
  onChangeAttachments: (next: SealedAttachment[]) => void;
  enclaveFetch?: EnclaveFetchConfig | null;
  onChangeEnclaveFetch?: (next: EnclaveFetchConfig | null) => void;
  showApiFetch?: boolean;
  label?: string;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [apiOpen, setApiOpen] = useState(Boolean(enclaveFetch?.url));
  const [fetchUrl, setFetchUrl] = useState(enclaveFetch?.url || "");
  const [fetchMethod, setFetchMethod] = useState<"GET" | "POST">(enclaveFetch?.method || "GET");
  const [fetchBearer, setFetchBearer] = useState(enclaveFetch?.bearerToken || "");
  const [fetchHeadersRaw, setFetchHeadersRaw] = useState(
    enclaveFetch?.headers ? JSON.stringify(enclaveFetch.headers) : "",
  );

  async function processFiles(files: FileList | File[]) {
    setFileErr(null);
    const list = Array.from(files);
    const next = [...attachments];
    for (const f of list) {
      if (next.length >= MAX_FILES) {
        setFileErr(`Maximum ${MAX_FILES} sealed files per run.`);
        break;
      }
      if (f.size > MAX_BYTES) {
        setFileErr(`"${f.name}" exceeds the 1.5 MB per-file limit.`);
        continue;
      }
      const totalSoFar = next.reduce((sum, a) => sum + a.size, 0);
      if (totalSoFar + f.size > MAX_TOTAL_BYTES) {
        setFileErr("Attachments exceed the 1.8 MB combined limit for one run. Remove a file first.");
        continue;
      }
      const buf = await f.arrayBuffer();
      const digest = await sha256Hex(buf);
      if (isTextFile(f)) {
        const text = new TextDecoder().decode(buf);
        next.push({
          name: f.name,
          mimeType: f.type || "text/plain",
          size: f.size,
          sha256: digest,
          encoding: "utf8",
          content: text,
        });
      } else {
        next.push({
          name: f.name,
          mimeType: f.type || "application/octet-stream",
          size: f.size,
          sha256: digest,
          encoding: "base64",
          content: arrayBufferToBase64(buf),
        });
      }
    }
    onChangeAttachments(next);
  }

  function syncFetch(url: string, method: "GET" | "POST", bearer: string, headersRaw: string) {
    if (!onChangeEnclaveFetch) return;
    if (!url.trim()) {
      onChangeEnclaveFetch(null);
      return;
    }
    let headers: Record<string, string> | undefined;
    if (headersRaw.trim()) {
      try {
        headers = JSON.parse(headersRaw) as Record<string, string>;
      } catch {
        // leave undefined until valid JSON
      }
    }
    onChangeEnclaveFetch({
      url: url.trim(),
      method,
      bearerToken: bearer.trim() || undefined,
      headers,
    });
  }

  return (
    <div style={{ display: "grid", gap: "0.65rem" }}>
      <div className="field">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
          <label>{label}</label>
          <span className="mono muted" style={{ fontSize: "0.7rem" }}>
            Encrypted client-side · Decrypted only in Intel TDX RAM
          </span>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            if (e.dataTransfer.files?.length) void processFiles(e.dataTransfer.files);
          }}
          onClick={() => inputRef.current?.click()}
          style={{
            border: `1.5px dashed ${dragOver ? "#0a0a0a" : "#d4d4d8"}`,
            borderRadius: 8,
            padding: "0.95rem 1rem",
            background: dragOver ? "#f4f4f5" : "#fafafa",
            cursor: "pointer",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "0.75rem",
            flexWrap: "wrap",
            transition: "border-color 140ms ease, background 140ms ease",
          }}
        >
          <div>
            <div style={{ fontSize: "0.84rem", fontWeight: 600, color: "#111113" }}>
              Drop files here or click to attach dataset
            </div>
            <div style={{ fontSize: "0.74rem", color: "#71717a", marginTop: "0.15rem" }}>
              PDF, Word (.docx), TXT, CSV, JSON, PNG / JPG · Up to {MAX_FILES} files · 1.5 MB each · 1.8 MB total
            </div>
          </div>
          <span className="btn btn-ghost btn-sm" style={{ pointerEvents: "none" }}>
            Choose Files
          </span>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={ACCEPTED}
            style={{ display: "none" }}
            onChange={(e) => {
              if (e.target.files?.length) {
                void processFiles(e.target.files);
                e.target.value = "";
              }
            }}
          />
        </div>

        {fileErr ? (
          <div style={{ fontSize: "0.76rem", color: "#b42318", marginTop: "0.25rem" }}>{fileErr}</div>
        ) : null}

        {attachments.length > 0 ? (
          <div style={{ display: "grid", gap: "0.35rem", marginTop: "0.45rem" }}>
            {attachments.map((att, idx) => (
              <div
                key={`${att.name}-${att.sha256}-${idx}`}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "0.6rem",
                  padding: "0.45rem 0.7rem",
                  borderRadius: 6,
                  border: "1px solid #e4e4e7",
                  background: "#ffffff",
                  fontSize: "0.78rem",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <strong style={{ color: "#111113" }}>{att.name}</strong>{" "}
                  <span className="mono muted" style={{ fontSize: "0.7rem" }}>
                    ({(att.size / 1024).toFixed(1)} KB · sha256:{att.sha256.slice(0, 10)}…)
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={() => onChangeAttachments(attachments.filter((_, i) => i !== idx))}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {showApiFetch && onChangeEnclaveFetch ? (
        <div
          style={{
            border: "1px solid #e4e4e7",
            borderRadius: 8,
            background: "#fafafa",
            padding: "0.7rem 0.85rem",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
            <div>
              <strong style={{ fontSize: "0.82rem", color: "#111113" }}>
                Direct Enclave API Fetch (Optional)
              </strong>
              <span style={{ display: "block", fontSize: "0.74rem", color: "#71717a" }}>
                Fetch live JSON, CSV, or documents straight into Intel TDX RAM without touching the API host.
              </span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setApiOpen((v) => !v)}
            >
              {apiOpen ? "Hide" : "+ Add API Source"}
            </button>
          </div>

          {apiOpen ? (
            <div style={{ display: "grid", gap: "0.55rem", marginTop: "0.75rem" }}>
              <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "110px 1fr", gap: "0.55rem" }}>
                <div className="field">
                  <label>Method</label>
                  <select
                    value={fetchMethod}
                    onChange={(e) => {
                      const m = e.target.value as "GET" | "POST";
                      setFetchMethod(m);
                      syncFetch(fetchUrl, m, fetchBearer, fetchHeadersRaw);
                    }}
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                  </select>
                </div>
                <div className="field">
                  <label>HTTPS Dataset / API URL</label>
                  <input
                    className="mono"
                    value={fetchUrl}
                    onChange={(e) => {
                      setFetchUrl(e.target.value);
                      syncFetch(e.target.value, fetchMethod, fetchBearer, fetchHeadersRaw);
                    }}
                    placeholder="https://api.example.com/v1/dataset.json"
                  />
                </div>
              </div>

              <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.55rem" }}>
                <div className="field">
                  <label>Bearer Token (Sealed to TEE, optional)</label>
                  <input
                    type="password"
                    className="mono"
                    value={fetchBearer}
                    onChange={(e) => {
                      setFetchBearer(e.target.value);
                      syncFetch(fetchUrl, fetchMethod, e.target.value, fetchHeadersRaw);
                    }}
                    placeholder="sk_live_... or Bearer token"
                  />
                </div>
                <div className="field">
                  <label>Custom Headers JSON (optional)</label>
                  <input
                    className="mono"
                    value={fetchHeadersRaw}
                    onChange={(e) => {
                      setFetchHeadersRaw(e.target.value);
                      syncFetch(fetchUrl, fetchMethod, fetchBearer, e.target.value);
                    }}
                    placeholder='{"X-API-Key":"..."}'
                  />
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
