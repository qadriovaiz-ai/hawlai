// P1 19b — dead-letter detection for pending_approvals. Nothing
// before this ever surfaced a request sitting unactioned for days —
// it just aged silently in the queue. approval_pending has been a
// reserved NotificationKind since migration 106 but was never
// actually emitted anywhere until this.

import { emitNotification } from "../notifications/emit";
import { humanizeActionType } from "../approvalLabels";
import { formatCurrency } from "../utils";

/**
 * When the owner is reminded. 12 hours since 29 Nov 2026 — halfway to the
 * 24-hour close below. At 48 it would never fire: the card is gone first.
 */
const STALE_THRESHOLD_HOURS = 12;

/**
 * After this long with nobody deciding, the request is closed.
 *
 * 24 HOURS, THE FOUNDER'S DECISION OF 29 NOV 2026 (it was fourteen days):
 * "approval ka matlab hi nahi rahta itne din baad". The daily run closes
 * what nobody decided, and because it runs once a day, the 24 hours are
 * ALSO enforced at the moment of approving (lib/approvals/decide.ts): a
 * card past it closes then and does nothing, so "24 hours" never quietly
 * means 47.
 *
 * WHY IT NEEDS TO CLOSE AT ALL. Notifying was the whole of this file:
 * after two days the owner was told, and then the row sat pending
 * forever. One card on a live account has been waiting since September,
 * and a card from weeks ago is not a decision anybody still wants to
 * take — the price it quotes has moved, the campaign it names may be
 * finished. Approving it would apply yesterday's intent to today's
 * business, which is the same staleness the publish executor already
 * refuses one step later.
 *
 * Fourteen days: long enough that a holiday does not lose work, short
 * enough that the queue means something.
 */
export const EXPIRE_AFTER_HOURS = 24;

/** Words for the reason an approval closed. */
const EXPIRED_REASON = `Nobody decided within ${EXPIRE_AFTER_HOURS} hours, so this closed itself. Ask again and Hawlai will rebuild it against today's figures.`;

/**
 * Has this approval outlived its window? An unreadable creation time is
 * NOT treated as expired: closing a live card on a missing value would
 * refuse something the owner just asked for.
 */
export function isPastExpiry(createdAt: unknown, now: number = Date.now()): boolean {
  const made = new Date(String(createdAt ?? "")).getTime();
  if (!Number.isFinite(made)) return false;
  return now - made > EXPIRE_AFTER_HOURS * 60 * 60 * 1000;
}

/**
 * Close ONE approval now, because someone tried to approve it too late.
 * Only a pending row is touched, and its publish action goes stale, the
 * same pair of writes the daily run makes. Returns the reason to say.
 */
export async function expireApprovalNow(supabase: any, approvalId: string, now: number = Date.now()): Promise<{ message: string; expired: boolean }> {
  const { data: expired, error } = await supabase
    .from("pending_approvals")
    .update({ status: "expired", reviewed_at: new Date(now).toISOString(), rejection_reason: EXPIRED_REASON })
    .eq("id", approvalId)
    .eq("status", "pending")
    .is("reviewed_at", null)
    .select("id")
    .maybeSingle();
  if (error) console.error(`[stale-approvals] couldn't expire ${approvalId}: ${error.message}`);
  if (!expired) return { message: "The card changed while closing it. Check its current status.", expired: false };
  await supabase.from("publish_actions").update({ status: "stale", updated_at: new Date(now).toISOString() }).eq("approval_id", approvalId).eq("status", "awaiting_approval");
  return { message: `This one is more than ${EXPIRE_AFTER_HOURS} hours old, so it has closed and nothing was done. Ask again and I'll rebuild it with today's figures.`, expired: true };
}

export async function checkStalePendingApprovals(supabase: any, dealershipId: string) {
  const threshold = new Date(Date.now() - STALE_THRESHOLD_HOURS * 60 * 60 * 1000).toISOString();
  const { data: stale } = await supabase
    .from("pending_approvals")
    .select("id, action_type, amount, created_at")
    .eq("dealership_id", dealershipId)
    .eq("status", "pending")
    .is("reviewed_at", null)
    .lt("created_at", threshold);

  for (const approval of stale ?? []) {
    await emitNotification(supabase, {
      dealershipId,
      kind: "approval_pending",
      title: `An approval has been waiting ${STALE_THRESHOLD_HOURS}+ hours`,
      body: `${humanizeActionType(approval.action_type)}${approval.amount ? ` — ${formatCurrency(approval.amount)}` : ""} still needs a decision.`,
      href: "/dashboard/approvals",
      // Stable per-approval, not time-bucketed — fires once when it
      // first crosses the threshold, not a daily repeat reminder for
      // the same request.
      dedupeKey: `stale_approval:${approval.id}`,
    });
  }

  const expired = await expireOldApprovals(supabase, dealershipId);
  return { staleCount: (stale ?? []).length, expired };
}

/**
 * Close the requests nobody decided, and the publish actions behind them.
 *
 * The action goes to 'stale' rather than 'failed': nothing was attempted
 * and nothing went wrong — the decision simply aged out, which is the
 * word publish_actions already uses for an intent overtaken by time.
 *
 * Both writes are status values their tables' CHECK constraints allow:
 * 'expired' was added to pending_approvals by migration 207, and
 * publish_actions has allowed 'stale' since 170. Writing one they did not
 * allow is exactly how propose_page_meta failed on its first insert.
 */
export async function expireOldApprovals(supabase: any, dealershipId: string, now: number = Date.now()): Promise<number> {
  const cutoff = new Date(now - EXPIRE_AFTER_HOURS * 60 * 60 * 1000).toISOString();
  const { data: old } = await supabase
    .from("pending_approvals")
    .select("id")
    .eq("dealership_id", dealershipId)
    .eq("status", "pending")
    .is("reviewed_at", null)
    .lt("created_at", cutoff);

  const ids = (old ?? []).map((a: { id: string }) => a.id);
  if (ids.length === 0) return 0;

  // The approval first: until it stops being 'pending' the executor can
  // still be handed it, and an action marked stale beside a live
  // approval is the worse of the two orders to be interrupted in.
  const { data: expired, error } = await supabase
    .from("pending_approvals")
    .update({ status: "expired", reviewed_at: new Date(now).toISOString(), rejection_reason: EXPIRED_REASON })
    .in("id", ids).eq("dealership_id", dealershipId).eq("status", "pending").is("reviewed_at", null).select("id");
  if (error) {
    console.error("[stale-approvals] couldn't expire:", error.message);
    return 0;
  }

  const closedIds = (expired ?? []).map((row: { id: string }) => row.id);
  if (closedIds.length) {
    await supabase.from("publish_actions").update({ status: "stale", updated_at: new Date(now).toISOString() }).in("approval_id", closedIds).eq("status", "awaiting_approval");
  }
  return closedIds.length;
}
