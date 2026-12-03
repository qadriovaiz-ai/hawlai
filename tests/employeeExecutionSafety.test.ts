import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyApprovalDecision, type ApprovalActor } from "@/lib/approvals/decide";
import { PATCH } from "@/app/api/approvals/[id]/route";

const { state } = vi.hoisted(() => ({
  state: { approval: {} as Record<string, any>, user: "owner", member: null as { role: string } | null, execute: vi.fn() },
}));

function from(table: string) {
  const matches: [string, unknown, boolean][] = [];
  let patch: Record<string, any> | undefined;
  const replay = () => {
    if (table === "dealerships") return { data: { owner_id: "owner", approval_threshold: 50_000 } };
    if (table === "team_members") return { data: state.member };
    if (table !== "pending_approvals" || !matches.every(([key, expected, equals]) => {
      const value = state.approval[key];
      return (equals && key === "action_details" ? JSON.stringify(value) : value) === expected;
    })) return { data: null };
    if (patch) Object.assign(state.approval, patch);
    return { data: structuredClone(state.approval) };
  };
  const query = {
    select: () => query,
    eq: (key: string, value: unknown) => { matches.push([key, value, true]); return query; },
    is: (key: string, value: unknown) => { matches.push([key, value, false]); return query; },
    update: (values: Record<string, any>) => { patch = values; return query; },
    single: async () => replay(), maybeSingle: async () => replay(),
  };
  return query;
}

vi.mock("@/lib/supabase/service", () => ({ createServiceClient: () => ({ from }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from, auth: {
  getUser: async () => ({ data: { user: { id: state.user } } }),
} }) }));
vi.mock("@/lib/dispatch/registry", () => ({ dispatcherFor: (action: string) => action === "place_outbound_call" ? { execute: state.execute } : null }));
vi.mock("@/lib/growth/recordDecision", () => ({ recordDecisionQuietly: async () => {} }));
vi.mock("@/lib/audit/logAuditEvent", () => ({ logAuditEvent: async () => {} }));
vi.mock("@/lib/publish/release", () => ({ releaseApprovedAction: async () => ({ kind: "not_a_publish_action" }) }));
vi.mock("@/lib/publish/reject", () => ({ rejectPublishAction: async () => {} }));
vi.mock("@/lib/publish/registry", () => ({ createPlatformRegistry: () => ({}) }));

const actor: ApprovalActor = { userId: "owner", dealershipId: "business-a", role: "owner", label: "test-owner" };
const id = "approval-a";

beforeEach(() => {
  state.user = "owner";
  state.member = null;
  state.execute.mockReset();
  state.approval = { id, dealership_id: "business-a", action_type: "place_outbound_call",
    action_details: { contact_id: "synthetic-contact" }, status: "pending", reviewed_at: null,
    amount: null, created_at: new Date().toISOString(), result_details: {} };
});

describe("employee execution boundary", () => {
  it("rejects an authenticated outsider's rejection and a mismatched channel tenant", async () => {
    state.user = "outsider";
    const res = await PATCH(new Request("http://localhost/api/approvals/approval-a", {
      method: "PATCH", body: JSON.stringify({ status: "rejected" }),
    }), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(404);
    expect((await applyApprovalDecision(id, { status: "rejected" }, { ...actor, dealershipId: "other" })).status).toBe(404);
    expect(state.approval.status).toBe("pending");
    expect(state.execute).not.toHaveBeenCalled();
  });

  it("allows one provider call when web and WhatsApp approve concurrently", async () => {
    let finish!: (outcome: unknown) => void;
    state.execute.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const first = applyApprovalDecision(id, { status: "approved" }, actor);
    await vi.waitFor(() => expect(state.execute).toHaveBeenCalledTimes(1));
    const second = await applyApprovalDecision(id, { status: "approved" }, { ...actor, label: "whatsapp:fixture" });
    expect(second.status).toBe(409);
    expect((await second.json()).execution).toBe("in_progress");
    expect((await applyApprovalDecision(id, { status: "rejected" }, actor)).status).toBe(409);
    finish({ ok: true, note: "Test provider acknowledged", verified: true });
    const finished = await first;
    expect(finished.status).toBe(200);
    expect(state.execute).toHaveBeenCalledTimes(1);
    expect(state.approval).toMatchObject({ status: "approved", result_details: { verified: true, note: "Test provider acknowledged" } });
  });

  it("preserves a claim after an ambiguous provider timeout, without another attempt", async () => {
    state.execute.mockResolvedValue({ ok: false, error: "Test provider timed out", status: 503 });
    const first = await applyApprovalDecision(id, { status: "approved" }, actor);
    expect(first.status).toBe(503);
    expect((await first.json()).execution).toBe("needs_reconciliation");
    expect(state.approval.status).toBe("pending");
    expect(state.approval.result_details.executionStartedAt).toBeTruthy();
    expect((await applyApprovalDecision(id, { status: "approved" }, actor)).status).toBe(409);
    expect(state.execute).toHaveBeenCalledTimes(1);
  });

  it("requires the exact training review proof and records only a simulation", async () => {
    state.approval.action_type = "review_browser_form";
    state.approval.action_details = { simulated: true, reviewProof: "a".repeat(64), item: "BOX-A17", quantity: 2 };
    expect((await applyApprovalDecision(id, { status: "approved", review_proof: "b".repeat(64) }, actor)).status).toBe(409);
    expect((await applyApprovalDecision(id, { status: "approved", review_proof: "a".repeat(64) }, actor)).status).toBe(200);
    expect(state.approval.result_details).toMatchObject({ simulated: true, reviewProof: "a".repeat(64) });
    expect(state.execute).not.toHaveBeenCalled();
  });
});
