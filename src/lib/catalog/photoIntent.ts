// What a product photo's caption means — O2 of docs/PLAN-PHOTO-PRODUCTS.md,
// 28 November 2026.
//
// THE ASK: an owner should not need a fixed format. "Lavender candle ki
// nayi photo", "isko lavender ki photo bana do", "new pic for the mug" —
// all mean "replace that product's photo".
//
// THE RULE: the model may READ; code DECIDES; a guess is only ever a card.
//   1. A caption that names exactly one existing product (its whole name)
//      and has no number left over is a photo change — no model call.
//   2. A caption with a number in it is a new product (W1's rules, which
//      still require the price to be written in the caption).
//   3. Anything else is read by a small model call into intent + the words
//      the owner used for the product. CODE then looks for exactly one
//      product matching those words. One: a card. None or several: the
//      owner is asked, with the closest names.
// A wrong reading costs a "nahi" on a card that names the product and
// shows the photo. It never changes a product on its own.

import { callClaude } from "@/lib/ai/claude";
import { modelForTask } from "@/lib/aiTaskRouter";
import { parseModelJson } from "@/lib/ai/modelJson";

export type NamedProduct = { id: string; name: string };

export type PhotoIntent =
  | { kind: "replace"; product: NamedProduct; how: "named" | "read" }
  | { kind: "add" }
  | { kind: "which"; suggestions: string[] };

