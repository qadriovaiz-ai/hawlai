// D1-D4 of docs/PLAN-PHOTO-PRODUCTS.md, 28 November 2026 — a product photo
// in the DASHBOARD chat, with the same rules as WhatsApp, for anyone on the
// business's team (the founder's decision D).
//
// D1: one shared core decides add-vs-replace for both channels.
// D2: the chat box takes a photo; the server reads it before Master Chat.
// D3: a photo-change card shows WITH ITS BUTTONS, and the exchange is kept
//     in the conversation.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { code } from "./helpers/source";

const created: any[] = [];
vi.mock("@/lib/publish/create", () => ({
  createPublishAction: async (_s: any, _p: any, input: any) => {
    created.push(input);
    return { ok: true, actionId: "act-1", approvalId: "c0de1111-0000-4000-8000-000000000000", preview: { summary: '"Clay mug" — Main photo: replaced with the photo you sent', changes: [], warnings: [] } };
  },
}));

import { handleProductPhoto } from "@/lib/catalog/productPhotoTurn";
import { readPhotoUpload, photoCardArtifact, runPhotoTurn, firstPhotoInChat, photoUserLine, MAX_PHOTO_BYTES } from "@/lib/chat/photoTurn";
import { fitWithin, MAX_SIDE } from "@/lib/chat/shrinkPhoto";

let inserted: any[];
function db(products: any[] = [{ id: "p1", name: "Clay mug" }]) {
  return {
    from: (table: string) => {
      const api: any = {
        select: () => api, eq: () => api, ilike: () => api, order: () => api, in: () => api, like: () => api,
        limit: async () => ({ data: table === "products" ? [] : [], error: null }),
        maybeSingle: async () => ({ data: null, error: null }),
        insert: async (row: any) => (inserted.push({ table, row }), { error: null }),
        then: (res: any) => res({ data: table === "products" ? products : [], error: null }),
      };
      return api;
    },
  };
}
const upload = { bytes: Buffer.from("jpeg"), mimeType: "image/jpeg" };

