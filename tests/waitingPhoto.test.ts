// O3 of docs/PLAN-PHOTO-PRODUCTS.md, 28 November 2026 — photo first, words
// after. A photo nothing could be done with is kept 30 minutes (migration
// 250); the owner's next message in the same conversation can say what it
// is. AND ONLY A MESSAGE THAT PLAINLY SPEAKS OF IT: an ordinary question
// must reach the chat untouched, and never become a product.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { code } from "./helpers/source";

const created: any[] = [];
vi.mock("@/lib/publish/create", () => ({
  createPublishAction: async (_s: any, _p: any, input: any) => {
    created.push(input);
    return { ok: true, actionId: "act-1", approvalId: "c0de1111-0000-4000-8000-000000000000", preview: { summary: `"${input.targetLabel}" — Main photo: replaced with the photo you sent`, changes: [], warnings: [] } };
  },
}));

import { handleProductPhoto, answerWaitingPhoto, speaksOfAPhoto, keepWaitingPhoto, KEEP_MINUTES } from "@/lib/catalog/productPhotoTurn";
import { keptPhotoLine } from "@/lib/whatsapp/photoProduct";

const PRODUCTS = [{ id: "p1", name: "Lavender candle" }, { id: "p2", name: "Clay mug" }];
let waiting: any[];
let inserted: any[];
let updated: any[];
let stores: number;
let waitingFilters: [string, any][];

function db() {
  return {
    from: (table: string) => {
      let op = "select";
      let values: any = {};
      const filters: [string, any][] = [];
      const api: any = {
        select: () => api, order: () => api, ilike: () => api,
        eq: (k: string, v: any) => (filters.push([k, v]), api),
        is: (k: string, v: any) => (filters.push([k, v]), api),
        gt: (k: string, v: any) => (filters.push([`${k}>`, v]), api),
        insert: async (row: any) => (inserted.push({ table, row }), { error: null }),
        update: (v: any) => ((op = "update"), (values = v), api),
        maybeSingle: async () => ({ data: null, error: null }),
        limit: async () => {
          if (table === "pending_product_photos") {
            waitingFilters = filters;
            return { data: waiting, error: null };
          }
          return { data: [], error: null };
        },
        then: (res: any) => {
          if (op === "update") {
            updated.push({ table, values, filters });
            return res({ error: null });
          }
          return res({ data: table === "products" ? PRODUCTS : [], error: null });
        },
      };
      return api;
    },
  };
}

