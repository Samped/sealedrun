/**
 * SealedRun TEE Worker (Phala / dstack CVM).
 * Executes agent templates and confidential A2A room protocols inside the enclave:
 * - sealed_auction (lowest_ask, highest_bid, vickrey_second_price)
 * - sealed_chat (encrypted A2A messaging + transcript root checkpoint)
 * - sealed_match (confidential OTC dark-pool midpoint matching)
 * - sealed_quorum (private multi-agent vote/score tally)
 * - sealed_data_exchange (fair-exchange validation + atomic release)
 */
import express from "express";
import http from "node:http";
import { inflateRawSync } from "node:zlib";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  generateKeyPairSync,
  privateDecrypt,
  randomBytes,
  constants as cryptoConstants,
} from "node:crypto";

const app = express();
app.use(express.json({ limit: "12mb" }));

const TEE_MODE = (process.env.TEE_MODE || "phala_sim") as "phala" | "phala_sim" | "mock";
// dstack guest agent socket inside the CVM (mounted into the container from the host).
const DSTACK_SOCKET = process.env.DSTACK_SOCKET_PATH?.trim() || "/var/run/dstack.sock";

// Ephemeral RSA-OAEP-256 keypair inside CVM for sealing secrets, tasks, bids, and messages.
const keyPair = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

function hashPayload(v: string): string {
  return createHash("sha256").update(v).digest("hex");
}

function reportDataHash(nonce: string, root: string, composeHash: string): string {
  return hashPayload(`${nonce}|${root}|${composeHash}`);
}

/**
 * Unseal an envelope sealed either:
 * 1) "rsa-aes-gcm:v1" — hybrid encrypted to this worker's RSA-OAEP public key (API cannot read)
 * 2) plain JSON/string when running in local mock/sim fallback
 */
