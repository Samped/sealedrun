import { publishEncryptedReport, publishRunReceipt, type RunReceiptV1 } from "@sealedrun/morse";
import { prisma } from "./db.js";

export type EnsurePublishResult = {
  run_id: string;
  receipt: "published" | "already" | "skipped" | "failed" | "upgraded";
  report: "published" | "already" | "skipped" | "failed" | "upgraded";
  morse_entry?: string | null;
  morse_url?: string | null;
  report_morse_entry?: string | null;
  report_morse_url?: string | null;
  error?: string;
};

function publicApiBase(): string {
  const fromEnv =
    process.env.PUBLIC_API_URL?.trim() ||
    process.env.API_PUBLIC_URL?.trim() ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "");
  return (fromEnv || "https://sealedrun-seven.vercel.app").replace(/\/$/, "");
}

export function isWalrusBlobUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return /walrus/i.test(url) && /\/v1\/blobs\//i.test(url);
}

export function isApiFallbackReceiptUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return /\/v1\/receipts\//i.test(url);
}

export function buildRunReceiptPayload(run: {
  id: string;
  attestationJson: string;
  settleTxHash: string | null;
  arcTxHash: string | null;
}): RunReceiptV1 {
  const attestation = JSON.parse(run.attestationJson) as {
    run_id?: string;
    compose_hash: string;
    action_log_root: string;
    report_data: string;
    nonce: string;
    tee_type: string;
  };
  return {
    schema: 1,
    kind: "run",
    run_id: attestation.run_id || run.id,
    compose_hash: attestation.compose_hash,
    action_log_root: attestation.action_log_root,
    report_data: attestation.report_data,
    attestation_nonce: attestation.nonce,
    tee_type: attestation.tee_type,
    status_line: "attested_ok (arc_settled)",
    arc_tx_hash: run.settleTxHash ?? run.arcTxHash ?? null,
    published_at: new Date().toISOString(),
  };
}

async function walrusBlobAlive(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: "GET", signal: AbortSignal.timeout(5_000) });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Idempotently publish attestation receipt + TEE-encrypted report ciphertext to Walrus.
 * If Walrus is down (epoch change / 429), serve a public API receipt URL immediately and
 * keep upgrading to a real Walrus blob URL once the network recovers.
 */
