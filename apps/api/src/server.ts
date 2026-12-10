import { app } from "./app.js";

const port = Number(process.env.API_PORT || process.env.PORT || 4000);

app.listen(port, () => {
  console.log(`[sealedrun-api] http://localhost:${port} (TEE_MODE=${process.env.TEE_MODE || "mock"})`);
});
