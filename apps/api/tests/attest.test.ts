import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { actionLogRoot, buildAttestationBundle } from "@sealedrun/attest";

describe("attest bundle", () => {
  it("builds stable action log root", () => {
    const log = [
      {
        seq: 1,
        tool: "http.fetch",
        input_hash: "a",
        output_hash: "b",
        at: "2026-01-01T00:00:00.000Z",
      },
    ];
    const b = buildAttestationBundle({
      run_id: "run1",
      compose_hash: "hash1",
      nonce: "nonce1",
      action_log: log,
    });
    assert.equal(b.action_log_root, actionLogRoot(log));
    assert.equal(b.tee_type, "mock");
  });
});