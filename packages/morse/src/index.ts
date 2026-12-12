import type { AttestationBundle } from "@sealedrun/attest";

export type RunReceiptV1 = {
  schema: 1;
  kind: "run";
  run_id: string;
  compose_hash: string;
  action_log_root: string;
  report_data: string;
  attestation_nonce: string;
  tee_type: string;
  /** Privacy-preserving status only (never raw task text or tool I/O). */
  status_line: string;
  arc_tx_hash?: string | null;
  published_at: string;
};

export type RoomMode =
  | "sealed_auction"
  | "sealed_chat"
  | "sealed_match"
  | "sealed_quorum"
  | "sealed_data_exchange";

export type RoomReceiptV1 = {
  schema: 1;
  kind: "room";
  room_id: string;
  mode: RoomMode;
  compose_hash: string;
  transcript_root: string;
  report_data: string;
  attestation_nonce: string;
  tee_type: string;
  participant_count: number;
  /** Non-sensitive outcome summary (e.g. winner commitment / cleared / quorum passed). */
  outcome_summary: string;
  arc_tx_hash?: string | null;
  published_at: string;
};

export type MorsePublishResult =
  | { ok: true; entry_name: string; view_url?: string; tx?: string }
  | { ok: false; skipped: true; reason: string }
  | { ok: false; error: string };

export function morseConfigured(): boolean {
  // HTTP Walrus publishers work without a Sui key; Morse CLI needs the key for CMS indexing.
  return true;
}

function aggregatorBase(): string {
  return (
    process.env.WALRUS_AGGREGATOR?.trim() ||
    (process.env.MORSE_NETWORK === "mainnet"
      ? "https://aggregator.walrus-mainnet.walrus.space"
      : "https://aggregator.walrus-testnet.walrus.space")
  );
}

/** Testnet HTTP publishers (Mysten + community). Tried in order; 429/5xx rotate. */
function publisherBases(): string[] {
  const fromEnv = (process.env.WALRUS_PUBLISHERS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (fromEnv.length) return fromEnv;
  if (process.env.MORSE_NETWORK === "mainnet") {
    // No public Mainnet publisher — Morse CLI / upload relay only.
    return [];
  }
  // Keep this short — serverless invocations must fail fast and fall back.
  return [
    "https://publisher.walrus-testnet.walrus.space",
    "https://publisher.testnet.walrus.atalma.io",
  ];
}

function extractBlobId(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  if (typeof o.blobId === "string") return o.blobId;
  const newly = o.newlyCreated as Record<string, unknown> | undefined;
  const blobObject = newly?.blobObject as Record<string, unknown> | undefined;
  if (typeof blobObject?.blobId === "string") return blobObject.blobId;
  const already = o.alreadyCertified as Record<string, unknown> | undefined;
  if (typeof already?.blobId === "string") return already.blobId;
  return null;
}

/**
 * Primary path: store JSON on Walrus via HTTP publishers.
 * Avoids morse-cli's UploadRelayClient 30s abort (walrus.startBlobUpload).
 */
async function publishViaHttpPublisher(
  entryName: string,
  payload: object,
): Promise<MorsePublishResult> {
  const bytes = Buffer.from(JSON.stringify(payload), "utf8");
  // Testnet epochs last ~1 day; 1 epoch receipts vanish quickly (404). Default 14 (~2 weeks).
  const epochs = process.env.WALRUS_EPOCHS?.trim() || "14";
  const publishers = publisherBases();
  if (!publishers.length) {
    return { ok: false, error: "No Walrus HTTP publishers configured for this network" };
  }

  const errors: string[] = [];
  for (const base of publishers) {
    const url = `${base.replace(/\/$/, "")}/v1/blobs?epochs=${encodeURIComponent(epochs)}`;
    try {
      const res = await fetch(url, {
        method: "PUT",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: bytes,
        signal: AbortSignal.timeout(8_000),
      });
      const text = await res.text();
      if (res.status === 429) {
        errors.push(`${base}: rate limited`);
        continue;
      }
      if (!res.ok) {
        errors.push(`${base}: HTTP ${res.status} ${text.slice(0, 120)}`);
        continue;
      }
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        errors.push(`${base}: non-JSON response`);
        continue;
      }
      const blobId = extractBlobId(parsed);
      if (!blobId) {
        errors.push(`${base}: missing blobId`);
        continue;
      }
      return {
        ok: true,
        entry_name: entryName,
        view_url: `${aggregatorBase().replace(/\/$/, "")}/v1/blobs/${blobId}`,
        tx: blobId,
      };
    } catch (e) {
      errors.push(`${base}: ${e instanceof Error ? e.message : "fetch failed"}`);
    }
  }
  return {
    ok: false,
    error: `Walrus HTTP publishers unavailable: ${errors.slice(0, 4).join(" | ")}`.slice(0, 500),
  };
}

