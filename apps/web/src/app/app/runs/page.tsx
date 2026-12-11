"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { api, type Agent, type Run } from "../../../lib/api";
import { sealForTee } from "../../../lib/seal";
import { getOrCreateReportKey } from "../../../lib/reportCrypto";
import {
  SealedFileDropzone,
  type EnclaveFetchConfig,
  type SealedAttachment,
} from "../../../components/SealedFileDropzone";

function statusClass(status: string) {
  if (status === "attested_ok" || status === "settled") return "status-badge status-badge--ok";
  if (status === "failed" || status === "refunded") return "status-badge status-badge--bad";
  return "status-badge status-badge--wait";
}

const ANALYST_PRESETS = [
  {
    label: "Contract Risk Audit",
    systemPrompt: "You are a senior corporate legal counsel inside a hardware TEE. Identify uncapped liability, IP transfer risks, and termination clauses.",
    prompt: "Audit the confidential agreement below and list top red flags with recommended redlines.",
  },
  {
    label: "Financial Memo",
    systemPrompt: "You are an institutional equity analyst inside a hardware TEE. Produce a concise executive summary with key metrics and risks.",
    prompt: "Summarize the financial figures below into a board-ready executive memo.",
  },
  {
    label: "PII-Redacted Summary",
    systemPrompt: "You are a privacy compliance officer inside a hardware TEE. Redact all names, emails, SSNs, and account numbers as [REDACTED] before summarizing.",
    prompt: "Produce a clean, PII-redacted summary of the confidential notes below.",
  },
];

