// O1 of docs/PLAN-PHOTO-PRODUCTS.md, 28 November 2026 — the founder's own
// first try at adding a product from a photo got the format wrong. A photo
// that can't be used is now answered with what to send: copy-ready
// examples, in the owner's language, using their own product's name.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { code } from "./helpers/source";
import { photoGuide, firstPhotoTip, addProductFromPhoto } from "@/lib/whatsapp/photoProduct";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("1. THE GUIDE", () => {
  it("THE REASON, THEN HOW TO ADD, HOW TO CHANGE A PHOTO, AND WHERE IT IS SOLD — with the owner's own product as the example", () => {
    expect(photoGuide("no_caption", "english", "Clay mug")).toBe(
      [
        "Got the photo, but there's no caption, so nothing was added.",
        "",
        "To add a new product, send the photo with its name, price and stock:",
        "Product name ₹499 10 pcs",
        "",
        "To change a product's photo, send the new photo with:",
        "photo: Clay mug",
        "",
        'To sell it in one place only, add "instagram only" or "website only".',
      ].join("\n")
    );
  });

  it("IN HINGLISH AND HINDI TOO — the owner's language, not English for everyone", () => {
    expect(photoGuide("no_price", "hinglish", "Clay mug")).toMatch(/^Caption mein price nahi mila[\s\S]*Naya product add karne ke liye[\s\S]*photo: Clay mug/);
    expect(photoGuide("no_price", "hindi", "Clay mug")).toMatch(/^कैप्शन में दाम नहीं मिला[\s\S]*नया प्रोडक्ट जोड़ने[\s\S]*photo: Clay mug/);
  });

  it("NO PRODUCTS YET: A PLACEHOLDER, never an invented product", () => {
    expect(photoGuide("no_caption", "english", null)).toMatch(/\nphoto: product name\n/);
    expect(photoGuide("no_caption", "hinglish", null)).toMatch(/\nphoto: product ka naam\n/);
  });

  it("ALREADY IN THE PRODUCTS: HOW TO CHANGE *ITS* PHOTO — that is almost certainly what was meant", () => {
    expect(photoGuide("already_exists", "english", "Other thing", "Clay mug")).toBe(
      '"Clay mug" is already in your products, so nothing was added.\n\nTo change a product\'s photo, send the new photo with:\nphoto: Clay mug'
    );
  });

  it("EVERY REASON HAS ITS OWN FIRST LINE, IN EVERY LANGUAGE", () => {
    for (const lang of ["english", "hinglish", "hindi"] as const) {
      const leads = (["no_caption", "no_name", "no_price", "already_exists", "both_channels"] as const).map((r) => photoGuide(r, lang, "x", "y").split("\n")[0]);
      expect(new Set(leads).size, lang).toBe(5);
    }
  });

  it("MULTI-TENANT: the add example names no kind of product", () => {
    for (const lang of ["english", "hinglish", "hindi"] as const) {
      const add = photoGuide("no_caption", lang, null).split("\n")[3];
      expect(add, lang).toMatch(/^(Product name|Product ka naam|प्रोडक्ट का नाम) ₹499 10 pcs$/);
    }
  });
});

describe("2. THE ADD STEP USES IT", () => {
  let inserted: any[];
  const deps = (reading: any, over: Record<string, any> = {}) => ({
    supabase: {
      from: () => {
        const api: any = {
          select: () => api, eq: () => api, ilike: () => api,
          limit: async () => ({ data: over.existing ?? [], error: null }),
          insert: async (row: any) => (inserted.push(row), { error: null }),
        };
        return api;
      },
    },
    dealershipId: "d1",
    download: async () => ({ bytes: Buffer.from("x"), mimeType: "image/jpeg" }),
    store: async () => "https://cdn.example/p.jpg",
    read: async () => reading,
    language: "english" as const,
    exampleProduct: "Clay mug",
    ...over,
  });
  const photo = (caption: string) => ({ phone: "91", mediaId: "m1", caption });

  beforeEach(() => {
    inserted = [];
  });

  it("NO CAPTION, NO PRICE, NO NAME: each its own guide, nothing added", async () => {
    expect(await addProductFromPhoto(deps(null), photo(""))).toBe(photoGuide("no_caption", "english", "Clay mug"));
    expect(await addProductFromPhoto(deps({ name: "Tote bag", price: 499 }), photo("Tote bag"))).toBe(photoGuide("no_price", "english", "Clay mug"));
    expect(await addProductFromPhoto(deps({ name: "Mystery", price: 499 }), photo("₹499"))).toBe(photoGuide("no_name", "english", "Clay mug"));
    expect(inserted).toEqual([]);
  });

  it("THE FIRST PRODUCT FROM A PHOTO GETS A ONE-LINE TIP, using the product just added", async () => {
    const reply = await addProductFromPhoto(deps({ name: "Tote bag", price: 499 }, { isFirstPhoto: async () => true }), photo("Tote bag ₹499"));
    expect(reply).toBe(
      'Added to your products: "Tote bag" · ₹499 · stock not tracked · Sold on: Website and Instagram. Change anything on the Products tab.\n\n' +
        "Tip: to change a product's photo later, send the new photo with: photo: Tote bag"
    );
  });

  it("AFTER THAT, NO TIP — and a failing check means no tip, never an error", async () => {
    expect(await addProductFromPhoto(deps({ name: "Tote bag", price: 499 }, { isFirstPhoto: async () => false }), photo("Tote bag ₹499"))).not.toMatch(/Tip:/);
    inserted = [];
    const reply = await addProductFromPhoto(deps({ name: "Tote bag", price: 499 }, { isFirstPhoto: async () => { throw new Error("down"); } }), photo("Tote bag ₹499"));
    expect(reply).toMatch(/^Added to your products/);
    expect(reply).not.toMatch(/Tip:/);
  });

  it("THE TIP IS IN THE OWNER'S LANGUAGE", () => {
    expect(firstPhotoTip("hinglish", "Tote bag")).toBe("Tip: baad mein kisi product ki photo badalni ho to nayi photo ke saath likhiye: photo: Tote bag");
  });
});

describe("3. THE WEBHOOK GIVES IT WHAT IT NEEDS — read with comments stripped", () => {
  const src = code("src/app/api/webhooks/whatsapp/route.ts");

  // D1 (28 Nov 2026): language and example product are read once, in the
  // shared core, for both channels; "first photo" stays per channel.
  it("THE OWNER'S LANGUAGE, ONE OF THEIR PRODUCTS, AND WHETHER A PHOTO EVER ADDED ONE", () => {
    const core = code("src/lib/catalog/productPhotoTurn.ts");
    expect(core).toMatch(/return \{ language: normaliseLanguage\(brand\?\.data\?\.preferred_language\), exampleProduct: \(product\?\.data as any\)\?\.\[0\]\?\.name \?\? null \};/);
    expect(core).toMatch(/language: ctx\.language,\s*exampleProduct: ctx\.exampleProduct,\s*isFirstPhoto: deps\.isFirstPhoto,/);
    const first = src.slice(src.indexOf("async function firstPhotoOnWhatsApp("), src.indexOf("async function handleOnePhoto("));
    expect(first).toMatch(/return !history\.some\(\(t\) => t\?\.role === "assistant" && String\(t\?\.content \?\? ""\)\.startsWith\("Added to your products:"\)\);/);
    expect(src).toMatch(/isFirstPhoto: \(\) => firstPhotoOnWhatsApp\(supabase, photo\.phone\),/);
  });
});
