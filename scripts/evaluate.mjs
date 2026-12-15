// Opt-in: exercises the same pipeline against the remote AI binding, never D1 or Linq.
import { getPlatformProxy } from "wrangler";
import { build } from "esbuild";
import cases from "../tests/utterances.json" with { type: "json" };
if (process.env.BUTLER_LIVE_EVAL !== "1") {
  console.log("Set BUTLER_LIVE_EVAL=1 to use Workers AI.");
  process.exit(0);
}
const { outputFiles } = await build({
  entryPoints: ["src/parser.ts"],
  bundle: true,
  format: "esm",
  write: false,
});
const { interpret } = await import(
  "data:text/javascript;base64," +
    Buffer.from(outputFiles[0].contents).toString("base64")
);
const proxy = await getPlatformProxy({
  persist: false,
  envFiles: [],
  remoteBindings: true,
});
let rawMatches = 0,
  correct = 0,
  langs = 0,
  attempts = 0,
  modelOK = 0,
  success = 0,
  processed = 0,
  exhausted = false;
const queue = cases.map((c, i) => ({ ...c, id: i + 1 }));
async function consume() {
  while (queue.length && !exhausted) {
    const { text, expected, mock, id } = queue.shift();
    let ran = false,
      ok = false,
      raw;
    const AI = {
      async run(...args) {
        ran = true;
        attempts++;
        try {
          const res = await proxy.env.AI.run(...args);
          ok = !!res.choices?.[0]?.message?.content;
          try {
            raw = JSON.parse(res.choices[0].message.content).intent;
          } catch {}
          return res;
        } catch (e) {
          if (/quota|neuron|daily allocation|insufficient/i.test(String(e)))
            exhausted = true;
          throw e;
        }
      },
    };
    const p = await interpret(text, { AI });
    processed++;
    correct += +(p.intent === expected);
    langs += +(p.lang === mock.language);
    rawMatches += +(ok && raw === mock.intent);
    success += +ok;
    modelOK += +(ran && p.intent === expected);
    if (p.intent !== expected || p.lang !== mock.language)
      console.log({ id, got: p.intent, expected, language: p.lang, ran, ok });
  }
}
try {
  await Promise.all([consume(), consume()]);
  console.log({
    processed,
    correct,
    accuracy: ((100 * correct) / processed).toFixed(1) + "%",
    langs,
    attempts,
    success,
    rawMatches,
    modelOK,
    exhausted,
  });
} finally {
  await proxy.dispose();
}
