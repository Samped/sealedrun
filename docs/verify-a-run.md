# Verify a SealedRun attestation

Third parties can check a run without SealedRun database access.

## 1. Fetch the attestation bundle

```bash
curl -s -H "Authorization: Bearer $TOKEN" \
  "$API_URL/v1/runs/$RUN_ID/attestation" | jq .
```

Fields:

| Field | Meaning |
|-------|---------|
| `compose_hash` | Pinned agent template (must match allowlist) |
| `nonce` | Fresh randomness for replay resistance |
| `action_log_root` | SHA-256 chain over tool invocations |
| `tee_type` | `mock` (dev) or `tdx` (Phala hardware) |
| `evidence` | Worker-specific quote metadata |

## 2. Recompute action log root

Each entry: `seq`, `tool`, `input_hash`, `output_hash`, `at`.

Chain: `acc = sha256(acc + "|" + seq + "|" + tool + "|" + input_hash + "|" + output_hash + "|" + at)` starting from empty.

Compare to `action_log_root`.

## 3. Hardware attestation (Phala / TDX)

When `tee_type` is `tdx`:

1. Obtain a nonce-bound quote from your worker or [Phala attestation API](https://docs.phala.com/phala-cloud/confidential-ai/verify/verify-attestation).
2. Verify the Intel TDX quote with `dcap-qvl` or Phala’s verification guide.
3. Confirm `report_data` binds your `nonce` and the published keyset digest.

Mock mode (`tee_type: mock`) is for local development only.

## 4. Morse receipt

If `morse_url` is present, fetch the entry and confirm:

- `run_id` matches
- `action_log_root` and `attestation_nonce` match the API attestation
- See [Morse verify a post](https://docs.morsecms.xyz/verify-a-post.md)

## 5. Arc USDC settlement

Runs are funded via `RunEscrow.fundRun` then settled (or refunded) by the operator wallet.

- `escrow_tx_hash` — fund transaction (or mock hash in local mode)
- `settle_tx_hash` / `arc_tx_hash` — settle or refund on Arc testnet
- Morse receipts include `arc_tx_hash` when settlement completes

Verify txs on [Arc testnet explorer](https://explorer.testnet.arc.io).