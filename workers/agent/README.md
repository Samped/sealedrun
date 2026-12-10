# http_worker agent template

Pinned compose hash: `sha256:fa3528d9da82d131d37d7e99f4958d72d0b7f5b083ccc835876024bb93031a9b` (live Phala CVM `dstack-app-zoyo3`; see `manifest.json`).

## Local sidecar

```bash
cd workers/agent
npm install
npx tsx server.ts
```

Set in API `.env`:

```
TEE_MODE=phala
PHALA_WORKER_URL=http://localhost:4100
```

## Phala Cloud

1. Build and push the Docker image from this directory.
2. Deploy as a CVM with the compose hash registered in SealedRun templates.
3. Point `PHALA_WORKER_URL` at the deployed ingress.

Secrets are unsealed only inside the combined trust boundary (API passes ciphertext; production should use Phala KMS sealing).