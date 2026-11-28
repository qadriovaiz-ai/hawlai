// WHERE A PRODUCT IS SOLD, FROM CHAT AND WHATSAPP — the founder's ask of
// 28 November 2026: the "Sold on" dropdown, without opening the dashboard.
//   1. a new product from a WhatsApp photo (W1) reads "instagram only" /
//      "website only" from its caption — nothing said = both — and the
//      reply says where it is sold;
//   2. "Lavender candle ko website only kar do" makes an approval card,
//      like every other product edit.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { code } from "./helpers/source";
import { captionSalesChannel, addProductFromPhoto } from "@/lib/whatsapp/photoProduct";
import { createHawlaiShopPlatform } from "@/lib/publish/platforms/hawlaiShop";
import { productAlreadyHas } from "@/lib/catalog/alreadyHas";
import { ACTION_RISK, ALWAYS_REQUIRES_APPROVAL } from "@/lib/publish/types";
import { getActionPolicy } from "@/lib/executionPolicy";
import { TOOLS } from "@/lib/businessBrain/toolSchemas";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("1. THE CAPTION SAYS WHERE IT IS SOLD", () => {
  it("INSTAGRAM ONLY, IN THE WAYS PEOPLE WRITE IT", () => {
    for (const c of ["Red kurta ₹899 instagram only", "Red kurta ₹899 insta only", "Red kurta ₹899 only on Instagram", "Red kurta ₹899 sirf insta pe", "Red kurta ₹899 IG only", "Red kurta ₹899 instagram pe hi"]) {
      expect(captionSalesChannel(c), c).toMatchObject({ ok: true, channel: "instagram" });
    }
  });

  it("WEBSITE ONLY, THE SAME", () => {
    for (const c of ["Red kurta ₹899 website only", "Red kurta ₹899 only on website", "Red kurta ₹899 sirf website", "Red kurta ₹899 site only"]) {
      expect(captionSalesChannel(c), c).toMatchObject({ ok: true, channel: "website" });
    }
  });

  it("NOTHING SAID IS BOTH — and a product named after Instagram is not a channel", () => {
    expect(captionSalesChannel("Red kurta M ₹899 5 pcs")).toEqual({ ok: true, channel: "both", rest: "Red kurta M ₹899 5 pcs" });
    expect(captionSalesChannel("Insta-ready ring light ₹1299")).toMatchObject({ ok: true, channel: "both" });
  });

  it("THE PHRASE IS TAKEN OUT, so it can never become part of the name", () => {
    expect(captionSalesChannel("Red kurta M ₹899 instagram only 5 pcs")).toEqual({ ok: true, channel: "instagram", rest: "Red kurta M ₹899 5 pcs" });
  });

  it("BOTH NAMED IS A QUESTION, NOT A GUESS", () => {
    expect(captionSalesChannel("Red kurta ₹899 instagram only website only")).toEqual({ ok: false });
  });
});

describe("1b. THE NEW PRODUCT IS SAVED THERE, AND THE REPLY SAYS SO", () => {
  let inserted: any[];
  let readWith: string[];
  const deps = (reading: any) => ({
    supabase: {
      from: () => {
        const api: any = {
          select: () => api, eq: () => api, ilike: () => api,
          limit: async () => ({ data: [], error: null }),
          insert: async (row: any) => (inserted.push(row), { error: null }),
        };
        return api;
      },
    },
    dealershipId: "d1",
    download: async () => ({ bytes: Buffer.from("x"), mimeType: "image/jpeg" }),
    store: async () => "https://cdn.example/p.jpg",
    read: async (caption: string) => (readWith.push(caption), reading),
  });
  const photo = (caption: string) => ({ phone: "91", mediaId: "m1", caption });

  beforeEach(() => {
    inserted = [];
    readWith = [];
  });

  it("INSTAGRAM ONLY: saved as instagram, said in the reply, and the model never saw the phrase", async () => {
    const reply = await addProductFromPhoto(deps({ name: "Red kurta M", price: 899, inventory: 5 }), photo("Red kurta M ₹899 5 pcs instagram only"));
    expect(inserted[0].sales_channel).toBe("instagram");
    expect(reply).toBe('Added to your products: "Red kurta M" · ₹899 · 5 in stock · Sold on: Instagram only. Change anything on the Products tab.');
    expect(readWith).toEqual(["Red kurta M ₹899 5 pcs"]);
  });

  it("WEBSITE ONLY: saved as website", async () => {
    const reply = await addProductFromPhoto(deps({ name: "Red kurta M", price: 899 }), photo("Red kurta M ₹899 website only"));
    expect(inserted[0].sales_channel).toBe("website");
    expect(reply).toMatch(/· Sold on: Website only\./);
  });

  it("BOTH NAMED: NOTHING ADDED, nothing read, and it says what to send", async () => {
    const reply = await addProductFromPhoto(deps({ name: "Red kurta M", price: 899 }), photo("Red kurta M ₹899 insta only website only"));
    expect(inserted).toEqual([]);
    expect(readWith).toEqual([]);
    // O1: said in the owner's language (Hinglish by default), then the guide.
    expect(reply).toMatch(/^Caption mein Instagram only aur website only dono likha hai, isliye kuch add nahi hua\./);
  });
});

