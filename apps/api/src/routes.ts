import { Router } from "express";
import type { Request } from "express";
import { z } from "zod";
import { paymentConfigPublic, readUsdcBalance, runIdToBytes32 } from "@sealedrun/arc";
import { publishEncryptedReport } from "@sealedrun/morse";
import {
  buildRunReceiptPayload,
  ensureRunReceiptsPublished,
  publishPendingRuns,
} from "./morsePublish.js";
import { prisma } from "./db.js";
import {
  requireAuth,
  revokeSession,
  createSessionForEmail,
} from "./auth.js";
import {
  authConfigPublic,
  createCircleContractExecutionChallenge,
  createCircleWalletChallenge,
  fetchCircleUserWallets,
  getCircleAppId,
  isCircleUserAuthConfigured,
  requestCircleEmailToken,
} from "./circleAuth.js";
import { AGENT_TEMPLATES } from "./templates.js";
import { sealSecret } from "./crypto.js";
import { autonomousFundRun, markFunded } from "./payments.js";
import { ensureUserAgentWallet } from "./agentWallet.js";
import {
  VALID_ROOM_MODES,
  addRoomEntry,
  autonomousFundRoom,
  createRoom,
  evaluateRoom,
  fundRoom,
  inviteToChatRoom,
  revokeChatMember,
} from "./rooms.js";
import { lookupOnChainNft } from "./nft.js";
import { morseConfigured, type RoomMode } from "@sealedrun/morse";

export const router = Router();

function paramId(req: Request): string {
  const raw = req.params.id;
  return Array.isArray(raw) ? raw[0] : raw;
}

function serializeAgent(agent: {
  id: string;
  template: string;
  composeHash: string;
  name: string;
  visibility: string;
  publisherAddress: string | null;
  priceUsdc: number;
  onChainAgentId: number | null;
  createdAt: Date;
  userId?: string;
}) {
  const tpl = AGENT_TEMPLATES[agent.template];
  return {
    id: agent.id,
    template: agent.template,
    compose_hash: agent.composeHash,
    name: agent.name,
    visibility: agent.visibility,
    publisher_address: agent.publisherAddress,
    price_usdc: agent.priceUsdc,
    price_usdc_display: (agent.priceUsdc / 1_000_000).toFixed(2),
    on_chain_agent_id: agent.onChainAgentId,
    created_at: agent.createdAt,
    category: tpl?.category ?? "Confidential Compute",
    tagline: tpl?.tagline ?? tpl?.description ?? "",
    description: tpl?.description ?? "",
    benchmark: tpl?.benchmark ?? "",
    capabilities: tpl?.capabilities ?? [],
    required_secrets: tpl?.requiredSecrets ?? [],
    allowed_hosts: tpl?.allowedHosts ?? [],
    sla_summary: tpl?.slaSummary ?? "",
    input_schema_hint: tpl?.inputSchemaHint ?? "",
  };
}

function serializeRun(run: {
  id: string;
  status: string;
  paymentStatus: string;
  priceUsdc: number;
  task: string;
  summary: string | null;
  morseUrl: string | null;
  morseEntry: string | null;
  reportMorseUrl?: string | null;
  reportMorseEntry?: string | null;
  arcTxHash: string | null;
  escrowTxHash: string | null;
  settleTxHash: string | null;
  attestationJson: string | null;
  actionLogJson: string | null;
  createdAt: Date;
  completedAt: Date | null;
  agent: { composeHash: string; name: string; template: string; onChainAgentId: number | null };
}) {
  return {
    id: run.id,
    status: run.status,
    payment_status: run.paymentStatus,
    price_usdc: run.priceUsdc,
    price_usdc_display: (run.priceUsdc / 1_000_000).toFixed(2),
    task: run.task,
    summary: run.summary,
    compose_hash: run.agent.composeHash,
    agent_name: run.agent.name,
    agent_template: run.agent.template,
    on_chain_agent_id: run.agent.onChainAgentId,
    on_chain_run_id: runIdToBytes32(run.id),
    morse_url: run.morseUrl,
    morse_entry: run.morseEntry,
    report_morse_url: run.reportMorseUrl ?? null,
    report_morse_entry: run.reportMorseEntry ?? null,
    arc_tx_hash: run.arcTxHash,
    escrow_tx_hash: run.escrowTxHash,
    settle_tx_hash: run.settleTxHash,
    attestation: run.attestationJson ? JSON.parse(run.attestationJson) : null,
    action_log: run.actionLogJson ? JSON.parse(run.actionLogJson) : null,
    created_at: run.createdAt,
    completed_at: run.completedAt,
  };
}

router.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "sealedrun-api",
    tee_mode: process.env.TEE_MODE || "phala",
    payments: paymentConfigPublic(),
  });
});

router.get("/v1/payments/config", (_req, res) => {
  res.json(paymentConfigPublic());
});

router.get("/v1/auth/config", (_req, res) => {
  res.json(authConfigPublic());
});

/** Circle Email OTP — request tokens for Web SDK verifyOtp(). */
router.post("/v1/auth/circle/email-token", async (req, res) => {
  try {
    if (!isCircleUserAuthConfigured()) {
      res.status(400).json({ error: "Circle user auth is not configured" });
      return;
    }
    const body = z
      .object({
        email: z.string().email(),
        deviceId: z.string().min(8),
      })
      .parse(req.body);
    const tokens = await requestCircleEmailToken(body);
    res.json(tokens);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Bad request" });
  }
});