function RunsInner() {
  const router = useRouter();
  const params = useSearchParams();
  const preselect = params.get("agent") || "";

  const [mine, setMine] = useState<Agent[]>([]);
  const [catalog, setCatalog] = useState<Agent[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [agentId, setAgentId] = useState(preselect);
  const [filter, setFilter] = useState<"all" | "unpaid" | "attested_ok" | "failed">("all");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Generic task fallback
  const [task, setTask] = useState("");

  // Universal Sealed File Upload & Direct Enclave API Fetch (works across all agents)
  const [attachments, setAttachments] = useState<SealedAttachment[]>([]);
  const [enclaveFetch, setEnclaveFetch] = useState<EnclaveFetchConfig | null>(null);

  // Confidential API Orchestrator (http_worker)
  const [httpMethod, setHttpMethod] = useState<"GET" | "POST" | "PUT">("GET");
  const [httpUrl, setHttpUrl] = useState("https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd");
  const [httpHeaders, setHttpHeaders] = useState("{}");
  const [httpBody, setHttpBody] = useState("");
  const [extractJsonPath, setExtractJsonPath] = useState("bitcoin.usd");
  const [llmPostProcessPrompt, setLlmPostProcessPrompt] = useState("");

  // Confidential AI Analyst (chat_agent)
  const [analystModel, setAnalystModel] = useState("gpt-4o-mini");
  const [analystFormat, setAnalystFormat] = useState<"markdown" | "json">("markdown");
  const [systemPrompt, setSystemPrompt] = useState(ANALYST_PRESETS[0].systemPrompt);
  const [analystPrompt, setAnalystPrompt] = useState(ANALYST_PRESETS[0].prompt);
  const [documentText, setDocumentText] = useState("");

  // Signed Webhook Dispatcher (webhook_stub)
  const [webhookUrl, setWebhookUrl] = useState("https://httpbin.org/post");
  const [webhookEvent, setWebhookEvent] = useState("settlement.completed");
  const [webhookRetries, setWebhookRetries] = useState("2");
  const [webhookPayload, setWebhookPayload] = useState('{\n  "order_id": "ord_8841",\n  "amount_usdc": 250.0,\n  "status": "cleared"\n}');

  async function load() {
    const [a, c, r] = await Promise.all([
      api<{ data: Agent[] }>("/v1/agents"),
      api<{ data: Agent[] }>("/v1/catalog/agents", { auth: false }),
      api<{ data: Run[] }>("/v1/runs"),
    ]);
    setMine(a.data);
    setCatalog(c.data);
    setRuns(r.data);
    if (!agentId) {
      const singleRunCatalog = c.data.find((x) =>
        ["http_worker", "chat_agent", "webhook_stub"].includes(x.template),
      );
      setAgentId(preselect || a.data[0]?.id || singleRunCatalog?.id || c.data[0]?.id || "");
    }
  }

  useEffect(() => {
    void load().catch((e) => setErr(e instanceof Error ? e.message : "Failed to load runs"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const options = useMemo(
    () => [
      ...mine.map((a) => ({ ...a, group: "Mine" })),
      ...catalog
        .filter((a) => ["http_worker", "chat_agent", "webhook_stub"].includes(a.template))
        .map((a) => ({ ...a, group: "Store" })),
    ],
    [mine, catalog],
  );

  const selectedAgent = useMemo(
    () => options.find((a) => a.id === agentId) || catalog.find((a) => a.id === agentId) || null,
    [options, catalog, agentId],
  );

  function buildPayload(): string {
    const tpl = selectedAgent?.template;
    const universal = {
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(enclaveFetch?.url ? { enclaveFetch } : {}),
    };
    if (tpl === "http_worker") {
      let headers: Record<string, string> = {};
      if (httpHeaders.trim()) {
        headers = JSON.parse(httpHeaders) as Record<string, string>;
      }
      let body: unknown = undefined;
      if (httpMethod !== "GET" && httpBody.trim()) {
        try {
          body = JSON.parse(httpBody);
        } catch {
          body = httpBody;
        }
      }
      return JSON.stringify({
        url: httpUrl.trim(),
        method: httpMethod,
        headers,
        body,
        extractJsonPath: extractJsonPath.trim() || undefined,
        llmPostProcessPrompt: llmPostProcessPrompt.trim() || undefined,
        ...universal,
      });
    }
    if (tpl === "chat_agent") {
      if (!analystPrompt.trim()) throw new Error("Enter an analysis prompt");
      return JSON.stringify({
        systemPrompt: systemPrompt.trim(),
        prompt: analystPrompt.trim(),
        documentText: documentText.trim(),
        outputFormat: analystFormat,
        model: analystModel,
        ...universal,
      });
    }
    if (tpl === "webhook_stub") {
      const payload = JSON.parse(webhookPayload || "{}");
      return JSON.stringify({
        targetUrl: webhookUrl.trim(),
        eventType: webhookEvent.trim() || "sealedrun.event",
        retryCount: Math.max(1, Math.min(3, Number(webhookRetries || "1"))),
        payload,
        ...universal,
      });
    }
    if (!task.trim() && attachments.length === 0 && !enclaveFetch?.url) {
      throw new Error("Enter a task instruction, attach a dataset, or configure an enclave API source");
    }
    if (attachments.length > 0 || enclaveFetch?.url) {
      return JSON.stringify({ prompt: task.trim(), ...universal });
    }
    return task.trim();
  }

  async function createRun(e: React.FormEvent) {
    e.preventDefault();
    if (!agentId) return;
    setBusy(true);
    setErr(null);
    try {
      const rawPayload = buildPayload();
      const replyKey = getOrCreateReportKey();
      let payloadWithReplyKey: string;
      try {
        const parsed = JSON.parse(rawPayload) as Record<string, unknown>;
        payloadWithReplyKey = JSON.stringify({ ...parsed, reply_key: replyKey });
      } catch {
        payloadWithReplyKey = JSON.stringify({ prompt: rawPayload, reply_key: replyKey });
      }
      const sealedTask = await sealForTee(payloadWithReplyKey);
      const run = await api<Run>("/v1/runs", {
        method: "POST",
        body: JSON.stringify({ agent_id: agentId, task: sealedTask }),
      });
      router.push(`/app/runs/${run.id}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to create & fund run");
    } finally {
      setBusy(false);
    }
  }

  const visibleRuns = runs.filter((r) => {
    if (filter === "all") return true;
    if (filter === "unpaid") return r.payment_status === "unpaid";
    return r.status === filter;
  });

  const tpl = selectedAgent?.template;

  return (
    <div className="dash">
      <div className="dash-header">
        <div>
          <p className="dash-eyebrow">Confidential Compute · Execution Queue</p>
          <h1 className="dash-title">Agent Runs</h1>
          <p className="dash-lead">
            Payloads are sealed client-side to the Phala Intel TDX enclave key, funded automatically
            via your Circle Agent Wallet on Arc, and anchored to Morse.
          </p>
        </div>
        <div className="dash-actions">
          <Link href="/agents" className="btn btn-ghost">
            Agent Store
          </Link>
        </div>
      </div>

      {err ? <div className="flash flash-err">{err}</div> : null}

      <section className="dash-panel">
        <div className="dash-panel-head">
          <h2>{selectedAgent ? selectedAgent.name : "Launch a new run"}</h2>
          <span className="mono muted">
            {selectedAgent ? `$${selectedAgent.price_usdc_display} USDC · Auto-funded` : "Escrow-gated"}
          </span>
        </div>

        <form onSubmit={createRun} className="dash-form">
          <div className="field">
            <label htmlFor="agent">Enterprise Agent</label>
            <select id="agent" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              {options.map((a) => (
                <option key={`${a.group}-${a.id}`} value={a.id}>
                  [{a.group}] {a.name} · ${a.price_usdc_display} USDC
                </option>
              ))}
            </select>
          </div>

          {tpl === "http_worker" ? (
            <>
              <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "130px 1fr", gap: "0.6rem" }}>
                <div className="field">
                  <label htmlFor="http-method">HTTP Method</label>
                  <select
                    id="http-method"
                    value={httpMethod}
                    onChange={(e) => setHttpMethod(e.target.value as "GET" | "POST" | "PUT")}
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                    <option value="PUT">PUT</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="http-url">Allowlisted HTTPS Endpoint</label>
                  <input
                    id="http-url"
                    className="mono"
                    value={httpUrl}
                    onChange={(e) => setHttpUrl(e.target.value)}
                    placeholder="https://api.coingecko.com/api/v3/..."
                    required
                  />
                </div>
              </div>

              <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.6rem" }}>
                <div className="field">
                  <label htmlFor="http-headers">Custom Headers (JSON)</label>
                  <input
                    id="http-headers"
                    className="mono"
                    value={httpHeaders}
                    onChange={(e) => setHttpHeaders(e.target.value)}
                    placeholder='{"Accept":"application/json"}'
                  />
                </div>
                <div className="field">
                  <label htmlFor="http-path">Extract JSON Path (optional)</label>
                  <input
                    id="http-path"
                    className="mono"
                    value={extractJsonPath}
                    onChange={(e) => setExtractJsonPath(e.target.value)}
                    placeholder="e.g. bitcoin.usd"
                  />
                </div>
              </div>

              {httpMethod !== "GET" ? (
                <div className="field">
                  <label htmlFor="http-body">Request JSON Body</label>
                  <textarea
                    id="http-body"
                    className="mono"
                    rows={3}
                    value={httpBody}
                    onChange={(e) => setHttpBody(e.target.value)}
                    placeholder='{"key":"value"}'
                  />
                </div>
              ) : null}

              <div className="field">
                <label htmlFor="http-llm">Optional AI Post-Processing Prompt (runs inside TEE)</label>
                <input
                  id="http-llm"
                  value={llmPostProcessPrompt}
                  onChange={(e) => setLlmPostProcessPrompt(e.target.value)}
                  placeholder="e.g. Summarize this market data in 2 bullet points"
                />
              </div>
            </>
          ) : tpl === "chat_agent" ? (
            <>
              <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
                {ANALYST_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setSystemPrompt(p.systemPrompt);
                      setAnalystPrompt(p.prompt);
                    }}
                  >
                    Preset: {p.label}
                  </button>
                ))}
              </div>

              <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.6rem" }}>
                <div className="field">
                  <label htmlFor="analyst-model">Model</label>
                  <select
                    id="analyst-model"
                    value={analystModel}
                    onChange={(e) => setAnalystModel(e.target.value)}
                  >
                    <option value="gpt-4o-mini">OpenAI · gpt-4o-mini</option>
                    <option value="gpt-4o">OpenAI · gpt-4o</option>
                    <option value="claude-3-5-sonnet-latest">Anthropic · claude-3-5-sonnet</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="analyst-format">Output Format</label>
                  <select
                    id="analyst-format"
                    value={analystFormat}
                    onChange={(e) => setAnalystFormat(e.target.value as "markdown" | "json")}
                  >
                    <option value="markdown">Structured Markdown</option>
                    <option value="json">Strict JSON</option>
                  </select>
                </div>
              </div>

              <div className="field">
                <label htmlFor="analyst-system">System Policy / Role</label>
                <input
                  id="analyst-system"
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="analyst-prompt">Analysis Instruction</label>
                <textarea
                  id="analyst-prompt"
                  rows={2}
                  value={analystPrompt}
                  onChange={(e) => setAnalystPrompt(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="analyst-doc">Confidential Document / Data (sealed before leaving browser)</label>
                <textarea
                  id="analyst-doc"
                  rows={4}
                  value={documentText}
                  onChange={(e) => setDocumentText(e.target.value)}
                  placeholder="Paste sensitive contract clauses, financial statements, or internal notes here…"
                />
              </div>
            </>
          ) : tpl === "webhook_stub" ? (
            <>
              <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 220px 110px", gap: "0.6rem" }}>
                <div className="field">
                  <label htmlFor="wh-url">Target Webhook URL (HTTPS)</label>
                  <input
                    id="wh-url"
                    className="mono"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="wh-event">Event Type</label>
                  <input
                    id="wh-event"
                    className="mono"
                    value={webhookEvent}
                    onChange={(e) => setWebhookEvent(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="wh-retries">Max Retries</label>
                  <input
                    id="wh-retries"
                    type="number"
                    min={1}
                    max={3}
                    value={webhookRetries}
                    onChange={(e) => setWebhookRetries(e.target.value)}
                  />
                </div>
              </div>
              <div className="field">
                <label htmlFor="wh-payload">Event JSON Payload (HMAC-SHA256 signed inside TEE)</label>
                <textarea
                  id="wh-payload"
                  className="mono"
                  rows={4}
                  value={webhookPayload}
                  onChange={(e) => setWebhookPayload(e.target.value)}
                />
              </div>
            </>
          ) : (
            <div className="field">
              <label htmlFor="task">Task instruction</label>
              <textarea
                id="task"
                rows={3}
                value={task}
                onChange={(e) => setTask(e.target.value)}
                placeholder="Describe the task for the sealed agent…"
              />
            </div>
          )}

          <SealedFileDropzone
            attachments={attachments}
            onChangeAttachments={setAttachments}
            enclaveFetch={enclaveFetch}
            onChangeEnclaveFetch={setEnclaveFetch}
            showApiFetch
          />

          <div>
            <button type="submit" className="btn btn-dark" disabled={busy || !agentId}>
              {busy
                ? "Sealing, funding & launching in TEE…"
                : `Fund & Execute in TEE ($${selectedAgent?.price_usdc_display ?? "0.00"} USDC)`}
            </button>
          </div>
        </form>
      </section>

      <section className="dash-panel">
        <div className="dash-panel-head">
          <h2>Run history</h2>
          <div className="filter-tabs">
            {(["all", "unpaid", "attested_ok", "failed"] as const).map((f) => (
              <button
                key={f}
                type="button"
                className="filter-tab"
                data-active={filter === f}
                onClick={() => setFilter(f)}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
        {visibleRuns.length === 0 ? (
          <div className="dash-empty">No runs match this filter.</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Status</th>
                  <th>Payment</th>
                  <th>Price</th>
                  <th>Receipt</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visibleRuns.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.agent_name}</strong>
                      <div className="mono muted" style={{ fontSize: "0.72rem" }}>
                        {r.id.slice(0, 12)}…
                      </div>
                    </td>
                    <td>
                      <span className={statusClass(r.status)}>{r.status}</span>
                    </td>
                    <td>
                      <span className="mono">{r.payment_status}</span>
                    </td>
                    <td className="mono">${r.price_usdc_display}</td>
                    <td>
                      {r.morse_url ? (
                        <a href={r.morse_url} target="_blank" rel="noreferrer" className="btn-link">
                          Morse ↗
                        </a>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <Link href={`/app/runs/${r.id}`} className="btn btn-ghost btn-sm">
                        Inspect →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export default function RunsPage() {
  return (
    <Suspense fallback={<div className="dash-empty">Loading…</div>}>
      <RunsInner />
    </Suspense>
  );
}
