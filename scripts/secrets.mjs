// Run from worker/ with Node 24. Only send nonempty, explicitly allowed secrets.
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { spawnSync } from "node:child_process";

const env = parseEnv(
  readFileSync(new URL("../../.env", import.meta.url), "utf8"),
);
for (const key of ["LINQ_WEBHOOK_SECRET", "LINQ_API_KEY"]) {
  if (!env[key]) throw new Error("Missing " + key);
}
for (const key of [
  "LINQ_WEBHOOK_SECRET",
  "LINQ_API_KEY",
  "INSTACART_API_KEY",
  "LLM_BASE_URL",
  "LLM_MODEL",
  "LLM_API_KEY",
]) {
  if (!env[key]) continue;
  const result = spawnSync("npx", ["wrangler", "secret", "put", key], {
    input: env[key],
    stdio: ["pipe", "pipe", "pipe"],
  });
  if (result.status !== 0) throw new Error("Upload failed for " + key);
  console.log("Uploaded " + key);
}
