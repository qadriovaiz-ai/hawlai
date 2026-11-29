// Approving on WhatsApp with a tap — 29 November 2026.
//
// THE TYPED CODE STAYS THE ONE WAY A DECISION IS MADE. A button is a second
// way IN: once a tap passes the checks below, it is turned into exactly the
// "haan 3A4F" a typed reply would be, and goes through the same pool, the
// same resolver and the same applyApprovalDecision (lib/whatsapp/pendingReply).
// Nothing here approves anything.
//
// ─────────────────────────────────────────────────────────────────────
// TWO CHECKS, BOTH REQUIRED, BEFORE A TAP COUNTS
// ─────────────────────────────────────────────────────────────────────
//
// 1. THE MESSAGE. Meta returns its own id for every message sent, and a
//    tap comes back with that id as `context.id`. The id of the latest card
//    for an approval is stored on its row (`whatsapp_message_id`, migration
//    252). A tap on any other message — an older card, a forwarded one — is
//    refused. Nobody but Meta writes `context.id`, and the webhook's
//    signature proves it came from Meta.
//
// 2. THE CONTENT. Each button carries a digest of what the card was about:
//    the approval's id, action type, amount and its full action_details,
//    which hold the exact words shown (requestApproval stores them). The row
//    is read FRESH on a tap and the digest recomputed. If anything differs,
//    the tap is refused and the card sent again as it now stands.
//
//    NOT `updated_at`, as first specified: pending_approvals has no such
//    column (checked against the live table, 29 Nov 2026), and a timestamp
//    would only say THAT a row changed, while the details say WHAT. Nothing
//    in the code edits action_details after a card is made today; this is
//    the check that keeps it true if something ever does.
//
// FAILS CLOSED. A row with no stored message id (before migration 252, or a
// send whose id couldn't be saved) refuses every tap. The card always shows
// its code too, so the owner is never left without a way to answer.

import { createHash } from "node:crypto";
import { normalizePhoneNumber } from "./gupshupClient";
import { approvalCode } from "./approvalReply";
import { BUTTON_LIMITS, type ReplyButtons } from "./metaClient";

export type ApprovalRow = {
  id: string;
  dealership_id: string;
  action_type: string | null;
  amount: number | null;
  action_details: unknown;
  status: string;
  whatsapp_message_id?: string | null;
  /** Why it closed, when it did — said back to a tap on it. */
  rejection_reason?: string | null;
};

