// WHERE EACH PRODUCT IS SOLD — migration 249, the founder's ask of
// 28 November 2026: Instagram only, Website only, or Both (default).
// An Instagram-only product is not on the website; a Website-only product
// is not offered in Instagram DM selling.

import { describe, it, expect } from "vitest";
import { code } from "./helpers/source";
import { soldOn, readSalesChannel, isSalesChannel, SALES_CHANNELS } from "@/lib/catalog/salesChannel";
import { resolveOrderPricing, resolveBusinessOrderPricing } from "@/lib/orderPricing";
import { loadStorefrontItems } from "@/lib/catalog/storefrontCatalog";
import { toCatalogProduct } from "@/lib/claims/businessFacts";

const row = (id: string, sales_channel: string | null) => ({ id, name: `Item ${id}`, price: 100, is_active: true, inventory_count: null, kind: "product", sales_channel, images: [], description: null, compare_at_price: null });

function db(products: any[]) {
  return {
    from: (table: string) => {
      const api: any = {
        select: () => api, eq: () => api, in: () => api, order: () => api, limit: () => api,
        maybeSingle: async () => ({ data: table === "websites" ? { id: "w1", dealership_id: "d1", published: true, shipping_mode: "free" } : { booking_slug: null }, error: null }),
        then: (res: any) => res({ data: table === "products" ? products : [], error: null }),
      };
      return api;
    },
  };
}

describe("1. THE RULE", () => {
  it("BOTH IS SOLD EVERYWHERE; EACH 'ONLY' ON ITS OWN CHANNEL", () => {
    expect(soldOn("both", "website")).toBe(true);
    expect(soldOn("both", "instagram")).toBe(true);
    expect(soldOn("website", "website")).toBe(true);
    expect(soldOn("website", "instagram")).toBe(false);
    expect(soldOn("instagram", "instagram")).toBe(true);
    expect(soldOn("instagram", "website")).toBe(false);
  });

  it("A MISSING OR UNKNOWN VALUE READS AS 'both' — nothing disappears because a value couldn't be read", () => {
    expect(readSalesChannel(null)).toBe("both");
    expect(readSalesChannel(undefined)).toBe("both");
    expect(readSalesChannel("tiktok")).toBe("both");
    expect(soldOn(undefined, "instagram")).toBe(true);
  });

  it("BUT A REQUEST MAY SET ONLY THE THREE — a typo is refused, not saved as 'both'", () => {
    expect(isSalesChannel("both") && isSalesChannel("website") && isSalesChannel("instagram")).toBe(true);
    expect(isSalesChannel("Instagram")).toBe(false);
    expect(isSalesChannel("")).toBe(false);
    expect(SALES_CHANNELS.map((c) => c.value)).toEqual(["both", "website", "instagram"]);
  });

  it("THE CATALOGUE CARRIES IT", () => {
    expect(toCatalogProduct({ id: "x", name: "x", sales_channel: "website" }).salesChannel).toBe("website");
    expect(toCatalogProduct({ id: "x", name: "x" }).salesChannel).toBe("both");
  });
});

describe("2. THE WEBSITE", () => {
  it("AN INSTAGRAM-ONLY PRODUCT IS NOT IN THE STORE", async () => {
    const items = await loadStorefrontItems(db([row("a", "both"), row("b", "instagram"), row("c", "website"), row("d", null)]), "d1");
    expect(items.map((i) => i.id)).toEqual(["a", "c", "d"]);
  });

  it("AND CANNOT BE BOUGHT FROM THE CART", async () => {
    const r = await resolveOrderPricing(db([row("b", "instagram")]), "shop", [{ productId: "b", quantity: 1 }]);
    expect(r).toMatchObject({ ok: false, status: 400 });
  });

  it("while a Website-only product can", async () => {
    const r = await resolveOrderPricing(db([row("c", "website")]), "shop", [{ productId: "c", quantity: 1 }]);
    expect(r.ok).toBe(true);
  });

  it("ITS PAGE IS NOT FOUND — read with comments stripped", () => {
    expect(code("src/app/site/[slug]/products/[productId]/page.tsx")).toMatch(/if \(!product \|\| !product\.is_active \|\| !soldOn\(product\.sales_channel, "website"\)\) notFound\(\);/);
  });
});

