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
  return Boolean(
    process.env.MORSE_PRIVATE_KEY?.trim() &&
      process.env.MORSE_PUBLICATION?.trim(),
  );
}

async function publishJsonEntry(
  entryName: string,
  payload: object,
): Promise<MorsePublishResult> {
  if (!morseConfigured()) {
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
  const { createRequire } = await import("node:module");

  const file = path.join(os.tmpdir(), `sealedrun-${safeName}-${Date.now()}.json`);
  await tmp.writeFile(file, JSON.stringify(payload, null, 2), "utf8");

  let cmd = "morse";
  const pubId = process.env.MORSE_PUBLICATION!.trim();
  const collection = (process.env.MORSE_COLLECTION || "runs").trim();
  let args = [
    "--json",
    "-q",
    "--yes",
    "--upload-relay",
    "auto",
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
    "1",
  ];
  try {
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
    // fallback to global `morse` binary on PATH
  }

  return new Promise((resolve) => {
    const env = {
      ...process.env,
      MORSE_NETWORK: process.env.MORSE_NETWORK || "testnet",
      MORSE_PUBLICATION: process.env.MORSE_PUBLICATION,
      MORSE_COLLECTION: process.env.MORSE_COLLECTION || "runs",
      MORSE_PRIVATE_KEY: process.env.MORSE_PRIVATE_KEY,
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
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
      finish({ ok: false, error: "morse CLI timed out after 25s" });
    }, 25_000);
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

/** Publish privacy-preserving run receipt via morse-cli. */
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
