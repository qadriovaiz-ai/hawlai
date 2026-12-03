// An approval nobody decided closes itself after 24 HOURS (the founder's
// decision of 29 Nov 2026 — it was 14 days), and is refused at the moment
// of approving once it is older than that, not only in the daily run.
//
// Notifying was the whole of this: after two days the owner was told,
// and then the row sat pending forever. One card on a live account has
// been waiting since September. A card from weeks ago is not a decision
// anyone still wants to take — the price it quotes has moved, the
// campaign it names may be over — and approving it would apply
// yesterday's intent to today's business.

import { describe, it, expect } from "vitest";
import { expireOldApprovals, isPastExpiry, expireApprovalNow, EXPIRE_AFTER_HOURS } from "@/lib/automation/staleApprovalDetection";
import { code } from "./helpers/source";

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const NOW = new Date("2026-10-02T00:00:00Z").getTime();

/**
 * A fake that accepts filters in any order, because the real client does.
 *
 * The first version resolved on `.in()`, so `.update().in().eq()` — a
 * perfectly ordinary chain — threw "eq is not a function". That is the
 * fake being wrong about Supabase, not the code being wrong.
 */
function db(rows: { id: string; created_at: string; status: string; reviewed_at?: string }[]) {
  const writes: { table: string; values: any; ids: string[]; statusFilter?: string }[] = [];
  return {
    writes,
    from(table: string) {
      let values: any = null;
      let ids: string[] = [];
      let statusFilter: string | undefined;
      let unclaimed = false;
      const chain: any = {
        select: () => chain,
        update: (v: any) => ((values = v), chain),
        eq: (col: string, value: any) => {
          if (col === "status") statusFilter = value;
          return chain;
        },
        in: (_col: string, list: string[]) => ((ids = list), chain),
        is: (col: string, value: unknown) => { unclaimed ||= col === "reviewed_at" && value === null; return chain; },
        // Uses the cutoff it is GIVEN. Hard-coding fourteen days here
        // let a mutation that expired everything pending pass: the fake
        // was answering the question instead of the code.
        lt: async (_col: string, cutoff: string) => ({
          data: rows.filter((r) => r.status === "pending" && (!unclaimed || !r.reviewed_at) && new Date(r.created_at).getTime() < new Date(cutoff).getTime()),
        }),
        // Awaited at the end of the chain, whatever order the filters came in.
        then: (resolve: any) => {
          if (values) writes.push({ table, values, ids, statusFilter });
          return Promise.resolve({ data: rows.filter((row) => ids.includes(row.id) && (!unclaimed || !row.reviewed_at)), error: null }).then(resolve);
        },
      };
      return chain;
    },
  };
}

describe("expiring an old approval", () => {
  it("leaves a claimed card pending for provider reconciliation", async () => {
    const store = db([{ id: "a1", created_at: new Date(NOW - 25 * HOUR).toISOString(), status: "pending", reviewed_at: new Date(NOW - HOUR).toISOString() }]);
    expect(await expireOldApprovals(store, "d1", NOW)).toBe(0);
    expect(store.writes).toEqual([]);
  });
  it("closes one that has waited longer than 24 hours", async () => {
    expect(EXPIRE_AFTER_HOURS).toBe(24);
    const store = db([{ id: "a1", created_at: new Date(NOW - 25 * HOUR).toISOString(), status: "pending" }]);
    expect(await expireOldApprovals(store as any, "d1", NOW)).toBe(1);
    const approval = store.writes.find((w) => w.table === "pending_approvals")!;
    expect(approval.values.status).toBe("expired");
    expect(approval.values.rejection_reason).toMatch(/Nobody decided within 24 hours/);
    expect(approval.values.rejection_reason).toMatch(/Ask again/);
  });

  it("leaves one younger than 24 hours alone", async () => {
    const store = db([{ id: "a1", created_at: new Date(NOW - 23 * HOUR).toISOString(), status: "pending" }]);
    expect(await expireOldApprovals(store as any, "d1", NOW)).toBe(0);
    expect(store.writes).toEqual([]);
  });

  it("marks the publish action STALE, not failed — nothing was attempted", async () => {
    const store = db([{ id: "a1", created_at: new Date(NOW - 30 * DAY).toISOString(), status: "pending" }]);
    await expireOldApprovals(store as any, "d1", NOW);
    const action = store.writes.find((w) => w.table === "publish_actions")!;
    expect(action.values.status).toBe("stale");
    // And only one still waiting: an executed action is not reopened.
    expect(action.statusFilter).toBe("awaiting_approval");
  });

  it("closes the approval BEFORE the action", async () => {
    // Until it stops being 'pending' the executor can still be handed
    // it, and an action marked stale beside a live approval is the worse
    // of the two orders to be interrupted in.
    const store = db([{ id: "a1", created_at: new Date(NOW - 30 * DAY).toISOString(), status: "pending" }]);
    await expireOldApprovals(store as any, "d1", NOW);
    expect(store.writes.map((w) => w.table)).toEqual(["pending_approvals", "publish_actions"]);
  });
});

