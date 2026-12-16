// Generate only the public event templates. Signing with --mode anyone
// sends these workflows to Apple for validation. Never include user data.
import copy from "../src/event-copy.json" with { type: "json" };
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";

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

// The arrival alert: POST to the member's own link, then show Butler's reply.
// The template holds a placeholder; the member pastes their link on import.
export function arrivalShortcut(lang) {
  if (lang !== "zh" && lang !== "en") throw Error("Unknown language");
  const zh = lang === "zh";
  const ids = ["url", "post", "message"].map(() => randomUUID().toUpperCase());
  const ref = (i, OutputName) => ({ Type: "ActionOutput", OutputUUID: ids[i], OutputName });
  const text = (attachment) => ({
    WFSerializationType: "WFTextTokenString",
    Value: { string: "\uFFFC", attachmentsByRange: { "{0, 1}": attachment } },
  });
  return {
    WFWorkflowName: zh ? "Butler 到店通知" : "Butler Arrival",
    WFWorkflowIcon: { WFWorkflowIconStartColor: 463140863, WFWorkflowIconGlyphNumber: 61440 },
    WFWorkflowTypes: [],
    WFWorkflowInputContentItemClasses: [],
    WFWorkflowImportQuestions: [
      {
        ActionIndex: 0,
        Category: "Parameter",
        ParameterKey: "WFURLActionURL",
        DefaultValue: "https://butler.vvtao.app/a/",
        Text: zh
          ? "粘贴你的到店网址（到店链接页面上复制的那一条）"
          : "Paste your arrival URL (the one copied from your arrival link page)",
      },
    ],
    WFWorkflowActions: [
      action("url", { UUID: ids[0], WFURLActionURL: "https://butler.vvtao.app/a/" }),
      action("downloadurl", {
        UUID: ids[1],
        WFURL: text(ref(0, "URL")),
        WFHTTPMethod: "POST",
        ShowHeaders: false,
      }),
      action("getvalueforkey", {
        UUID: ids[2],
        WFInput: { WFSerializationType: "WFTextTokenAttachment", Value: ref(1, "Contents of URL") },
        WFDictionaryKey: "message",
        WFGetDictionaryValueType: "Value",
      }),
      action("notification", {
        WFNotificationActionTitle: "Butler",
        WFNotificationActionBody: text(ref(2, "Dictionary Value")),
      }),
    ],
  };
}

// The arrival alert sent from the member's own phone: one message to the
// Butler line. Butler knows the sender, so the file holds no personal data
// and is the same for everyone. The line number is the public event line.
export const ARRIVED = { zh: "📍 到店了", en: "📍 Arrived" };
export function notifyShortcut(lang, line) {
  if (lang !== "zh" && lang !== "en") throw Error("Unknown language");
  if (!/^\+[1-9]\d{7,14}$/.test(line ?? "")) throw Error("Need the E.164 event line");
  const phone = randomUUID().toUpperCase();
  return {
    WFWorkflowName: lang === "zh" ? "Butler 到店通知" : "Butler Arrival",
    WFWorkflowIcon: { WFWorkflowIconStartColor: 463140863, WFWorkflowIconGlyphNumber: 61440 },
    WFWorkflowTypes: [],
    WFWorkflowInputContentItemClasses: [],
    WFWorkflowImportQuestions: [],
    WFWorkflowActions: [
      action("comment", {
        WFCommentActionText:
          lang === "zh"
            ? "到店时给 Butler 发「📍 到店了」，Butler 会通知家人。想写店名就改成「📍 到 Costco 了」。"
            : "Texts Butler \"📍 Arrived\" so it tells your family. To name the store, change it to \"📍 Arrived at Costco\".",
      }),
      // A Text action: iOS left a Phone Number action's value empty on import.
      action("gettext", {
        UUID: phone,
        WFTextActionText: { Value: { string: line, attachmentsByRange: {} }, WFSerializationType: "WFTextTokenString" },
      }),
      action("sendmessage", {
        IntentAppDefinition: {
          BundleIdentifier: "com.apple.MobileSMS",
          IntentClassName: "INSendMessageIntent",
          Name: "Messages",
          TeamIdentifier: "0000000000",
        },
        ShowWhenRun: false,
        WFSendMessageActionRecipients: {
          Value: { Type: "ActionOutput", OutputUUID: phone, OutputName: "Text" },
          WFSerializationType: "WFTextTokenAttachment",
        },
        WFSendMessageContent: {
          Value: { string: ARRIVED[lang], attachmentsByRange: {} },
          WFSerializationType: "WFTextTokenString",
        },
      }),
    ],
  };
}

const sign = (workflow, file) => {
  const dir = mkdtempSync(join(tmpdir(), "butler-public-"));
  const input = join(dir, file);
  const output = join(dir, "signed-" + file);
  execFileSync("/usr/bin/plutil", ["-convert", "binary1", "-o", input, "-"], {
    input: JSON.stringify(workflow),
  });
  // Signing goes through Apple and fails now and then; retry a few times.
  for (let attempt = 1; ; attempt++) {
    try {
      execFileSync("/usr/bin/shortcuts", ["sign", "--mode", "anyone", "--input", input, "--output", output], {
        timeout: 60000,
        stdio: "pipe",
      });
      break;
    } catch (error) {
      if (attempt >= 4) throw error;
    }
  }
  const data = readFileSync(output);
  if (data.toString("ascii", 0, 4) !== "AEA1") throw Error("Expected signed Apple archive");
  return data;
};

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  if (process.platform !== "darwin" || process.argv[2] !== "--sign")
    throw Error("To sign public templates on macOS, pass --sign");
  const dir = mkdtempSync(join(tmpdir(), "butler-public-"));
  const line = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8").match(/"SANDBOX_LINE": "(\+\d+)"/)[1];
  for (const lang of ["en", "zh"]) {
    const file = "Butler-Notify-" + lang + ".shortcut";
    const dest = new URL("../sandbox-assets/" + file, import.meta.url);
    if (existsSync(dest) && !process.argv.includes("--replace")) continue;
    const data = sign(notifyShortcut(lang, line), file);
    writeFileSync(dest, data);
    console.log(file, data.length, "bytes");
  }
  for (const lang of ["en", "zh"]) {
    const file = "Butler-Arrival-" + lang + ".shortcut";
    const dest = new URL("../sandbox-assets/" + file, import.meta.url);
    if (existsSync(dest) && !process.argv.includes("--replace")) continue;
    const data = sign(arrivalShortcut(lang), file);
    writeFileSync(dest, data);
    console.log(file, data.length, "bytes");
  }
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