/** Circle Email OTP — finish after Web SDK returns userToken. */
router.post("/v1/auth/circle/complete", async (req, res) => {
  try {
    if (!isCircleUserAuthConfigured()) {
      res.status(400).json({ error: "Circle user auth is not configured" });
      return;
    }
    const body = z
      .object({
        email: z.string().email(),
        userToken: z.string().min(8),
        encryptionKey: z.string().optional(),
      })
      .parse(req.body);
    // Web SDK already verified the OTP; mint a SealedRun session and bind the user's Circle Wallet.
    const out = await createSessionForEmail(body.email);
    await prisma.session.update({
      where: { token: out.token },
      data: {
        circleUserToken: body.userToken,
        circleEncryptionKey: body.encryptionKey ?? null,
      },
    });

    let walletAddress: string | null = out.user.walletAddress ?? null;
    let circleWalletId: string | null = out.user.circleWalletId ?? null;
    try {
      const wallets = await fetchCircleUserWallets(body.userToken);
      const preferred =
        wallets.find((w) => w.blockchain === (process.env.ARC_CHAIN || "ARC-TESTNET")) ??
        wallets.find((w) => w.address?.startsWith("0x")) ??
        wallets[0];
      if (preferred?.address) {
        walletAddress = preferred.address;
        circleWalletId = preferred.id;
        await prisma.user.update({
          where: { id: out.user.id },
          data: { walletAddress, circleWalletId },
        });
      }
    } catch {
      // Wallet may not be initialized yet; user can initialize from dashboard.
    }

    res.json({
      ok: true,
      token: out.token,
      email: out.user.email,
      wallet_address: walletAddress,
      wallet_id: circleWalletId,
      redirect: "/app",
      mode: "circle",
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Bad request" });
  }
});

/** Return the authenticated user's autonomous Arc Agent Wallet + live Arc USDC balance. */
router.get("/v1/wallet/me", requireAuth, async (req, res) => {
  const authed = req as Request & { user: { id: string; email: string }; sessionToken?: string };
  const user = await prisma.user.findUnique({ where: { id: authed.user.id } });
  const agentWallet = await ensureUserAgentWallet(authed.user.id);
  const bal = await readUsdcBalance(agentWallet.address);
  res.json({
    email: user?.email ?? authed.user.email,
    wallet_address: agentWallet.address,
    wallet_id: agentWallet.walletId,
    usdc_balance_micro: bal.toString(),
    usdc_balance_display: (Number(bal) / 1_000_000).toFixed(2),
    circle_connected: true,
    has_circle_session: true,
    app_id: getCircleAppId() || null,
    blockchain: process.env.ARC_CHAIN || "ARC-TESTNET",
  });
});

/** Initialize an Arc Testnet Circle Wallet for the signed-in email if none exists yet. */
router.post("/v1/wallet/circle/init", requireAuth, async (req, res) => {
  try {
    const authed = req as Request & { sessionToken?: string };
    const session = authed.sessionToken
      ? await prisma.session.findUnique({ where: { token: authed.sessionToken } })
      : null;
    if (!session?.circleUserToken || !session.circleEncryptionKey) {
      res.status(400).json({ error: "Sign in with Circle email OTP first to initialize your Circle wallet." });
      return;
    }
    const ch = await createCircleWalletChallenge(session.circleUserToken);
    if (!ch) {
      res.status(400).json({ error: "Could not create Circle wallet challenge" });
      return;
    }
    res.json({
      challengeId: ch.challengeId,
      userToken: session.circleUserToken,
      encryptionKey: session.circleEncryptionKey,
      appId: getCircleAppId(),
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Circle wallet init failed" });
  }
});

/** Create a Circle User-Controlled Wallet contract execution challenge (approve / fundRun / fundRoom). */
router.post("/v1/wallet/circle/contract-exec", requireAuth, async (req, res) => {
  try {
    const authed = req as Request & { user: { id: string; circleWalletId: string | null }; sessionToken?: string };
    const session = authed.sessionToken
      ? await prisma.session.findUnique({ where: { token: authed.sessionToken } })
      : null;
    if (!session?.circleUserToken || !session.circleEncryptionKey) {
      res.status(400).json({ error: "Sign in with Circle email OTP first." });
      return;
    }
    let walletId = authed.user.circleWalletId;
    if (!walletId) {
      const wallets = await fetchCircleUserWallets(session.circleUserToken);
      const preferred = wallets.find((w) => w.blockchain?.includes("ARC")) ?? wallets[0];
      if (preferred) {
        walletId = preferred.id;
        await prisma.user.update({
          where: { id: authed.user.id },
          data: { circleWalletId: preferred.id, walletAddress: preferred.address },
        });
      }
    }
    if (!walletId) {
      res.status(400).json({ error: "No Circle wallet found. Activate your Circle wallet on the Overview page first." });
      return;
    }
    const body = z
      .object({
        contract_address: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
        abi_function_signature: z.string().min(3),
        abi_parameters: z.array(z.union([z.string(), z.number()])),
      })
      .parse(req.body ?? {});

    const ch = await createCircleContractExecutionChallenge({
      userToken: session.circleUserToken,
      walletId,
      contractAddress: body.contract_address,
      abiFunctionSignature: body.abi_function_signature,
      abiParameters: body.abi_parameters,
    });
    res.json({
      challenge_id: ch.challengeId,
      user_token: session.circleUserToken,
      encryption_key: session.circleEncryptionKey,
      app_id: getCircleAppId(),
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Circle contract execution failed" });
  }
});

router.post("/v1/auth/logout", requireAuth, async (req, res) => {
  const token = (req as Request & { sessionToken?: string }).sessionToken;
  await revokeSession(token);
  res.json({ ok: true });
});

router.get("/v1/templates", (_req, res) => {
  res.json({
    data: Object.values(AGENT_TEMPLATES).map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      compose_hash: t.composeHash,
      default_price_usdc: t.defaultPriceUsdc,
      default_price_usdc_display: (t.defaultPriceUsdc / 1_000_000).toFixed(2),
      default_on_chain_agent_id: t.defaultOnChainAgentId,
    })),
  });
});

/** Public catalog of agents marked visibility=catalog. */
router.get("/v1/catalog/agents", async (_req, res) => {
  const agents = await prisma.agentProfile.findMany({
    where: { visibility: "catalog" },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  res.json({ data: agents.map(serializeAgent) });
});

router.post("/v1/agents", requireAuth, async (req, res) => {
  const user = (req as typeof req & { user: { id: string } }).user;
  try {
    const body = z
      .object({
        template: z.string(),
        name: z.string().min(1).max(80).optional(),
        visibility: z.enum(["private", "catalog"]).optional(),
        publisher_address: z
          .string()
          .regex(/^0x[a-fA-F0-9]{40}$/)
          .optional(),
        price_usdc: z.number().int().positive().max(100_000_000).optional(),
      })
      .parse(req.body);
    const template = AGENT_TEMPLATES[body.template];
    if (!template) {
      res.status(400).json({ error: "Unknown template" });
      return;
    }
    const agent = await prisma.agentProfile.create({
      data: {
        userId: user.id,
        template: template.id,
        composeHash: template.composeHash,
        name: body.name || template.name,
        visibility: body.visibility || "private",
        publisherAddress: body.publisher_address || null,
        priceUsdc: body.price_usdc ?? template.defaultPriceUsdc,
        onChainAgentId: template.defaultOnChainAgentId,
      },
    });
    res.status(201).json(serializeAgent(agent));
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Bad request" });
  }
});

router.get("/v1/agents", requireAuth, async (req, res) => {
  const user = (req as typeof req & { user: { id: string } }).user;
  const agents = await prisma.agentProfile.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
  });
  res.json({ data: agents.map(serializeAgent) });
});

router.post("/v1/agents/:id/secrets", requireAuth, async (req, res) => {
  const user = (req as typeof req & { user: { id: string } }).user;
  try {
    const body = z
      .object({
        name: z.string().min(1).max(64),
        value: z.string().min(1).max(8000),
      })
      .parse(req.body);
    const agent = await prisma.agentProfile.findFirst({
      where: { id: paramId(req), userId: user.id },
    });
    if (!agent) {
      res.status(404).json({ error: "Agent not found" });
      return;
    }
    const ciphertext = sealSecret(body.value, agent.composeHash);
    const secret = await prisma.sealedSecret.upsert({
      where: {
        agentId_name: { agentId: agent.id, name: body.name },
      },
      create: {
        agentId: agent.id,
        name: body.name,
        ciphertext,
        composeHashAtSeal: agent.composeHash,
      },
      update: {
        ciphertext,
        composeHashAtSeal: agent.composeHash,
        sealedAt: new Date(),
      },
    });
    res.status(201).json({
      id: secret.id,
      name: secret.name,
      compose_hash_at_seal: secret.composeHashAtSeal,
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Bad request" });
  }
});

router.post("/v1/runs", requireAuth, async (req, res) => {
  const user = (req as typeof req & { user: { id: string } }).user;
  try {
    const body = z
      .object({
        agent_id: z.string(),
        // Sealed envelopes carry base64 attachments; Vercel caps request bodies at ~4.5 MB.
        task: z.string().min(1).max(4_000_000),
      })
      .parse(req.body);

    let agent = await prisma.agentProfile.findFirst({
      where: { id: body.agent_id, userId: user.id },
    });
    // Allow running catalog agents you don't own (clone price/compose; secrets still owner's)
    if (!agent) {
      const catalog = await prisma.agentProfile.findFirst({
        where: { id: body.agent_id, visibility: "catalog" },
      });
      if (!catalog) {
        res.status(404).json({ error: "Agent not found" });
        return;
      }
      // Create a private runner copy for the user so secrets can be sealed
      agent = await prisma.agentProfile.create({
        data: {
          userId: user.id,
          template: catalog.template,
          composeHash: catalog.composeHash,
          name: `${catalog.name} (run)`,
          visibility: "private",
          publisherAddress: catalog.publisherAddress,
          priceUsdc: catalog.priceUsdc,
          onChainAgentId: catalog.onChainAgentId,
        },
      });
    }

    const template = AGENT_TEMPLATES[agent.template];
    if (!template) {
      res.status(400).json({ error: "Template missing" });
      return;
    }

    const run = await prisma.run.create({
      data: {
        agentId: agent.id,
        task: body.task,
        status: "pending_payment",
        paymentStatus: "unpaid",
        priceUsdc: agent.priceUsdc,
      },
      include: { agent: true },
    });

    // Automatically fund the run from the user's Circle Agent Wallet in the same call
    const funded = await autonomousFundRun(run.id, user.id);
    if (!funded.ok) {
      await prisma.run.delete({ where: { id: run.id } }).catch(() => null);
      res.status(400).json({ error: funded.error });
      return;
    }

    const updated = await prisma.run.findUnique({
      where: { id: run.id },
      include: { agent: true },
    });
    const finalRun = updated ?? run;

    res.status(201).json({
      ...serializeRun({
        ...finalRun,
        agent: {
          composeHash: finalRun.agent.composeHash,
          name: finalRun.agent.name,
          template: finalRun.agent.template,
          onChainAgentId: finalRun.agent.onChainAgentId,
        },
        attestationJson: null,
        actionLogJson: null,
      }),
      payment: paymentConfigPublic(),
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Bad request" });
  }
});

/** Confirm on-chain (or mock) fund, then start execution. */
router.post("/v1/runs/:id/fund-autonomous", requireAuth, async (req, res) => {
  try {
    const authed = req as Request & { user: { id: string } };
    const result = await autonomousFundRun(paramId(req), authed.user.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      payment_status: "funded",
      escrow_tx_hash: result.tx_hash,
      mode: result.mode,
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Autonomous run funding failed" });
  }
});

router.post("/v1/runs/:id/fund", requireAuth, async (req, res) => {
  const user = (req as typeof req & { user: { id: string } }).user;
  try {
    const body = z
      .object({
        tx_hash: z.string().optional(),
      })
      .parse(req.body ?? {});
    const run = await prisma.run.findFirst({
      where: { id: paramId(req), agent: { userId: user.id } },
    });
    if (!run) {
      res.status(404).json({ error: "Run not found" });
      return;
    }
    if (run.paymentStatus !== "unpaid") {
      res.status(400).json({ error: `Already ${run.paymentStatus}` });
      return;
    }
    const result = await markFunded(run.id, body.tx_hash, run.priceUsdc);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      payment_status: "funded",
      escrow_tx_hash: result.tx_hash,
      mode: result.mode,
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Bad request" });
  }
});

router.get("/v1/runs/:id", requireAuth, async (req, res) => {
  const user = (req as typeof req & { user: { id: string } }).user;
  const run = await prisma.run.findFirst({
    where: { id: paramId(req), agent: { userId: user.id } },
    include: { agent: true },
  });
  if (!run) {
    res.status(404).json({ error: "Run not found" });
    return;
  }
  res.json(serializeRun(run));
});

/**
 * Publish Morse receipt (+ TEE ciphertext report when present) for a completed run.
 * Idempotent — safe for automatic retries from the run page / cron.
 */
router.post("/v1/runs/:id/publish-morse", requireAuth, async (req, res) => {
  const user = (req as typeof req & { user: { id: string } }).user;
  try {
    const run = await prisma.run.findFirst({
      where: { id: paramId(req), agent: { userId: user.id } },
    });
    if (!run) {
      res.status(404).json({ error: "Run not found" });
      return;
    }
    if (run.status !== "attested_ok" || !run.attestationJson) {
      res.status(409).json({ error: "Run is not attested yet" });
      return;
    }
    const result = await ensureRunReceiptsPublished(run.id);
    if (result.receipt === "failed" && !result.morse_entry) {
      res.status(502).json({ ok: false, error: result.error || "Morse publish failed" });
      return;
    }
    res.json({
      ok: true,
      already_published: result.receipt === "already",
      morse_entry: result.morse_entry,
      morse_url: result.morse_url,
      report_morse_entry: result.report_morse_entry,
      report_morse_url: result.report_morse_url,
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "Morse publish failed" });
  }
});

/**
 * Public privacy-preserving run receipt (same JSON shape as Walrus/Morse blob).
 * Used while Walrus testnet is unavailable; upgraded to a Walrus blob URL when publish succeeds.
 */
router.get("/v1/receipts/:id", async (req, res) => {
  try {
    const run = await prisma.run.findUnique({ where: { id: paramId(req) } });
    if (!run || run.status !== "attested_ok" || !run.attestationJson) {
      res.status(404).json({ error: "Receipt not found" });
      return;
    }
    res.setHeader("cache-control", "public, max-age=60");
    res.json(
      buildRunReceiptPayload({
        id: run.id,
        attestationJson: run.attestationJson,
        settleTxHash: run.settleTxHash,
        arcTxHash: run.arcTxHash,
      }),
    );
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : "Receipt failed" });
  }
});

/** Public TEE ciphertext report envelope (no decryption key — ciphertext only). */
router.get("/v1/receipts/:id/report", async (req, res) => {
  try {
    const run = await prisma.run.findUnique({ where: { id: paramId(req) } });
    if (!run || run.status !== "attested_ok" || !run.summary?.startsWith("sealedrun-report:v1:")) {
      res.status(404).json({ error: "Encrypted report not found" });
      return;
    }
    res.setHeader("cache-control", "public, max-age=60");
    res.json({
      schema: "sealedrun-report-enc:v1",
      kind: "encrypted_report",
      run_id: run.id,
      cipher: "AES-256-GCM",
      ciphertext: run.summary,
      published_at: run.completedAt?.toISOString() ?? new Date().toISOString(),
    });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : "Report failed" });
  }
});

/** Vercel Cron + recovery sweeper: auto-publish any pending Morse receipts/reports. */
router.get("/v1/internal/publish-pending", async (req, res) => {
  const cronHeader = req.header("x-vercel-cron");
  const auth = req.header("authorization") || "";
  const secret = process.env.CRON_SECRET?.trim();
  const authorized =
    Boolean(cronHeader) ||
    (secret ? auth === `Bearer ${secret}` : process.env.NODE_ENV !== "production");
  if (!authorized) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  try {
    const results = await publishPendingRuns(5);
    res.json({ ok: true, processed: results.length, results });
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "Sweep failed" });
  }
});

/**
 * Publish the user's ENCRYPTED agent report to Walrus through Morse.
 * The browser encrypts the report (AES-256-GCM, user-held key) and sends only the
 * sealedrun-report:v1 envelope. The server never sees the report key.
 */
router.post("/v1/runs/:id/publish-report", requireAuth, async (req, res) => {
  const user = (req as typeof req & { user: { id: string } }).user;
  try {
    const body = z.object({ ciphertext: z.string().min(40).max(2_000_000) }).safeParse(req.body);
    if (!body.success || !body.data.ciphertext.startsWith("sealedrun-report:v1:")) {
      res.status(400).json({ error: "ciphertext must be a sealedrun-report:v1 envelope" });
      return;
    }
    const run = await prisma.run.findFirst({
      where: { id: paramId(req), agent: { userId: user.id } },
    });
    if (!run) {
      res.status(404).json({ error: "Run not found" });
      return;
    }
    if (run.reportMorseEntry) {
      res.json({ ok: true, already_published: true, report_morse_entry: run.reportMorseEntry, report_morse_url: run.reportMorseUrl });
      return;
    }
    if (run.status !== "attested_ok") {
      res.status(409).json({ error: "Run is not attested yet" });
      return;
    }
    const pub = await publishEncryptedReport({ run_id: run.id, ciphertext: body.data.ciphertext });
    if (!pub.ok) {
      res.status(502).json({ ok: false, error: "reason" in pub ? pub.reason : pub.error });
      return;
    }
    await prisma.run.update({
      where: { id: run.id },
      data: { reportMorseEntry: pub.entry_name, reportMorseUrl: pub.view_url ?? null },
    });
    res.json({ ok: true, report_morse_entry: pub.entry_name, report_morse_url: pub.view_url ?? null });
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "Report publish failed" });
  }
});

