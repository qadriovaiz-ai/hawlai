// O2 of docs/PLAN-PHOTO-PRODUCTS.md, 28 November 2026 — no fixed format.
// "Lavender candle ki nayi photo" means "replace that product's photo".
// The model may read; code decides; a guess is only ever a card.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const created: any[] = [];
vi.mock("@/lib/publish/create", () => ({
  createPublishAction: async (_s: any, _p: any, input: any) => {
    created.push(input);
    return { ok: true, actionId: "act-1", approvalId: "c0de1111-0000-4000-8000-000000000000", preview: { summary: `"${input.targetLabel}" — Main photo: replaced with the photo you sent`, changes: [], warnings: [] } };
  },
}));

import { decidePhotoIntent, productsNamedIn, productsMatching, closestNames, norm, ownWords } from "@/lib/catalog/photoIntent";
import { handleProductPhoto } from "@/lib/catalog/productPhotoTurn";
import { photoGuide } from "@/lib/whatsapp/photoProduct";

const P = [
  { id: "p1", name: "Lavender candle" },
  { id: "p2", name: "Clay mug" },
  { id: "p3", name: "Candle" },
  { id: "p4", name: "Rose soap" },
];
let reads: string[];
const never = async (c: string) => {
  reads.push(c);
  return null;
};
const says = (v: any) => async (c: string) => (reads.push(c), v);

