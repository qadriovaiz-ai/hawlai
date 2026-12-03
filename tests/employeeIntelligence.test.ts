import { beforeEach, describe, expect, it, vi } from "vitest";
import { getEmployeeBriefing, getEmployeeProgress, prepareEmployeeWork } from "@/lib/businessBrain/employeeBriefing";
import { extractArtifact, TOOLS } from "@/lib/agents/masterBrainV2";

type Row = Record<string, any>;
const now = new Date("2026-12-02T06:00:00.000Z");
const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, any>[]>,
  unavailable: new Set<string>(),
  reads: [] as string[],
  writes: [] as { table: string; rows: string[] }[],
}));

function client() {
  return {
    auth: { getUser: async () => ({ data: { user: { id: "viewer" } } }) },
    from(table: string) {
      state.reads.push(table);
      let rows = state.tables[table] ?? [];
      let countOnly = false;
      let maximum = Infinity;
      let patch: Row | null = null;
      const query = {
        select(_columns: string, options?: { head?: boolean }) {
          countOnly = Boolean(options?.head);
          return query;
        },
        eq(column: string, value: unknown) { rows = rows.filter((row) => row[column] === value); return query; },
        is(column: string, value: unknown) { return query.eq(column, value); },
        neq(column: string, value: unknown) { rows = rows.filter((row) => row[column] !== value); return query; },
        in(column: string, values: unknown[]) { rows = rows.filter((row) => values.includes(row[column])); return query; },
        lt(column: string, value: string) { rows = rows.filter((row) => typeof row[column] === "string" && row[column] < value); return query; },
        order() { return query; },
        limit(value: number) { maximum = value; return query; },
        insert(values: Row) {
          const id = "insert-" + state.writes.length;
          state.writes.push({ table, rows: [id] });
          rows = [{ id, ...values }];
          return query;
        },
        update(values: Row) { patch = values; return query; },
        single: async () => ({ data: rows[0] ?? null }),
        maybeSingle: async () => ({ data: rows[0] ?? null }),
        then(resolve: (value: unknown) => unknown) {
          if (state.unavailable.has(table)) return Promise.resolve(resolve({ data: null, error: { message: "Unavailable" } }));
          const data = rows.slice(0, maximum);
          if (patch) {
            state.writes.push({ table, rows: data.map(({ id }) => id) });
            data.forEach((row) => Object.assign(row, patch));
          }
          return Promise.resolve(resolve(countOnly ? { count: rows.length } : { data }));
        },
      };
      return query;
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client() }));
vi.mock("@/lib/usage/messageLimits", () => ({ checkAndRecordMessageUsage: async () => ({ allowed: true }) }));

const old = "2026-11-27T08:00:00.000Z";
const recent = "2026-12-01T08:00:00.000Z";
const version = "2026-11-29T08:00:00.000Z";
const sample = (fields: Row, dealership_id = "shop-a") => ({ dealership_id, ...fields });

beforeEach(() => {
  state.reads.length = 0;
  state.writes.length = 0;
  state.unavailable.clear();
  state.tables = {
    profiles: [{ id: "viewer", dealership_id: "shop-a" }],
    leads: [
      sample({ id: "l1", status: "new", created_at: old }), sample({ id: "l2", status: "new", created_at: recent }),
      sample({ id: "private-lead", status: "new", created_at: old }, "shop-b"),
    ],
    tasks: [
      sample({ id: "t1", title: "Follow up with supplier", status: "open", due_at: old, goal_id: "g1" }),
      sample({ id: "t2", status: "done", due_at: old }),
    ],
    appointments: [sample({ id: "b1", status: "scheduled", appointment_date: old })],
    orders: [
      sample({ id: "o1", status: "pending", payment_status: "pending", created_at: old }),
      sample({ id: "o2", status: "cancelled", payment_status: "pending", created_at: old }),
      sample({ id: "o3", status: "delivered", payment_status: "paid", created_at: old }),
    ],
    integration_health: [
      sample({ integration: "instagram", state: "needs_reconnect", checked_at: recent }),
      sample({ integration: "instagram", state: "needs_reconnect", checked_at: old }),
      sample({ integration: "meta_page", state: "not_responding", checked_at: "2026-11-01T06:00:00.000Z" }),
    ],
    goals: [sample({ title: "Resolve delayed orders", status: "active" }), sample({ title: "Private goal", status: "active" }, "shop-b")],
    agent_tasks: [
      sample({ id: "a1", title: "Completed worker", status: "done", goal_id: "g1", result: {} }),
      sample({ id: "a2", title: "Verified worker", status: "done", result: { verified: true } }),
      sample({ id: "a3", title: "Simulation", status: "done", result: { verified: true, simulated: true } }),
      sample({ id: "a4", title: "Saved draft", status: "done", result: { contentPieceId: "draft1" } }),
      sample({ id: "private", title: "Private worker", status: "done" }, "shop-b"),
    ],
    business_memory: [
      sample({ id: "m1", insight: "Close at 5", updated_at: version }),
      sample({ id: "private-memory", insight: "Private", updated_at: version }, "shop-b"),
    ],
    chat_conversations: [sample({ id: "private-chat" }, "shop-b")],
  };
});