router.get("/v1/runs/:id/attestation", requireAuth, async (req, res) => {
  const user = (req as typeof req & { user: { id: string } }).user;
  const run = await prisma.run.findFirst({
    where: { id: paramId(req), agent: { userId: user.id } },
  });
  if (!run?.attestationJson) {
    res.status(404).json({ error: "Attestation not ready" });
    return;
  }
  res.json(JSON.parse(run.attestationJson));
});

router.get("/v1/runs", requireAuth, async (req, res) => {
  const user = (req as typeof req & { user: { id: string } }).user;
  const runs = await prisma.run.findMany({
    where: { agent: { userId: user.id } },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { agent: true },
  });
  res.json({ data: runs.map(serializeRun) });
});

/** Public network-wide App Analysis stats (no PII, aggregate counts only). */
router.get("/v1/stats", async (_req, res) => {
  try {
    const [
      totalAgents,
      totalRuns,
      attestedRuns,
      totalRooms,
      settledRunsAgg,
      settledRoomsAgg,
      morseRuns,
      morseRooms,
    ] = await Promise.all([
      prisma.agentProfile.count(),
      prisma.run.count(),
      prisma.run.count({ where: { status: "attested_ok" } }),
      prisma.room.count(),
      prisma.run.aggregate({
        where: { paymentStatus: "settled" },
        _sum: { priceUsdc: true },
      }),
      prisma.room.aggregate({
        where: { paymentStatus: "settled" },
        _sum: { priceUsdc: true },
      }),
      prisma.run.count({ where: { morseEntry: { not: null } } }),
      prisma.room.count({ where: { morseEntry: { not: null } } }),
    ]);

    const settledMicro =
      (settledRunsAgg._sum.priceUsdc ?? 0) + (settledRoomsAgg._sum.priceUsdc ?? 0);

    res.json({
      total_agents: totalAgents,
      template_count: Object.keys(AGENT_TEMPLATES).length,
      total_runs: totalRuns,
      attested_runs: attestedRuns,
      total_rooms: totalRooms,
      total_sealed_work: totalRuns + totalRooms,
      settled_usdc_micro: settledMicro,
      settled_usdc_display: (settledMicro / 1_000_000).toFixed(2),
      morse_receipts: morseRuns + morseRooms,
    });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : "Failed to load stats" });
  }
});