beforeEach(() => {
  waiting = [];
  inserted = [];
  updated = [];
  stores = 0;
  waitingFilters = [];
  created.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const photoDeps = (over: Record<string, any> = {}) => ({
  supabase: db(),
  dealershipId: "d1",
  channel: "whatsapp" as const,
  download: async () => ({ bytes: Buffer.from("x"), mimeType: "image/jpeg" }),
  isFirstPhoto: async () => false,
  store: async () => (stores++, "https://cdn.example/kept.jpg"),
  read: async () => null,
  readIntent: async () => ({ intent: "unclear" as const, product: null }),
  ...over,
});

describe("1. KEEPING A PHOTO NOTHING COULD BE DONE WITH", () => {
  it("NO CAPTION: THE PHOTO IS KEPT, AND THE REPLY SAYS SO", async () => {
    const kept: string[] = [];
    const reply = await handleProductPhoto(photoDeps({ keep: async (u: string) => (kept.push(u), true) }), "");
    expect(kept).toEqual(["https://cdn.example/kept.jpg"]);
    expect(reply.endsWith(`\n\n${keptPhotoLine("hinglish")}`)).toBe(true);
  });

  it("A PRODUCT ADDED OR A CARD MADE: NOTHING IS KEPT", async () => {
    const kept: string[] = [];
    await handleProductPhoto(photoDeps({ keep: async (u: string) => (kept.push(u), true) }), "photo: Clay mug");
    expect(created).toHaveLength(1);
    expect(kept).toEqual([]);
  });

  it("THE PHOTO IS STORED ONCE, even when the decision and the keeping both need it", async () => {
    await handleProductPhoto(photoDeps({ keep: async () => true }), "");
    expect(stores).toBe(1);
    // The add step stores the photo, then the save fails — and the keep
    // that follows uses that same stored photo, not a second upload.
    stores = 0;
    const failingInsert = db();
    const from = failingInsert.from;
    failingInsert.from = (t: string) => {
      const api = from(t);
      if (t === "products") api.insert = async () => ({ error: { message: "down" } });
      return api;
    };
    const kept: string[] = [];
    await handleProductPhoto(photoDeps({ supabase: failingInsert, read: async () => ({ name: "Tote bag", price: 499 }), keep: async (u: string) => (kept.push(u), true) }), "Tote bag ₹499");
    expect(kept).toEqual(["https://cdn.example/kept.jpg"]);
    expect(stores).toBe(1);
  });

  it("A CHANNEL THAT CAN'T KEEP, OR A FAILED KEEP: the ordinary reply, no promise made", async () => {
    expect(await handleProductPhoto(photoDeps(), "")).not.toMatch(/30 minute/);
    expect(await handleProductPhoto(photoDeps({ keep: async () => false }), "")).not.toMatch(/30 minute/);
    expect(await handleProductPhoto(photoDeps({ keep: async () => { throw new Error("down"); } }), "")).not.toMatch(/30 minute/);
  });

  it("KEPT FOR THIS BUSINESS, THIS CONVERSATION, 30 MINUTES", async () => {
    expect(KEEP_MINUTES).toBe(30); // the founder's plan, and what the reply promises
    expect(keptPhotoLine("english")).toMatch(/30 minutes/);
    const before = Date.now();
    expect(await keepWaitingPhoto(db(), "d1", "whatsapp", "919800000001", "https://cdn.example/k.jpg")).toBe(true);
    const row = inserted.find((i) => i.table === "pending_product_photos").row;
    expect(row).toMatchObject({ dealership_id: "d1", channel: "whatsapp", channel_ref: "919800000001", image_url: "https://cdn.example/k.jpg" });
    const minutes = (new Date(row.expires_at).getTime() - before) / 60000;
    expect(minutes).toBeGreaterThan(KEEP_MINUTES - 1);
    expect(minutes).toBeLessThanOrEqual(KEEP_MINUTES + 1);
    expect(await keepWaitingPhoto(db(), "d1", "web", "", "https://x")).toBe(false);
  });
});

describe("2. ONLY A MESSAGE THAT PLAINLY SPEAKS OF IT", () => {
  const names = PRODUCTS.map((p) => p.name);

  it("THESE ARE ABOUT THE PHOTO", () => {
    for (const t of ["ye Lavender candle ki photo hai", "photo: Clay mug", "Tote bag ₹499", "Tote bag Rs 499", "Clay mug", "nayi pic hai ye"]) {
      expect(speaksOfAPhoto(t, names), t).toBe(true);
    }
  });

  it("THESE ARE NOT — they go to the chat untouched", () => {
    for (const t of ["kal ki sales kitni thi?", "show me orders for 30 days", "Clay mug ka stock 20 karo", "haan", "Lavender candle ka price 499 karo", ""]) {
      expect(speaksOfAPhoto(t, names), t).toBe(false);
    }
  });
});

describe("3. THE NEXT MESSAGE", () => {
  const next = (over: Record<string, any> = {}) => ({
    supabase: db(),
    dealershipId: "d1",
    channel: "whatsapp" as const,
    channelRef: "919800000001",
    isFirstPhoto: async () => false,
    read: async () => ({ name: "Tote bag", price: 499 }),
    readIntent: async () => ({ intent: "unclear" as const, product: null }),
    ...over,
  });

  it("NOTHING WAITING: null — the chat answers", async () => {
    expect(await answerWaitingPhoto(next(), "ye Lavender candle ki photo hai")).toBeNull();
  });

  it("A WAITING PHOTO + 'ye Lavender candle ki photo hai': THE CARD, with THE KEPT PHOTO, and the photo is used", async () => {
    waiting = [{ id: "w1", image_url: "https://cdn.example/kept.jpg" }];
    const reply = await answerWaitingPhoto(next(), "ye Lavender candle ki photo hai");
    expect(created).toEqual([expect.objectContaining({ targetRef: "p1", requestedChanges: { image: "https://cdn.example/kept.jpg" } })]);
    expect(reply).toMatch(/C0DE: "Lavender candle" — Main photo/);
    expect(updated).toEqual([expect.objectContaining({ table: "pending_product_photos", values: expect.objectContaining({ used_at: expect.any(String) }) })]);
  });

  it("A WAITING PHOTO + 'Tote bag ₹499': ADDED, with the kept photo", async () => {
    waiting = [{ id: "w1", image_url: "https://cdn.example/kept.jpg" }];
    const reply = await answerWaitingPhoto(next(), "Tote bag ₹499");
    expect(reply).toMatch(/^Added to your products: "Tote bag"/);
    expect(inserted.find((i) => i.table === "products")?.row.images).toEqual(["https://cdn.example/kept.jpg"]);
    expect(updated).toHaveLength(1);
  });

  it("A WAITING PHOTO + AN ORDINARY QUESTION: null, nothing added, the photo still waits", async () => {
    waiting = [{ id: "w1", image_url: "https://cdn.example/kept.jpg" }];
    expect(await answerWaitingPhoto(next(), "kal ki sales kitni thi?")).toBeNull();
    expect(created).toEqual([]);
    expect(inserted).toEqual([]);
    expect(updated).toEqual([]);
  });

  it("STILL NOT CLEAR: the guide again, and the photo keeps waiting (not used)", async () => {
    waiting = [{ id: "w1", image_url: "https://cdn.example/kept.jpg" }];
    const reply = await answerWaitingPhoto(next(), "nayi photo hai");
    expect(reply).toMatch(/^Samajh nahi aaya ye photo kis product ki hai/);
    expect(updated).toEqual([]);
  });

  it("ONLY THIS BUSINESS'S, THIS CONVERSATION'S, UNUSED, UNEXPIRED PHOTO is looked for", async () => {
    waiting = [];
    await answerWaitingPhoto(next(), "photo: Clay mug");
    expect(waitingFilters).toEqual(expect.arrayContaining([["dealership_id", "d1"], ["channel", "whatsapp"], ["channel_ref", "919800000001"], ["used_at", null]]));
    expect(waitingFilters.some(([k]) => k === "expires_at>")).toBe(true);
  });
});

describe("4. WIRED ON BOTH CHANNELS — read with comments stripped", () => {
  it("WHATSAPP: a photo may be kept; the next text is checked BEFORE Master Chat, AFTER the message limit, and remembered", () => {
    const route = code("src/app/api/webhooks/whatsapp/route.ts");
    expect(route).toMatch(/keep: \(imageUrl\) => keepWaitingPhoto\(supabase, dealership\.id, "whatsapp", photo\.phone, imageUrl\),/);
    const at = route.indexOf("const forPhoto = await answerWaitingPhoto(");
    expect(at).toBeGreaterThan(route.indexOf("const limitCheck = await checkAndRecordMessageUsage(dealership.id);"));
    expect(at).toBeLessThan(route.indexOf('runMasterBrainChat(supabase, dealership.id, history, text, null, "whatsapp")'));
    expect(route).toMatch(/if \(forPhoto\) \{\s*await sendWhatsAppText\(phone, forPhoto\);\s*await rememberInWhatsAppChat\(supabase, dealership\.id, phone, \[\s*\{ role: "user", content: text \},\s*\{ role: "assistant", content: forPhoto \},\s*\]\);\s*return;\s*\}/);
  });

  it("DASHBOARD: kept for the conversation; the next message is checked before Master Chat and saved with its card", () => {
    const route = code("src/app/api/master-brain/route.ts");
    expect(route).toMatch(/runPhotoTurn\(createServiceClient\(\), dealershipId, \{ bytes: upload\.bytes, mimeType: upload\.mimeType \}, caption, \{ conversationId: activeConversationId \}\)/);
    const post = route.slice(route.indexOf("export async function POST("), route.indexOf("async function photoMessage("));
    expect(post.indexOf("runWaitingPhotoTurn(")).toBeGreaterThan(-1);
    expect(post.indexOf("runWaitingPhotoTurn(")).toBeLessThan(post.indexOf("runMasterBrainChat("));
    expect(post).toMatch(/if \(forPhoto\) \{\s*const \{ data: saved \} = await supabase\s*\.from\("chat_messages"\)\s*\.insert\(\{ conversation_id: activeConversationId, role: "assistant", content: forPhoto\.reply, tools_used: \[\], artifacts: forPhoto\.artifacts \}\)/);
    expect(post).toMatch(/return NextResponse\.json\(\{ reply: forPhoto\.reply, artifacts: forPhoto\.artifacts,/);
    const turn = code("src/lib/chat/photoTurn.ts");
    expect(turn).toMatch(/keep: \(imageUrl: string\) => keepWaitingPhoto\(service, dealershipId, "web", conversationId, imageUrl\)/);
  });

  it("A FAILED CHECK NEVER STOPS THE ORDINARY REPLY", () => {
    const wa = code("src/app/api/webhooks/whatsapp/route.ts");
    expect(wa).toMatch(/text\s*\)\.catch\(\(err: any\) => \{\s*console\.error\("\[whatsapp\] waiting photo check failed:"[^;]*;\s*return null;/);
    const web = code("src/app/api/master-brain/route.ts");
    expect(web).toMatch(/runWaitingPhotoTurn\(createServiceClient\(\), dealershipId, activeConversationId, message\)\.catch\(\(err: any\) => \{[\s\S]{0,200}?return null;/);
  });
});
