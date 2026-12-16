// A member's own arrival Shortcut: their display name, their store and its
// coordinates, and the Butler line as the recipient. It reads the phone's
// location, works out the distance to the store on the phone and only texts
// Butler within RADIUS_M. Further away it copies the store address and shows
// how to add the "Arrive" automation, which iOS does not let a Shortcut
// create or import. The phone's location never leaves the phone.
import { randomUUID } from "node:crypto";

// The Arrive automation already gates on location; this only guards a
// mistaken store or a manual run. Store entrances are often far from the
// map point at big-box stores, so the radius is generous.
export const RADIUS_M = 500;
const OBJ = "￼";

const uuid = () => randomUUID().toUpperCase();
const text = (parts) => {
  // parts: strings and {OutputUUID, OutputName} references, in order.
  let string = "";
  const attachmentsByRange = {};
  for (const p of parts) {
    if (typeof p === "string") string += p;
    else {
      attachmentsByRange[`{${string.length}, 1}`] = { Type: "ActionOutput", ...p };
      string += OBJ;
    }
  }
  return { Value: { string, attachmentsByRange }, WFSerializationType: "WFTextTokenString" };
};
const ref = (p) => ({ Value: { Type: "ActionOutput", ...p }, WFSerializationType: "WFTextTokenAttachment" });

export function arrivedText(lang, name, store) {
  const where = store.area ? (lang === "zh" ? `${store.brand}（${store.area}店）` : `${store.brand} (${store.area})`) : store.brand;
  return lang === "zh" ? `📍 ${name} 到 ${where}了` : `📍 ${name} arrived at ${where}`;
}

export function personalShortcut({ lang, name, line, store }) {
  if (lang !== "zh" && lang !== "en") throw Error("lang");
  if (!/^\+[1-9]\d{7,14}$/.test(line ?? "")) throw Error("line");
  if (!name || [...name].length > 20) throw Error("name");
  const { lat, lon } = store;
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) throw Error("coordinates");
  const zh = lang === "zh";
  const actions = [];
  const add = (id, params, OutputName) => {
    const UUID = uuid();
    actions.push({ WFWorkflowActionIdentifier: "is.workflow.actions." + id, WFWorkflowActionParameters: { UUID, ...params } });
    return { OutputUUID: UUID, OutputName };
  };
  add("comment", {
    WFCommentActionText: zh
      ? `Butler 到店通知 · ${name} · ${store.brand}\n${store.address}\n在店 ${RADIUS_M} 米内才给 Butler 发消息；定位只在手机上用，不会发出。`
      : `Butler Arrival · ${name} · ${store.brand}\n${store.address}\nTexts Butler only within ${RADIUS_M} m of the store; your location stays on this phone.`,
  });
  const here = add("getcurrentlocation", {}, "Current Location");
  const latOut = add("properties.locations", { WFInput: ref(here), WFContentItemPropertyName: "Latitude" }, "Latitude");
  const lonOut = add("properties.locations", { WFInput: ref(here), WFContentItemPropertyName: "Longitude" }, "Longitude");
  // Equirectangular distance in metres, fine at store scale.
  const kx = (111320 * Math.cos((lat * Math.PI) / 180)).toFixed(3);
  const distance = add(
    "calculateexpression",
    { Input: text(["sqrt(((", lonOut, ` - (${lon.toFixed(6)}))*${kx})^2 + ((`, latOut, ` - (${lat.toFixed(6)}))*110540)^2)`]) },
    "Calculation Result",
  );
  const metres = add("format.number", { WFNumber: ref(distance), WFNumberFormatDecimalPlaces: 0 }, "Formatted Number");
  const group = uuid();
  actions.push({
    WFWorkflowActionIdentifier: "is.workflow.actions.conditional",
    WFWorkflowActionParameters: {
      GroupingIdentifier: group,
      WFControlFlowMode: 0,
      WFCondition: 0,
      WFNumberValue: RADIUS_M,
      WFInput: { Type: "Variable", Variable: ref(distance) },
    },
  });
  const phone = add("gettext", { WFTextActionText: text([line]) }, "Text");
  add("sendmessage", {
    IntentAppDefinition: {
      BundleIdentifier: "com.apple.MobileSMS",
      IntentClassName: "INSendMessageIntent",
      Name: "Messages",
      TeamIdentifier: "0000000000",
    },
    ShowWhenRun: false,
    WFSendMessageActionRecipients: ref(phone),
    WFSendMessageContent: text([arrivedText(lang, name, store)]),
  });
  actions.push({
    WFWorkflowActionIdentifier: "is.workflow.actions.conditional",
    WFWorkflowActionParameters: { GroupingIdentifier: group, WFControlFlowMode: 1 },
  });
  add("setclipboard", { WFInput: text([store.address]) });
  // A notification, not an alert: alerts do not show when the Arrive
  // automation runs in the background.
  add("notification", {
    WFNotificationActionTitle: zh ? `你还不在 ${store.brand} 附近` : `Not at ${store.brand} yet`,
    WFNotificationActionBody: text(
      zh
        ? ["离店约 ", metres, ` 米，没有通知家人。第一次用？地址已复制：快捷指令 → 自动化 → 新建 → 到达，位置里粘贴，选「立即运行」，运行「Butler 到店通知」。`]
        : ["About ", metres, ` m away, so your family was not told. First time? The address is copied: Shortcuts → Automation → New → Arrive, paste it as the location, choose Run Immediately and run "Butler Arrival".`],
    ),
  });
  actions.push({
    WFWorkflowActionIdentifier: "is.workflow.actions.conditional",
    WFWorkflowActionParameters: { GroupingIdentifier: group, WFControlFlowMode: 2 },
  });
  return {
    WFWorkflowName: zh ? "Butler 到店通知" : "Butler Arrival",
    WFWorkflowIcon: { WFWorkflowIconStartColor: 463140863, WFWorkflowIconGlyphNumber: 61440 },
    WFWorkflowTypes: [],
    WFWorkflowInputContentItemClasses: [],
    WFWorkflowImportQuestions: [],
    WFWorkflowActions: actions,
  };
}