/** TEE status + worker public key for client/SDK E2E sealing. */
let cachedWorkerPubkey: { data: unknown; expiresAt: number } | null = null;

router.get("/v1/tee/status", async (_req, res) => {
  const teeMode = process.env.TEE_MODE || "phala";
  const workerUrl = process.env.PHALA_WORKER_URL?.trim();
  let workerOnline = false;
  let pubkeyFingerprint: string | null = null;
  if (workerUrl) {
    try {
      const r = await fetch(`${workerUrl.replace(/\/$/, "")}/health`, {
        signal: AbortSignal.timeout(12_000),
      });
      if (r.ok) {
        const j = (await r.json()) as { ok?: boolean; pubkey_fingerprint?: string };
        workerOnline = Boolean(j.ok);
        pubkeyFingerprint = j.pubkey_fingerprint ?? null;
      }
    } catch {
      workerOnline = false;
    }
  }
  res.json({
    tee_mode: teeMode,
    worker_configured: Boolean(workerUrl),
    worker_online: workerOnline,
    pubkey_fingerprint: pubkeyFingerprint,
    morse_configured: morseConfigured(),
    arc: paymentConfigPublic(),
  });
});

router.get("/v1/tee/pubkey", async (_req, res) => {
  const workerUrl = process.env.PHALA_WORKER_URL?.trim();
  if (!workerUrl) {
    res.status(404).json({ error: "PHALA_WORKER_URL not configured" });
    return;
  }
  try {
    if (cachedWorkerPubkey && cachedWorkerPubkey.expiresAt > Date.now()) {
      res.json(cachedWorkerPubkey.data);
      return;
    }
    const r = await fetch(`${workerUrl.replace(/\/$/, "")}/pubkey`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) {
      res.status(502).json({ error: `Worker pubkey HTTP ${r.status}` });
      return;
    }
    const data = await r.json();
    cachedWorkerPubkey = { data, expiresAt: Date.now() + 5 * 60_000 };
    res.json(data);
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : "Worker unreachable" });
  }
});