export async function ensureRunReceiptsPublished(runId: string): Promise<EnsurePublishResult> {
  const run = await prisma.run.findUnique({ where: { id: runId } });
  if (!run || run.status !== "attested_ok" || !run.attestationJson) {
    return { run_id: runId, receipt: "skipped", report: "skipped", error: "Run not attested" };
  }

  let receipt: EnsurePublishResult["receipt"] = "skipped";
  let report: EnsurePublishResult["report"] = "skipped";
  let morseEntry = run.morseEntry;
  let morseUrl = run.morseUrl;
  let reportEntry = run.reportMorseEntry;
  let reportUrl = run.reportMorseUrl;
  let lastError: string | undefined;

  // Dead Walrus links (expired 1-epoch blobs / testnet wipe) must be re-queued.
  if (isWalrusBlobUrl(run.morseUrl)) {
    const alive = await walrusBlobAlive(run.morseUrl!);
    if (!alive) {
      await prisma.run.update({
        where: { id: run.id },
        data: { morseEntry: null, morseUrl: null },
      });
      morseEntry = null;
      morseUrl = null;
    }
  }
  if (isWalrusBlobUrl(run.reportMorseUrl)) {
    const alive = await walrusBlobAlive(run.reportMorseUrl!);
    if (!alive) {
      await prisma.run.update({
        where: { id: run.id },
        data: { reportMorseEntry: null, reportMorseUrl: null },
      });
      reportEntry = null;
      reportUrl = null;
    }
  }

  // Always materialize a usable public receipt URL first (never leave the UI hanging).
  if (!morseEntry || !morseUrl) {
    const entry = `run-${run.id}`;
    const fallbackUrl = `${publicApiBase()}/v1/receipts/${run.id}`;
    await prisma.run.update({
      where: { id: run.id },
      data: { morseEntry: entry, morseUrl: fallbackUrl },
    });
    morseEntry = entry;
    morseUrl = fallbackUrl;
    receipt = "published";
  }

  const needsWalrusReceipt = !isWalrusBlobUrl(morseUrl);
  if (needsWalrusReceipt) {
    try {
      const attestation = JSON.parse(run.attestationJson);
      // Hard-cap Walrus attempt — testnet epoch changes hang publishers for minutes.
      const morse = await Promise.race([
        publishRunReceipt(attestation, {
          status_line: "attested_ok (arc_settled)",
          arc_tx_hash: run.settleTxHash ?? run.arcTxHash ?? null,
        }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 12_000)),
      ]);
      if (morse && morse.ok && morse.view_url) {
        await prisma.run.update({
          where: { id: run.id },
          data: { morseEntry: morse.entry_name, morseUrl: morse.view_url },
        });
        receipt = "upgraded";
        morseEntry = morse.entry_name;
        morseUrl = morse.view_url;
      } else {
        receipt = receipt === "published" ? "published" : "failed";
        lastError =
          morse == null
            ? "Walrus publish timed out (receipt available via API fallback)"
            : morse.ok
              ? "missing view_url"
              : "reason" in morse
                ? morse.reason
                : morse.error;
      }
    } catch (e) {
      receipt = receipt === "published" ? "published" : "failed";
      lastError = e instanceof Error ? e.message : "Receipt publish failed";
    }
  } else {
    receipt = "already";
  }

  if (
    !reportEntry &&
    !reportUrl &&
    run.summary?.startsWith("sealedrun-report:v1:")
  ) {
    const entry = `report-${run.id}`;
    const fallbackUrl = `${publicApiBase()}/v1/receipts/${run.id}/report`;
    await prisma.run.update({
      where: { id: run.id },
      data: { reportMorseEntry: entry, reportMorseUrl: fallbackUrl },
    });
    reportEntry = entry;
    reportUrl = fallbackUrl;
    report = "published";
  }

  const needsWalrusReport =
    !isWalrusBlobUrl(reportUrl) && Boolean(run.summary?.startsWith("sealedrun-report:v1:"));
  if (needsWalrusReport && run.summary) {
    try {
      const pub = await Promise.race([
        publishEncryptedReport({ run_id: run.id, ciphertext: run.summary }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 12_000)),
      ]);
      if (pub && pub.ok && pub.view_url) {
        await prisma.run.update({
          where: { id: run.id },
          data: { reportMorseEntry: pub.entry_name, reportMorseUrl: pub.view_url },
        });
        report = "upgraded";
        reportEntry = pub.entry_name;
        reportUrl = pub.view_url;
      } else {
        report = report === "published" ? "published" : "failed";
        lastError =
          lastError ||
          (pub == null
            ? "Walrus report publish timed out (ciphertext available via API fallback)"
            : pub.ok
              ? "missing view_url"
              : "reason" in pub
                ? pub.reason
                : pub.error);
      }
    } catch (e) {
      report = report === "published" ? "published" : "failed";
      lastError = lastError || (e instanceof Error ? e.message : "Report publish failed");
    }
  } else if (isWalrusBlobUrl(reportUrl)) {
    report = "already";
  }

  return {
    run_id: runId,
    receipt,
    report,
    morse_entry: morseEntry,
    morse_url: morseUrl,
    report_morse_entry: reportEntry,
    report_morse_url: reportUrl,
    error: lastError,
  };
}

/** Sweep attested runs missing Walrus blobs (including API fallbacks / dead expired blobs). */
export async function publishPendingRuns(limit = 3): Promise<EnsurePublishResult[]> {
  const [missing, maybeDead] = await Promise.all([
    prisma.run.findMany({
      where: {
        status: "attested_ok",
        OR: [
          { morseEntry: null },
          { morseUrl: null },
          { morseUrl: { contains: "/v1/receipts/" } },
          {
            AND: [
              { summary: { startsWith: "sealedrun-report:v1:" } },
              {
                OR: [
                  { reportMorseEntry: null },
                  { reportMorseUrl: null },
                  { reportMorseUrl: { contains: "/v1/receipts/" } },
                ],
              },
            ],
          },
        ],
      },
      orderBy: { completedAt: "desc" },
      take: limit,
      select: { id: true },
    }),
    // Re-verify recent Walrus links — testnet wipes / 1-epoch expiry return 404.
    prisma.run.findMany({
      where: {
        status: "attested_ok",
        OR: [{ morseUrl: { contains: "walrus" } }, { reportMorseUrl: { contains: "walrus" } }],
      },
      orderBy: { completedAt: "desc" },
      take: Math.min(2, limit),
      select: { id: true },
    }),
  ]);
  const ids = [...new Set([...missing, ...maybeDead].map((r) => r.id))].slice(0, limit);
  const out: EnsurePublishResult[] = [];
  for (const id of ids) {
    out.push(await ensureRunReceiptsPublished(id));
  }
  return out;
}
