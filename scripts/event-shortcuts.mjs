// Generate only the public event templates. Signing with --mode anyone
// sends these workflows to Apple for validation. Never include user data.
import copy from "../src/event-copy.json" with { type: "json" };
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function action(name, parameters) {
  return {
    WFWorkflowActionIdentifier: "is.workflow.actions." + name,
    WFWorkflowActionParameters: parameters,
  };
}

export function tripShortcut(lang, arrive) {
  if (!Object.hasOwn(copy, lang)) throw Error("Unknown language");
  const name =
    lang === "zh"
      ? arrive
        ? "到店查清单"
        : "离店提醒拍照"
      : arrive
        ? "Arrive"
        : "Leave";
  // Resolve the current SMS destination on the public page. The fragment
  // stays in the browser and no shortcut can send a message on its own.
  const url = "https://butler.vvtao.app/?lang=" + lang + "#at-store";
  const actions = arrive
    ? [
        action("url", { WFURLActionURL: url }),
        action("openurl", { WFURL: url }),
      ]
    : [
        action("notification", {
          WFNotificationActionTitle: "Butler",
          WFNotificationActionBody: copy[lang].reminder,
        }),
      ];
  return {
    WFWorkflowName: "Butler " + name,
    WFWorkflowIcon: {
      WFWorkflowIconStartColor: arrive ? 463140863 : 4274264319,
      WFWorkflowIconGlyphNumber: 61440,
    },
    WFWorkflowTypes: [],
    WFWorkflowInputContentItemClasses: [],
    WFWorkflowImportQuestions: [],
    WFWorkflowActions: actions,
  };
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  if (process.platform !== "darwin" || process.argv[2] !== "--sign")
    throw Error("To sign public templates on macOS, pass --sign");
  const dir = mkdtempSync(join(tmpdir(), "butler-public-"));
  for (const lang of Object.keys(copy)) {
    for (const arrive of [true, false]) {
      const file =
        "Butler-" + (arrive ? "Arrive" : "Leave") + "-" + lang + ".shortcut";
      const dest = new URL("../sandbox-assets/" + file, import.meta.url);
      if (existsSync(dest) && !process.argv.includes("--replace")) continue;
      const input = join(dir, file);
      const output = join(dir, "signed-" + file);
      execFileSync(
        "/usr/bin/plutil",
        ["-convert", "binary1", "-o", input, "-"],
        {
          input: JSON.stringify(tripShortcut(lang, arrive)),
        },
      );
      execFileSync(
        "/usr/bin/shortcuts",
        ["sign", "--mode", "anyone", "--input", input, "--output", output],
        { timeout: 60000 },
      );
      const data = readFileSync(output);
      if (data.toString("ascii", 0, 4) !== "AEA1")
        throw Error("Expected signed Apple archive");
      writeFileSync(dest, data);
      console.log(file, data.length, "bytes");
    }
  }
}