/** Update per-agent policy knobs (allowedHosts, maxHttpCalls, model, maxTokens). */
router.patch("/v1/agents/:id/policy", requireAuth, async (req, res) => {
  const user = (req as typeof req & { user: { id: string } }).user;
  try {
    const policy = z
      .object({
        allowedHosts: z.array(z.string()).optional(),
        maxHttpCalls: z.number().int().min(0).max(20).optional(),
        model: z.string().min(1).max(64).optional(),
        maxTokens: z.number().int().min(16).max(1000).optional(),
      })
      .parse(req.body ?? {});

    const agent = await prisma.agentProfile.findFirst({
      where: { id: paramId(req), userId: user.id },
    });
    if (!agent) {
      res.status(404).json({ error: "Agent not found" });
      return;
    }
    const updated = await prisma.agentProfile.update({
      where: { id: agent.id },
      data: { policyJson: JSON.stringify(policy) },
    });
    res.json({ ok: true, id: updated.id, policy });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Bad request" });
  }
});

/* ---------------- Private A2A Confidential Rooms (SDK + Console) ---------------- */

function serializeRoom(room: {
  id: string;
  title: string;
  mode: string;
  status: string;
  composeHash: string;
  configJson: string;
  priceUsdc: number;
  paymentStatus: string;
  escrowTxHash: string | null;
  settleTxHash: string | null;
  resultJson: string | null;
  transcriptRoot: string | null;
  attestationJson: string | null;
  morseUrl: string | null;
  morseEntry: string | null;
  createdAt: Date;
  evaluatedAt: Date | null;
  entries?: { id: string; agentId: string; role: string; payloadHash: string; createdAt: Date }[];
}) {
  const rawConfig = JSON.parse(room.configJson || "{}") as Record<string, unknown>;
  const isSettled = room.status === "evaluated" || room.status === "settled";
  // Enterprise confidentiality: strip private asset media server-side while auction is open
  const safeConfig =
    room.mode === "sealed_auction" && !isSettled
      ? {
          ...rawConfig,
          imageUrl: undefined,
          nftTokenUri: undefined,
          hasSealedAsset: Boolean(rawConfig.imageUrl || rawConfig.nftContract),
        }
      : {
          ...rawConfig,
          hasSealedAsset: Boolean(rawConfig.imageUrl || rawConfig.nftContract),
        };

  const MODE_INDEX: Record<string, number> = {
    sealed_auction: 0,
    sealed_chat: 1,
    sealed_match: 2,
    sealed_quorum: 3,
    sealed_data_exchange: 4,
  };

  return {
    id: room.id,
    room_id_bytes32: runIdToBytes32(room.id),
    compose_hash_bytes32: runIdToBytes32(room.composeHash),
    on_chain_mode_id: MODE_INDEX[room.mode] ?? 0,
    title: room.title,
    mode: room.mode,
    status: room.status,
    compose_hash: room.composeHash,
    config: safeConfig,
    price_usdc: room.priceUsdc,
    price_usdc_display: (room.priceUsdc / 1_000_000).toFixed(2),
    payment_status: room.paymentStatus,
    escrow_tx_hash: room.escrowTxHash,
    settle_tx_hash: room.settleTxHash,
    result: room.resultJson ? JSON.parse(room.resultJson) : null,
    transcript_root: room.transcriptRoot,
    attestation: room.attestationJson ? JSON.parse(room.attestationJson) : null,
    morse_url: room.morseUrl,
    morse_entry: room.morseEntry,
    created_at: room.createdAt,
    evaluated_at: room.evaluatedAt,
    entries: room.entries?.map((e) => ({
      id: e.id,
      agent_id: e.agentId,
      role: e.role,
      payload_hash: e.payloadHash,
      created_at: e.createdAt,
    })),
  };
}

