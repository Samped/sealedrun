import {
  buildAttestationBundle,
  type ActionLogEntry,
} from "@sealedrun/attest";
import { publishRunReceipt } from "@sealedrun/morse";
import type { AgentTemplate } from "../templates.js";

export type AgentPolicy = {
  allowedHosts?: string[];
  maxHttpCalls?: number;
  model?: string;
  maxTokens?: number;
};

export type ExecuteInput = {
  run_id: string;
  compose_hash: string;
  task: string;
  template: AgentTemplate;
  policy?: AgentPolicy;
  secrets: { name: string; ciphertext: string }[];
  arc_tx_hash?: string | null;
};

export type ExecuteOutput = {
  summary: string;
  action_log: ActionLogEntry[];
  attestation: ReturnType<typeof buildAttestationBundle>;
  morse_url?: string;
  morse_entry?: string;
};

/**
 * Dispatch run to the Phala/dstack CVM worker (fail-closed, no mock fallback).
 */
export async function executeRun(input: ExecuteInput): Promise<ExecuteOutput> {
  const workerUrl = process.env.PHALA_WORKER_URL?.trim();
  if (!workerUrl) {
    throw new Error("PHALA_WORKER_URL is required (fail-closed, no mock fallback)");
  }

  const res = await fetch(`${workerUrl.replace(/\/$/, "")}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    throw new Error(`TEE worker failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`);
  }

  const out = (await res.json()) as ExecuteOutput;
  const morse = await publishRunReceipt(out.attestation, {
    status_line: `attested_ok (${out.action_log.length} tools)`,
    arc_tx_hash: input.arc_tx_hash ?? null,
  });
  if (morse.ok) {
    out.morse_entry = morse.entry_name;
    out.morse_url = morse.view_url;
  }
  return out;
}
