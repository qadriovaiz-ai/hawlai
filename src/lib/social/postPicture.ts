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
