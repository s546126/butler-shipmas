// Sign a workflow with `shortcuts sign --mode anyone` (macOS only; Apple
// checks the workflow) and read a signed file back to verify what is in it.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function signWorkflow(workflow, tries = 4) {
  const dir = mkdtempSync(join(tmpdir(), "butler-sign-"));
  try {
    const input = join(dir, "in.shortcut"), output = join(dir, "out.shortcut");
    execFileSync("/usr/bin/plutil", ["-convert", "binary1", "-o", input, "-"], { input: JSON.stringify(workflow) });
    for (let attempt = 1; ; attempt++) {
      try {
        execFileSync("/usr/bin/shortcuts", ["sign", "--mode", "anyone", "--input", input, "--output", output], { timeout: 60000, stdio: "pipe" });
        break;
      } catch (error) {
        if (attempt >= tries) throw error;
      }
    }
    const data = readFileSync(output);
    if (data.toString("ascii", 0, 4) !== "AEA1") throw Error("Expected signed Apple archive");
    return data;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Unpack a signed file with the signer's own public key and return the
// workflow as a JSON-like object.
export function readSigned(data) {
  const dir = mkdtempSync(join(tmpdir(), "butler-read-"));
  try {
    const n = data.readUInt32LE(8);
    const auth = execFileSync("/usr/bin/plutil", ["-convert", "xml1", "-o", "-", "-"], { input: data.subarray(12, 12 + n) }).toString();
    const leaf = Buffer.from(auth.match(/<data>([^<]+)<\/data>/)[1].replace(/\s+/g, ""), "base64");
    writeFileSync(join(dir, "leaf.der"), leaf);
    const pem = execFileSync("/usr/bin/openssl", ["x509", "-inform", "der", "-in", join(dir, "leaf.der"), "-pubkey", "-noout"]);
    writeFileSync(join(dir, "pub.pem"), pem);
    writeFileSync(join(dir, "in.shortcut"), data);
    execFileSync("/usr/bin/aea", ["decrypt", "-i", join(dir, "in.shortcut"), "-o", join(dir, "a.aar"), "-sign-pub", join(dir, "pub.pem")]);
    execFileSync("/usr/bin/aa", ["extract", "-i", join(dir, "a.aar"), "-d", join(dir, "x")]);
    return JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", join(dir, "x", "Shortcut.wflow")]).toString());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
