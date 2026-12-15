// Native Shortcuts source in property-list JSON. See SHOPPING_EXPORT.md for
// local conversion, signing and binding both list pickers on the phone.
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

export function workflow(list, origin = "https://butler.vvtao.app") {
  if (!list?.trim() || new URL(origin).protocol !== "https:")
    throw Error("Provide a Reminders list name and an HTTPS origin");
  const actions = [];
  function action(id, params, OutputName) {
    const UUID = randomUUID().toUpperCase();
    actions.push({
      WFWorkflowActionIdentifier: "is.workflow.actions." + id,
      WFWorkflowActionParameters: { UUID, ...params },
    });
    return { Type: "ActionOutput", OutputUUID: UUID, OutputName };
  }
  const serialized = (WFSerializationType, Value) => ({
    WFSerializationType,
    Value,
  });
  const ref = (variable) => serialized("WFTextTokenAttachment", variable);
  const text = (value) =>
    serialized(
      "WFTextTokenString",
      typeof value === "string"
        ? { string: value }
        : { string: "\uFFFC", attachmentsByRange: { "{0, 1}": value } },
    );
  const get = (input, key) =>
    action(
      "getvalueforkey",
      {
        WFInput: ref(input),
        WFDictionaryKey: key,
        WFGetDictionaryValueType: "Value",
      },
      "Dictionary Value",
    );
  function block(id, params) {
    const GroupingIdentifier = randomUUID().toUpperCase();
    action(id, { GroupingIdentifier, WFControlFlowMode: 0, ...params });
    return () => action(id, { GroupingIdentifier, WFControlFlowMode: 2 });
  }
  const when = (input, condition, fields) =>
    block("conditional", {
      WFInput: { Type: "Variable", Variable: ref(input) },
      WFCondition: condition,
      ...fields,
    });

  action("comment", {
    WFCommentActionText:
      "Select the same list in Find Reminders and Add New Reminder before running: " +
      list,
  });
  const response = action(
    "downloadurl",
    {
      WFURL: new URL("/export", origin).href,
      WFHTTPMethod: "POST",
      WFHTTPBodyType: "JSON",
      WFJSONValues: serialized("WFDictionaryFieldValue", {
        WFDictionaryFieldValueItems: [
          {
            WFItemType: 0,
            WFKey: text("token"),
            WFValue: text({ Type: "ExtensionInput" }),
          },
        ],
      }),
    },
    "Contents of URL",
  );
  const version = action(
    "gettext",
    { WFTextActionText: text(get(response, "version")) },
    "Text",
  );
  const endVersion = when(version, 4, { WFConditionalActionString: "1" });
  const endLoop = block("repeat.each", {
    WFInput: ref(get(response, "items")),
  });
  const item = { Type: "Variable", VariableName: "Repeat Item" };
  const title = get(item, "title");
  const marker = get(item, "marker");
  const matches = action(
    "filter.reminders",
    {
      WFContentItemFilter: serialized("WFContentPredicateTableTemplate", {
        WFActionParameterFilterPrefix: 1,
        WFContentPredicateBoundedDate: false,
        WFActionParameterFilterTemplates: [
          {
            Operator: 4,
            Property: "List",
            Removable: true,
            Values: {
              Enumeration: serialized("WFStringSubstitutableState", list),
            },
          },
          {
            Operator: 99,
            Property: "Notes",
            Removable: true,
            Values: { String: text(marker) },
          },
        ],
      }),
    },
    "Reminders",
  );
  const endMissing = when(matches, 101);
  const listPicker = actions.length;
  action("addnewreminder", {
    WFCalendarItemTitle: text(title),
    WFCalendarItemNotes: text(marker),
    WFAlertEnabled: "No Alert",
  });
  endMissing();
  endLoop();
  endVersion();
  return {
    WFWorkflowName: "Butler Shopping",
    WFWorkflowInputContentItemClasses: ["WFStringContentItem"],
    WFWorkflowTypes: [],
    WFWorkflowImportQuestions: [
      {
        ActionIndex: listPicker,
        Category: "Parameter",
        ParameterKey: "WFCalendarDescriptor",
        Text: "Choose the same Reminders list as Find Reminders (" + list + ")",
      },
    ],
    WFWorkflowActions: actions,
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(
    JSON.stringify(workflow(process.argv[2], process.argv[3]), null, 2),
  );