beforeEach(() => {
  inserted = [];
  created.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("D1. ONE CORE, BOTH CHANNELS", () => {
  const base = (channel: "whatsapp" | "web", onCard?: any) => ({
    supabase: db(),
    dealershipId: "d1",
    channel,
    download: async () => upload,
    isFirstPhoto: async () => false,
    store: async () => "https://cdn.example/new.jpg",
    read: async () => ({ name: "Tote bag", price: 499 }),
    onCard,
  });

  it("'photo: <name>' MAKES THE PHOTO-CHANGE CARD — the same publish request on either channel", async () => {
    await handleProductPhoto(base("web"), "photo: Clay mug");
    expect(created).toEqual([expect.objectContaining({ actionKey: "update_product_image", targetRef: "p1", requestedChanges: { image: "https://cdn.example/new.jpg" } })]);
  });

  it("ON WHATSAPP THE CARD IS A CODE TO TYPE", async () => {
    const reply = await handleProductPhoto(base("whatsapp"), "photo: Clay mug");
    expect(reply).toBe('Waiting for your OK:\n• C0DE: "Clay mug" — Main photo: replaced with the photo you sent\n\nReply "haan C0DE" to approve, or "nahi C0DE" to reject. Nothing changes until you do.');
  });

  it("ON THE DASHBOARD IT IS THE CARD ITSELF, WITH BUTTONS — no code to type", async () => {
    const cards: any[] = [];
    const reply = await handleProductPhoto(base("web", (c: any) => cards.push(c)), "photo: Clay mug");
    expect(reply).toBe('"Clay mug" — Main photo: replaced with the photo you sent\n\nApprove or reject it on the card. Nothing changes until you do.');
    expect(cards).toEqual([{ approvalId: "c0de1111-0000-4000-8000-000000000000", publishActionId: "act-1", summary: '"Clay mug" — Main photo: replaced with the photo you sent', imageUrl: "https://cdn.example/new.jpg" }]);
  });

  it("ANY OTHER CAPTION ADDS A PRODUCT (W1), and makes no card", async () => {
    const cards: any[] = [];
    const reply = await handleProductPhoto(base("web", (c: any) => cards.push(c)), "Tote bag ₹499");
    expect(reply).toMatch(/^Added to your products: "Tote bag"/);
    expect(inserted.filter((i) => i.table === "products")).toHaveLength(1);
    expect(cards).toEqual([]);
    expect(created).toEqual([]);
  });

  it("THE WHATSAPP ROUTE USES IT — read with comments stripped", () => {
    const route = code("src/app/api/webhooks/whatsapp/route.ts");
    expect(route).toMatch(/const reply = await handleProductPhoto\(\s*\{\s*supabase,\s*dealershipId: dealership\.id,\s*channel: "whatsapp",\s*download: \(\) => downloadWhatsAppMedia\(photo\.mediaId\),/);
    expect(route).not.toMatch(/replacePhotoFromWhatsApp|addProductFromPhoto\(/);
  });
});

describe("D2. THE PHOTO FROM THE CHAT BOX", () => {
  it("ONLY A REAL PHOTO, UNDER THE PRODUCTS TAB'S OWN 5MB", () => {
    expect(readPhotoUpload(`data:image/jpeg;base64,${Buffer.from("x").toString("base64")}`)).toMatchObject({ ok: true, mimeType: "image/jpeg" });
    expect(readPhotoUpload("hello")).toEqual({ ok: false, error: "That isn't a photo I can read." });
    expect(readPhotoUpload("data:image/gif;base64,AAAA")).toEqual({ ok: false, error: "Only JPG, PNG or WEBP photos." });
    expect(readPhotoUpload(`data:image/png;base64,${Buffer.alloc(MAX_PHOTO_BYTES + 1).toString("base64")}`)).toEqual({ ok: false, error: "That photo is over 5MB — send a smaller one." });
  });

  it("SHRUNK IN THE BROWSER FIRST: the long side at most 1600px, never enlarged", () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: MAX_SIDE, height: 1200 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1200, height: MAX_SIDE });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it("THE ROUTE HANDLES A PHOTO BEFORE MASTER CHAT — and only after the user's own business is known", () => {
    const route = code("src/app/api/master-brain/route.ts");
    const post = route.slice(route.indexOf("export async function POST("), route.indexOf("async function photoMessage("));
    const photoAt = post.indexOf("if (body.photo !== undefined && body.photo !== null) {");
    expect(post.indexOf('if (!dealershipId) return NextResponse.json({ error: "No dealership" }')).toBeGreaterThan(-1);
    expect(photoAt).toBeGreaterThan(post.indexOf('if (!dealershipId) return NextResponse.json({ error: "No dealership" }'));
    expect(photoAt).toBeLessThan(post.indexOf("runMasterBrainChat("));
    expect(post).toMatch(/return photoMessage\(supabase, dealershipId, body\.photo,/);
  });

  it("A REFUSED PHOTO IS REFUSED BEFORE ANYTHING IS COUNTED OR SAVED", () => {
    const route = code("src/app/api/master-brain/route.ts");
    const fn = route.slice(route.indexOf("async function photoMessage("));
    const refusedAt = fn.indexOf("if (!upload.ok) return NextResponse.json({ error: upload.error }, { status: 400 });");
    expect(refusedAt).toBeGreaterThan(-1);
    expect(refusedAt).toBeLessThan(fn.indexOf("checkAndRecordMessageUsage("));
    expect(fn.indexOf("checkAndRecordMessageUsage(")).toBeLessThan(fn.indexOf('.from("chat_messages").insert('));
  });

  it("NO OWNER-ONLY CHECK: anyone on the business's team may (decision D)", () => {
    const route = code("src/app/api/master-brain/route.ts");
    const fn = route.slice(route.indexOf("async function photoMessage("));
    expect(fn).not.toMatch(/profile\??\.role|\.eq\("role"|team_role|owner_whatsapp|isOwner/);
  });
});

describe("D3. THE ANSWER IN THE CONVERSATION", () => {
  it("THE CARD IS THE EXISTING APPROVAL CARD: the summary, the new photo, and the approval to act on", () => {
    expect(photoCardArtifact({ approvalId: "a1", publishActionId: "p1", summary: "S", imageUrl: "https://cdn.example/n.jpg" })).toEqual({
      kind: "record",
      label: "Photo change requested",
      summary: "S",
      cardLine: "S",
      imageUrl: "https://cdn.example/n.jpg",
      approval: { id: "a1", publishActionId: "p1" },
    });
  });

  it("runPhotoTurn RETURNS THE REPLY AND THE CARD TOGETHER", async () => {
    const r = await runPhotoTurn(db(), "d1", upload, "photo: Clay mug", { store: async () => "https://cdn.example/new.jpg" });
    expect(r.artifacts).toHaveLength(1);
    expect(r.artifacts[0].approval).toEqual({ id: "c0de1111-0000-4000-8000-000000000000", publishActionId: "act-1" });
    expect(r.reply).toMatch(/Approve or reject it on the card\./);
  });

  it("WHAT THE OWNER SENT IS RECORDED AS A LINE THE CHAT CAN READ LATER", () => {
    expect(photoUserLine("Tote bag ₹499")).toBe('[Sent a product photo with the caption "Tote bag ₹499"]');
    expect(photoUserLine("  ")).toBe("[Sent a product photo]");
  });

  it("BOTH SIDES ARE SAVED, WITH THE CARD — read with comments stripped", () => {
    const route = code("src/app/api/master-brain/route.ts");
    const fn = route.slice(route.indexOf("async function photoMessage("));
    expect(fn).toMatch(/\.insert\(\{ conversation_id: activeConversationId, role: "user", content: photoUserLine\(caption\) \}\)/);
    expect(fn).toMatch(/\.insert\(\{ conversation_id: activeConversationId, role: "assistant", content: reply, tools_used: \[\], artifacts \}\)/);
  });

  it("FIRST PHOTO IN THE CHAT: true with no earlier 'Added', false after one — and false when unreadable", async () => {
    const make = (convos: any, seen: any, fail = false) => ({
      from: (t: string) => {
        const api: any = {
          select: () => api, eq: () => api, in: () => api, like: () => api,
          limit: async () => (fail ? { data: null, error: { message: "down" } } : { data: t === "chat_conversations" ? convos : seen, error: null }),
        };
        return api;
      },
    });
    expect(await firstPhotoInChat(make([{ id: "c1" }], []), "d1")).toBe(true);
    expect(await firstPhotoInChat(make([{ id: "c1" }], [{ id: "m1" }]), "d1")).toBe(false);
    expect(await firstPhotoInChat(make([], []), "d1")).toBe(true);
    expect(await firstPhotoInChat(make([], [], true), "d1")).toBe(false);
  });
});

describe("D2/D3. THE CHAT PAGE — read with comments stripped", () => {
  const page = code("src/components/chat/MasterChatPage.tsx");
  const send = page.slice(page.indexOf("async function sendPhoto("), page.indexOf("async function handleSend("));

  it("THE BUTTON TAKES ONLY THE THREE PHOTO TYPES THE SERVER ACCEPTS", () => {
    expect(page).toMatch(/aria-label="Attach a product photo"/);
    expect(page).toMatch(/ref=\{photoInputRef\}\s*type="file"\s*accept="image\/jpeg,image\/png,image\/webp"/);
  });

  it("THE PHOTO IS SENT WITH THE CAPTION, TO THE SAME CHAT ROUTE", () => {
    expect(send).toMatch(/body: JSON\.stringify\(\{ message: caption, photo: sent, conversationId \}\)/);
  });

  it("A REFUSAL IS SHOWN AS WHAT IT IS — never a success", () => {
    expect(send).toMatch(/if \(!res\.ok\) throw new Error\(data\.error \?\? "Something went wrong"\);/);
  });

  it("ENTER AND THE SEND BUTTON SEND THE PHOTO WHEN ONE IS ATTACHED", () => {
    expect(page).toMatch(/if \(!loading\) \(photo \? sendPhoto\(\) : handleSend\(\)\);/);
    expect(page).toMatch(/onClick=\{\(\) => \(photo \? sendPhoto\(\) : handleSend\(\)\)\}/);
  });
});
