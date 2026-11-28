// Where a post goes, and the picture it carries — S1 and decision B of
// docs/PLAN-WHATSAPP-SOCIAL-POSTS.md, 29 November 2026.
//
// DECISION B (the founder): the platform the owner names, and no other;
// when they name none, they are ASKED — the model does not pick one. Read
// from the owner's OWN words, by code: the tool used to see only the
// model's summary of the request, which is how "post banao" became an
// Instagram post nobody asked for.
//
// DECISION A: a post about one of the shop's products carries THAT
// product's own photo — real, free, already the owner's. An AI picture
// only when the owner asks for one.

import { norm, PHOTO_FILLER } from "@/lib/catalog/photoIntent";

export type Platform = "instagram" | "facebook";

/** The platforms the owner's own words name — none, one or both. */
export function platformsNamed(text: string): Platform[] {
  const t = ` ${norm(text)} `;
  const out: Platform[] = [];
  if (/ (instagram|insta|ig|insta gram) /.test(t)) out.push("instagram");
  if (/ (facebook|fb|face book) /.test(t)) out.push("facebook");
  return out;
}

type Turn = { role: string; content: string };

/** "dono" / "both". */
const BOTH = / (dono|donon|donno|both) /;
/** A fresh request, not an answer: an older request's platform isn't its. */
const NEW_REQUEST = / (post|posts|caption|banao|bana|banado|likho|create|make|write|publish|daalo|daal|schedule) /;

/**
 * The platforms the owner asked for, read across the answers that make up
 * ONE request.
 *
 * THE BUG, 29 Nov 2026: only the latest message was read. "Ha dono k
 * liye", answering "Instagram aur Facebook dono?", named neither word, so
 * the owner was asked again.
 *
 * Only the owner's words count. "dono" means both only when it answers a
 * message of ours that named both. An answer to our question carries on
 * the request it answers. A new request never takes an older one's
 * platform (decision B: not named means asked).
 */
export function platformsForRequest(message: string, history: Turn[]): Platform[] {
  let said = message;
  let before = Array.isArray(history) ? history : [];
  for (let hop = 0; hop < 6; hop += 1) {
    const named = platformsNamed(said);
    if (named.length) return named;
    const ours = before[before.length - 1];
    if (ours?.role !== "assistant") return [];
    const words = ` ${norm(said)} `;
    const asked = String(ours.content ?? "");
    if (BOTH.test(words) && platformsNamed(asked).length === 2) return ["instagram", "facebook"];
    if (NEW_REQUEST.test(words) || !asked.includes("?")) return [];
    const earlier = before[before.length - 2];
    if (earlier?.role !== "user") return [];
    said = String(earlier.content ?? "");
    before = before.slice(0, -2);
  }
  return [];
}

/** Words of a product's name that identify it — not "from", "of", "the". */
function nameWords(name: string): string[] {
  return norm(name)
    .split(" ")
    .filter((w) => w.length > 2 && !PHOTO_FILLER.has(w) && !["from", "and", "with"].includes(w));
}

/**
 * The ONE product a post is about, or null. Its whole name in the words, or
 * — for a longer name — at least two of its identifying words ("mamra
 * badam" for "Mamra Badam from Kashmir"). Two products fitting: null, no
 * guess; the post goes without a product photo.
 */
export function productForPost<T extends { name: string }>(words: string, products: T[]): T | null {
  const t = ` ${norm(words)} `;
  const hits = products.filter((p) => {
    const whole = norm(p.name);
    if (whole && t.includes(` ${whole} `)) return true;
    // A one-word name must appear whole (above); a longer one needs two of
    // its identifying words — one shared word ("candle") is not enough.
    const ws = nameWords(p.name);
    return ws.length >= 2 && ws.filter((w) => t.includes(` ${w} `)).length >= 2;
  });
  // "Lavender candle" is not also the shop's "Candle": a name that sits
  // inside a longer one that also fits is the longer one's word, not a
  // second product.
  const distinct = hits.filter((p) => !hits.some((q) => q !== p && ` ${norm(q.name)} `.includes(` ${norm(p.name)} `) && norm(q.name) !== norm(p.name)));
  return distinct.length === 1 ? distinct[0] : null;
}
