// Each WhatsApp delivery acted on once — F0 of
// docs/PLAN-WHATSAPP-SOCIAL-POSTS.md, 29 November 2026.
//
// THE BUG (verified in the live records, 28 Nov 2026): one "instagram post
// banao" became five posts, five replies and five AI runs. The webhook did
// all its work (20-35 seconds) before answering Meta; Meta took the
// silence for a failed delivery and sent it again, four more times.
//
// TWO PARTS, because either alone leaves a hole:
//   1. ANSWER AT ONCE. The work runs after the reply (Next's `after()`),
//      so Meta has no reason to resend.
//   2. CLAIM THE MESSAGE IDS FIRST (migration 251). A resend is the same
//      delivery with the same ids; if every id is already claimed, nothing
//      runs. This holds even when a resend comes for some other reason.
//
// FAILS OPEN. A claim that cannot be written at all — the table missing
// before the migration runs, the database briefly down — lets the message
// through, as before this fix. A dropped message is worse than a
// duplicate reply: the owner would never know it was not heard.

import { after } from "next/server";

/** Every message id in a delivery — text, photo, button, anything with an id. */
export function readMessageIds(body: any, provider: "meta" | "gupshup"): string[] {
  const ids: string[] = [];
  const add = (v: unknown) => {
    if (typeof v === "string" && v.trim()) ids.push(v.trim().slice(0, 200));
  };
  if (provider === "meta") {
    for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
      for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
        for (const m of Array.isArray(change?.value?.messages) ? change.value.messages : []) add(m?.id);
      }
    }
  } else {
    add(body?.payload?.id ?? body?.id);
  }
  return [...new Set(ids)];
}

/**
 * "new" when anything in this delivery has not been seen before (or when
 * nothing could be checked); "repeat" only when EVERY id was already
 * claimed — a resend of a delivery already being handled.
 */
export async function claimDelivery(service: any, ids: string[]): Promise<"new" | "repeat"> {
  if (!ids.length) return "new"; // receipts and status updates carry no message
  let fresh = 0;
  for (const id of ids) {
    const { error } = await service.from("whatsapp_inbound_messages").insert({ message_id: id });
    if (!error) {
      fresh += 1;
      continue;
    }
    if (error.code === "23505") continue; // already claimed: a resend
    // Anything else: the claim could not be checked. Through, as before.
    console.error(`[whatsapp] couldn't claim a message id, handling it anyway: ${error.message}`);
    fresh += 1;
  }
  return fresh > 0 ? "new" : "repeat";
}

/**
 * Run `work` after the response has gone to the provider. Outside a request
 * (tests, scripts) `after` throws — then the work runs here, inline, so
 * nothing is ever skipped.
 */
export async function afterResponse(work: () => Promise<void>): Promise<void> {
  try {
    after(work);
  } catch {
    await work();
  }
}
