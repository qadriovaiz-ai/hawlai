// F0 of docs/PLAN-WHATSAPP-SOCIAL-POSTS.md, 29 November 2026 — each
// WhatsApp delivery acted on once.
//
// THE BUG, from the live records: "Lavender candle pr ek instagram post
// banao" was sent ONCE and answered FIVE times. The webhook worked for
// 20-35 seconds before answering Meta; Meta resent; nothing remembered.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { code } from "./helpers/source";
import { readMessageIds, claimDelivery, afterResponse } from "@/lib/whatsapp/deliveryOnce";

/** A table with a real primary key: a second insert of an id fails with 23505. */
function claims(failWith: any = null) {
  const seen = new Set<string>();
  return {
    seen,
    client: {
      from: () => ({
        insert: async (row: any) => {
          if (failWith) return { error: failWith };
          if (seen.has(row.message_id)) return { error: { code: "23505", message: "duplicate key" } };
          seen.add(row.message_id);
          return { error: null };
        },
      }),
    },
  };
}

const metaDelivery = (...ids: string[]) => ({
  entry: [{ changes: [{ field: "messages", value: { messages: ids.map((id) => ({ id, from: "919800000001", type: "text", text: { body: "Lavender candle pr ek instagram post banao" } })) } }] }],
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("1. THE MESSAGE IDS IN A DELIVERY", () => {
  it("META: every message's id — text, photo, button alike — once each", () => {
    const body = {
      entry: [
        { changes: [{ value: { messages: [{ id: "wamid.A", type: "text" }, { id: "wamid.B", type: "image" }] } }] },
        { changes: [{ value: { messages: [{ id: "wamid.C", type: "button" }, { id: "wamid.A", type: "text" }] } }] },
      ],
    };
    expect(readMessageIds(body, "meta")).toEqual(["wamid.A", "wamid.B", "wamid.C"]);
  });

  it("A RECEIPT OR STATUS UPDATE HAS NO MESSAGE ID", () => {
    expect(readMessageIds({ entry: [{ changes: [{ value: { statuses: [{ id: "s1" }] } }] }] }, "meta")).toEqual([]);
    expect(readMessageIds(null, "meta")).toEqual([]);
  });

  it("GUPSHUP: its payload id", () => {
    expect(readMessageIds({ payload: { id: "gs-1" } }, "gupshup")).toEqual(["gs-1"]);
  });
});

describe("2. THE FOUNDER'S CASE: ONE MESSAGE, DELIVERED FIVE TIMES", () => {
  it("THE FIRST DELIVERY IS NEW; THE FOUR RESENDS ARE REPEATS", async () => {
    const t = claims();
    const ids = readMessageIds(metaDelivery("wamid.POST1"), "meta");
    const outcomes = [];
    for (let i = 0; i < 5; i++) outcomes.push(await claimDelivery(t.client, ids));
    expect(outcomes).toEqual(["new", "repeat", "repeat", "repeat", "repeat"]);
  });

  it("A DIFFERENT MESSAGE IS NEW", async () => {
    const t = claims();
    await claimDelivery(t.client, ["wamid.1"]);
    expect(await claimDelivery(t.client, ["wamid.2"])).toBe("new");
  });

  it("A DELIVERY WITH ANYTHING UNSEEN IN IT IS NEW — never drop a message to avoid a duplicate", async () => {
    const t = claims();
    await claimDelivery(t.client, ["wamid.1"]);
    expect(await claimDelivery(t.client, ["wamid.1", "wamid.2"])).toBe("new");
  });

  it("NOTHING TO CLAIM (a receipt) IS NOT A REPEAT", async () => {
    expect(await claimDelivery(claims().client, [])).toBe("new");
  });
});

describe("3. FAILS OPEN", () => {
  it("A CLAIM THAT CAN'T BE WRITTEN — the table not there yet, the database down — LETS THE MESSAGE THROUGH, every time", async () => {
    const missing = claims({ code: "PGRST205", message: "Could not find the table" });
    expect(await claimDelivery(missing.client, ["wamid.1"])).toBe("new");
    expect(await claimDelivery(missing.client, ["wamid.1"])).toBe("new");
    expect(await claimDelivery(claims({ code: "08006", message: "connection failure" }).client, ["wamid.1"])).toBe("new");
  });
});

describe("4. THE WORK RUNS AFTER THE ANSWER", () => {
  it("OUTSIDE A REQUEST (tests, scripts) IT STILL RUNS — inline, never skipped", async () => {
    let ran = false;
    await afterResponse(async () => {
      ran = true;
    });
    expect(ran).toBe(true);
  });
});

describe("5. THE WEBHOOK — read with comments stripped", () => {
  const route = code("src/app/api/webhooks/whatsapp/route.ts");
  const post = route.slice(route.indexOf("export async function POST("));

  it("THE CLAIM COMES BEFORE ANY WORK, AND A REPEAT RETURNS WITHOUT DOING ANY", () => {
    const claimAt = post.indexOf("const claim = await claimDelivery(supabase, readMessageIds(body, provider));");
    expect(claimAt).toBeGreaterThan(-1);
    expect(claimAt).toBeLessThan(post.indexOf("handleOneMessage("));
    expect(post).toMatch(/if \(claim === "repeat"\) \{\s*console\.error\([^)]*\);\s*return NextResponse\.json\(\{ ok: true \}\);\s*\}/);
  });

  it("EVERY KIND OF MESSAGE IS HANDLED INSIDE THE AFTER-THE-ANSWER WORK", () => {
    const work = post.slice(post.indexOf("await afterResponse(async () => {"));
    expect(post.indexOf("await afterResponse(async () => {")).toBeGreaterThan(-1);
    for (const call of ["handleOneMessage(", "handleOneTap(", "handleOnePhoto("]) {
      expect(work.indexOf(call), call).toBeGreaterThan(-1);
    }
  });

  it("THE ANSWER TO THE PROVIDER COMES AFTER THE WORK IS HANDED OFF — not after it is done", () => {
    const handOff = post.indexOf("await afterResponse(async () => {");
    const last = post.lastIndexOf("return NextResponse.json({ ok: true });");
    expect(last).toBeGreaterThan(handOff);
  });

  it("A FAILURE IN THE WORK IS LOGGED, NEVER THROWN AT THE PROVIDER", () => {
    expect(post).toMatch(/\} catch \(err: any\) \{\s*console\.error\("\[whatsapp\] handling a delivery failed:", err\?\.message \?\? err\);\s*\}\s*\}\);/);
  });
});