function encryptReportOutput(plaintext: string, keyB64: string): string {
  const keyBuf = Buffer.from(keyB64.trim(), "base64");
  if (keyBuf.length !== 32) {
    throw new Error("reply_key must be a 32-byte base64 AES-256 key");
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBuf, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
  const body = JSON.stringify({
    alg: "AES-256-GCM",
    iv: iv.toString("base64"),
    ct: ct.toString("base64"),
  });
  return `sealedrun-report:v1:${Buffer.from(body, "utf8").toString("base64")}`;
}

function unsealEnvelope(ciphertext: string): string {
  if (!ciphertext.startsWith("sealed:v1:")) {
    // In phala mode, plaintext input is never accepted: everything must be sealed to this enclave.
    if (TEE_MODE === "phala") {
      throw new Error("Plaintext payload rejected in TEE_MODE=phala; payloads must be sealed:v1");
    }
    return ciphertext;
  }
  const raw = JSON.parse(
    Buffer.from(ciphertext.slice("sealed:v1:".length), "base64").toString("utf8"),
  ) as { ek: string; iv: string; tag: string; ct: string };
  const aesKey = privateDecrypt(
    {
      key: keyPair.privateKey,
      padding: cryptoConstants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: "sha256",
    },
    Buffer.from(raw.ek, "base64"),
  );
  const decipher = createDecipheriv("aes-256-gcm", aesKey, Buffer.from(raw.iv, "base64"));
  decipher.setAuthTag(Buffer.from(raw.tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(raw.ct, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

/** POST JSON to the dstack guest agent over its Unix socket. */
function dstackPost(path: string, body: unknown): Promise<{ status: number; json: unknown }> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request(
      {
        socketPath: DSTACK_SOCKET,
        path,
        method: "POST",
        headers: {
          Host: "dstack",
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
        },
        timeout: 10_000,
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => (data += chunk));
        res.on("end", () => {
          let json: unknown = null;
          try {
            json = JSON.parse(data);
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode ?? 0, json });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("dstack socket request timed out")));
    req.on("error", reject);
    req.end(payload);
  });
}

/**
 * Request a TDX attestation bound to report_data from the dstack guest agent.
 * dstack OS >= 0.6 exposes POST /v1/Attest -> { attestation: hex }.
 * dstack OS 0.5.x exposes POST /GetQuote -> { quote: hex, event_log }.
 */
async function dstackAttest(reportDataHex: string): Promise<{ quote_hex: string; evidence: Record<string, unknown> }> {
  if (!/^[0-9a-f]{2,128}$/i.test(reportDataHex) || reportDataHex.length % 2 !== 0) {
    throw new Error("report_data must be 1-64 bytes of hex");
  }

  const v1 = await dstackPost("/v1/Attest", { report_data: reportDataHex });
  if (v1.status === 200) {
    const attestation = (v1.json as { attestation?: string } | null)?.attestation;
    if (!attestation) throw new Error("dstack /v1/Attest returned no attestation");
    return {
      quote_hex: attestation,
      evidence: { quote_source: "dstack:/v1/Attest", format: "dstack_attestation_v1", socket: DSTACK_SOCKET },
    };
  }

  if (v1.status === 404) {
    const legacy = await dstackPost("/GetQuote", { report_data: reportDataHex });
    if (legacy.status !== 200) throw new Error(`dstack /GetQuote failed: HTTP ${legacy.status}`);
    const data = legacy.json as { quote?: string; event_log?: unknown } | null;
    if (!data?.quote) throw new Error("dstack /GetQuote returned no quote");
    return {
      quote_hex: data.quote,
      evidence: { quote_source: "dstack:/GetQuote", format: "tdx_quote", event_log: data.event_log, socket: DSTACK_SOCKET },
    };
  }

  throw new Error(`dstack /v1/Attest failed: HTTP ${v1.status}`);
}

async function fetchHardwareQuote(reportDataHex: string): Promise<{
  tee_type: "tdx" | "phala_sim" | "mock";
  quote_hex?: string;
  evidence: Record<string, unknown>;
}> {
  if (TEE_MODE === "phala") {
    // Fail closed: any error here aborts the run. No simulated or mock quote is ever returned.
    const q = await dstackAttest(reportDataHex);
    return { tee_type: "tdx", quote_hex: q.quote_hex, evidence: { worker: "sealedrun-cvm", ...q.evidence } };
  }

  if (TEE_MODE === "phala_sim") {
    const simQuote = hashPayload(`phala_sim_tdx_quote:${reportDataHex}`);
    return {
      tee_type: "phala_sim",
      quote_hex: simQuote,
      evidence: { worker: "sealedrun-cvm-sim", note: "Simulated TDX quote (TEE_MODE=phala_sim)" },
    };
  }

  return {
    tee_type: "mock",
    evidence: { worker: "sealedrun-worker-mock" },
  };
}

function hostAllowed(url: string, allowedHosts: string[]): boolean {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return allowedHosts.some((a) => h === a || h.endsWith(`.${a}`));
  } catch {
    return false;
  }
}

app.get("/health", async (_req, res) => {
  let quoteReady = TEE_MODE !== "phala";
  let quoteError: string | undefined;
  if (TEE_MODE === "phala") {
    try {
      await dstackAttest(hashPayload("sealedrun-healthcheck"));
      quoteReady = true;
    } catch (e) {
      quoteError = e instanceof Error ? e.message : String(e);
    }
  }
  res.status(quoteReady ? 200 : 503).json({
    ok: quoteReady,
    worker: "sealedrun-cvm",
    tee_mode: TEE_MODE,
    quote_ready: quoteReady,
    ...(quoteError ? { quote_error: quoteError } : {}),
    pubkey_fingerprint: hashPayload(keyPair.publicKey).slice(0, 16),
  });
});

app.get("/pubkey", (_req, res) => {
  res.json({
    algorithm: "RSA-OAEP-256+AES-256-GCM",
    public_key_pem: keyPair.publicKey,
    fingerprint: hashPayload(keyPair.publicKey).slice(0, 16),
  });
});

type ActionLogEntry = {
  seq: number;
  tool: string;
  input_hash: string;
  output_hash: string;
  at: string;
};

function computeRoot(entries: ActionLogEntry[]): string {
  let acc = "";
  for (const e of entries) {
    acc = hashPayload(`${acc}|${e.seq}|${e.tool}|${e.input_hash}|${e.output_hash}|${e.at}`);
  }
  return acc || hashPayload("empty");
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === "localhost" || h === "0.0.0.0" || h === "::1" || h.endsWith(".local") || h.endsWith(".internal")) {
    return true;
  }
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) {
    return true;
  }
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

function extractByDotPath(obj: unknown, dotPath: string): unknown {
  if (!dotPath.trim()) return obj;
  let cur: unknown = obj;
  for (const part of dotPath.split(".")) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function tryParseJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // plain text task
  }
  return null;
}

type EnclaveAttachment = {
  name: string;
  mimeType: string;
  size: number;
  sha256?: string;
  encoding: "utf8" | "base64";
  content: string;
};

type EnclaveFetchSpec = {
  url: string;
  method?: "GET" | "POST";
  bearerToken?: string;
  headers?: Record<string, string>;
};

/** Extract readable text from a .docx (ZIP) buffer in RAM without external deps. */
function extractDocxText(buf: Buffer): string {
  // Scan ZIP local file headers (PK\x03\x04) for word/document.xml
  let offset = 0;
  while (offset + 30 < buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) break;
    const compression = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString("utf8");
    const dataStart = offset + 30 + nameLen + extraLen;
    if (name === "word/document.xml" && compSize > 0 && dataStart + compSize <= buf.length) {
      const slice = buf.subarray(dataStart, dataStart + compSize);
      const xml = (compression === 8 ? inflateRawSync(slice) : slice).toString("utf8");
      return xml
        .replace(/<w:p[^>]*>/g, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/\s+\n/g, "\n")
        .trim();
    }
    offset = dataStart + compSize;
  }
  return "";
}