beforeEach(() => {
  reads = [];
  created.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("1. CODE DECIDES WHAT IT CAN — no model call", () => {
  it("THE PRODUCT'S WHOLE NAME, WITH ONLY 'NEW PHOTO' WORDS AROUND IT, IS A PHOTO CHANGE", async () => {
    for (const c of ["Lavender candle ki nayi photo", "new pic for the clay mug", "Clay mug", "isko Lavender candle ki photo bana do", "LAVENDER CANDLE - new photo"]) {
      const r = await decidePhotoIntent(c, P, never);
      expect(r.kind, c).toBe("replace");
    }
    expect(reads).toEqual([]);
  });

  it("THE LONGEST NAME WINS — 'Lavender candle' is not the product 'Candle'", async () => {
    expect(await decidePhotoIntent("Lavender candle ki nayi photo", P, never)).toEqual({ kind: "replace", product: { id: "p1", name: "Lavender candle" }, how: "named" });
    // Whatever order the products are stored in.
    const shortFirst = [{ id: "p3", name: "Candle" }, { id: "p1", name: "Lavender candle" }];
    expect(await decidePhotoIntent("Lavender candle ki nayi photo", shortFirst, never)).toEqual({ kind: "replace", product: { id: "p1", name: "Lavender candle" }, how: "named" });
  });

  it("TWO DIFFERENT PRODUCTS NAMED: ASKED, NOT GUESSED — offering both", async () => {
    const r = await decidePhotoIntent("clay mug rose soap photo", P, never);
    expect(r.kind).toBe("which");
    expect(r.kind === "which" && [...r.suggestions].sort()).toEqual(["Clay mug", "Rose soap"]);
  });

  it("A NUMBER MEANS A NEW PRODUCT (W1's rules decide the rest)", async () => {
    expect(await decidePhotoIntent("Blue tote ₹499 10 pcs", P, never)).toEqual({ kind: "add" });
    expect(await decidePhotoIntent("Lavender candle ₹499", P, never)).toEqual({ kind: "add" });
    expect(reads).toEqual([]);
  });

  it("ANOTHER WORD BESIDE A NAME MAY BE A NEW PRODUCT — 'Rose candle' is NOT the shop's 'Candle' by code; it is read", async () => {
    await decidePhotoIntent("Rose candle", P, says({ intent: "add", product: null }));
    expect(reads).toEqual(["Rose candle"]);
  });
});

describe("2. THE READING, CHECKED BY CODE", () => {
  it("'replace' + the owner's words matching ONE product: a card for it", async () => {
    expect(await decidePhotoIntent("lavender wali ki photo update karo", P, says({ intent: "replace", product: "lavender" }))).toEqual({
      kind: "replace",
      product: { id: "p1", name: "Lavender candle" },
      how: "read",
    });
  });

  it("WORDS MATCHING SEVERAL: ASKED, WITH THOSE NAMES", async () => {
    const two = [{ id: "a", name: "Lavender candle" }, { id: "b", name: "Vanilla candle" }];
    expect(await decidePhotoIntent("woh candle wali", two, says({ intent: "replace", product: "candle" }))).toEqual({ kind: "which", suggestions: ["Lavender candle", "Vanilla candle"] });
  });

  it("THE OWNER'S EXACT WORDS FOR ONE PRODUCT WIN OVER LONGER NAMES CONTAINING THEM", async () => {
    expect(await decidePhotoIntent("woh wali update", P, says({ intent: "replace", product: "candle" }))).toEqual({ kind: "replace", product: { id: "p3", name: "Candle" }, how: "read" });
  });

  it("A NAME THE MODEL INVENTED MATCHES NOTHING — asked, never carded", async () => {
    const r = await decidePhotoIntent("nayi photo for the blue one", P, says({ intent: "replace", product: "blue vase" }));
    expect(r.kind).toBe("which");
  });

  it("'add' GOES TO W1; 'unclear' OR AN UNREADABLE REPLY IS ASKED", async () => {
    expect(await decidePhotoIntent("something new", P, says({ intent: "add", product: null }))).toEqual({ kind: "add" });
    expect((await decidePhotoIntent("hmm", P, says({ intent: "unclear", product: null }))).kind).toBe("which");
    expect((await decidePhotoIntent("hmm", P, never)).kind).toBe("which");
  });
});

describe("3. THE MATCHING ITSELF", () => {
  it("WHOLE WORDS ONLY — 'mug' is not inside 'smugglers'", () => {
    expect(productsNamedIn("the smugglers bag", [{ id: "x", name: "mug" }])).toEqual([]);
    expect(productsNamedIn("new mug photo", [{ id: "x", name: "mug" }])).toHaveLength(1);
  });

  it("THE OWNER'S WORDS: the exact name first, else names containing them", () => {
    expect(productsMatching("candle", P).map((p) => p.id)).toEqual(["p3"]);
    expect(productsMatching("lavender", P).map((p) => p.id)).toEqual(["p1"]);
    expect(productsMatching("", P)).toEqual([]);
  });

  it("CLOSEST NAMES SHARE THE MOST WORDS, at most three", () => {
    expect(closestNames("rose wali photo", P)).toEqual(["Rose soap"]);
    expect(closestNames("zzz", P)).toEqual([]);
    expect(norm("  Clay–Mug!! ")).toBe("clay mug");
  });
});

describe("4. IN THE SHARED CORE — both channels at once", () => {
  const db = (products = P) => ({
    from: (table: string) => {
      const api: any = {
        select: () => api, eq: () => api, ilike: () => api, order: () => api,
        limit: async () => ({ data: [], error: null }),
        maybeSingle: async () => ({ data: null, error: null }),
        insert: async () => ({ error: null }),
        then: (res: any) => res({ data: table === "products" ? products : [], error: null }),
      };
      return api;
    },
  });
  const deps = (readIntent: any) => ({
    supabase: db(),
    dealershipId: "d1",
    channel: "whatsapp" as const,
    download: async () => ({ bytes: Buffer.from("x"), mimeType: "image/jpeg" }),
    isFirstPhoto: async () => false,
    store: async () => "https://cdn.example/new.jpg",
    read: async () => null,
    readIntent,
  });

  it("'Lavender candle ki nayi photo' MAKES THE CARD for that product — recorded as found by name", async () => {
    const reply = await handleProductPhoto(deps(never), "Lavender candle ki nayi photo");
    expect(created).toEqual([expect.objectContaining({ actionKey: "update_product_image", targetRef: "p1", resolutionDetail: expect.objectContaining({ matchType: "exact" }) })]);
    expect(reply).toMatch(/^Waiting for your OK:\n• C0DE: "Lavender candle" — Main photo/);
  });

  it("A MATCH FOUND BY READING IS RECORDED AS fuzzy — so the record says it was inferred", async () => {
    await handleProductPhoto(deps(says({ intent: "replace", product: "lavender" })), "lavender wali update karo");
    expect(created[0].resolutionDetail.matchType).toBe("fuzzy");
  });

  it("NOT CLEAR: NOTHING CHANGES, and the reply offers the products it could be as lines to send", async () => {
    // "candle" is in two products' names (and no product is called just
    // "Candle" here): asked, not guessed.
    const twoCandles = [{ id: "a", name: "Lavender candle" }, { id: "b", name: "Candle stand" }];
    const reply = await handleProductPhoto({ ...deps(says({ intent: "unclear", product: null })), supabase: db(twoCandles) }, "candle wali photo");
    expect(created).toEqual([]);
    expect(reply).toBe(photoGuide("which_product", "hinglish", null, null, ["Lavender candle", "Candle stand"]));
    expect(reply).toMatch(/\nphoto: Lavender candle\nphoto: Candle stand\n/);
  });

  it("'INSTAGRAM ONLY' IS NOT READ AS PART OF A NAME", async () => {
    await handleProductPhoto(deps(never), "Clay mug nayi photo instagram only");
    expect(created[0]?.targetRef).toBe("p2");
  });

  it("A SHOP WITH NO PRODUCTS YET NEVER CALLS THE MODEL", async () => {
    const d = { ...deps(never), supabase: db([]) };
    await handleProductPhoto(d, "nayi photo");
    expect(reads).toEqual([]);
  });
});

// THE FOUNDER'S TEST, 28 Nov 2026: a photo with no caption, then "Yeh
// mamra badam ki photo h" for the product "Mamra Badam from Kashmir". The
// model — never shown the shop's products — said "add", and the reply was
// "I couldn't find a price". Part of a name now finds the product.
describe("5. PART OF A PRODUCT'S NAME", () => {
  const SHOP = [{ id: "m1", name: "Mamra Badam from Kashmir" }, { id: "m2", name: "Kashmiri Walnut" }, { id: "m3", name: "Badam Oil" }];

  it("'Yeh mamra badam ki photo h' IS THE MAMRA BADAM — by code, no model call", async () => {
    expect(await decidePhotoIntent("Yeh mamra badam ki photo h", SHOP, never)).toEqual({ kind: "replace", product: { id: "m1", name: "Mamra Badam from Kashmir" }, how: "read" });
    expect(reads).toEqual([]);
  });

  it("WORDS IN TWO PRODUCTS' NAMES: ASKED, offering both", async () => {
    expect(await decidePhotoIntent("badam ki photo", SHOP, never)).toEqual({ kind: "which", suggestions: ["Mamra Badam from Kashmir", "Badam Oil"] });
  });

  it("A WORD IN NO PRODUCT'S NAME: THE READING DECIDES — 'Rose candle' is not the shop's 'Candle'", async () => {
    await decidePhotoIntent("Rose candle", P, says({ intent: "add", product: null }));
    expect(reads).toEqual(["Rose candle"]);
  });

  it("THE MODEL IS SHOWN THE SHOP'S PRODUCT NAMES — never asked blind", async () => {
    const seen: string[][] = [];
    await decidePhotoIntent("woh wali", SHOP, async (_c, names) => (seen.push(names), null));
    expect(seen).toEqual([["Mamra Badam from Kashmir", "Kashmiri Walnut", "Badam Oil"]]);
  });

  it("ONLY ITS OWN WORDS COUNT — filler and the short forms people type are set aside", () => {
    expect(ownWords("Yeh mamra badam ki photo h")).toEqual(["mamra", "badam"]);
  });

  it("THE PROMPT CARRIES THE NAMES — read with comments stripped", async () => {
    const { code } = await import("./helpers/source");
    const src = code("src/lib/catalog/photoIntent.ts");
    expect(src).toMatch(/The products they already sell: \$\{JSON\.stringify\(productNames\.slice\(0, 60\)/);
    expect(code("src/lib/catalog/productPhotoTurn.ts")).toMatch(/\(c: string, names: string\[\]\) => readPhotoIntent\(c, names,/);
  });
});

describe("6. THE FOUNDER'S EXACT SEQUENCE, END TO END", () => {
  it("a waiting photo + 'Yeh mamra badam ki photo h' → the card for Mamra Badam from Kashmir, with the kept photo", async () => {
    const { answerWaitingPhoto } = await import("@/lib/catalog/productPhotoTurn");
    const SHOP = [{ id: "m1", name: "Mamra Badam from Kashmir" }, { id: "m3", name: "Badam Oil" }];
    const supabase = {
      from: (table: string) => {
        const api: any = {
          select: () => api, eq: () => api, is: () => api, gt: () => api, order: () => api, ilike: () => api,
          limit: async () => ({ data: table === "pending_product_photos" ? [{ id: "w1", image_url: "https://cdn.example/kept.jpg" }] : [], error: null }),
          maybeSingle: async () => ({ data: null, error: null }),
          update: () => api,
          then: (res: any) => res({ data: table === "products" ? SHOP : [], error: null }),
        };
        return api;
      },
    };
    const reply = await answerWaitingPhoto(
      { supabase, dealershipId: "d1", channel: "whatsapp", channelRef: "91", isFirstPhoto: async () => false, read: async () => null, readIntent: never },
      "Yeh mamra badam ki photo h"
    );
    expect(created).toEqual([expect.objectContaining({ targetRef: "m1", requestedChanges: { image: "https://cdn.example/kept.jpg" } })]);
    expect(reply).toMatch(/"Mamra Badam from Kashmir" — Main photo/);
    expect(reads).toEqual([]);
  });
});
