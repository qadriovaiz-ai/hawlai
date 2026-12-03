import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/master-brain/browser/route";
import { TRAINING_ORIGIN } from "@/lib/chat/browserTask";

const { fake } = vi.hoisted(() => ({
  fake: { user: "owner", tenant: "test-a", prior: null as any, checkpoint: undefined as any, calls: [] as unknown[][], approvals: vi.fn() },
}));
const conversationId = "11111111-1111-1111-1111-111111111111";
const otherConversation = "22222222-2222-2222-2222-222222222222";
const messageId = "33333333-3333-3333-3333-333333333333";
let ownerId = "owner";

vi.mock("@/lib/chat/webVoiceAccess", () => ({ canUseWebVoice: async () => true }));
vi.mock("@/lib/security/rateLimit", () => ({ checkRateLimit: () => ({ allowed: true }) }));
vi.mock("@/lib/chat/requestApproval", () => ({ requestApproval: (...params: unknown[]) => fake.approvals(...params) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: fake.user ? { id: fake.user } : null } }) },
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let patch: any = null;
      const artifacts = () => [{ browserTask: { url: TRAINING_ORIGIN + "/quote", purpose: "form", simulated: true, ownerId },
        ...(fake.checkpoint ? { browserCheckpoint: fake.checkpoint } : {}) }];
      const data = () => {
        switch (table) {
          case "profiles": return { dealership_id: fake.tenant };
          case "chat_conversations": return filters.id === conversationId && filters.dealership_id === "test-a" ? { id: conversationId } : null;
          case "chat_messages":
            if (filters.conversation_id !== conversationId || filters.id !== messageId || filters.role !== "assistant") return null;
            if (patch) {
              if (filters.artifacts !== JSON.stringify(artifacts())) return null;
              fake.checkpoint = patch.artifacts[0].browserCheckpoint;
            }
            return { id: messageId, artifacts: artifacts() };
          case "pending_approvals": return fake.prior;
          default: return null;
        }
      };
      const query = {
        select: () => query, limit: () => query,
        update: (values: unknown) => { patch = values; return query; },
        eq: (column: string, value: unknown) => { filters[column] = value; fake.calls.push([table, column, value]); return query; },
        contains: (column: string, value: unknown) => { fake.calls.push([table, column, value]); return query; },
        single: async () => ({ data: data() }), maybeSingle: async () => ({ data: data() }),
      };
      return query;
    },
  }),
}));

async function post(body: Record<string, unknown> = {}) {
  return POST(new Request("http://localhost/api/master-brain/browser", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "read", path: "/quote", messageId, conversationId, revision: fake.checkpoint?.revision, ...body }),
  }));
}

beforeEach(() => {
  fake.user = "owner";
  fake.tenant = "test-a";
  fake.prior = null;
  fake.checkpoint = undefined;
  ownerId = "owner";
  fake.calls.length = 0;
  fake.approvals.mockReset().mockImplementation(async (...params: any[]) => ({ approvalId: "review", confirm: params[2].confirm }));
});

describe("browser task endpoint", () => {
  it("requires authentication, the active tenant conversation and the task creator", async () => {
    fake.user = "";
    expect((await post()).status).toBe(401);
    fake.user = "owner";
    fake.tenant = "different-tenant";
    expect((await post()).status).toBe(404);
    fake.tenant = "test-a";
    expect((await post({ conversationId: otherConversation })).status).toBe(404);
    ownerId = "someone-else";
    expect((await post()).status).toBe(404);
    expect(fake.approvals).not.toHaveBeenCalled();
  });

  it("runs the stored, simulated plan and rejects extraneous outbound commands", async () => {
    expect((await POST(new Request("http://localhost/api/master-brain/browser", { method: "POST", body: "text" }))).status).toBe(415);
    const result = await post();
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect((await result.json()).evidence).toMatchObject({ form: true, simulated: true });
    expect((await post({ action: "submit" })).status).toBe(400);
    expect((await post({ path: "/anywhere" })).status).toBe(422);
    expect((await post({ query: "x".repeat(3100) })).status).toBe(413);
    expect(fake.approvals).not.toHaveBeenCalled();
  });

  it("passes only exact simulated preview details to the existing approval system", async () => {
    expect((await post({ action: "review", form: { item: "BOX-A17", quantity: 4 } })).status).toBe(400);
    expect((await post()).status).toBe(200);
    const result = await post({ action: "review", form: { item: "BOX-A17", quantity: 4 } });
    expect(result.status).toBe(200);
    const approval = await result.json();
    expect(approval.confirm).toMatch(/4 × BOX-A17/);
    expect(fake.approvals).toHaveBeenCalledWith(expect.anything(), "test-a", expect.objectContaining({
      actionType: "review_browser_form", details: { item: "BOX-A17", quantity: 4, simulated: true, reviewProof: approval.reviewProof },
    }));
    fake.prior = { id: "review", status: "pending" };
    expect((await post({ action: "review", form: { item: "BOX-A17", quantity: 4 } })).status).toBe(200);
    fake.prior.status = "approved";
    expect((await post({ action: "review", form: { item: "BOX-A17", quantity: 4 } })).status).toBe(409);
    expect(fake.approvals).toHaveBeenCalledTimes(1);
    expect((await post({ action: "review", path: "/portal", form: { item: "BOX-A17", quantity: 4 } })).status).toBe(400);
    expect((await post({ action: "review", form: { item: "BOX-A17", quantity: 4, password: "secret" } })).status).toBe(400);
  });

  it("restores the saved checkpoint for another session and refuses a stale form after cancellation", async () => {
    const first = (await (await post()).json()).checkpoint;
    expect(first.state).toBe("review");
    expect(first.proof).toMatch(/^[a-f0-9]{64}$/);
    expect((await (await post({ action: "state", revision: null })).json()).checkpoint).toEqual(first);
    const cancel = (await (await post({ action: "cancel" })).json()).checkpoint;
    expect(cancel.state).toBe("cancelled");
    expect(cancel.revision).not.toBe(first.revision);
    expect((await post({ revision: first.revision })).status).toBe(409);
    expect((await post({ action: "review", form: { item: "BOX-A17", quantity: 4 } })).status).toBe(409);
    expect(fake.approvals).not.toHaveBeenCalled();
  });
});