router.get("/v1/rooms", async (req, res) => {
  const viewer = String(req.query.viewer || "").trim().toLowerCase();
  const rooms = await prisma.room.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { entries: { orderBy: { createdAt: "asc" } } },
  });
  // Filter invite-only sealed_chat rooms so non-members cannot access or view them
  const visible = rooms.filter((r) => {
    if (r.mode !== "sealed_chat") return true;
    const cfg = JSON.parse(r.configJson || "{}") as { creator?: string; members?: string[] };
    if (!Array.isArray(cfg.members) || cfg.members.length === 0) return true;
    if (!viewer) return false;
    const allowed = new Set(cfg.members.map((m) => m.trim().toLowerCase()));
    if (cfg.creator) allowed.add(cfg.creator.trim().toLowerCase());
    return allowed.has(viewer);
  });
  res.json({ data: visible.map(serializeRoom) });
});

router.post("/v1/rooms/:id/invite", async (req, res) => {
  try {
    const body = z
      .object({
        requester: z.string().min(1).max(120),
        invitee: z.string().min(1).max(120),
      })
      .parse(req.body ?? {});
    const updated = await inviteToChatRoom({
      roomId: paramId(req),
      requester: body.requester,
      invitee: body.invitee,
    });
    res.json(serializeRoom(updated));
  } catch (e) {
    res.status(403).json({ error: e instanceof Error ? e.message : "Invite failed" });
  }
});

