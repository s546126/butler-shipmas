import { it, expect } from "vitest";
import { personalShortcut, RADIUS_M } from "../scripts/personal-shortcut.mjs";

const store = { brand: "Costco", area: "Mountain View", address: "1000 N Rengstorff Ave", lat: 37.4214, lon: -122.096 };

it("embeds the member, the store and the line, and warns with a notification beyond 500 m", () => {
  expect(RADIUS_M).toBe(500);
  const wf = personalShortcut({ lang: "zh", name: "V", line: "+14152946273", store });
  const ids = wf.WFWorkflowActions.map((a: any) => a.WFWorkflowActionIdentifier.replace("is.workflow.actions.", ""));
  expect(ids).toContain("notification");
  expect(ids).not.toContain("alert");
  const s = JSON.stringify(wf);
  expect(s).toContain("+14152946273");
  expect(s).toContain("📍 V 到 Costco（Mountain View店）了");
  expect(s).toContain('"WFNumberValue":500');
  expect(s).toContain("37.421400");
});
