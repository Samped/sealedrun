import { config as loadEnv } from "dotenv";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import { router } from "./routes.js";
import { seedPlatformCatalog } from "./seed.js";

const here = dirname(fileURLToPath(import.meta.url));
loadEnv({ path: resolve(here, "../.env") });
loadEnv({ path: resolve(here, "../../../.env") });

export const app = express();

const allowedOrigins = (process.env.WEB_ORIGIN || "http://localhost:3000")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, cb) {
      if (!origin) return cb(null, true);
      if (allowedOrigins.includes("*") || allowedOrigins.includes(origin)) {
        return cb(null, true);
      }
      if (origin.endsWith(".vercel.app") && process.env.ALLOW_VERCEL_PREVIEWS !== "false") {
        return cb(null, true);
      }
      return cb(new Error(`Origin ${origin} not allowed by CORS`));
    },
    credentials: true,
  }),
);

app.use(express.json({ limit: "5mb" }));

let seedPromise: Promise<void> | null = null;
app.use((_req, _res, next) => {
  if (!seedPromise) {
    seedPromise = seedPlatformCatalog()
      .then(() => console.log("[sealedrun-api] catalog seeded"))
      .catch((e) => {
        console.warn("[sealedrun-api] seed failed", e);
        seedPromise = null;
      });
  }
  void seedPromise.then(() => next());
});

app.use(router);

export default app;
