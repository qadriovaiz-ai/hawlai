// A newer request for the same change closes the older one still waiting —
// the founder's decision, 29 Nov 2026.
//
// "Lavender ₹649" then "Lavender ₹699" left C783 and CE71 both waiting; the
// owner had to reject the first by hand. The intent key includes the value,
// so the existing "already waiting" lookup never saw the older card.
//
// Only what nobody decided is closed, and only for the same product AND the
// same field. Whatever the owner approved or rejected stays exactly as it is.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { code } from "./helpers/source";
import { retireOlderRequests, changedFields } from "@/lib/publish/create";
import { checkTap, cardDigest, type ApprovalRow } from "@/lib/whatsapp/approvalButtons";

type Row = Record<string, any>;

/** Two tables, filtered the way PostgREST filters: every eq/in must hold. */
function db(tables: { publish_actions: Row[]; pending_approvals: Row[] }, fail: { read?: string } = {}) {
  return {
    tables,
    from(table: "publish_actions" | "pending_approvals") {
      const eqs: [string, any][] = [];
      const ins: [string, any[]][] = [];
      let values: Row | null = null;
      let wantRows = false;
      const hit = () => tables[table].filter((r) => eqs.every(([c, v]) => r[c] === v) && ins.every(([c, vs]) => vs.includes(r[c])));
      const run = () => {
        if (values) {
          const touched = hit();
          for (const r of touched) Object.assign(r, values);
          return { data: wantRows ? touched.map((r) => ({ id: r.id })) : null, error: null };
        }
        if (fail.read) return { data: null, error: { message: fail.read } };
        return { data: hit().map((r) => ({ ...r })), error: null };
      };
      const chain: any = {
        select: () => ((wantRows = true), chain),
        update: (v: Row) => ((values = v), chain),
        eq: (c: string, v: any) => (eqs.push([c, v]), chain),
        in: (c: string, vs: any[]) => (ins.push([c, vs]), chain),
        then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
      };
      return chain;
    },
  };
}

const NEW_APPROVAL = "ce710000-0000-4000-8000-000000000000";
const fresh = { id: "act-new", dealership_id: "d1", platform: "hawlai_shop", action_key: "update_product_price", target_ref: "lavender", requested_changes: { price: 699 }, status: "awaiting_approval" };
const action = (id: string, over: Row = {}) => ({ id, dealership_id: "d1", platform: "hawlai_shop", action_key: "update_product_price", target_ref: "lavender", requested_changes: { price: 649 }, status: "awaiting_approval", approval_id: `ap-${id}`, ...over });
const approval = (id: string, status = "pending") => ({ id: `ap-${id}`, status, rejection_reason: null as string | null });

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("the older card for the same change closes itself", () => {
  it("THE LIVE CASE: ₹649 waiting, ₹699 asked — the ₹649 card closes, with the reason and the new card's code", async () => {
    const store = db({ publish_actions: [action("old"), { ...fresh, approval_id: NEW_APPROVAL }], pending_approvals: [approval("old"), { id: NEW_APPROVAL, status: "pending" }] });
    await retireOlderRequests(store, fresh, NEW_APPROVAL);
    const old = store.tables.pending_approvals.find((a) => a.id === "ap-old")!;
    expect(old.status).toBe("expired");
    expect(old.rejection_reason).toBe("Replaced by a newer request (CE71) for the same change, so this closed itself. Nothing was done.");
    expect(store.tables.publish_actions.find((a) => a.id === "old")!.status).toBe("stale");
    // The new one is untouched.
    expect(store.tables.pending_approvals.find((a) => a.id === NEW_APPROVAL)!.status).toBe("pending");
    expect(store.tables.publish_actions.find((a) => a.id === "act-new")!.status).toBe("awaiting_approval");
  });

  it("A DECIDED CARD IS NEVER TOUCHED — approved, rejected, or already running", async () => {
    const store = db({
      publish_actions: [action("ok", { status: "approved" }), action("no", { status: "rejected" }), action("racing")],
      pending_approvals: [approval("ok", "approved"), approval("no", "rejected"), approval("racing", "approved")],
    });
    await retireOlderRequests(store, fresh, NEW_APPROVAL);
    expect(store.tables.pending_approvals.map((a) => a.status)).toEqual(["approved", "rejected", "approved"]);
    // "racing": its action still looked undecided, but its approval was
    // decided first — so the action is left alone too.
    expect(store.tables.publish_actions.map((a) => a.status)).toEqual(["approved", "rejected", "awaiting_approval"]);
  });

  it("ANOTHER FIELD OR ANOTHER PRODUCT IS ANOTHER DECISION", async () => {
    const store = db({
      publish_actions: [
        action("stock", { requested_changes: { stock: 5 } }),
        action("both", { requested_changes: { price: 649, stock: 5 } }),
        action("other", { target_ref: "mamra" }),
        action("photo", { action_key: "update_product_image", requested_changes: { image: "x" } }),
        // Same product, same field, another KIND of action: still another decision.
        action("kind", { action_key: "update_variant_price" }),
        action("otherbiz", { dealership_id: "d2" }),
      ],
      pending_approvals: ["stock", "both", "other", "photo", "kind", "otherbiz"].map((id) => approval(id)),
    });
    await retireOlderRequests(store, fresh, NEW_APPROVAL);
    expect(store.tables.pending_approvals.every((a) => a.status === "pending")).toBe(true);
    expect(store.tables.publish_actions.every((a) => a.status === "awaiting_approval")).toBe(true);
  });

  it("AN ACTION ALREADY FINISHED IS LEFT ALONE — even where its approval row was never closed", async () => {
    // Rows like this exist: before reject.ts, a decision didn't always reach
    // both tables. The action says it is over; its approval is not ours.
    const store = db({
      publish_actions: [action("done", { status: "executed" }), action("gone", { status: "stale" }), action("broke", { status: "failed" })],
      pending_approvals: [approval("done"), approval("gone"), approval("broke")],
    });
    await retireOlderRequests(store, fresh, NEW_APPROVAL);
    expect(store.tables.pending_approvals.map((a) => a.status)).toEqual(["pending", "pending", "pending"]);
    expect(store.tables.publish_actions.map((a) => a.status)).toEqual(["executed", "stale", "failed"]);
  });

  it("a request with no approval of its own (acted on directly) is not this function's to close", async () => {
    const store = db({ publish_actions: [action("direct", { approval_id: null, status: "previewed" })], pending_approvals: [] });
    await retireOlderRequests(store, fresh, NEW_APPROVAL);
    expect(store.tables.publish_actions[0].status).toBe("previewed");
  });

  it("A FAILED READ CHANGES NOTHING AND NEVER THROWS — the new card already stands", async () => {
    const store = db({ publish_actions: [action("old")], pending_approvals: [approval("old")] }, { read: "down" });
    await expect(retireOlderRequests(store, fresh, NEW_APPROVAL)).resolves.toBeUndefined();
    expect(store.tables.pending_approvals[0].status).toBe("pending");
    await expect(retireOlderRequests({ from: () => { throw new Error("gone"); } }, fresh, NEW_APPROVAL)).resolves.toBeUndefined();
  });

  it("fields compare as a set", () => {
    expect(changedFields({ stock: 1, price: 2 })).toBe(changedFields({ price: 3, stock: 4 }));
    expect(changedFields({ price: 1 })).not.toBe(changedFields({ price: 1, stock: 1 }));
  });
});