describe("2. CHANGING IT FROM CHAT — an approval card, like every product edit", () => {
  let row: any;
  let writes: any[];
  const db = () => ({
    from: () => {
      let op = "select";
      let values: any = {};
      const api: any = {
        select: () => api, eq: () => api,
        update: (v: any) => ((op = "update"), (values = v), api),
        maybeSingle: async () => {
          if (op === "update") {
            writes.push(values);
            Object.assign(row, values);
            return { data: { id: row.id }, error: null };
          }
          return { data: row, error: null };
        },
      };
      return api;
    },
  });
  const action = (sales_channel: string, preview: any = null) =>
    ({ id: "a1", dealershipId: "d1", platform: "hawlai_shop", connectionRef: null, actionKey: "update_product_sales_channel", targetRef: "p1", targetLabel: "", requestedChanges: { sales_channel }, preview, previewedAt: null, status: "draft", idempotencyKey: "k" }) as any;

  beforeEach(() => {
    row = { id: "p1", name: "Lavender candle", price: 499, images: [], is_active: true, sales_channel: "both", kind: "product" };
    writes = [];
  });

  it("THE CARD SAYS FROM WHERE TO WHERE, IN THE DROPDOWN'S OWN WORDS, AND WHAT CHANGES", async () => {
    const r = await createHawlaiShopPlatform({ supabase: db() }).preview(action("website"));
    expect(r.ok && r.preview.summary).toBe('"Lavender candle" — Sold on: Website and Instagram → Website only');
    expect(r.ok && r.preview.warnings.join(" ")).toMatch(/stops being offered in Instagram DMs/);
  });

  it("APPROVED: WRITTEN", async () => {
    const p = createHawlaiShopPlatform({ supabase: db() });
    const pre = await p.preview(action("instagram"));
    if (!pre.ok) throw new Error("preview failed");
    expect(pre.preview.warnings.join(" ")).toMatch(/disappears from your website/);
    const r = await p.execute(action("instagram", pre.preview));
    expect(r.ok).toBe(true);
    expect(writes[0].sales_channel).toBe("instagram");
  });

  it("ONLY THE THREE VALUES", async () => {
    expect(await createHawlaiShopPlatform({ supabase: db() }).preview(action("everywhere"))).toEqual({ ok: false, reason: 'Say where it is sold: "both", "website" or "instagram".' });
  });

  it("ALREADY THERE IS NO CARD (the 8C68 rule)", async () => {
    row.sales_channel = "website";
    const r = await createHawlaiShopPlatform({ supabase: db() }).preview(action("website"));
    expect(r.ok && r.preview.nothingToChange).toBe(true);
    const p = { id: "p1", name: "x", price: 1, description: null, images: [], inventory: null, category: null, active: true, salesChannel: "website" as const };
    expect(productAlreadyHas(p, "sold_on", "website")).toBe(true);
    expect(productAlreadyHas(p, "sold_on", "both")).toBe(false);
  });

  it("THE TOOL ROUTES IT, AND REFUSES ANYTHING BUT THE THREE — read with comments stripped", () => {
    const src = code("src/lib/agents/masterBrainV2.ts");
    const tool = src.slice(src.indexOf('case "propose_price_change": {'), src.indexOf('case "', src.indexOf('case "propose_price_change": {') + 40));
    expect(tool).toMatch(/\["sold_on", input\.sold_on\],/);
    expect(tool).toMatch(/sold_on: "update_product_sales_channel",/);
    expect(tool).toMatch(/: field === "sold_on"\s*\? \{ sales_channel: fieldValue\.toLowerCase\(\) \}/);
    expect(tool).toMatch(/if \(askedFields\.some\(\(\[f, v\]\) => f === "sold_on" && !\/\^\(both\|website\|instagram\)\$\/i\.test\(String\(v\)\.trim\(\)\)\)\) return \{ error:/);
  });

  it("THE SCHEMA OFFERS EXACTLY THE DROPDOWN'S THREE", () => {
    const schema: any = (TOOLS as any[]).find((t) => t.name === "propose_price_change");
    expect(schema.input_schema.properties.sold_on.enum).toEqual(["both", "website", "instagram"]);
    expect(schema.input_schema.required).toEqual(["product_description"]);
  });

  it("REGISTERED (Rule 6): a policy, medium risk, always asked", () => {
    expect(getActionPolicy("update_product_sales_channel")).toBeTruthy();
    expect(ACTION_RISK.update_product_sales_channel).toBe("medium");
    expect(ALWAYS_REQUIRES_APPROVAL).toContain("update_product_sales_channel");
  });
});
