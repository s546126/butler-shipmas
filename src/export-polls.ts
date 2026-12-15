import type { Member, Store } from "./core";
import { optionText, type Menu } from "./export-menu";
import type { EventData } from "./service";

// Linq's 2026-02-03 vote webhook reports one option per event, not a final tally.
export function inboundVote(e: EventData) {
  const d = e?.data;
  if (
    e?.event_type !== "poll.vote.added" ||
    d?.direction !== "inbound" ||
    d.is_from_me ||
    d.service !== "iMessage" ||
    d.chat?.is_group !== false ||
    d.chat.health_status?.status === "OPTED_OUT" ||
    d.sender_handle?.is_me !== false ||
    !d.chat.id ||
    !d.sender_handle.handle ||
    !d.message_id ||
    !d.option_id
  )
    return;
  return {
    handle: d.sender_handle.handle,
    chat: d.chat.id,
    poll: d.message_id,
    option: d.option_id,
  };
}

interface PollEnvelope {
  chat_id: string;
  message_id: string;
  poll: { options: { text: string; option_id: string }[] };
}

// Always send the numbered text first. A successful create only confirms
// acceptance, and an iMessage capability check cannot confirm an iOS version
// or poll support.
export async function offerPoll(
  db: Store,
  m: Member,
  menu: Menu,
  e: EventData,
) {
  const { LINQ_API_KEY, LINQ_EXPORT_POLLS } = db.env;
  if (
    menu.options.length < 2 ||
    !LINQ_API_KEY ||
    LINQ_EXPORT_POLLS !== "true" ||
    e.data?.service !== "iMessage" ||
    // 2026-02-03 payloads carry data.chat.is_group; 2025-01-01 ones data.is_group.
    (e.data.chat?.is_group ?? e.data.is_group) !== false
  )
    return;
  const post = (path: string, data: unknown) =>
    fetch("https://api.linqapp.com/api/partner/v3/" + path, {
      method: "POST",
      // workerd rejects redirect:"error" without the fetch_redirect_error flag;
      // "manual" keeps a 3xx from being followed and fails the ok checks below.
      redirect: "manual",
      signal: AbortSignal.timeout(4000),
      headers: {
        authorization: "Bearer " + LINQ_API_KEY,
        "content-type": "application/json",
      },
      body: JSON.stringify(data),
    });
  try {
    const check = await post("capability/check_imessage", {
      address: m.handle,
    });
    if (!check.ok) return;
    const capability = await check.json<{
      address: string;
      available: boolean;
      selected_service?: string;
    }>();
    if (
      capability.available !== true ||
      capability.address !== m.handle ||
      (capability.selected_service &&
        capability.selected_service !== "iMessage")
    )
      return;
    const active = await db
      .stmt(
        `SELECT 1 FROM shopping_choices c JOIN members m ON c.handle=m.handle
       WHERE c.id=? AND c.expires_at>? AND m.opted_out=0 AND m.household_id=c.household_id AND m.chat_id=c.chat_id`,
        menu.id,
        db.now,
      )
      .first();
    if (!active) return;
    const labels = menu.options.map(optionText);
    const response = await post(
      "chats/" + encodeURIComponent(m.chat_id) + "/polls",
      {
        poll: {
          idempotency_key: menu.id,
          options: labels.map((text) => ({ text })),
        },
      },
    );
    // Linq documents 200 for POST /v3/chats/{chatId}/polls; tolerate other 2xx.
    if (!response.ok) return;
    const { message_id, chat_id, poll } = await response.json<PollEnvelope>();
    if (
      chat_id !== m.chat_id ||
      !message_id ||
      poll.options.length !== labels.length
    )
      return;
    // Match immutable original labels, never rely on API order or accept appended options.
    const ids = labels.map(
      (text) => poll.options.find((o) => o.text === text)?.option_id,
    );
    if (
      ids.some((id) => typeof id !== "string" || !id) ||
      new Set(ids).size !== ids.length
    )
      return;
    await db.run(
      "UPDATE shopping_choices SET poll_id=?,option_ids=? WHERE id=?",
      message_id,
      JSON.stringify(ids),
      menu.id,
    );
  } catch (err) {
    // Timeouts, unavailable accounts and malformed responses keep the numeric path intact.
    console.warn(
      "butler.export_poll_unavailable",
      err instanceof Error ? err.name : typeof err,
    );
  }
}