describe("24 hours, enforced when someone approves — not only in the daily run", () => {
  it("knows past from not past, and never treats an unreadable time as expired", () => {
    expect(isPastExpiry(new Date(NOW - 25 * HOUR).toISOString(), NOW)).toBe(true);
    expect(isPastExpiry(new Date(NOW - 23 * HOUR).toISOString(), NOW)).toBe(false);
    expect(isPastExpiry(undefined, NOW)).toBe(false);
    expect(isPastExpiry("not a date", NOW)).toBe(false);
  });

  it("closing one now touches only a PENDING row, and its action goes stale", async () => {
    const calls: any[] = [];
    const chain = (table: string): any => {
      const c: any = {
        update: (v: any) => (calls.push([table, "update", v.status]), c),
        eq: (col: string, v: any) => (calls.push([table, "eq", col, v]), c),
        is: (col: string, v: any) => (calls.push([table, "is", col, v]), c),
        select: (col: string) => (calls.push([table, "select", col]), c),
        maybeSingle: async () => ({ data: { id: "a1" } }),
        then: (res: any) => Promise.resolve({ error: null }).then(res),
      };
      return c;
    };
    const said = await expireApprovalNow({ from: chain }, "a1", NOW);
    expect(calls).toEqual([
      ["pending_approvals", "update", "expired"],
      ["pending_approvals", "eq", "id", "a1"],
      ["pending_approvals", "eq", "status", "pending"],
      ["pending_approvals", "is", "reviewed_at", null],
      ["pending_approvals", "select", "id"],
      ["publish_actions", "update", "stale"],
      ["publish_actions", "eq", "approval_id", "a1"],
      ["publish_actions", "eq", "status", "awaiting_approval"],
    ]);
    expect(said.expired).toBe(true);
    expect(said.message).toMatch(/more than 24 hours old, so it has closed and nothing was done/);
  });

  const decide = () => code("src/lib/approvals/decide.ts");
  const guard = 'if (status === "approved" && approval.action_type !== "confirm_dm_payment" && isPastExpiry(approval.created_at)) {';

  it("AN APPROVAL PAST 24 HOURS IS REFUSED BEFORE ANYTHING RUNS", () => {
    const s = decide();
    const at = s.indexOf(guard);
    expect(at).toBeGreaterThan(-1);
    // After "already decided", before the dispatcher and every branch that acts.
    expect(at).toBeGreaterThan(s.indexOf('if (approval.status !== "pending") {'));
    expect(at).toBeLessThan(s.indexOf("const dispatcher = dispatcherFor(approval.action_type);"));
    expect(at).toBeLessThan(s.indexOf('if (approval?.action_type === "change_campaign_budget") {'));
    expect(s.slice(at, at + 400)).toMatch(/const closed = await expireApprovalNow\(service, String\(id\)\);\s*return NextResponse\.json\(\{ error: closed\.message,/);
  });

  it("A PAYMENT CHECK IS NOT REFUSED (the money can arrive days later), and saying no always works", () => {
    const s = decide();
    expect(s).toContain(guard);
    // Only approving is checked: the guard begins with status === "approved".
    expect(guard.startsWith('if (status === "approved" &&')).toBe(true);
  });

  it("the reminder comes before the close, not after it", () => {
    const s = code("src/lib/automation/staleApprovalDetection.ts");
    const hours = Number(/const STALE_THRESHOLD_HOURS = (\d+);/.exec(s)?.[1]);
    expect(hours).toBe(12);
    expect(hours).toBeLessThan(EXPIRE_AFTER_HOURS);
  });
});