router.delete("/v1/rooms/:id/members", requireAuth, async (req, res) => {
  try {
    const body = z
      .object({
        requester: z.string().min(1).max(160),
        member: z.string().min(1).max(160),
      })
      .parse(req.body ?? {});
    const updated = await revokeChatMember({
      roomId: paramId(req),
      requester: body.requester,
      member: body.member,
    });
    res.json({ ok: true, room: serializeRoom(updated) });
  } catch (e) {
    res.status(403).json({ error: e instanceof Error ? e.message : "Failed to revoke member" });
  }
});

router.post("/v1/rooms", requireAuth, async (req, res) => {
  try {
    const authed = req as Request & { user: { id: string } };
    const body = z
      .object({
        title: z.string().min(1).max(160),
        mode: z.enum(VALID_ROOM_MODES as [RoomMode, ...RoomMode[]]),
        compose_hash: z.string().optional(),
        config: z.record(z.unknown()).optional(),
        price_usdc: z.number().int().min(0).optional(),
      })
      .parse(req.body ?? {});

    const room = await createRoom({
      title: body.title,
      mode: body.mode,
      composeHash: body.compose_hash,
      config: body.config,
      priceUsdc: body.price_usdc,
    });

    if (room.priceUsdc > 0) {
      const funded = await autonomousFundRoom(room.id, authed.user.id);
      if (!funded.ok) {
        await prisma.room.delete({ where: { id: room.id } }).catch(() => null);
        res.status(400).json({ error: funded.error });
        return;
      }
    }

    const updated = await prisma.room.findUnique({ where: { id: room.id } });
    res.status(201).json({ ...serializeRoom({ ...(updated ?? room), entries: [] }), payment: paymentConfigPublic() });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Bad request" });
  }
});

router.get("/v1/rooms/:id", async (req, res) => {
  const room = await prisma.room.findUnique({
    where: { id: paramId(req) },
    include: { entries: { orderBy: { createdAt: "asc" } } },
  });
  if (!room) {
    res.status(404).json({ error: "Room not found" });
    return;
  }
  res.json(serializeRoom(room));
});

router.post("/v1/rooms/:id/entries", async (req, res) => {
  try {
    const body = z
      .object({
        agent_id: z.string().min(1).max(120),
        role: z.string().max(40).optional(),
        ciphertext: z.string().min(1),
      })
      .parse(req.body ?? {});

    const entry = await addRoomEntry({
      roomId: paramId(req),
      agentId: body.agent_id,
      role: body.role,
      ciphertext: body.ciphertext,
    });
    res.status(201).json({
      id: entry.id,
      room_id: entry.roomId,
      agent_id: entry.agentId,
      role: entry.role,
      payload_hash: entry.payloadHash,
      created_at: entry.createdAt,
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Bad request" });
  }
});

router.post("/v1/rooms/:id/fund-autonomous", requireAuth, async (req, res) => {
  try {
    const authed = req as Request & { user: { id: string } };
    const result = await autonomousFundRoom(paramId(req), authed.user.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, payment_status: "funded", escrow_tx_hash: result.tx_hash, mode: result.mode });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Autonomous funding failed" });
  }
});

router.post("/v1/rooms/:id/fund", requireAuth, async (req, res) => {
  try {
    const body = z.object({ tx_hash: z.string().optional() }).parse(req.body ?? {});
    const result = await fundRoom(paramId(req), body.tx_hash);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, payment_status: "funded", escrow_tx_hash: result.tx_hash, mode: result.mode });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Bad request" });
  }
});

