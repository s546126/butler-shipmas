import { it, expect, vi, afterEach } from "vitest";
import { workflow } from "../scripts/shortcut.mjs";
import { fixture } from "./setup";
import worker from "../src/index";

// Exercise the generated action graph with synthetic Reminders and a local
// Worker. This checks the bindings and retry behavior, not Apple's importer.
afterEach(() => vi.useRealTimers());

it("Shortcut imports items once per target list, including across links and after interrupted runs", async () => {
  const { say, env, db } = fixture();
  env.EXPORT_ORIGIN = "https://test.invalid";
  // worker.fetch builds its own Store from Date.now(); pin it to the fixture
  // clock so the 10-minute link does not expire depending on wall time.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(db.now * 1000);
  const lists = new Map<
    string,
    { title: string; notes: string; completed?: boolean }[]
  >();
  async function run(sms: string, list: string, stopAfterFirst = false) {
    const input = new URL(
      sms.split("\n").find((l) => l.startsWith("https://"))!,
    ).hash.slice(1);
    const shortcut = workflow(list, env.EXPORT_ORIGIN);
    const actions = shortcut.WFWorkflowActions;
    const picker = shortcut.WFWorkflowImportQuestions[0];
    const dest = actions[picker.ActionIndex];
    expect(dest.WFWorkflowActionIdentifier).toBe(
      "is.workflow.actions.addnewreminder",
    );
    dest.WFWorkflowActionParameters[picker.ParameterKey] = list;
    const values = new Map();
    let item: any;
    const read = (v: any) => {
      if (v.Type === "ExtensionInput") return input;
      if (v.VariableName === "Repeat Item") return item;
      expect(values.has(v.OutputUUID)).toBe(true);
      return values.get(v.OutputUUID);
    };
    const text = (field: any) =>
      field.Value.attachmentsByRange
        ? String(read(field.Value.attachmentsByRange["{0, 1}"]))
        : field.Value.string;
    async function execute(start: number, end: number) {
      for (let i = start; i < end; i++) {
        const {
          WFWorkflowActionIdentifier: id,
          WFWorkflowActionParameters: p,
        } = actions[i];
        if (p.WFControlFlowMode === 0) {
          const last = actions.findIndex(
            (a) =>
              a.WFWorkflowActionParameters.GroupingIdentifier ===
                p.GroupingIdentifier &&
              a.WFWorkflowActionParameters.WFControlFlowMode === 2,
          );
          expect(last).toBeGreaterThan(i);
          if (id.endsWith(".repeat.each")) {
            for (const row of read(p.WFInput.Value)) {
              item = row;
              await execute(i + 1, last);
              if (stopAfterFirst) break;
            }
          } else {
            const value = read(p.WFInput.Variable.Value);
            if (
              (p.WFCondition === 4 && value === p.WFConditionalActionString) ||
              (p.WFCondition === 101 && !value.length)
            )
              await execute(i + 1, last);
          }
          i = last;
          continue;
        }
        switch (id.replace("is.workflow.actions.", "")) {
          case "comment":
            break;
          case "downloadurl": {
            const field = p.WFJSONValues.Value.WFDictionaryFieldValueItems[0];
            expect(p.WFURL).toBe("https://test.invalid/export");
            const response = await worker.fetch(
              new Request(p.WFURL, {
                method: p.WFHTTPMethod,
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  [text(field.WFKey)]: text(field.WFValue),
                }),
              }),
              env,
              {} as any,
            );
            values.set(p.UUID, await response.json());
            break;
          }
          case "getvalueforkey":
            values.set(p.UUID, read(p.WFInput.Value)[p.WFDictionaryKey]);
            break;
          case "gettext":
            values.set(p.UUID, text(p.WFTextActionText));
            break;
          case "filter.reminders": {
            const filter = p.WFContentItemFilter.Value;
            expect(filter.WFActionParameterFilterPrefix).toBe(1);
            const [scope, notes] = filter.WFActionParameterFilterTemplates;
            expect(scope).toMatchObject({ Property: "List", Operator: 4 });
            expect(notes).toMatchObject({ Property: "Notes", Operator: 99 });
            const rows = lists.get(scope.Values.Enumeration.Value) ?? [];
            values.set(
              p.UUID,
              rows.filter((r) => r.notes.includes(text(notes.Values.String))),
            );
            break;
          }
          case "addnewreminder": {
            const target = p.WFCalendarDescriptor;
            if (!lists.has(target)) lists.set(target, []);
            lists
              .get(target)!
              .push({
                title: text(p.WFCalendarItemTitle),
                notes: text(p.WFCalendarItemNotes),
              });
            break;
          }
          default:
            throw Error("Unexpected action " + id);
        }
      }
    }
    await execute(0, actions.length);
  }
  const link = () => say("export shopping list by category");
  await run(await link(), "Home");
  expect(lists.size).toBe(0);
  await say("need 2 bags of rice");
  await say("need milk");
  await say("set store rice = Corner");
  const sms = await link();
  await run(sms, "Home", true);
  expect(lists.get("Home")).toHaveLength(1);
  lists.get("Home")![0].completed = true;
  await run(sms, "Home");
  await run(sms, "Home");
  await run(await link(), "Home");
  await run(await say("export grocery list for Corner"), "Home");
  expect(lists.get("Home")?.map((i) => i.title)).toEqual([
    "rice 2 bag",
    "milk",
  ]);
  await run(sms, "Travel");
  expect(lists.get("Travel")).toHaveLength(2);
  await say("bought milk");
  await say("need milk");
  await run(await link(), "Home");
  expect(lists.get("Home")).toHaveLength(3);
});
