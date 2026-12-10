import {
  createCipheriv,
  createDecipheriv,
  createHash,
  publicEncrypt,
  randomBytes,
  constants as cryptoConstants,
} from "node:crypto";

function sessionKey(): Buffer {
  const secret = process.env.SESSION_SECRET?.trim();
  if (!secret) {
    throw new Error("SESSION_SECRET environment variable is required");
  }
  return createHash("sha256").update(secret).digest();
}

/**
 * Seal a payload to the TEE worker's RSA-OAEP-256 public key using hybrid AES-256-GCM.
 * The control plane cannot decrypt this envelope once sealed.
 */
export function sealForWorkerPubkey(plaintext: string, publicKeyPem: string): string {
  const aesKey = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", aesKey, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const ek = publicEncrypt(
    {
      key: publicKeyPem,
      padding: cryptoConstants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: "sha256",
    },
    aesKey,
  );
  const envelope = {
    ek: ek.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ct: ct.toString("base64"),
  };
  return `sealed:v1:${Buffer.from(JSON.stringify(envelope)).toString("base64")}`;
}

/** Seal a user secret for storage; bind to compose_hash in DB separately. */
export function sealSecret(plaintext: string, composeHash: string): string {
  const salt = createHash("sha256").update(composeHash).digest().subarray(0, 12);
  const iv = randomBytes(12);
  const key = createHash("sha256").update(Buffer.concat([sessionKey(), salt])).digest();
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

export function unsealSecret(_ciphertext: string, _composeHash: string): never {
  throw new Error("Refusing to unseal secret on API host; secrets are only unsealed inside the Phala TEE worker");
}

/** Encrypt a per-user autonomous agent wallet private key at rest using SESSION_SECRET. */
export function encryptAgentKey(privateKeyHex: string): string {
  const iv = randomBytes(12);
  const key = createHash("sha256").update(Buffer.concat([sessionKey(), Buffer.from("agent-wallet-v1")])).digest();
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(privateKeyHex, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

/** Decrypt a per-user autonomous agent wallet private key for zero-popup Arc Testnet signing. */
export function decryptAgentKey(encoded: string): string {
  const raw = Buffer.from(encoded, "base64");
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const enc = raw.subarray(28);
  const key = createHash("sha256").update(Buffer.concat([sessionKey(), Buffer.from("agent-wallet-v1")])).digest();
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
}
