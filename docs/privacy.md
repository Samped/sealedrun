# SealedRun privacy policy (summary)

**Last updated:** 2026-12-09

## What we collect

- Email address for authentication (OTP).
- Agent profile metadata (template id, compose hash, display name, catalog visibility, pricing).
- Run tasks, summaries, attestation bundles, and payment status.
- **Sealed secrets:** API keys encrypted with keys derived from your session secret and compose hash. Operators with server access cannot decrypt without the sealing key material in environment configuration.
- Wallet addresses involved in Arc USDC escrow funding (on-chain public data).

## What we do not do

- Sell personal data.
- Use your sealed secrets outside the attested worker path for that agent profile.

## Third parties

- **OpenAI** (optional): when your sealed `OPENAI_API_KEY` is used inside a run.
- **Phala Cloud** (optional): when `TEE_MODE=phala` for confidential execution.
- **Morse / Walrus / Sui** (optional): public receipt JSON when Morse env vars are set — includes compose hash, action log root, and Arc settle tx when available.
- **Arc testnet**: USDC pay-per-run escrow settlement via `RunEscrow` / `AgentRegistry` contracts.

## Retention

Runs and agents persist until you delete your account (contact support). SQLite/Postgres backups follow your deployment policy.

## Contact

Set `SUPPORT_EMAIL` in your self-hosted deployment.
