import { createHash, randomBytes } from "node:crypto";

export type ActionLogEntry = {
  seq: number;
  tool: string;
  input_hash: string;
  output_hash: string;
  at: string;
};

export type TeeType = "tdx" | "phala_sim" | "mock";

export type AttestationBundle = {
  run_id: string;
  compose_hash: string;
  nonce: string;
  action_log_root: string;
  report_data: string;
  quote_hex?: string;
  issued_at: string;
  tee_type: TeeType;
  evidence?: Record<string, unknown>;
  verify_url?: string;
};

export function hashPayload(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export function actionLogRoot(entries: ActionLogEntry[]): string {
  let acc = "";
  for (const e of entries) {
    acc = hashPayload(
      `${acc}|${e.seq}|${e.tool}|${e.input_hash}|${e.output_hash}|${e.at}`,
    );
  }
  return acc || hashPayload("empty");
}

export function reportDataHash(
  nonce: string,
  root: string,
  composeHash: string,
): string {
  return hashPayload(`${nonce}|${root}|${composeHash}`);
}

export function newNonce(): string {
  return randomBytes(32).toString("hex");
}

export function buildAttestationBundle(input: {
  run_id: string;
  compose_hash: string;
  nonce: string;
  action_log: ActionLogEntry[];
  action_log_root_override?: string;
  tee_type?: TeeType;
  quote_hex?: string;
  evidence?: Record<string, unknown>;
  verify_url?: string;
}): AttestationBundle {
  const root = input.action_log_root_override ?? actionLogRoot(input.action_log);
  const report_data = reportDataHash(input.nonce, root, input.compose_hash);
  return {
    run_id: input.run_id,
    compose_hash: input.compose_hash,
    nonce: input.nonce,
    action_log_root: root,
    report_data,
    quote_hex: input.quote_hex,
    issued_at: new Date().toISOString(),
    tee_type: input.tee_type ?? "mock",
    evidence: input.evidence,
    verify_url: input.verify_url,
  };
}

/**
 * Extract the 32-byte `compose-hash` event_payload from a dstack /v1/Attest CBOR blob.
 * Returns lowercase 64-char hex or null if not found.
 */
export function extractDstackComposeHash(quoteHex: string): string | null {
  try {
    const b = Buffer.from(quoteHex, "hex");
    const s = b.toString("latin1");
    const ci = s.indexOf("compose-hash");
    if (ci < 0) return null;
    const pi = s.indexOf("event_payload", ci);
    if (pi < 0) return null;
    const start = pi + "event_payload".length;
    for (const off of [0, 1, 2, 3, 4]) {
      const p = start + off;
      if (p + 33 <= b.length && b[p] === 0x20) {
        return b.subarray(p + 1, p + 33).toString("hex");
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function verifyAttestationBinding(bundle: AttestationBundle): {
  valid: boolean;
  expected_report_data: string;
  dstack_compose_hash?: string | null;
  reason?: string;
} {
  const expected = reportDataHash(
    bundle.nonce,
    bundle.action_log_root,
    bundle.compose_hash,
  );
  if (bundle.report_data !== expected) {
    return {
      valid: false,
      expected_report_data: expected,
      reason: "report_data mismatch",
    };
  }
  if (bundle.tee_type === "tdx") {
    if (!bundle.quote_hex) {
      return {
        valid: false,
        expected_report_data: expected,
        reason: "tdx bundle missing quote_hex",
      };
    }
    const dstackHash = extractDstackComposeHash(bundle.quote_hex);
    if (dstackHash) {
      const normalizedBundleHash = bundle.compose_hash.replace(/^sha256:/i, "").toLowerCase();
      if (normalizedBundleHash !== dstackHash.toLowerCase()) {
        return {
          valid: false,
          expected_report_data: expected,
          dstack_compose_hash: dstackHash,
          reason: `compose_hash mismatch: bundle=${normalizedBundleHash} dstack=${dstackHash}`,
        };
      }
    }
    return { valid: true, expected_report_data: expected, dstack_compose_hash: dstackHash };
  }
  return { valid: true, expected_report_data: expected };
}