/** Extract readable ASCII/UTF-8 text snippets from a PDF buffer in enclave RAM. */
function extractPdfText(buf: Buffer): string {
  const latin = buf.toString("latin1");
  const chunks: string[] = [];
  const parenRe = /\(([^()\\]{3,300})\)/g;
  let m: RegExpExecArray | null;
  while ((m = parenRe.exec(latin)) !== null && chunks.length < 400) {
    const clean = m[1].replace(/[^\x20-\x7E\n\t]/g, " ").trim();
    if (clean.length >= 3) chunks.push(clean);
  }
  return chunks.join(" ").replace(/\s+/g, " ").trim();
}

/** Parse sealed attachments inside Intel TDX RAM. */
function processEnclaveAttachments(raw: unknown): {
  contextText: string;
  images: { name: string; mimeType: string; base64: string }[];
  summaries: string[];
} {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { contextText: "", images: [], summaries: [] };
  }
  const textParts: string[] = [];
  const images: { name: string; mimeType: string; base64: string }[] = [];
  const summaries: string[] = [];

  for (const item of raw.slice(0, 3)) {
    const att = item as Partial<EnclaveAttachment>;
    if (!att || typeof att.name !== "string" || typeof att.content !== "string") continue;
    const lower = att.name.toLowerCase();
    const mime = att.mimeType || "application/octet-stream";
    const buf =
      att.encoding === "base64"
        ? Buffer.from(att.content, "base64")
        : Buffer.from(att.content, "utf8");
    const verifiedHash = createHash("sha256").update(buf).digest("hex");

    if (lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".webp") || mime.startsWith("image/")) {
      images.push({ name: att.name, mimeType: mime, base64: buf.toString("base64") });
      summaries.push(`${att.name} (${mime}, ${(buf.length / 1024).toFixed(1)}KB, sha256:${verifiedHash.slice(0, 10)}…)`);
      textParts.push(`[Sealed Image: ${att.name} · ${mime} · ${buf.length} bytes · sha256:${verifiedHash}]`);
    } else if (lower.endsWith(".docx")) {
      let extracted = "";
      try {
        extracted = extractDocxText(buf);
      } catch {
        extracted = "";
      }
      summaries.push(`${att.name} (DOCX, ${extracted.length} chars, sha256:${verifiedHash.slice(0, 10)}…)`);
      textParts.push(`--- SEALED WORD DOC: ${att.name} ---\n${extracted.slice(0, 8000) || "(binary DOCX attached)"}`);
    } else if (lower.endsWith(".pdf") || mime === "application/pdf") {
      const extracted = extractPdfText(buf);
      summaries.push(`${att.name} (PDF, ${extracted.length} chars extracted, sha256:${verifiedHash.slice(0, 10)}…)`);
      textParts.push(`--- SEALED PDF: ${att.name} ---\n${extracted.slice(0, 8000) || "(PDF binary attached — sha256 verified)"}`);
    } else {
      const text = buf.toString("utf8");
      summaries.push(`${att.name} (${mime}, ${text.length} chars, sha256:${verifiedHash.slice(0, 10)}…)`);
      textParts.push(`--- SEALED FILE: ${att.name} ---\n${text.slice(0, 10000)}`);
    }
  }

  return { contextText: textParts.join("\n\n"), images, summaries };
}