describe("record-backed employee work", () => {
  it("finds only tenant-scoped exceptions, explains the query and counts a repeated health signal once", async () => {
    const briefing = await getEmployeeBriefing(client(), "shop-a", now);
    expect(briefing.signals.map(({ count }) => count)).toEqual([1, 1, 1, 1, 1]);
    expect(briefing.goals?.map(({ title }) => title)).toEqual(["Resolve delayed orders"]);
    expect(briefing.signals[0].why).toContain("does not prove nobody replied");
    expect(briefing.signals[4].next).toBe("Review Instagram.");
    expect(state.writes).toEqual([]);
    expect(extractArtifact("get_employee_briefing", {}, briefing)?.fields?.[0].value).toContain("after two days");
  });

  it("separates an unavailable source from a checked zero and blocks dependent preparation", async () => {
    state.unavailable.add("orders");
    const briefing = await getEmployeeBriefing(client(), "shop-a", now);
    expect(briefing.signals.find(({ key }) => key === "payments")?.count).toBeNull();
    expect(extractArtifact("get_employee_briefing", {}, briefing)?.fields?.[3].value).toBe("Source unavailable");
    const blocked = prepareEmployeeWork(briefing.signals, "payments")!;
    expect(blocked.status).toBe("source_unavailable");
    expect(blocked.steps.map(({ status }) => status)).toEqual(Array(3).fill("waiting_on_prerequisite"));
    const proposal = prepareEmployeeWork(briefing.signals, "enquiries")!;
    expect(proposal.steps.map(({ dependsOn }) => dependsOn)).toEqual([[], [1], [2]]);
    expect(extractArtifact("prepare_employee_work", {}, proposal)?.fields?.[2].value).toContain("After step 1");
    expect(prepareEmployeeWork(briefing.signals, "__proto__")).toBeNull();
    expect(state.writes).toEqual([]);
  });

  it("does not present a done status, a saved draft or a simulated result as verified execution", async () => {
    const progress = await getEmployeeProgress(client(), "shop-a");
    expect(progress.agent?.map(({ verified }) => verified)).toEqual([false, true, false, false]);
    expect(progress.agent?.map(({ id }) => id)).not.toContain("private");
    expect(extractArtifact("get_employee_progress", {}, progress)?.fields?.slice(0, 4).map(({ value }) => value))
      .toEqual(["Recorded as done · no external verification", "Verified result recorded", "Simulated result", "Draft saved · no external action verified"]);
    expect(TOOLS.map(({ name }) => name)).toEqual(expect.arrayContaining(["get_employee_briefing", "get_employee_progress", "prepare_employee_work"]));
  });
});

describe("authenticated tenant boundaries", () => {
  const document = { kind: "table", name: "expenses.csv", rows: [["Category", "Amount INR"], ["Rent", "11.25"]] };

  async function reviewFile(body: Record<string, unknown>) {
    const route = await import("@/app/api/master-brain/route");
    return route.POST(new Request("http://localhost/api/master-brain", { method: "POST", body: JSON.stringify(body) }));
  }

  it("rejects other tenants' document turns and mixed photo and file requests before writing", async () => {
    expect((await reviewFile({ message: "Summarise", businessDocument: document })).status).toBe(403);
    state.tables.dealerships = [{ id: "shop-a", owner_id: "viewer" }];
    expect((await reviewFile({ message: "Summarise", businessDocument: document, photo: "other" })).status).toBe(400);
    expect((await reviewFile({ message: "Summarise", businessDocument: document, conversationId: "private-chat" })).status).toBe(404);
    expect(state.writes).toEqual([]);
  });

  it("shows deterministic evidence in the actual chat endpoint without invoking agent tools", async () => {
    state.tables.dealerships = [{ id: "shop-a", owner_id: "viewer" }];
    state.tables.chat_conversations.push(sample({ id: "own-chat" }));
    const response = await reviewFile({ message: "Kharcha dikhao", businessDocument: document, conversationId: "own-chat" });
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.toolsUsed).toEqual([]);
    expect(result.reply).toMatch(/Maine attached/);
    expect(result.artifacts[0].fields).toContainEqual({ label: "Rent", value: "INR 11.25 · 1 row" });
  });

  async function correct(fields: Record<string, unknown>) {
    const route = await import("@/app/api/business-memory/route");
    return route.PATCH(new Request("http://localhost/api/business-memory", { method: "PATCH", body: JSON.stringify(fields) }));
  }

  it("persists an owner correction only with the current version and returns a read-back row", async () => {
    expect((await correct({ id: "m1", insight: "Close at 6", expectedUpdatedAt: version })).status).toBe(200);
    expect(state.tables.business_memory[0]).toMatchObject({ insight: "Close at 6", source: "manual" });
    expect((await correct({ id: "m1", insight: "Close at 7", expectedUpdatedAt: version })).status).toBe(409);
    expect(state.tables.business_memory[0].insight).toBe("Close at 6");
  });

  it("rejects another business's memory even with the matching version", async () => {
    expect((await correct({ id: "private-memory", insight: "Overwrite", expectedUpdatedAt: version })).status).toBe(409);
    expect(state.tables.business_memory[1].insight).toBe("Private");
  });

  it("rejects a conversation belonging to a different business before execution", async () => {
    const route = await import("@/app/api/master-brain/route");
    const response = await route.POST(new Request("http://localhost/api/master-brain", {
      method: "POST", body: JSON.stringify({ message: "What did I ask?", conversationId: "private-chat" }),
    }));
    expect(response.status).toBe(404);
    expect(state.reads).toEqual(["profiles", "chat_conversations"]);
    expect(state.writes).toEqual([]);
  });
});
