// Bundles @arcadiasystems/morse-cli into one ESM file (plus its Walrus WASM) so the
// Vercel serverless function can run it with `node`, without depending on global installs.
import { createRequire } from "node:module";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, "..", "morse-runtime");
const req = createRequire(import.meta.url);

const cliPkg = req.resolve("@arcadiasystems/morse-cli/package.json");
const cliEntry = path.join(path.dirname(cliPkg), "dist", "index.js");
// walrus-wasm has a restricted "exports" map, so locate it from the hoisted monorepo node_modules.
const wasmSrc = path.resolve(here, "..", "..", "..", "node_modules", "@mysten", "walrus-wasm", "nodejs", "walrus_wasm_bg.wasm");

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [cliEntry],
  outfile: path.join(outDir, "morse-cli.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  logLevel: "warning",
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; import { fileURLToPath as __f2p } from 'node:url'; import { dirname as __dn } from 'node:path'; const require = __cr(import.meta.url); const __filename = __f2p(import.meta.url); const __dirname = __dn(__filename);",
  },
});
copyFileSync(wasmSrc, path.join(outDir, "walrus_wasm_bg.wasm"));

// Walrus UploadRelayClient / StorageNodeClient default to 30s, which aborts
// startBlobUpload under testnet load. Raise to 120s in the bundled CLI.
const cliOut = path.join(outDir, "morse-cli.mjs");
const { readFileSync, writeFileSync } = await import("node:fs");
const bundled = readFileSync(cliOut, "utf8");
const patched = bundled.replaceAll(
  "this.#timeout = timeout ?? 3e4",
  "this.#timeout = timeout ?? 12e4",
);
writeFileSync(cliOut, patched);
console.log("[bundle-morse] wrote", outDir, "(relay timeout patched to 120s)");
