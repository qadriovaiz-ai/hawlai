// Three fixes from the founder's live tests of 29 November 2026.
//
// 1. CODES ONLY FROM CODE. The chat's reply said 'Approve with "haan
//    5999f96d"' under a card whose code was 380C — the model had shortened
//    the price-change task's id. One approval, two codes.
// 2. ARITHMETIC IS NOT A CLAIM. "₹100 → ₹200 (100% increase)", worked out
//    from the owner's own instruction, was withheld as "a promised result".
// 3. A BARE YES GOES TO THE ONE CARD JUST SHOWN. "Haa" typed under the 380C
//    card got a list of ten. Two or more cards shown is still a question.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { code } from "./helpers/source";
import { withoutApprovalInstructions } from "@/lib/whatsapp/approvalReply";
import { checkReplyClaims, maskPriceArithmetic } from "@/lib/chat/replyClaims";
import { resolvePending, wasJustShown, parseDecision, type Pending } from "@/lib/whatsapp/pendingReply";
import type { BusinessFacts } from "@/lib/claims/businessFacts";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("1. codes only from code", () => {
  // The reply as it reached the founder, 29 Nov 2026, 21:39.
  const LIVE = [
    "Your store's currency is Indian Rupees (₹). Here's the change:",
    "",
    "*Mamra Badam from Kashmir* — ₹100.00 → ₹200.",
    "",
    'Approve with *"haan 5999f96d"* or reject with *"nahi 5999f96d"*.',
  ].join("\n");

  it("THE MODEL'S OWN APPROVE LINE GOES; what will change stays", () => {
    const out = withoutApprovalInstructions(LIVE);
    expect(out).not.toMatch(/5999f96d|haan|nahi|Approve with/i);
    expect(out).toContain("*Mamra Badam from Kashmir* — ₹100.00 → ₹200.");
    expect(out).toContain("Your store's currency is Indian Rupees (₹).");
  });

  it("catches every way it has been, or could be, written", () => {
    for (const line of [
      'Approve with *"haan c783e5ad"* or reject with *"nahi c783e5ad"*. Nothing changes until you do.',
      "Reply haan 380C to approve.",
      "Code: C783",
      "approve 2210 kar dijiye",
      'Approve karne ke liye "haan" bhejiye.',
      "Reject it by replying nahi.",
    ]) {
      expect(withoutApprovalInstructions(`Price change ready.\n${line}`), line).toBe("Price change ready.");
    }
  });

  it("ORDINARY SENTENCES SURVIVE — including ones with hex-looking words", () => {
    for (const line of [
      "There's no added cost.",
      "Ok, the price is ₹599 now on your site.",
      "Haan, Lavender candle is your best seller this week.",
      "Order #6B1F0C was paid.",
    ]) {
      expect(withoutApprovalInstructions(line), line).toBe(line);
    }
  });

  it("a reply that was ONLY instructions becomes empty, and the route then sends the card alone", () => {
    expect(withoutApprovalInstructions('Approve with "haan 5999f96d".')).toBe("");
    expect(code("src/app/api/webhooks/whatsapp/route.ts")).toMatch(/if \(result\.reply\.trim\(\)\) await sendWhatsAppText\(phone, result\.reply\);/);
  });

  it("THE ROUTE CLEANS THE REPLY BEFORE IT IS SENT OR REMEMBERED, whenever the turn made a card", () => {
    const s = code("src/app/api/webhooks/whatsapp/route.ts");
    const turn = s.indexOf('const result = await runMasterBrainChat(supabase, dealership.id, history, text, null, "whatsapp");');
    const clean = s.indexOf("result.reply = withoutApprovalInstructions(result.reply);");
    expect(turn).toBeGreaterThan(-1);
    expect(clean).toBeGreaterThan(turn);
    expect(s.slice(turn, clean)).toMatch(/if \(cardsForWhatsApp\(result\.artifacts as any\[\]\) \|\| postPreviews\(result\.artifacts as any\[\]\)\.length\) \{\s*$/);
    for (const later of ["const previews = postPreviews(", "const assistantSaid = ", "replyBesidePosts(result.reply"]) {
      expect(s.indexOf(later, turn), later).toBeGreaterThan(clean);
    }
  });

  it("and the chat is told, on both web and WhatsApp, never to write a code", () => {
    expect(code("src/lib/agents/masterBrainV2.ts")).toContain("**Never write an approval code, and never tell them what to type or tap to approve.**");
  });
});

describe("2. arithmetic on the owner's own prices is not a claim", () => {
  const facts = (): BusinessFacts =>
    ({
      businessName: "Test Business",
      category: "home goods",
      categoryKnown: true,
      city: "Lucknow",
      ownerFacts: [],
      products: [{ name: "Test item", description: "", price: 100 }],
      offers: [],
      pillars: [],
      site: null,
      home: null,
      links: { store: null, booking: null, products: [] },
      brand: {} as any,
      last30: {} as any,
      allTime: {} as any,
      businessModels: { models: [], inferred: false },
      shipping: null,
    }) as unknown as BusinessFacts;

  it("THE LIVE SENTENCE IS KEPT WHOLE: ₹100 → ₹200 (100% increase)", () => {
    const line = "*Test item* — ₹100.00 → ₹200 (100% increase).";
    const r = checkReplyClaims(line, facts());
    expect(r.removed).toEqual([]);
    expect(r.reply).toContain("(100% increase)");
  });

  it("and so is ₹499 → ₹599, 20% (to within a point)", () => {
    expect(maskPriceArithmetic("₹499 se ₹599 — 20% increase.").masked).not.toContain("20% increase");
  });

  it("A RESULT IS STILL A CLAIM — '30% more sales' beside two prices 30% apart", () => {
    const r = checkReplyClaims("₹100 → ₹130. Isse 30% more sales aayenge.", facts());
    expect(r.removed.join(" ")).toMatch(/30% more/);
  });

  it("A PERCENTAGE THAT ISN'T THE CHANGE is still a claim", () => {
    const r = checkReplyClaims("₹499 → ₹599 means a 50% increase.", facts());
    expect(r.removed.join(" ")).toMatch(/50% increase/);
  });

  it("and with no prices at all, nothing is masked", () => {
    expect(maskPriceArithmetic("Ye 20% increase hai.").masked).toBe("Ye 20% increase hai.");
  });
});

describe("3. a bare yes goes to the ONE card just shown", () => {
  const row = (id: string): Pending => ({ id, kind: "approval", describe: id });
  const QUEUE = [row("123e0000-0000-4000-8000-000000000000"), row("2210aaaa-0000-4000-8000-000000000000"), row("380c030e-0000-4000-8000-000000000000")];
  const ONE_CARD = 'Waiting for your OK:\n• 380C: "Mamra Badam from Kashmir" — Price: ₹100.00 → ₹200.00\n\nReply "haan 380C" to approve.';
  const TWO_CARDS = 'Waiting for your OK:\n• 380C: price\n• 2210: graphic\n\nReply "haan 380C" to approve.';
  const yes = parseDecision("Haa")!;

  it("ONE CARD SHOWN: a bare yes is that card, whatever else is waiting", () => {
    const found = resolvePending(QUEUE, yes, ONE_CARD);
    expect(found).toEqual({ ok: true, row: QUEUE[2] });
    if (found.ok) expect(wasJustShown(found.row, yes, ONE_CARD)).toBe(true);
  });

  it("TWO OR MORE SHOWN: still a question, never a guess", () => {
    expect(resolvePending(QUEUE, yes, TWO_CARDS)).toEqual({ ok: false, reason: "ambiguous" });
  });

  it("the card shown was decided since: the old rules, and the route's 'just shown' check, refuse", () => {
    const others = QUEUE.slice(0, 2);
    expect(resolvePending(others, yes, ONE_CARD)).toEqual({ ok: false, reason: "ambiguous" });
    const one = [QUEUE[0]];
    const found = resolvePending(one, yes, ONE_CARD);
    // The one-pending rule finds it — and wasJustShown stops it, as before.
    if (found.ok) expect(wasJustShown(found.row, yes, ONE_CARD)).toBe(false);
  });

  it("nothing shown: unchanged — ambiguous with several waiting", () => {
    expect(resolvePending(QUEUE, yes, null)).toEqual({ ok: false, reason: "ambiguous" });
    expect(resolvePending(QUEUE, yes)).toEqual({ ok: false, reason: "ambiguous" });
  });

  it("a code still means exactly that code", () => {
    expect(resolvePending(QUEUE, parseDecision("haan 2210")!, ONE_CARD)).toEqual({ ok: true, row: QUEUE[1] });
  });

  it("the route hands the resolver what we last said", () => {
    expect(code("src/app/api/webhooks/whatsapp/route.ts")).toMatch(/const found = resolvePending\(pending, reply, lastSaid\);/);
  });
});
