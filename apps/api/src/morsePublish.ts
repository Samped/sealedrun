import { publishEncryptedReport, publishRunReceipt } from "@sealedrun/morse";
import { prisma } from "./db.js";

export type EnsurePublishResult = {
  run_id: string;
  receipt: "published" | "already" | "skipped" | "failed";
  report: "published" | "already" | "skipped" | "failed";
  morse_entry?: string | null;
  morse_url?: string | null;
  report_morse_entry?: string | null;
  report_morse_url?: string | null;
  error?: string;
};

/**
 * Idempotently publish attestation receipt + TEE-encrypted report ciphertext to Morse/Walrus.
 * Safe to call repeatedly from settlement, the run page, or the cron sweeper.
 */
export async function ensureRunReceiptsPublished(runId: string): Promise<EnsurePublishResult> {
  const run = await prisma.run.findUnique({ where: { id: runId } });
  if (!run || run.status !== "attested_ok" || !run.attestationJson) {
    return { run_id: runId, receipt: "skipped", report: "skipped", error: "Run not attested" };
  }

  let receipt: EnsurePublishResult["receipt"] = run.morseEntry ? "already" : "skipped";
  let report: EnsurePublishResult["report"] = run.reportMorseEntry ? "already" : "skipped";
  let morseEntry = run.morseEntry;
  let morseUrl = run.morseUrl;
  let reportEntry = run.reportMorseEntry;
  let reportUrl = run.reportMorseUrl;
  let lastError: string | undefined;

  if (!run.morseEntry) {
    try {
      const attestation = JSON.parse(run.attestationJson);
      const morse = await publishRunReceipt(attestation, {
        status_line: "attested_ok (arc_settled)",
        arc_tx_hash: run.settleTxHash ?? run.arcTxHash ?? null,
      });
      if (morse.ok) {
        await prisma.run.update({
          where: { id: run.id },
          data: { morseEntry: morse.entry_name, morseUrl: morse.view_url ?? null },
        });
        receipt = "published";
        morseEntry = morse.entry_name;
        morseUrl = morse.view_url ?? null;
      } else {
        receipt = "failed";
        lastError = "reason" in morse ? morse.reason : morse.error;
      }
    } catch (e) {
      receipt = "failed";
      lastError = e instanceof Error ? e.message : "Receipt publish failed";
    }
  }

  // TEE already returns sealedrun-report:v1 ciphertext — publish it without browser involvement.
  if (!run.reportMorseEntry && run.summary?.startsWith("sealedrun-report:v1:")) {
    try {
      const pub = await publishEncryptedReport({ run_id: run.id, ciphertext: run.summary });
      if (pub.ok) {
        await prisma.run.update({
          where: { id: run.id },
          data: { reportMorseEntry: pub.entry_name, reportMorseUrl: pub.view_url ?? null },
        });
        report = "published";
        reportEntry = pub.entry_name;
        reportUrl = pub.view_url ?? null;
      } else {
        report = "failed";
        lastError = lastError || ("reason" in pub ? pub.reason : pub.error);
      }
    } catch (e) {
      report = "failed";
      lastError = lastError || (e instanceof Error ? e.message : "Report publish failed");
    }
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

/** Sweep recent attested runs missing Morse artifacts (cron / recovery). */
export async function publishPendingRuns(limit = 5): Promise<EnsurePublishResult[]> {
  const pending = await prisma.run.findMany({
    where: {
      status: "attested_ok",
      OR: [
        { morseEntry: null },
        {
          AND: [
            { reportMorseEntry: null },
            { summary: { startsWith: "sealedrun-report:v1:" } },
          ],
        },
      ],
    },
    orderBy: { completedAt: "desc" },
    take: limit,
    select: { id: true },
  });
  const out: EnsurePublishResult[] = [];
  for (const row of pending) {
    out.push(await ensureRunReceiptsPublished(row.id));
  }
  return out;
}
