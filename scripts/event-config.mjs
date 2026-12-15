import { readFileSync, writeFileSync } from "node:fs";
const read = (name) =>
  JSON.parse(readFileSync(name, "utf8").replace(/,\s*([}\]])/g, "$1"));
const release = read("wrangler.jsonc");
const stage = read("wrangler.opc.local.jsonc");
const db = stage.hyperdrive?.find((item) => item.binding === "HYPERDRIVE");
if (
  stage.name !== "butler-opc-stage" ||
  !db ||
  !/^[a-f0-9]{32}$/.test(db.id) ||
  /^0+$/.test(db.id)
)
  throw Error("Missing OPC trial binding");
if (
  release.name !== "butler" ||
  release.main !== "src/event.ts" ||
  release.d1_databases ||
  release.triggers?.crons?.length
)
  throw Error("Expected the event-only Worker");
release.hyperdrive = [{ binding: "HYPERDRIVE", id: db.id, remote: true }];
release.vars.SANDBOX_ENABLED = "true";
writeFileSync(
  "wrangler.event.local.jsonc",
  JSON.stringify(release, null, 2) + "\n",
  { mode: 0o600 },
);
