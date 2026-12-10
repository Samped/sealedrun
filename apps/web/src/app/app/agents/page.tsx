"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type Agent } from "../../../lib/api";

type Template = {
  id: string;
  name: string;
  description: string;
  compose_hash: string;
  default_price_usdc_display: string;
};

export default function MyAgentsPage() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [template, setTemplate] = useState("http_worker");
  const [name, setName] = useState("");
  const [visibility, setVisibility] = useState<"private" | "catalog">("private");
  const [secretAgent, setSecretAgent] = useState("");
  const [secretName, setSecretName] = useState("OPENAI_API_KEY");
  const [secretValue, setSecretValue] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    const [a, t] = await Promise.all([
      api<{ data: Agent[] }>("/v1/agents"),
      api<{ data: Template[] }>("/v1/templates", { auth: false }),
    ]);
    setAgents(a.data);
    setTemplates(t.data);
    if (!secretAgent && a.data[0]) setSecretAgent(a.data[0].id);
  }

  useEffect(() => {
    void load().catch((e) => setErr(e instanceof Error ? e.message : "Failed to load agents"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function createAgent(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await api("/v1/agents", {
        method: "POST",
        body: JSON.stringify({
          template,
          name: name.trim() || undefined,
          visibility,
        }),
      });
      setName("");
      setMsg("Agent profile created and pinned to compose hash.");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to create agent");
    } finally {
      setBusy(false);
    }
  }

  async function seal(e: React.FormEvent) {
    e.preventDefault();
    if (!secretAgent || !secretValue) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await api(`/v1/agents/${secretAgent}/secrets`, {
        method: "POST",
        body: JSON.stringify({ name: secretName.trim(), value: secretValue }),
      });
      setSecretValue("");
      setMsg(`Secret ${secretName} sealed to compose hash.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to seal secret");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dash">
      <div className="dash-header">
        <div>
          <p className="dash-eyebrow">Operations · Agent Profiles</p>
          <h1 className="dash-title">My Agents</h1>
          <p className="dash-lead">
            Provision agents from pinned templates, bind API keys to compose hashes, or publish to
            the public store.
          </p>
        </div>
        <div className="dash-actions">
          <Link href="/agents" className="btn btn-ghost">
            Public store
          </Link>
          <Link href="/app/runs" className="btn btn-dark">
            Launch run
          </Link>
        </div>
      </div>

      {msg ? <div className="flash flash-ok">{msg}</div> : null}
      {err ? <div className="flash flash-err">{err}</div> : null}

      <div className="dash-grid-2 is-equal">
        <section className="dash-panel">
          <div className="dash-panel-head">
            <h2>Create agent</h2>
          </div>
          <form onSubmit={createAgent} className="dash-form">
            <div className="field">
              <label htmlFor="tpl">Pinned template</label>
              <select id="tpl" value={template} onChange={(e) => setTemplate(e.target.value)}>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} · {t.default_price_usdc_display} USDC
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="name">Display name</label>
              <input
                id="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Treasury Auditor"
              />
            </div>
            <div className="field">
              <label htmlFor="vis">Visibility</label>
              <select
                id="vis"
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as "private" | "catalog")}
              >
                <option value="private">Private (workspace only)</option>
                <option value="catalog">Catalog (public store)</option>
              </select>
            </div>
            <div>
              <button type="submit" className="btn btn-dark" disabled={busy}>
                Create agent
              </button>
            </div>
          </form>
        </section>

        <section className="dash-panel">
          <div className="dash-panel-head">
            <h2>Seal secret</h2>
          </div>
          <form onSubmit={seal} className="dash-form">
            <div className="field">
              <label htmlFor="sa">Target agent</label>
              <select id="sa" value={secretAgent} onChange={(e) => setSecretAgent(e.target.value)}>
                {agents.length === 0 ? <option value="">Create an agent first</option> : null}
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.template})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="sn">Secret name</label>
              <input id="sn" value={secretName} onChange={(e) => setSecretName(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="sv">Secret value</label>
              <input
                id="sv"
                type="password"
                value={secretValue}
                onChange={(e) => setSecretValue(e.target.value)}
                placeholder="sk-…"
              />
            </div>
            <div>
              <button
                type="submit"
                className="btn btn-dark"
                disabled={busy || !secretAgent || !secretValue}
              >
                Seal to compose hash
              </button>
            </div>
          </form>
        </section>
      </div>

      <section className="dash-panel">
        <div className="dash-panel-head">
          <h2>Registered agents</h2>
          <span className="mono muted">{agents.length} total</span>
        </div>

        {agents.length === 0 ? (
          <div className="dash-empty">No agents registered yet.</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Template</th>
                  <th>Compose hash</th>
                  <th>Price</th>
                  <th>Visibility</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {agents.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <strong>{a.name}</strong>
                    </td>
                    <td className="mono">{a.template}</td>
                    <td className="mono muted" style={{ maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis" }}>
                      {a.compose_hash}
                    </td>
                    <td className="mono">{a.price_usdc_display} USDC</td>
                    <td>
                      <span className={a.visibility === "catalog" ? "status-badge status-badge--ok" : "status-badge"}>
                        {a.visibility}
                      </span>
                    </td>
                    <td>
                      <Link href={`/app/runs?agent=${a.id}`} className="btn btn-ghost btn-sm">
                        Run →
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