/** JSON with keys in a fixed order, so the same content always hashes the same. */
function canonical(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** 8 hex characters standing for everything the card was about. */
export function cardDigest(row: Pick<ApprovalRow, "id" | "action_type" | "amount" | "action_details">): string {
  const amount = row.amount === null || row.amount === undefined ? null : Number(row.amount);
  const material = canonical({ id: String(row.id), type: row.action_type ?? null, amount, details: row.action_details ?? null });
  return createHash("sha256").update(material).digest("hex").slice(0, 8);
}

export type TapChoice = "yes" | "no" | "info";

/** What a button carries: "appr:yes:<approval id>:<digest>". */
export function buttonId(choice: TapChoice, approvalId: string, digest: string): string {
  return `appr:${choice}:${approvalId}:${digest}`;
}

const PAYLOAD = /^appr:(yes|no|info):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([0-9a-f]{8})$/;

/** Only our own exact shape. Anything else is not a decision and is not guessed at. */
export function parseApprovalTap(payload: string): { choice: TapChoice; approvalId: string; digest: string } | null {
  const m = PAYLOAD.exec(String(payload ?? "").trim());
  return m ? { choice: m[1] as TapChoice, approvalId: m[2], digest: m[3] } : null;
}

/** Room left in the card's text once the heading and the closing line are in. */
const BODY_ROOM = BUTTON_LIMITS.body - 64;

/**
 * The card for one approval: what it will do, three buttons at most, and
 * the code in the footer for anyone who'd rather type it (or say it).
 *
 * "Details" appears only when the description didn't fit, and it answers
 * with the Approvals page — it never pours more text into the chat.
 */
export function approvalCard(row: Pick<ApprovalRow, "id" | "action_type" | "amount" | "action_details">, what: string): ReplyButtons {
  const code = approvalCode(row.id);
  const digest = cardDigest(row);
  const said = String(what ?? "").trim() || "The change above.";
  const cut = said.length > BODY_ROOM;
  const shown = cut ? `${said.slice(0, BODY_ROOM - 1).trimEnd()}…` : said;
  return {
    body: `Waiting for your OK (${code}):\n\n${shown}\n\nNothing changes until you tap.`,
    footer: `Or reply "haan ${code}" / "nahi ${code}"`,
    buttons: [
      { id: buttonId("yes", row.id, digest), title: "Approve" },
      { id: buttonId("no", row.id, digest), title: "Reject" },
      ...(cut ? [{ id: buttonId("info", row.id, digest), title: "Details" }] : []),
    ],
  };
}

/**
 * A social post's card: the exact words that will be posted, and its
 * buttons. Null when the words don't fit Meta's limit — the typed-code
 * message is sent instead, because a post must never be approved from a
 * shortened version of itself.
 */
export function postCard(row: Pick<ApprovalRow, "id" | "action_type" | "amount" | "action_details">, text: string): ReplyButtons | null {
  const code = approvalCode(row.id);
  const digest = cardDigest(row);
  if (!text.trim() || text.length > BUTTON_LIMITS.body) return null;
  return {
    body: text,
    footer: `Or reply "haan ${code}" / "nahi ${code}"`,
    buttons: [
      { id: buttonId("yes", row.id, digest), title: "Post it" },
      { id: buttonId("no", row.id, digest), title: "Don't post" },
    ],
  };
}

/** The words a card shows for a row, read from what requestApproval stored. */
export function cardTextFromRow(row: Pick<ApprovalRow, "action_type" | "action_details">): string {
  const d = (row.action_details ?? {}) as Record<string, unknown>;
  const pick = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  return pick(d.cardLine) ?? pick(d.confirm) ?? pick(d.expect_text) ?? String(row.action_type ?? "an action").replace(/_/g, " ");
}

export type TapCheck =
  | { ok: true }
  | { ok: false; reason: "not_waiting" | "decided" | "other_message" | "changed"; said: string; resend: boolean };

/**
 * May this tap be acted on? Both checks, in order, against the row as it
 * is NOW. The caller has already proved the tapper is this business's
 * verified number.
 */
export function checkTap(
  row: ApprovalRow | null,
  tap: { dealershipId: string; contextId: string | null; digest: string }
): TapCheck {
  // ANOTHER BUSINESS'S CARD READS EXACTLY LIKE A MISSING ONE: nothing about
  // it is confirmed to someone who doesn't own it.
  if (!row || row.dealership_id !== tap.dealershipId) {
    return { ok: false, reason: "not_waiting", said: "That card isn't waiting any more, so nothing was done.", resend: false };
  }
  const code = approvalCode(row.id);
  if (row.status !== "pending") {
    return {
      ok: false,
      reason: "decided",
      said:
        row.status === "approved"
          ? `${code} was already approved, so nothing was done again.`
          : /^Replaced by a newer request/.test(String(row.rejection_reason ?? ""))
            ? `${code} isn't waiting any more: ${row.rejection_reason}`
            : `${code} is already ${row.status}, so nothing was done.`,
      resend: false,
    };
  }
  // LAYER 1. Both must be present and equal — a missing id on either side
  // is a refusal, never a pass.
  const stored = typeof row.whatsapp_message_id === "string" ? row.whatsapp_message_id : "";
  if (!stored || !tap.contextId || tap.contextId !== stored) {
    return {
      ok: false,
      reason: "other_message",
      said: `That button is on an older message, so nothing was done. Use the latest card for ${code}, or reply "haan ${code}" to approve it.`,
      resend: false,
    };
  }
  // LAYER 2.
  if (cardDigest(row) !== tap.digest) {
    return { ok: false, reason: "changed", said: `${code} has changed since I showed it to you, so nothing was done. Here it is as it stands now:`, resend: true };
  }
  return { ok: true };
}

export type InteractiveTap = { phone: string; payload: string; title: string; contextId: string | null };

/**
 * Reply-button and list taps in a Meta webhook body. Template quick-reply
 * taps (`type: "button"`) are NOT read here — Seller Mode's payment buttons
 * keep their own reader (lib/whatsapp/paymentButton), unchanged.
 */
export function readInteractiveTaps(body: any): InteractiveTap[] {
  const taps: InteractiveTap[] = [];
  for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      if (change?.field && change.field !== "messages") continue;
      for (const m of Array.isArray(change?.value?.messages) ? change.value.messages : []) {
        if (m?.type !== "interactive") continue;
        const reply = m?.interactive?.button_reply ?? m?.interactive?.list_reply;
        const from = typeof m?.from === "string" ? m.from.trim() : "";
        const payload = typeof reply?.id === "string" ? reply.id.trim() : "";
        if (!from || !payload) continue;
        taps.push({
          phone: normalizePhoneNumber(from),
          payload,
          title: typeof reply?.title === "string" ? reply.title.slice(0, 40) : "a button",
          contextId: typeof m?.context?.id === "string" && m.context.id.trim() ? m.context.id.trim() : null,
        });
      }
    }
  }
  return taps;
}

/**
 * Record which WhatsApp message holds an approval's buttons — null clears it.
 *
 * THE ONLY WRITE TO pending_approvals ANYWHERE ON THE WHATSAPP PATH, and it
 * can touch one column: never the status, never what the card says. The
 * webhook decides nothing by writing rows (applyApprovalDecision does), and
 * this keeps it that way. Only a PENDING row is written. Returns the error
 * message, or null when it was saved.
 */
export async function storeCardMessageId(supabase: any, approvalId: string, messageId: string | null): Promise<string | null> {
  const { error } = await supabase.from("pending_approvals").update({ whatsapp_message_id: messageId }).eq("id", approvalId).eq("status", "pending");
  return error ? String(error.message ?? "couldn't be saved") : null;
}

/** The typed reply a passed tap stands for — the one the resolver already understands. */
export function tapAsTyped(choice: "yes" | "no", approvalId: string): string {
  return `${choice === "yes" ? "haan" : "nahi"} ${approvalCode(approvalId)}`;
}
