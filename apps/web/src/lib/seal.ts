import { api } from "./api";

type TeePubkeyResponse = {
  algorithm: string;
  public_key_pem: string;
  fingerprint: string;
};

let cachedPubkeyPem: string | null = null;

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN [A-Z ]+-----/g, "")
    .replace(/-----END [A-Z ]+-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

async function getWorkerPubkeyPem(): Promise<string> {
  if (cachedPubkeyPem) return cachedPubkeyPem;
  const res = await api<TeePubkeyResponse>("/v1/tee/pubkey", { auth: false });
  if (!res.public_key_pem) {
    throw new Error("TEE worker public key unavailable");
  }
  cachedPubkeyPem = res.public_key_pem;
  return cachedPubkeyPem;
}

/**
 * Hybrid-encrypt plaintext in the browser to the Phala TEE worker's RSA-OAEP-256 public key.
 * Format: `sealed:v1:<base64 JSON {ek, iv, tag, ct}>` — identical to `workers/agent/server.ts`.
 * The API server cannot decrypt this envelope.
 */
export async function sealForTee(plaintext: string): Promise<string> {
  const pem = await getWorkerPubkeyPem();
  const rsaKey = await crypto.subtle.importKey(
    "spki",
    pemToArrayBuffer(pem),
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["encrypt"],
  );

  const rawAesKey = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await crypto.subtle.importKey(
    "raw",
    rawAesKey,
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );

  const encoded = new TextEncoder().encode(plaintext);
  const encryptedBuf = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, tagLength: 128 }, aesKey, encoded),
  );

  // WebCrypto AES-GCM appends the 16-byte auth tag to the end of the ciphertext
  const ct = encryptedBuf.slice(0, encryptedBuf.length - 16);
  const tag = encryptedBuf.slice(encryptedBuf.length - 16);
  const ek = new Uint8Array(await crypto.subtle.encrypt({ name: "RSA-OAEP" }, rsaKey, rawAesKey));

  const envelope = {
    ek: bytesToBase64(ek),
    iv: bytesToBase64(iv),
    tag: bytesToBase64(tag),
    ct: bytesToBase64(ct),
  };
  return `sealed:v1:${btoa(JSON.stringify(envelope))}`;
}
