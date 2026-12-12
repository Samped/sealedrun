import { confirmFund, refundRun, settleRun } from "@sealedrun/arc";
import { publishRunReceipt } from "@sealedrun/morse";
import { circleAutonomousFundRun } from "./agentWallet.js";
import type { AttestationBundle } from "@sealedrun/attest";
import { prisma } from "./db.js";
import { AGENT_TEMPLATES } from "./templates.js";
import { executeRun, type AgentPolicy } from "./worker/execute.js";

export async function startRunAfterFund(runId: string) {
  const run = await prisma.run.findUnique({
    where: { id: runId },
    include: { agent: { include: { secrets: true } } },
  });
  if (!run || run.paymentStatus !== "funded") return;
  if (run.status !== "pending_payment" && run.status !== "funded") return;

  const template = AGENT_TEMPLATES[run.agent.template];
  if (!template) {
    await prisma.run.update({
      where: { id: run.id },
      data: { status: "failed", summary: "Template missing", completedAt: new Date() },
    });
    return;
  }

  await prisma.run.update({ where: { id: run.id }, data: { status: "running" } });

  let policy: AgentPolicy | undefined;
  if (run.agent.policyJson) {
    try {
      policy = JSON.parse(run.agent.policyJson) as AgentPolicy;
    } catch {
      policy = undefined;
    }
  }

  try {
    const out = await executeRun({
      run_id: run.id,
      compose_hash: run.agent.composeHash,
      task: run.task,
      template,
      policy,
      secrets: run.agent.secrets.map((s) => ({ name: s.name, ciphertext: s.ciphertext })),
      arc_tx_hash: run.escrowTxHash,
    });
    await prisma.run.update({
      where: { id: run.id },
      data: {
        status: "attested_ok",
        summary: out.summary,
        actionLogJson: JSON.stringify(out.action_log),
        attestationJson: JSON.stringify(out.attestation),
        quoteHex: out.attestation.quote_hex ?? null,
        reportData: out.attestation.report_data,
        teeType: out.attestation.tee_type,
        morseUrl: out.morse_url,
        morseEntry: out.morse_entry,
        nonce: out.attestation.nonce,
        completedAt: new Date(),
      },
    });
    await settleAndUpdateMorse(run.id, out.attestation, out.action_log.length);
  } catch (e) {
    await prisma.run.update({
      where: { id: run.id },
      data: {
        status: "failed",
        summary: e instanceof Error ? e.message : "Run failed",
        completedAt: new Date(),
      },
    });
    const refund = await refundRun(run.id);
    if (refund.ok) {
      await prisma.run.update({
        where: { id: run.id },
        data: {
          paymentStatus: "refunded",
          settleTxHash: refund.tx_hash,
          arcTxHash: refund.tx_hash,
        },
      });
    }
  }
}

async function settleAndUpdateMorse(
  runId: string,
  attestation: AttestationBundle,
  toolCount: number,
) {
  const settle = await settleRun(runId);
  if (!settle.ok) {
    console.warn("[sealedrun] settle failed", settle.error);
    return;
  }
  await prisma.run.update({
    where: { id: runId },
    data: {
      paymentStatus: "settled",
      settleTxHash: settle.tx_hash,
      arcTxHash: settle.tx_hash,
    },
  });

  // Auto-publish the Morse receipt right after Arc settlement, capped so the serverless
  // invocation stays inside its budget. If the cap hits, the run page publishes it instead
  // (POST /v1/runs/:id/publish-morse), so a slow Walrus upload never loses the receipt.
  // Best-effort only — full retries happen on POST /v1/runs/:id/publish-morse from the run page.
  const morse = await withTimeout(
    publishRunReceipt(attestation, {
      status_line: `attested_ok (${toolCount} tools, arc_settled)`,
      arc_tx_hash: settle.tx_hash,
    }),
    45_000,
  );
  if (morse && morse.ok) {
    await prisma.run.update({
      where: { id: runId },
      data: { morseUrl: morse.view_url ?? undefined, morseEntry: morse.entry_name },
    });
  } else {
    console.warn("[sealedrun] auto morse receipt deferred to run page", morse && "error" in morse ? morse.error : "timeout");
  }
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([p, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function autonomousFundRun(runId: string, userId: string) {
  const run = await prisma.run.findUnique({ where: { id: runId }, include: { agent: true } });
  if (!run) return { ok: false as const, error: "Run not found" };
  if (run.paymentStatus !== "unpaid") {
    return { ok: false as const, error: `Already ${run.paymentStatus}` };
  }
  const agentId = run.agent?.onChainAgentId;
  if (!agentId) return { ok: false as const, error: "Agent missing on-chain id" };

  const res = await circleAutonomousFundRun({
    userId,
    runId: run.id,
    onChainAgentId: agentId,
    amountUsdcMicro: run.priceUsdc,
  });
  if (!res.ok) return res;

  await prisma.run.update({
    where: { id: run.id },
    data: {
      paymentStatus: "funded",
      status: "funded",
      escrowTxHash: res.tx_hash,
    },
  });
  await startRunAfterFund(run.id);
  return res;
}

export async function markFunded(runId: string, txHash: string | undefined, priceUsdc: number) {
  const confirmed = await confirmFund({
    run_id: runId,
    expected_amount_usdc_micro: priceUsdc,
    tx_hash: txHash,
  });
  if (!confirmed.ok) return confirmed;

  await prisma.run.update({
    where: { id: runId },
    data: {
      paymentStatus: "funded",
      status: "funded",
      escrowTxHash: confirmed.tx_hash,
    },
  });
  await startRunAfterFund(runId);
  return confirmed;
}
