import {
  buildAttestationBundle,
  type ActionLogEntry,
} from "@sealedrun/attest";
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

  const targetUrl = `${workerUrl.replace(/\/$/, "")}/run`;
  let res: Response | null = null;
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      res = await fetch(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(90_000),
      });
      break;
    } catch (e) {
      lastErr = e;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  }
  if (!res) {
    const cause =
      lastErr instanceof Error && "cause" in lastErr && lastErr.cause
        ? ` (${String((lastErr.cause as { code?: string; message?: string }).code || (lastErr.cause as { message?: string }).message || lastErr.cause)})`
        : "";
    throw new Error(
      `TEE worker unreachable at ${workerUrl}: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}${cause}`,
    );
  }
  if (!res.ok) {
    throw new Error(`TEE worker failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`);
  }

  const out = (await res.json()) as ExecuteOutput;
  return out;
}
