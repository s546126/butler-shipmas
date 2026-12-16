// One pass of the Mac signer for personal arrival Shortcuts. launchd starts
// it every 15 seconds; it takes up to three jobs from Butler, builds and signs
// each Shortcut, checks the signed file still holds the line, coordinates and
// message, uploads it and exits. Nothing stays resident.
//
//   node scripts/signer.mjs            (key in ~/Library/Application Support/ButlerSigner/key)
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { arrivedText, personalShortcut } from "./personal-shortcut.mjs";
import { readSigned, signWorkflow } from "./sign-shortcut.mjs";

const ORIGIN = process.env.BUTLER_ORIGIN ?? "https://butler.vvtao.app";
const key = readFileSync(join(homedir(), "Library/Application Support/ButlerSigner/key"), "utf8").trim();
const headers = { authorization: "Bearer " + key };

// A slow or failed network is normal now and then: log one line, try again
// on the next run.
const res = await fetch(ORIGIN + "/signer/jobs", { headers, signal: AbortSignal.timeout(10000) }).catch((error) => {
  console.error(new Date().toISOString(), "jobs", String(error).slice(0, 120));
  process.exit(0);
});
if (!res.ok) {
  console.error(new Date().toISOString(), "jobs", res.status);
  process.exit(0);
}
const { line, jobs } = await res.json();
for (const job of jobs) {
  const at = new Date().toISOString();
  try {
    const workflow = personalShortcut({ lang: job.lang, name: job.name, line, store: job.place });
    const data = signWorkflow(workflow);
    const back = JSON.stringify(readSigned(data));
    const expected = [line, job.place.lat.toFixed(6), job.place.lon.toFixed(6), JSON.stringify(arrivedText(job.lang, job.name, job.place)).slice(1, -1)];
    if (!expected.every((v) => back.includes(v))) throw Error("signed file lost a value");
    const up = await fetch(ORIGIN + "/signer/jobs/" + job.id, {
      method: "POST",
      headers: { ...headers, "content-type": "application/octet-stream" },
      body: data,
      signal: AbortSignal.timeout(20000),
    });
    console.log(at, "job", job.id.slice(0, 4), "uploaded", up.status);
  } catch (error) {
    console.error(at, "job", job.id.slice(0, 4), "failed", String(error).slice(0, 200));
    await fetch(ORIGIN + "/signer/jobs/" + job.id + "/fail", { method: "POST", headers }).catch(() => {});
  }
}