type PathModule = typeof import("node:path");

/** Locate the bundled morse CLI (morse-runtime/morse-cli.mjs) in the deployed function or local checkout. */
async function resolveBundledMorseCli(path: PathModule): Promise<string | null> {
  const fs = await import("node:fs");
  const url = await import("node:url");
  const here = path.dirname(url.fileURLToPath(import.meta.url));
  const candidates = [
    process.env.MORSE_CLI_PATH?.trim(),
    path.join(process.cwd(), "morse-runtime", "morse-cli.mjs"),
    path.join(process.cwd(), "apps", "api", "morse-runtime", "morse-cli.mjs"),
    path.resolve(here, "..", "..", "..", "apps", "api", "morse-runtime", "morse-cli.mjs"),
    path.resolve(here, "..", "..", "morse-runtime", "morse-cli.mjs"),
    path.resolve(here, "..", "morse-runtime", "morse-cli.mjs"),
    "/var/task/morse-runtime/morse-cli.mjs",
  ].filter((p): p is string => Boolean(p));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/** Secondary path: Morse CMS index via CLI (needs funded Sui key). */
async function publishViaMorseCli(
  entryName: string,
  payload: object,
): Promise<MorsePublishResult> {
  if (!process.env.MORSE_PRIVATE_KEY?.trim() || !process.env.MORSE_PUBLICATION?.trim()) {
    return {
      ok: false,
      skipped: true,
      reason: "MORSE_PRIVATE_KEY or MORSE_PUBLICATION not set",
    };
  }

  const safeName = entryName.replace(/[^a-zA-Z0-9-_]/g, "-").slice(0, 80);
  const tmp = await import("node:fs/promises");
  const path = await import("node:path");
  const os = await import("node:os");
  const { spawn } = await import("node:child_process");

  const file = path.join(os.tmpdir(), `sealedrun-${safeName}-${Date.now()}.json`);
  await tmp.writeFile(file, JSON.stringify(payload, null, 2), "utf8");

  let cmd = "morse";
  const pubId = process.env.MORSE_PUBLICATION!.trim();
  const collection = (process.env.MORSE_COLLECTION || "runs").trim();
  const uploadRelay =
    process.env.MORSE_WALRUS_UPLOAD_RELAY?.trim() ||
    process.env.MORSE_UPLOAD_RELAY?.trim() ||
    "auto";
  let args = [
    "--json",
    "-q",
    "--yes",
    "--upload-relay",
    uploadRelay,
    "--max-tip",
    process.env.MORSE_WALRUS_MAX_TIP?.trim() || "10000000",
    "entry",
    "add",
    safeName,
    "--file",
    file,
    "-P",
    pubId,
    "-C",
    collection,
    "--epochs",
    process.env.WALRUS_EPOCHS?.trim() || "14",
  ];
  const bundled = await resolveBundledMorseCli(path);
  if (bundled) {
    cmd = process.execPath;
    args = [bundled, ...args];
  } else {
    try {
      const { createRequire } = await import("node:module");
      const req = createRequire(import.meta.url);
      const pkgPath = req.resolve("@arcadiasystems/morse-cli/package.json");
      const pkg = JSON.parse(await tmp.readFile(pkgPath, "utf8")) as {
        bin?: string | Record<string, string>;
      };
      const binRel = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.morse;
      if (binRel) {
        cmd = process.execPath;
        args = [path.resolve(path.dirname(pkgPath), binRel), ...args];
      }
    } catch {
      // global `morse` on PATH
    }
  }

  return new Promise((resolve) => {
    const env = {
      ...process.env,
      MORSE_NETWORK: process.env.MORSE_NETWORK || "testnet",
      MORSE_PUBLICATION: process.env.MORSE_PUBLICATION,
      MORSE_COLLECTION: process.env.MORSE_COLLECTION || "runs",
      MORSE_PRIVATE_KEY: process.env.MORSE_PRIVATE_KEY,
      ...(process.env.VERCEL
        ? {
            HOME: "/tmp",
            XDG_CONFIG_HOME: "/tmp/.config",
            XDG_DATA_HOME: "/tmp/.local/share",
            XDG_STATE_HOME: "/tmp/.local/state",
          }
        : {}),
    };
    const child = spawn(cmd, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let settled = false;
    const finish = (result: MorsePublishResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void tmp.unlink(file).catch(() => {});
      resolve(result);
    };
    // Bundled CLI patches UploadRelay timeout to 120s; keep outer cap slightly above.
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
      finish({ ok: false, error: "morse CLI timed out after 130s (Walrus upload)" });
    }, 130_000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => {
      if (code !== 0) {
        finish({
          ok: false,
          error: (err || out || `morse exit ${code}`).trim().slice(0, 500),
        });
        return;
      }
      try {
        const parsed = JSON.parse(out || "{}") as {
          view?: string;
          viewUrl?: string;
          tx?: string;
          digest?: string;
        };
        finish({
          ok: true,
          entry_name: safeName,
          view_url: parsed.viewUrl ?? parsed.view,
          tx: parsed.digest ?? parsed.tx,
        });
      } catch {
        finish({ ok: true, entry_name: safeName });
      }
    });
    child.on("error", (e) => {
      finish({
        ok: false,
        error: e.message.includes("ENOENT")
          ? "morse CLI not installed (npm i -g @arcadiasystems/morse-cli)"
          : e.message,
      });
    });
  });
}