describe("3. INSTAGRAM DM SELLING", () => {
  it("A WEBSITE-ONLY PRODUCT CANNOT BE ORDERED THROUGH A DM — and the reason names it", async () => {
    const r = await resolveBusinessOrderPricing(db([row("c", "website")]), "d1", [{ productId: "c", quantity: 1 }], null, 0);
    expect(r).toMatchObject({ ok: false, status: 400, error: '"Item c" is sold on the website only, not through Instagram' });
  });

  it("while an Instagram-only one can", async () => {
    const r = await resolveBusinessOrderPricing(db([row("b", "instagram")]), "d1", [{ productId: "b", quantity: 1 }], null, 0);
    expect(r.ok).toBe(true);
  });

  it("THE INSTAGRAM REPLY'S CATALOGUE LEAVES IT OUT — and Facebook's is unchanged — read with comments stripped", () => {
    const h = code("src/lib/webhooks/autoReplyHandler.ts");
    expect(h).toMatch(/const everyItem = await fetchCatalog\(supabase, dealership\.id\);/);
    expect(h).toMatch(/const catalogItems = everyItem\.filter\(\(p\) => channel !== "instagram" \|\| soldOn\(p\.salesChannel, "instagram"\)\);/);
    expect(h).toMatch(/const productCatalog = autoReplyCatalog\(catalogItems, bookingPage\);/);
  });
});