describe("where it runs", () => {
  it("ONLY AFTER THE NEW CARD EXISTS, right before it is returned", () => {
    const s = code("src/lib/publish/create.ts");
    const fn = s.slice(s.indexOf("export async function createPublishAction("), s.indexOf("export function changedFields("));
    const made = fn.indexOf('publishLog("create.awaiting_approval"');
    const retire = fn.indexOf("await retireOlderRequests(supabase, draft, String(approval.id));");
    expect(made).toBeGreaterThan(-1);
    expect(retire).toBeGreaterThan(made);
    expect(fn.slice(retire)).toMatch(/^await retireOlderRequests\(supabase, draft, String\(approval\.id\)\);\s*return \{ ok: true, actionId: draft\.id, preview: preview\.preview, approvalId: approval\.id \};/);
    // Once: an early return (reuse, nothing to change, acted directly) does not retire anything.
    expect(fn.match(/retireOlderRequests\(/g)).toHaveLength(1);
  });
});

describe("a tap on the replaced card says why", () => {
  it("names the newer request instead of a bare status", () => {
    const row: ApprovalRow = {
      id: "c7830000-0000-4000-8000-000000000000",
      dealership_id: "d1",
      action_type: "update_product_price",
      amount: null,
      action_details: {},
      status: "expired",
      whatsapp_message_id: "wamid.X",
      rejection_reason: "Replaced by a newer request (CE71) for the same change, so this closed itself. Nothing was done.",
    };
    const check = checkTap(row, { dealershipId: "d1", contextId: "wamid.X", digest: cardDigest(row) });
    expect(check).toMatchObject({ ok: false, reason: "decided", resend: false });
    if (!check.ok) expect(check.said).toBe("C783 isn't waiting any more: Replaced by a newer request (CE71) for the same change, so this closed itself. Nothing was done.");
  });

  it("the route reads the reason with the row", () => {
    expect(code("src/app/api/webhooks/whatsapp/route.ts")).toContain('const APPROVAL_COLUMNS = "id, dealership_id, action_type, amount, action_details, status, whatsapp_message_id, rejection_reason";');
  });
});