/**
 * Publish JSON to Walrus: HTTP publishers first (reliable under relay timeouts),
 * then Morse CLI for CMS indexing when keys are configured.
 */
async function publishJsonEntry(
  entryName: string,
  payload: object,
): Promise<MorsePublishResult> {
  const safeName = entryName.replace(/[^a-zA-Z0-9-_]/g, "-").slice(0, 80);
  const http = await publishViaHttpPublisher(safeName, payload);
  if (http.ok) return http;

  // Skip Morse CLI by default — it hangs 30–130s under Walrus epoch changes and blows
  // serverless budgets. Opt in with MORSE_CLI_FALLBACK=1 when the network is healthy.
  if (!process.env.MORSE_CLI_FALLBACK?.trim()) {
    return { ok: false, error: "error" in http ? http.error : "Walrus publish failed" };
  }

  const cli = await publishViaMorseCli(safeName, payload);
  if (cli.ok) return cli;
  if ("skipped" in cli && cli.skipped) {
    return { ok: false, error: "error" in http ? http.error : "Walrus publish failed" };
  }
  return {
    ok: false,
    error: [
      "error" in http ? http.error : null,
      "error" in cli ? cli.error : null,
    ]
      .filter(Boolean)
      .join(" || ")
      .slice(0, 500),
  };
}

/** Publish privacy-preserving run receipt via Walrus (+ Morse when available). */
export async function publishRunReceipt(
  bundle: AttestationBundle,
  extra?: { status_line?: string; arc_tx_hash?: string | null },
): Promise<MorsePublishResult> {
  const payload: RunReceiptV1 = {
    schema: 1,
    kind: "run",
    run_id: bundle.run_id,
    compose_hash: bundle.compose_hash,
    action_log_root: bundle.action_log_root,
    report_data: bundle.report_data,
    attestation_nonce: bundle.nonce,
    tee_type: bundle.tee_type,
    status_line: extra?.status_line ?? "attested_ok",
    arc_tx_hash: extra?.arc_tx_hash ?? null,
    published_at: new Date().toISOString(),
  };
  return publishJsonEntry(`run-${bundle.run_id}`, payload);
}

/** Publish privacy-preserving A2A room receipt (auction, chat, match, quorum, data exchange). */
export async function publishRoomReceipt(input: {
  room_id: string;
  mode: RoomMode;
  bundle: AttestationBundle;
  participant_count: number;
  outcome_summary: string;
  arc_tx_hash?: string | null;
}): Promise<MorsePublishResult> {
  const payload: RoomReceiptV1 = {
    schema: 1,
    kind: "room",
    room_id: input.room_id,
    mode: input.mode,
    compose_hash: input.bundle.compose_hash,
    transcript_root: input.bundle.action_log_root,
    report_data: input.bundle.report_data,
    attestation_nonce: input.bundle.nonce,
    tee_type: input.bundle.tee_type,
    participant_count: input.participant_count,
    outcome_summary: input.outcome_summary,
    arc_tx_hash: input.arc_tx_hash ?? null,
    published_at: new Date().toISOString(),
  };
  return publishJsonEntry(`room-${input.room_id}`, payload);
}

/**
 * Publish an ENCRYPTED agent report to Walrus.
 * `ciphertext` is a `sealedrun-report:v1:` envelope (AES-256-GCM, user-held key).
 */
export async function publishEncryptedReport(input: {
  run_id: string;
  ciphertext: string;
}): Promise<MorsePublishResult> {
  const payload = {
    schema: "sealedrun-report-enc:v1",
    kind: "encrypted_report",
    run_id: input.run_id,
    cipher: "AES-256-GCM",
    ciphertext: input.ciphertext,
    published_at: new Date().toISOString(),
  };
  return publishJsonEntry(`report-${input.run_id}`, payload);
}
