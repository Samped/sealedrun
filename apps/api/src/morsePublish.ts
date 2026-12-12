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
    const res = await fetch(url, { method: "GET", signal: AbortSignal.timeout(12_000) });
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

  const needsWalrusReceipt = !isWalrusBlobUrl(morseUrl);
  if (needsWalrusReceipt) {
    try {
      const attestation = JSON.parse(run.attestationJson);
      const morse = await publishRunReceipt(attestation, {
        status_line: "attested_ok (arc_settled)",
        arc_tx_hash: run.settleTxHash ?? run.arcTxHash ?? null,
      });
      if (morse.ok && morse.view_url) {
        await prisma.run.update({
          where: { id: run.id },
          data: { morseEntry: morse.entry_name, morseUrl: morse.view_url },
        });
        receipt = isApiFallbackReceiptUrl(morseUrl) ? "upgraded" : "published";
        morseEntry = morse.entry_name;
        morseUrl = morse.view_url;
      } else {
        lastError = morse.ok ? "missing view_url" : "reason" in morse ? morse.reason : morse.error;
        // Immediate usable receipt while Walrus testnet is mid-epoch / rate-limited.
        if (!morseEntry || isApiFallbackReceiptUrl(morseUrl)) {
          const entry = `run-${run.id}`;
          const fallbackUrl = `${publicApiBase()}/v1/receipts/${run.id}`;
          await prisma.run.update({
            where: { id: run.id },
            data: { morseEntry: entry, morseUrl: fallbackUrl },
          });
          receipt = "published";
          morseEntry = entry;
          morseUrl = fallbackUrl;
        } else {
          receipt = "failed";
        }
      }
    } catch (e) {
      lastError = e instanceof Error ? e.message : "Receipt publish failed";
      if (!morseEntry) {
        const entry = `run-${run.id}`;
        const fallbackUrl = `${publicApiBase()}/v1/receipts/${run.id}`;
        await prisma.run.update({
          where: { id: run.id },
          data: { morseEntry: entry, morseUrl: fallbackUrl },
        });
        receipt = "published";
        morseEntry = entry;
        morseUrl = fallbackUrl;
      } else {
        receipt = "failed";
      }
    }
  } else {
    receipt = "already";
  }

  const needsWalrusReport =
    !isWalrusBlobUrl(reportUrl) && Boolean(run.summary?.startsWith("sealedrun-report:v1:"));
  if (needsWalrusReport && run.summary) {
    try {
      const pub = await publishEncryptedReport({ run_id: run.id, ciphertext: run.summary });
      if (pub.ok && pub.view_url) {
        await prisma.run.update({
          where: { id: run.id },
          data: { reportMorseEntry: pub.entry_name, reportMorseUrl: pub.view_url },
        });
        report = isApiFallbackReceiptUrl(reportUrl) ? "upgraded" : "published";
        reportEntry = pub.entry_name;
        reportUrl = pub.view_url;
      } else {
        report = "failed";
        lastError =
          lastError || (pub.ok ? "missing view_url" : "reason" in pub ? pub.reason : pub.error);
        if (!reportEntry) {
          const entry = `report-${run.id}`;
          const fallbackUrl = `${publicApiBase()}/v1/receipts/${run.id}/report`;
          await prisma.run.update({
            where: { id: run.id },
            data: { reportMorseEntry: entry, reportMorseUrl: fallbackUrl },
          });
          report = "published";
          reportEntry = entry;
          reportUrl = fallbackUrl;
        }
      }
    } catch (e) {
      report = "failed";
      lastError = lastError || (e instanceof Error ? e.message : "Report publish failed");
      if (!reportEntry && run.summary?.startsWith("sealedrun-report:v1:")) {
        const entry = `report-${run.id}`;
        const fallbackUrl = `${publicApiBase()}/v1/receipts/${run.id}/report`;
        await prisma.run.update({
          where: { id: run.id },
          data: { reportMorseEntry: entry, reportMorseUrl: fallbackUrl },
        });
        report = "published";
        reportEntry = entry;
        reportUrl = fallbackUrl;
      }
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
export async function publishPendingRuns(limit = 8): Promise<EnsurePublishResult[]> {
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
      take: Math.min(5, limit),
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