/** Direct Enclave API Fetch (SSRF-protected HTTPS fetch inside Intel TDX RAM). */
async function runEnclaveDirectFetch(
  spec: EnclaveFetchSpec,
): Promise<{ status: number; latencyMs: number; host: string; bodyText: string; sha256: string }> {
  const parsed = new URL(spec.url);
  if (parsed.protocol !== "https:") {
    throw new Error("Direct Enclave API Fetch requires an HTTPS URL");
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error(`SSRF firewall blocked private host: ${parsed.hostname}`);
  }
  const headers: Record<string, string> = {
    Accept: "application/json, text/plain, */*",
    ...(spec.headers || {}),
  };
  if (spec.bearerToken && !headers["Authorization"] && !headers["authorization"]) {
    headers["Authorization"] = spec.bearerToken.startsWith("Bearer ")
      ? spec.bearerToken
      : `Bearer ${spec.bearerToken}`;
  }
  const t0 = Date.now();
  const r = await fetch(spec.url, {
    method: spec.method || "GET",
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  const latencyMs = Date.now() - t0;
  const bodyText = await r.text();
  return {
    status: r.status,
    latencyMs,
    host: parsed.hostname,
    bodyText,
    sha256: hashPayload(bodyText),
  };
}

app.post("/run", async (req, res) => {
  try {
    const input = req.body as {
      run_id: string;
      compose_hash: string;
      task: string;
      template: { id: string; allowedHosts: string[]; maxHttpCalls: number };
      policy?: { allowedHosts?: string[]; maxHttpCalls?: number; model?: string; maxTokens?: number };
      secrets?: { name: string; ciphertext: string }[];
    };

    const plaintextTask = unsealEnvelope(input.task);
    const taskJson = tryParseJson(plaintextTask);
    const allowedHosts = input.policy?.allowedHosts?.length
      ? input.policy.allowedHosts.filter((h) => input.template.allowedHosts.includes(h))
      : input.template.allowedHosts;
    const maxCalls = Math.min(
      input.policy?.maxHttpCalls ?? input.template.maxHttpCalls,
      input.template.maxHttpCalls,
    );

    const getSecret = (name: string): string => {
      const found = input.secrets?.find((s) => s.name === name);
      if (found) return unsealEnvelope(found.ciphertext);
      return process.env[name]?.trim() || "";
    };

    const log: ActionLogEntry[] = [];
    let seq = 0;
    const sections: string[] = [];

    // Universal Enclave Pre-Processor: Sealed File Attachments (PDF, DOCX, TXT, CSV, JSON, PNG)
    const parsedAttachments = processEnclaveAttachments(taskJson?.attachments);
    if (parsedAttachments.summaries.length > 0) {
      log.push({
        seq: ++seq,
        tool: "enclave.files.unseal",
        input_hash: hashPayload(JSON.stringify(parsedAttachments.summaries)),
        output_hash: hashPayload(parsedAttachments.contextText || "images"),
        at: new Date().toISOString(),
      });
      sections.push(`[Sealed Files Unsealed in TEE]\n${parsedAttachments.summaries.map((s) => `• ${s}`).join("\n")}`);
    }

    // Universal Enclave Pre-Processor: Direct Enclave API Fetch (SSRF-protected)
    let directFetchContext = "";
    const enclaveFetchSpec = taskJson?.enclaveFetch as EnclaveFetchSpec | undefined;
    if (enclaveFetchSpec?.url) {
      const fetched = await runEnclaveDirectFetch(enclaveFetchSpec);
      directFetchContext = `--- DIRECT ENCLAVE API FETCH (${fetched.host} · HTTP ${fetched.status} · ${fetched.latencyMs}ms) ---\n${fetched.bodyText.slice(0, 10000)}`;
      log.push({
        seq: ++seq,
        tool: "enclave.api.fetch",
        input_hash: hashPayload(enclaveFetchSpec.url),
        output_hash: fetched.sha256,
        at: new Date().toISOString(),
      });
      sections.push(
        `[Direct Enclave API Fetch] ${enclaveFetchSpec.method || "GET"} ${fetched.host} -> HTTP ${fetched.status} (${fetched.latencyMs}ms · sha256:${fetched.sha256.slice(0, 10)}…)`,
      );
    }

    const extraEnclaveContext = [parsedAttachments.contextText, directFetchContext].filter(Boolean).join("\n\n");

    // 1. Confidential API Orchestrator (http_worker)
    if (input.template.id === "http_worker") {
      const targetUrl = String(taskJson?.url || "https://httpbin.org/get?sealedrun=1").trim();
      const method = String(taskJson?.method || "GET").toUpperCase();
      const customHeaders =
        taskJson?.headers && typeof taskJson.headers === "object"
          ? ({ ...(taskJson.headers as Record<string, string>) })
          : {};
      const bearer = getSecret("API_BEARER_TOKEN");
      if (bearer && !customHeaders["Authorization"] && !customHeaders["authorization"]) {
        customHeaders["Authorization"] = `Bearer ${bearer}`;
      }
      const extractPath = String(taskJson?.extractJsonPath || "").trim();
      const llmPostPrompt = String(taskJson?.llmPostProcessPrompt || "").trim();

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(targetUrl);
      } catch {
        throw new Error("Invalid target URL");
      }
      if (parsedUrl.protocol !== "https:") {
        throw new Error("Only HTTPS endpoints are permitted inside the enclave");
      }
      if (isPrivateOrLoopbackHost(parsedUrl.hostname) || !hostAllowed(targetUrl, allowedHosts)) {
        throw new Error(`Host "${parsedUrl.hostname}" is not in the pinned allowlist`);
      }

      let fetchedSnippet = "";
      if (seq < maxCalls) {
        const t0 = Date.now();
        const bodyPayload =
          method !== "GET" && method !== "HEAD" && taskJson?.body !== undefined
            ? typeof taskJson.body === "string"
              ? taskJson.body
              : JSON.stringify(taskJson.body)
            : undefined;
        if (bodyPayload && !customHeaders["Content-Type"] && !customHeaders["content-type"]) {
          customHeaders["Content-Type"] = "application/json";
        }
        const r = await fetch(targetUrl, {
          method,
          headers: customHeaders,
          body: bodyPayload,
          signal: AbortSignal.timeout(15_000),
        });
        const latencyMs = Date.now() - t0;
        const rawText = await r.text();
        let extracted = rawText;
        if (extractPath) {
          try {
            const val = extractByDotPath(JSON.parse(rawText), extractPath);
            extracted = typeof val === "string" ? val : JSON.stringify(val, null, 2);
          } catch {
            // keep raw text if not JSON
          }
        }
        fetchedSnippet = (extracted || "").slice(0, 1200);
        log.push({
          seq: ++seq,
          tool: `http.${method.toLowerCase()}`,
          input_hash: hashPayload(JSON.stringify({ url: targetUrl, method })),
          output_hash: hashPayload(rawText),
          at: new Date().toISOString(),
        });
        sections.push(
          `[API Orchestrator] ${method} ${parsedUrl.hostname}${parsedUrl.pathname} -> HTTP ${r.status} (${latencyMs}ms)\n${fetchedSnippet}`,
        );
      }

      const openaiKey = getSecret("OPENAI_API_KEY");
      if (llmPostPrompt && openaiKey && seq < maxCalls && hostAllowed("https://api.openai.com", allowedHosts)) {
        const r = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: `Bearer ${openaiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: input.policy?.model || "gpt-4o-mini",
            messages: [
              { role: "system", content: "You are an enterprise data analyst inside a hardware TEE. Be concise and structured." },
              { role: "user", content: `${llmPostPrompt}\n\nAPI Payload:\n${fetchedSnippet}` },
            ],
            max_tokens: Math.min(input.policy?.maxTokens ?? 400, 1000),
          }),
          signal: AbortSignal.timeout(30_000),
        });
        const j = (await r.json()) as { choices?: { message?: { content?: string } }[]; error?: { message?: string } };
        const text = j.choices?.[0]?.message?.content || j.error?.message || `OpenAI HTTP ${r.status}`;
        log.push({
          seq: ++seq,
          tool: "openai.synthesize",
          input_hash: hashPayload(llmPostPrompt),
          output_hash: hashPayload(text),
          at: new Date().toISOString(),
        });
        sections.push(`[AI Synthesis]\n${text.slice(0, 1200)}`);
      }
    }

    // 2. Confidential AI Analyst (chat_agent)
    if (input.template.id === "chat_agent") {
      const systemPrompt = String(
        taskJson?.systemPrompt || "You are an enterprise confidential analyst operating inside an Intel TDX TEE. Provide clear, structured analysis.",
      );
      const userPrompt = String(taskJson?.prompt || plaintextTask);
      const documentText = [String(taskJson?.documentText || "").trim(), extraEnclaveContext]
        .filter(Boolean)
        .join("\n\n");
      const outputFormat = String(taskJson?.outputFormat || "markdown");
      const model = String(taskJson?.model || input.policy?.model || "gpt-4o-mini");
      const combinedUser = documentText
        ? `${userPrompt}\n\n--- CONFIDENTIAL DOCUMENT ---\n${documentText}`
        : userPrompt;

      const openaiKey = getSecret("OPENAI_API_KEY");
      const anthropicKey = getSecret("ANTHROPIC_API_KEY");

      if (model.startsWith("claude") && anthropicKey && hostAllowed("https://api.anthropic.com", allowedHosts)) {
        const r = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "x-api-key": anthropicKey,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            max_tokens: Math.min(input.policy?.maxTokens ?? 700, 1500),
            system: outputFormat === "json" ? `${systemPrompt} Return valid JSON only.` : systemPrompt,
            messages: [{ role: "user", content: combinedUser }],
          }),
          signal: AbortSignal.timeout(40_000),
        });
        const j = (await r.json()) as { content?: { text?: string }[]; error?: { message?: string } };
        const text = j.content?.[0]?.text || j.error?.message || `Anthropic HTTP ${r.status}`;
        log.push({
          seq: ++seq,
          tool: "anthropic.messages",
          input_hash: hashPayload(combinedUser),
          output_hash: hashPayload(text),
          at: new Date().toISOString(),
        });
        sections.push(`[Confidential AI Analyst · ${model}]\n${text.slice(0, 2400)}`);
      } else if (openaiKey && hostAllowed("https://api.openai.com", allowedHosts)) {
        const r = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: `Bearer ${openaiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: model.startsWith("claude") ? "gpt-4o-mini" : model,
            messages: [
              {
                role: "system",
                content: outputFormat === "json" ? `${systemPrompt} Return valid JSON only.` : systemPrompt,
              },
              { role: "user", content: combinedUser },
            ],
            max_tokens: Math.min(input.policy?.maxTokens ?? 700, 1500),
          }),
          signal: AbortSignal.timeout(40_000),
        });
        const j = (await r.json()) as {
          choices?: { message?: { content?: string } }[];
          usage?: { total_tokens?: number };
          error?: { message?: string };
        };
        const text = j.choices?.[0]?.message?.content || j.error?.message || `OpenAI HTTP ${r.status}`;
        log.push({
          seq: ++seq,
          tool: "openai.chat",
          input_hash: hashPayload(combinedUser),
          output_hash: hashPayload(text),
          at: new Date().toISOString(),
        });
        const tok = j.usage?.total_tokens ? ` · ${j.usage.total_tokens} tokens` : "";
        sections.push(`[Confidential AI Analyst · ${model}${tok}]\n${text.slice(0, 2400)}`);
      } else {
        log.push({
          seq: ++seq,
          tool: "enclave.attest_prompt",
          input_hash: hashPayload(combinedUser),
          output_hash: hashPayload("no_llm_key"),
          at: new Date().toISOString(),
        });
        sections.push(
          "[Confidential AI Analyst] Enclave unsealed and attested your prompt, but no OPENAI_API_KEY or ANTHROPIC_API_KEY was sealed for this agent (or configured in the CVM). Seal an API key on your agent profile to enable live LLM synthesis.",
        );
      }
    }

    // 3. Signed Webhook Dispatcher (webhook_stub)
    if (input.template.id === "webhook_stub") {
      const targetUrl = String(taskJson?.targetUrl || "https://httpbin.org/post").trim();
      const eventType = String(taskJson?.eventType || "sealedrun.event").trim();
      const payloadObj =
        taskJson?.payload !== undefined
          ? taskJson.payload
          : { sealedrun: true, task_hash: hashPayload(plaintextTask) };
      const retryCount = Math.max(1, Math.min(Number(taskJson?.retryCount ?? 1), maxCalls));

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(targetUrl);
      } catch {
        throw new Error("Invalid webhook targetUrl");
      }
      if (parsedUrl.protocol !== "https:") {
        throw new Error("Webhook targetUrl must use HTTPS");
      }
      if (isPrivateOrLoopbackHost(parsedUrl.hostname) || !hostAllowed(targetUrl, allowedHosts)) {
        throw new Error(`Webhook host "${parsedUrl.hostname}" is not in the pinned allowlist`);
      }

      const signingSecret = getSecret("WEBHOOK_SIGNING_SECRET") || hashPayload(input.run_id);
      const timestamp = String(Math.floor(Date.now() / 1000));
      const bodyStr = JSON.stringify({
        event: eventType,
        run_id: input.run_id,
        timestamp,
        data: payloadObj,
      });
      const sig = createHmac("sha256", signingSecret)
        .update(`${timestamp}.${bodyStr}`)
        .digest("hex");

      let delivered = false;
      for (let attempt = 1; attempt <= retryCount && seq < maxCalls; attempt++) {
        const t0 = Date.now();
        try {
          const r = await fetch(targetUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-SealedRun-Event": eventType,
              "X-SealedRun-Timestamp": timestamp,
              "X-SealedRun-Signature": `sha256=${sig}`,
            },
            body: bodyStr,
            signal: AbortSignal.timeout(10_000),
          });
          const latencyMs = Date.now() - t0;
          const respText = (await r.text()).slice(0, 400);
          log.push({
            seq: ++seq,
            tool: "webhook.dispatch",
            input_hash: hashPayload(`${targetUrl}|${eventType}|${attempt}`),
            output_hash: hashPayload(respText),
            at: new Date().toISOString(),
          });
          if (r.ok) {
            delivered = true;
            sections.push(
              `[Signed Webhook] Delivered "${eventType}" to ${parsedUrl.hostname} -> HTTP ${r.status} (${latencyMs}ms, attempt ${attempt}/${retryCount})\nSignature header: X-SealedRun-Signature: sha256=${sig.slice(0, 16)}…`,
            );
            break;
          }
          sections.push(`[Signed Webhook] Attempt ${attempt}/${retryCount} returned HTTP ${r.status} (${latencyMs}ms)`);
        } catch (err) {
          sections.push(
            `[Signed Webhook] Attempt ${attempt}/${retryCount} error: ${err instanceof Error ? err.message : "network error"}`,
          );
        }
        if (attempt < retryCount) await new Promise((resolve) => setTimeout(resolve, attempt * 400));
      }
      if (!delivered && sections.length === 0) {
        sections.push("[Signed Webhook] Delivery failed after maximum retries.");
      }
    }

    const rawSummary = sections.join("\n\n") || `TEE executed (${plaintextTask.length} chars).`;
    let replyKey = "";
    try {
      const parsedReply = JSON.parse(plaintextTask) as Record<string, unknown>;
      if (typeof parsedReply?.reply_key === "string") {
        replyKey = parsedReply.reply_key.trim();
      }
    } catch {
      // plaintextTask was not JSON
    }
    const summary = replyKey ? encryptReportOutput(rawSummary, replyKey) : rawSummary;

    const nonce = randomBytes(32).toString("hex");
    const root = computeRoot(log);
    const reportData = reportDataHash(nonce, root, input.compose_hash);
    const quote = await fetchHardwareQuote(reportData);

    res.json({
      summary,
      action_log: log,
      attestation: {
        run_id: input.run_id,
        compose_hash: input.compose_hash,
        nonce,
        action_log_root: root,
        report_data: reportData,
        quote_hex: quote.quote_hex,
        issued_at: new Date().toISOString(),
        tee_type: quote.tee_type,
        evidence: quote.evidence,
      },
    });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : "Worker run failed" });
  }
});