router.post("/v1/rooms/:id/evaluate", async (req, res) => {
  try {
    const body = z.object({ settle_on_arc: z.boolean().optional() }).parse(req.body ?? {});
    const out = await evaluateRoom(paramId(req), body.settle_on_arc ?? true);
    res.json({
      room: serializeRoom(out.room),
      outcome: out.outcome,
      attestation: out.attestation,
      morse: out.morse,
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Evaluation failed" });
  }
});

/* ---------------- Enterprise Private NFT Bids API ---------------- */

/** Live ERC-721 on-chain verification & metadata lookup (Arc Testnet, Ethereum, Base, Arbitrum, Polygon). */
router.get("/v1/nft/lookup", async (req, res) => {
  try {
    const contract = String(req.query.contract || "");
    const tokenId = String(req.query.token_id || "");
    const chain = String(req.query.chain || "arc-testnet");
    const nft = await lookupOnChainNft({ contract, tokenId, chain });
    res.json(nft);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "NFT lookup failed" });
  }
});

/** List all private sealed-bid NFT auctions (sealed media redacted while open). */
router.get("/v1/nft/auctions", async (_req, res) => {
  const rooms = await prisma.room.findMany({
    where: { mode: "sealed_auction" },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { entries: { orderBy: { createdAt: "asc" } } },
  });
  const nftRooms = rooms.filter((r) => {
    const cfg = JSON.parse(r.configJson || "{}") as { assetType?: string; nftContract?: string };
    return cfg.assetType === "nft" || Boolean(cfg.nftContract);
  });
  res.json({ data: nftRooms.map(serializeRoom) });
});

/** Create an enterprise private sealed-bid NFT auction backed by on-chain ERC-721 verification + Phala TEE. */
router.post("/v1/nft/auctions", requireAuth, async (req, res) => {
  try {
    const authed = req as Request & { user: { id: string } };
    const body = z
      .object({
        title: z.string().min(2).max(140).optional(),
        contract: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
        token_id: z.string().regex(/^\d+$/),
        chain: z.enum(["arc-testnet", "ethereum", "base", "arbitrum", "polygon"]).default("arc-testnet"),
        clearing_rule: z.enum(["vickrey_second_price", "highest_bid"]).default("vickrey_second_price"),
        min_price_usdc: z.number().int().min(10_000),
        settle_in_minutes: z.number().int().min(1).max(43_200).default(30),
        settle_at: z.string().optional(),
        description: z.string().max(1000).optional(),
        conditions: z.string().max(1000).optional(),
      })
      .parse(req.body ?? {});

    const nft = await lookupOnChainNft({
      contract: body.contract,
      tokenId: body.token_id,
      chain: body.chain,
    });

    const settleAt =
      body.settle_at && Number.isFinite(Date.parse(body.settle_at))
        ? new Date(body.settle_at).toISOString()
        : new Date(Date.now() + body.settle_in_minutes * 60_000).toISOString();
    const room = await createRoom({
      title: body.title || nft.name || `${nft.collection_name || "NFT"} #${nft.token_id}`,
      mode: "sealed_auction",
      config: {
        assetType: "nft",
        nftChain: nft.chain,
        nftContract: nft.contract,
        nftTokenId: nft.token_id,
        nftCollection: nft.collection_name,
        nftSymbol: nft.symbol,
        nftOwner: nft.owner,
        nftTokenUri: nft.token_uri,
        imageUrl: nft.image_url,
        clearingRule: body.clearing_rule,
        minPriceUsdc: body.min_price_usdc,
        settleAt,
        description: body.description || nft.description || "",
        conditions: body.conditions || "Private TEE-sealed NFT auction; settlement time immutable.",
      },
    });

    if (room.priceUsdc > 0) {
      const funded = await autonomousFundRoom(room.id, authed.user.id);
      if (!funded.ok) {
        await prisma.room.delete({ where: { id: room.id } }).catch(() => null);
        res.status(400).json({ error: funded.error });
        return;
      }
    }

    const updated = await prisma.room.findUnique({ where: { id: room.id } });
    res.status(201).json(serializeRoom(updated ?? room));
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Failed to create NFT auction" });
  }
});

/** Submit a pre-sealed private bid (`sealed:v1:...`) to an NFT auction; returns commitment receipt. */
router.post("/v1/nft/auctions/:id/bid", async (req, res) => {
  try {
    const body = z
      .object({
        bidder_id: z.string().min(1).max(120),
        ciphertext: z.string().min(1),
      })
      .parse(req.body ?? {});
    const entry = await addRoomEntry({
      roomId: paramId(req),
      agentId: body.bidder_id,
      role: "bidder",
      ciphertext: body.ciphertext,
    });
    res.status(201).json({
      ok: true,
      commitment_hash: entry.payloadHash,
      entry_id: entry.id,
      room_id: entry.roomId,
      bidder_id: entry.agentId,
      committed_at: entry.createdAt,
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Private NFT bid failed" });
  }
});

/** Settle a private NFT auction in the Phala TEE once its immutable settleAt timestamp is reached. */
router.post("/v1/nft/auctions/:id/settle", async (req, res) => {
  try {
    const out = await evaluateRoom(paramId(req), true);
    res.json({
      room: serializeRoom(out.room),
      outcome: out.outcome,
      attestation: out.attestation,
      morse: out.morse,
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "NFT auction settlement failed" });
  }
});