/** Lower case, punctuation to spaces, single spaces. */
export function norm(s: string): string {
  return String(s ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Products whose WHOLE name appears in the caption, as whole words. */
export function productsNamedIn(caption: string, products: NamedProduct[]): NamedProduct[] {
  const text = ` ${norm(caption)} `;
  return products.filter((p) => {
    const n = norm(p.name);
    return n.length > 0 && text.includes(` ${n} `);
  });
}

/** The caption's own words — filler and "photo" words aside — that could name a product. */
export function ownWords(caption: string): string[] {
  return norm(caption)
    .split(" ")
    .filter((w) => w && !PHOTO_FILLER.has(w));
}

/** Products the owner's words point at: the exact name, else every name containing those words, or contained in them. */
export function productsMatching(words: string, products: NamedProduct[]): NamedProduct[] {
  const w = norm(words);
  if (!w) return [];
  const exact = products.filter((p) => norm(p.name) === w);
  if (exact.length) return exact;
  return products.filter((p) => {
    const n = norm(p.name);
    return n && (` ${n} `.includes(` ${w} `) || ` ${w} `.includes(` ${n} `));
  });
}

/** Up to three product names sharing the most words with the caption — what to offer when it isn't clear. */
export function closestNames(caption: string, products: NamedProduct[], limit = 3): string[] {
  const words = new Set(norm(caption).split(" ").filter((w) => w.length > 2));
  const scored = products
    .map((p) => ({ name: p.name, score: norm(p.name).split(" ").filter((w) => words.has(w)).length }))
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((p) => p.name);
}

/**
 * Words around a product's name that mean "this is its photo" and nothing
 * more — English and Hinglish. Generic on purpose (Rule 3): no product,
 * category or business is named here.
 */
export const PHOTO_FILLER = new Set([
  "photo", "photos", "pic", "pics", "picture", "image", "img", "new", "nayi", "naya", "naye", "latest", "updated", "update",
  "change", "replace", "badlo", "badal", "badalni", "badalna", "do", "dijiye", "karo", "kar", "kardo", "bana", "banao", "set",
  "for", "of", "the", "this", "is", "a", "an", "to", "ki", "ka", "ke", "ko", "ye", "yeh", "isko", "iski", "hai", "wali", "wala",
  "main", "cover", "please", "pls", "plz",
  // The short forms people type: "ki photo h" (the founder, 28 Nov 2026).
  "h", "he", "hain", "hy", "hu", "isme", "iska", "yahi", "wo", "woh", "uski", "uska",
]);

export type ReadIntent = (caption: string, productNames: string[]) => Promise<{ intent: "add" | "replace" | "unclear"; product: string | null } | null>;

/** The decision. `read` is the model call, made only when code can't tell. */
export async function decidePhotoIntent(caption: string, products: NamedProduct[], read: ReadIntent): Promise<PhotoIntent> {
  const text = String(caption ?? "").trim();
  if (!text) return { kind: "add" }; // W1 answers an empty caption with its guide

  // 1. It names a product, and everything else in it is filler — "nayi
  // photo", "new pic for", "ki". Any other word ("Rose candle" when the
  // shop sells "Candle") might be a NEW product's name, so code does not
  // decide; the reading below does, and a card still confirms.
  const named = productsNamedIn(text, products);
  const longest = named.sort((a, b) => norm(b.name).length - norm(a.name).length);
  if (longest.length) {
    const rest = ` ${norm(text)} `.replace(` ${norm(longest[0].name)} `, " ");
    const onlyFiller = rest.split(" ").filter(Boolean).every((w) => PHOTO_FILLER.has(w));
    // (Two different products named means the other's words are left
    // over — not filler — so that caption goes to the reading below.)
    if (onlyFiller) return { kind: "replace", product: longest[0], how: "named" };
  }

  // 2. A number: a new product, by W1's rules.
  if (/\d/.test(text)) return { kind: "add" };

  // 2b. PART OF A NAME — the founder's test, 28 Nov 2026: "Yeh mamra badam
  // ki photo h" for the product "Mamra Badam from Kashmir". Step 1 wants
  // the WHOLE name, so it missed; the model, which was never shown the
  // shop's products, guessed "a new product". Every word the owner wrote
  // (filler aside) found inside ONE product's name is that product — as a
  // card, which they confirm. Two products: asked. None: read below.
  const own = ownWords(text);
  if (own.length) {
    const containing = products.filter((p) => {
      const words = new Set(norm(p.name).split(" "));
      return own.every((w) => words.has(w));
    });
    if (containing.length === 1) return { kind: "replace", product: containing[0], how: "read" };
    if (containing.length > 1) return { kind: "which", suggestions: containing.slice(0, 3).map((p) => p.name) };
  }

  // 3. Read it — then CODE finds the product. The model is shown the shop's
  // product names, so "is this one they already sell?" is not a blind guess.
  const reading = await read(text, products.map((p) => p.name));
  if (!reading) return { kind: "which", suggestions: closestNames(text, products) };
  if (reading.intent === "add") return { kind: "add" };
  if (reading.intent === "replace" && reading.product) {
    const found = productsMatching(reading.product, products);
    if (found.length === 1) return { kind: "replace", product: found[0], how: "read" };
    if (found.length > 1) return { kind: "which", suggestions: found.slice(0, 3).map((p) => p.name) };
  }
  return { kind: "which", suggestions: closestNames(text, products) };
}

/** The model call: intent and the owner's own words for the product. Never throws; null when it can't be read. */
export async function readPhotoIntent(caption: string, productNames: string[], logContext: { supabase: any; dealershipId: string }): Promise<{ intent: "add" | "replace" | "unclear"; product: string | null } | null> {
  const r = await callClaude(
    {
      model: modelForTask("product_photo_intent"),
      max_tokens: 80,
      messages: [
        {
          role: "user",
          content: `A shop owner sent a photo to their own shop assistant with this caption: ${JSON.stringify(caption.slice(0, 300))}
The products they already sell: ${JSON.stringify(productNames.slice(0, 60).map((n) => n.slice(0, 80)))}
If the caption refers to one of those — even by part of its name — it is "replace".
Is it a NEW product to add ("add"), a new photo for a product they already sell ("replace"), or impossible to tell ("unclear")? If "replace", give the product exactly as the caption names it — copy their words, never invent or correct a name; otherwise null.
Return JSON only: {"intent":"replace","product":"<the product, in the caption's own words>"}`,
        },
      ],
    },
    { operation: "product_photo_intent", logContext }
  );
  if (!r.ok) return null;
  const parsedReply = parseModelJson(r.text);
  if (!parsedReply.ok) {
    console.error(`[photo-intent] ${parsedReply.cause}: ${parsedReply.detail}`);
    return null;
  }
  const v: any = parsedReply.value;
  const intent = v?.intent === "add" || v?.intent === "replace" ? v.intent : "unclear";
  const product = typeof v?.product === "string" && v.product.trim() ? v.product.trim().slice(0, 120) : null;
  return { intent, product };
}