describe("4. THE SWITCH", () => {
  const route = code("src/app/api/products/[id]/route.ts");
  const manager = code("src/components/website-builder/ProductManager.tsx");

  it("THE ROUTE SAVES ONLY ONE OF THE THREE", () => {
    expect(route).toMatch(/if \(body\.salesChannel !== undefined\) \{\s*if \(!isSalesChannel\(body\.salesChannel\)\) return NextResponse\.json\(\{ error: [^}]*\}, \{ status: 400 \}\);\s*update\.sales_channel = body\.salesChannel;/);
  });

  it("THE LIST — shown in both Website Builder and Instagram Store — offers it on every row", () => {
    expect(manager).toMatch(/onChange=\{\(e\) => changeSalesChannel\(p, e\.target\.value as SalesChannel\)\}/);
    expect(code("src/components/instagram-store/InstagramStoreView.tsx")).toMatch(/import ProductManager from "@\/components\/website-builder\/ProductManager";/);
  });

  it("A FAILED SAVE PUTS IT BACK AND SAYS SO — never shown as saved", () => {
    const fn = manager.slice(manager.indexOf("async function changeSalesChannel("), manager.indexOf("async function toggleReviews("));
    expect(fn).toMatch(/if \(!res\?\.ok\) \{[\s\S]*sales_channel: before[\s\S]*setError\(/);
  });
});

describe("5. WHAT LINKS TO THE WEBSITE PAGE — an Instagram-only product has none", () => {
  it("SHOPPING FEEDS LEAVE IT OUT — read with comments stripped", () => {
    expect(code("src/app/api/feeds/[platform]/[slug]/route.ts")).toMatch(/const rows = \(products \?\? \[\]\)\.filter\(\(p: any\) => soldOn\(p\.sales_channel, "website"\)\)/);
  });

  it("AN AD GETS NO PAGE TO SEND PEOPLE TO, as for a business with no store", () => {
    expect(code("src/lib/ads/productSource.ts")).toMatch(/productUrl: site\?\.slug && soldOn\(p\.sales_channel, "website"\) \? hawlaiProductUrl\(site\.slug, p\.id\) : null,/);
  });
});

// THE 28 NOV 2026 BUG: "Candle Making Workshop" set to Website only was
// still offered in an Instagram DM with its price and Calendly link. The
// catalogue was filtered; the verified-facts block the reply is written
// from — and checked against — was not.
describe("6. THE FACTS AN INSTAGRAM REPLY IS WRITTEN FROM", () => {
  const facts: any = {
    products: [
      { name: "Lavender candle", price: 499, salesChannel: "instagram" },
      { name: "Candle Making Workshop", price: 800, kind: "service", bookingUrl: "https://cal.example.com/workshop", salesChannel: "website" },
      { name: "Gift box", price: 999 },
    ],
    links: { store: "https://shop.example/site/s", products: [{ name: "Gift box", url: "https://shop.example/site/s/products/g" }, { name: "Candle Making Workshop", url: "https://shop.example/site/s/products/w" }], booking: null },
  };

  it("THE WEBSITE-ONLY SERVICE, ITS PRICE AND ITS LINKS ARE NOT IN THEM", async () => {
    const { factsSoldOn } = await import("@/lib/claims/businessFacts");
    const ig = factsSoldOn(facts, "instagram");
    expect(ig.products.map((p: any) => p.name)).toEqual(["Lavender candle", "Gift box"]);
    expect(ig.links.products.map((l: any) => l.name)).toEqual(["Gift box"]);
    expect(ig.links.store).toBe("https://shop.example/site/s");
    // Nothing else is touched.
    expect(facts.products).toHaveLength(3);
  });

  it("SO THE GUARD REFUSES ITS BOOKING LINK in an Instagram reply — the second net", async () => {
    const { factsSoldOn } = await import("@/lib/claims/businessFacts");
    const { findUnsupportedLinks } = await import("@/lib/claims/claimCheck");
    const full: any = {
      ...facts,
      businessName: "x", offers: [], ownerFacts: [], site: null, home: null, shipping: null, pillars: [], unreadable: [],
      allTime: { paidOrders: 0, leads: 0 },
      brand: { tone: null, voice: null, persona: null, language: null, pillars: [], description: null, colors: [], logoUrl: null },
    };
    const reply = "Our workshop is here: https://cal.example.com/workshop";
    expect(findUnsupportedLinks(reply, full)).toEqual([]);
    expect(findUnsupportedLinks(reply, factsSoldOn(full, "instagram")).join(" ")).toMatch(/cal\.example\.com/);
  });

  it("THE HANDLER PASSES THAT VIEW, AND NAMES WHAT ISN'T SOLD HERE — read with comments stripped", () => {
    const h = code("src/lib/webhooks/autoReplyHandler.ts");
    expect(h).toMatch(/const replyFacts = channel === "instagram" && businessCtx\.facts \? factsSoldOn\(businessCtx\.facts, "instagram"\) : businessCtx\.facts;/);
    expect(h).toMatch(/const notSoldHere = channel === "instagram" \? everyItem\.filter\(\(p\) => !soldOn\(p\.salesChannel, "instagram"\)\) : \[\];/);
    expect(h).toMatch(/const websiteOnly = websiteOnlyFact\(notSoldHere, businessCtx\.facts\?\.links\?\.store \?\? null\);\s*const replyKnowledge = websiteOnly \? \[\.\.\.\(businessCtx\.knowledgeFacts \?\? \[\]\), websiteOnly\] : businessCtx\.knowledgeFacts;/);
    // Both replies — DM and comment — get the channel's facts, never the whole set.
    expect(h.match(/generateAutoReply\(/g)?.length).toBe(2);
    expect(h.match(/productCatalog, replyKnowledge, [^)]*\{ supabase, dealershipId: dealership\.id \}, replyFacts/g)?.length).toBe(2);
    expect(h).not.toMatch(/generateAutoReply\([^;]*businessCtx\.facts/);
  });
});

describe("7. WHAT A CUSTOMER ASKING ABOUT A WEBSITE-ONLY ITEM IS TOLD", () => {
  it("ITS NAME AND THE STORE — never its price or booking link", async () => {
    const { websiteOnlyFact } = await import("@/lib/webhooks/autoReplyHandler");
    const fact = websiteOnlyFact([{ name: "Candle Making Workshop" }], "https://shop.example/site/s")!;
    expect(fact.content).toBe(
      "Candle Making Workshop. If a customer asks about one, say it is available on our website (https://shop.example/site/s) and can't be ordered or booked here. Don't give its price or a booking link in this chat."
    );
    expect(fact.content).not.toMatch(/₹|calendly|800/i);
  });

  it("NOTHING WHEN EVERYTHING IS SOLD HERE; no store address when there is no website", async () => {
    const { websiteOnlyFact } = await import("@/lib/webhooks/autoReplyHandler");
    expect(websiteOnlyFact([], "https://shop.example")).toBeNull();
    expect(websiteOnlyFact([{ name: "Gift box" }], null)!.content).toMatch(/^Gift box\. If a customer asks about one, say it is available on our website and can't/);
  });
});
