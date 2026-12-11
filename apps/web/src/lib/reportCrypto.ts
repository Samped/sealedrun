/**
 * Client-side encryption for agent reports published to Walrus through Morse.
 *
 * - The AES-256-GCM report key is generated in the user's browser and kept in localStorage.
 * - Only the `sealedrun-report:v1:` envelope (IV + ciphertext) leaves the browser.
 * - The SealedRun server and Walrus never see the key or the plaintext report.
 * - Losing the key means losing access to the encrypted reports: download a backup.
 */

const KEY_STORAGE = "sealedrun_report_key_v1";
export const REPORT_ENVELOPE_PREFIX = "sealedrun-report:v1:";

function toB64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function hasReportKey(): boolean {
  return typeof window !== "undefined" && Boolean(localStorage.getItem(KEY_STORAGE));
}

/** Returns the user's 256-bit report key (base64), creating it on first use. */
export function getOrCreateReportKey(): string {
  let key = localStorage.getItem(KEY_STORAGE);
  if (!key) {
    key = toB64(crypto.getRandomValues(new Uint8Array(32)));
    localStorage.setItem(KEY_STORAGE, key);
  }
  return key;
}

/** Restore a previously downloaded report key backup. */
export function importReportKey(keyB64: string): void {
  const raw = fromB64(keyB64.trim());
  if (raw.length !== 32) throw new Error("Report key must be a 32-byte AES-256 key");
  localStorage.setItem(KEY_STORAGE, toB64(raw));
}

async function aesKey(keyB64: string, usage: "encrypt" | "decrypt"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", fromB64(keyB64), { name: "AES-GCM" }, false, [usage]);
}

export async function encryptReport(plaintext: string, keyB64: string): Promise<string> {
  const key = await aesKey(keyB64, "encrypt");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      new TextEncoder().encode(plaintext) as Uint8Array<ArrayBuffer>,
    ),
  );
  const body = JSON.stringify({ alg: "AES-256-GCM", iv: toB64(iv), ct: toB64(ct) });
  return REPORT_ENVELOPE_PREFIX + btoa(body);
}

export async function decryptReport(envelope: string, keyB64: string): Promise<string> {
  if (!envelope.startsWith(REPORT_ENVELOPE_PREFIX)) {
    throw new Error("Not a sealedrun-report:v1 envelope");
  }
  const parsed = JSON.parse(atob(envelope.slice(REPORT_ENVELOPE_PREFIX.length))) as {
    iv: string;
    ct: string;
  };
  const key = await aesKey(keyB64, "decrypt");
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromB64(parsed.iv) },
    key,
    fromB64(parsed.ct),
  );
  return new TextDecoder().decode(pt);
}
