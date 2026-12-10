import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { sealSecret, unsealSecret } from "../src/crypto.js";

describe("seal secrets", () => {
  it("round-trips bound to compose hash", () => {
    const hash = "sha256:http_worker_v1";
    const enc = sealSecret("sk-test", hash);
    assert.equal(unsealSecret(enc, hash), "sk-test");
  });

  it("fails with wrong compose hash", () => {
    const enc = sealSecret("sk-test", "hash-a");
    assert.throws(() => unsealSecret(enc, "hash-b"));
  });
});