/**
 * Confidential A2A Room evaluator inside the TEE.
 * Unseals participant envelopes, runs deterministic protocol logic,
 * discards losing bids / reserve prices / private votes, and returns attested output.
 */
app.post("/room/evaluate", async (req, res) => {
  try {
    const input = req.body as {
      room_id: string;
      mode: "sealed_auction" | "sealed_chat" | "sealed_match" | "sealed_quorum" | "sealed_data_exchange";
      compose_hash: string;
      config: Record<string, unknown>;
      entries: { id: string; agent_id: string; role?: string; ciphertext: string; created_at: string }[];
    };

    const decrypted = input.entries.map((e) => ({
      ...e,
      payload: JSON.parse(unsealEnvelope(e.ciphertext)) as Record<string, unknown>,
    }));

    // Build merkle-style transcript root over all sealed entries without leaking plaintext.
    let transcriptRoot = "";
    for (const e of input.entries) {
      transcriptRoot = hashPayload(
        `${transcriptRoot}|${e.id}|${e.agent_id}|${hashPayload(e.ciphertext)}|${e.created_at}`,
      );
    }
    transcriptRoot = transcriptRoot || hashPayload("empty-room");

    let outcome: Record<string, unknown> = {};
    let outcomeSummary = "evaluated";

    if (input.mode === "sealed_auction") {
      const rule = String(input.config.clearingRule || "vickrey_second_price");
      const minPrice = Number(input.config.minPriceUsdc ?? 0);
      const maxBudget = Number(input.config.maxBudgetUsdc ?? Number.MAX_SAFE_INTEGER);
      const bids = decrypted
        .map((d) => ({
          agentId: d.agent_id,
          amountUsdc: Number(d.payload.amountUsdc ?? d.payload.bidUsdc ?? 0),
        }))
        .filter(
          (b) =>
            Number.isFinite(b.amountUsdc) &&
            b.amountUsdc > 0 &&
            b.amountUsdc >= minPrice &&
            b.amountUsdc <= maxBudget,
        );

      if (bids.length === 0) {
        outcome = {
          cleared: false,
          clearingRule: rule,
          minPriceUsdc: minPrice,
          reason: minPrice > 0 ? "No sealed bids met the reserve price" : "No valid bids within budget",
          bidCount: decrypted.length,
        };
        outcomeSummary = "auction_no_valid_bids";
      } else {
        const isBuyerAuction = rule === "highest_bid" || rule === "vickrey_second_price";
        const sorted = [...bids].sort((a, b) =>
          isBuyerAuction ? b.amountUsdc - a.amountUsdc : a.amountUsdc - b.amountUsdc,
        );
        const winner = sorted[0];
        const clearingPriceUsdc =
          rule === "vickrey_second_price"
            ? sorted.length > 1
              ? Math.max(sorted[1].amountUsdc, minPrice)
              : Math.max(minPrice, winner.amountUsdc)
            : winner.amountUsdc;
        outcome = {
          cleared: true,
          clearingRule: rule,
          winnerAgentId: winner.agentId,
          clearingPriceUsdc,
          minPriceUsdc: minPrice,
          bidCount: bids.length,
          totalSealedEntries: decrypted.length,
        };
        outcomeSummary = `auction_cleared:${rule}:winner=${winner.agentId}:price=${clearingPriceUsdc}`;
      }
    } else if (input.mode === "sealed_chat") {
      outcome = {
        checkpointed: true,
        messageCount: decrypted.length,
        participants: Array.from(new Set(decrypted.map((d) => d.agent_id))),
        transcriptRoot,
      };
      outcomeSummary = `chat_checkpoint:messages=${decrypted.length}`;
    } else if (input.mode === "sealed_match") {
      const minBlockQty = Number(input.config.minBlockQty ?? 0);
      const buys = decrypted
        .filter((d) => String(d.payload.side) === "buy")
        .map((d) => ({ agentId: d.agent_id, price: Number(d.payload.limitPriceUsdc), qty: Number(d.payload.quantity ?? 1) }))
        .filter((o) => Number.isFinite(o.price) && o.price > 0 && o.qty >= minBlockQty)
        .sort((a, b) => b.price - a.price);
      const sells = decrypted
        .filter((d) => String(d.payload.side) === "sell")
        .map((d) => ({ agentId: d.agent_id, price: Number(d.payload.limitPriceUsdc), qty: Number(d.payload.quantity ?? 1) }))
        .filter((o) => Number.isFinite(o.price) && o.price > 0 && o.qty >= minBlockQty)
        .sort((a, b) => a.price - b.price);

      if (buys.length > 0 && sells.length > 0 && buys[0].price >= sells[0].price) {
        const clearingPriceUsdc = Math.round((buys[0].price + sells[0].price) / 2);
        const matchedQty = Math.min(buys[0].qty, sells[0].qty);
        const totalTopQty = Math.max(buys[0].qty, sells[0].qty);
        const fillRatio = totalTopQty > 0 ? Number((matchedQty / totalTopQty).toFixed(4)) : 1;
        outcome = {
          matched: true,
          buyerAgentId: buys[0].agentId,
          sellerAgentId: sells[0].agentId,
          clearingPriceUsdc,
          matchedQty,
          fillRatio,
          notionalUsdc: Math.round(clearingPriceUsdc * matchedQty),
          orderCount: decrypted.length,
        };
        outcomeSummary = `darkpool_matched:price=${clearingPriceUsdc}:qty=${matchedQty}`;
      } else {
        outcome = { matched: false, orderCount: decrypted.length, minBlockQty };
        outcomeSummary = "darkpool_no_overlap";
      }
    } else if (input.mode === "sealed_quorum") {
      const threshold = Number(input.config.threshold ?? Math.ceil(decrypted.length / 2));
      const tally: Record<string, number> = {};
      let abstentions = 0;
      for (const d of decrypted) {
        const vote = String(d.payload.vote ?? "abstain").trim();
        if (vote.toLowerCase() === "abstain") {
          abstentions++;
        } else {
          tally[vote] = (tally[vote] || 0) + 1;
        }
      }
      const winner = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
      const passed = Boolean(winner && winner[1] >= threshold);
      outcome = {
        passed,
        decision: passed ? winner[0] : "no_quorum",
        voterCount: decrypted.length,
        abstentions,
        threshold,
        tally,
      };
      outcomeSummary = `quorum_${passed ? "passed" : "failed"}:decision=${outcome.decision}:voters=${decrypted.length}`;
    } else if (input.mode === "sealed_data_exchange") {
      const seller = decrypted.find((d) => d.role === "seller" || d.payload.role === "seller");
      const buyer = decrypted.find((d) => d.role === "buyer" || d.payload.role === "buyer");
      const configKeys = Array.isArray(input.config.requiredKeys) ? (input.config.requiredKeys as string[]) : [];
      const buyerKeys = (buyer?.payload.requiredKeys as string[] | undefined) || [];
      const requiredKeys = Array.from(new Set([...configKeys, ...buyerKeys]));
      const dataObj = (seller?.payload.data as Record<string, unknown> | undefined) || {};
      const payloadHash = seller ? hashPayload(JSON.stringify(dataObj)) : null;
      const expectedSha256 = String(buyer?.payload.expectedSha256 || "").trim();
      const checksumOk = !expectedSha256 || payloadHash === expectedSha256;
      const schemaOk = requiredKeys.every((k) => Object.prototype.hasOwnProperty.call(dataObj, k));
      const valid = Boolean(seller && buyer) && schemaOk && checksumOk;
      outcome = {
        verified: valid,
        schemaOk,
        checksumOk,
        requiredKeysCount: requiredKeys.length,
        sellerAgentId: seller?.agent_id ?? null,
        buyerAgentId: buyer?.agent_id ?? null,
        payloadHash,
        releaseReady: valid,
      };
      outcomeSummary = valid ? "data_exchange_verified_release" : "data_exchange_validation_failed";
    }

    const nonce = randomBytes(32).toString("hex");
    const reportData = reportDataHash(nonce, transcriptRoot, input.compose_hash);
    const quote = await fetchHardwareQuote(reportData);

    res.json({
      outcome,
      outcome_summary: outcomeSummary,
      transcript_root: transcriptRoot,
      attestation: {
        run_id: input.room_id,
        compose_hash: input.compose_hash,
        nonce,
        action_log_root: transcriptRoot,
        report_data: reportData,
        quote_hex: quote.quote_hex,
        issued_at: new Date().toISOString(),
        tee_type: quote.tee_type,
        evidence: quote.evidence,
      },
    });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : "Room evaluation failed" });
  }
});

const port = Number(process.env.PORT || 4100);
app.listen(port, () =>
  console.log(`[agent-worker] :${port} (TEE_MODE=${TEE_MODE}, dstack=${DSTACK_SOCKET})`),
);
