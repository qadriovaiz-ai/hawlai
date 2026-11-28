// A product from a photo on WhatsApp — W1 of
// docs/PLAN-INSTAGRAM-SELLER-MODE.md, 28 November 2026.
//
// The seller sends a product photo to Hawlai's WhatsApp, from their own
// verified number, with a caption like "Red kurta M ₹899 5 pcs". The
// product is added to their catalog with that photo.
//
// THE SELLER'S OWN WORDS, NEVER THE MODEL'S. A small AI call reads the
// caption into name / price / stock — it does not look at the photo and
// writes no description. And code then checks the reading against the
// caption itself:
//   • the price's digits must be written in the caption,
//   • the stock's digits too, when there is a stock,
//   • every word of the name must be in the caption.
// Anything that fails is not invented: no price, no product, and the
// seller is told exactly what to send.
//
// A SEPARATE PARSER FROM readInbound, like the payment button: readInbound
// turns TEXT into Master Chat turns and counts an image as skipped
// (tests/whatsappInbound pins that). A photo is not a sentence for a model.

import { callClaude } from "@/lib/ai/claude";
import { modelForTask } from "@/lib/aiTaskRouter";
import { parseModelJson } from "@/lib/ai/modelJson";
import { normalizePhoneNumber } from "./gupshupClient";
import { SALES_CHANNELS, type SalesChannel } from "@/lib/catalog/salesChannel";

export type PhotoMessage = { phone: string; mediaId: string; caption: string };

/** Image messages in a Meta webhook body. */
export function readPhotoMessages(body: any): PhotoMessage[] {
  const out: PhotoMessage[] = [];
  for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      if (change?.field && change.field !== "messages") continue;
      for (const m of Array.isArray(change?.value?.messages) ? change.value.messages : []) {
        if (m?.type !== "image") continue;
        const from = typeof m?.from === "string" ? m.from.trim() : "";
        const mediaId = typeof m?.image?.id === "string" ? m.image.id.trim() : "";
        if (from && mediaId) out.push({ phone: normalizePhoneNumber(from), mediaId, caption: typeof m?.image?.caption === "string" ? m.image.caption.trim() : "" });
      }
    }
  }
  return out;
}

export type ProductFields = { name: string; price: number; inventory: number | null };

/**
 * Where a new product is sold, from the caption — the founder's ask of
 * 28 Nov 2026: "Instagram only", "website only", or nothing = both.
 *
 * READ BY CODE, NOT THE MODEL, like the price check below: a fixed set of
 * phrases ("instagram only", "only on insta", "sirf website", "website pe
 * hi"). The phrase is REMOVED before the caption is read, so it can never
 * become part of the product's name. Both channels named is a question,
 * not a guess.
 */
const CHANNEL_WORD = { instagram: "(?:instagram|insta|ig)", website: "(?:website|web\\s*site|site|web)" } as const;
function channelPhrase(word: string): RegExp {
  return new RegExp(`(?:\\b${word}\\s+only\\b|\\bonly\\s+(?:on\\s+)?${word}\\b|\\bsirf\\s+${word}(?:\\s+(?:pe|par|par\\s+hi|pe\\s+hi))?\\b|\\b${word}\\s+(?:pe|par)\\s+hi\\b)`, "gi");
}

export function captionSalesChannel(caption: string): { ok: true; channel: SalesChannel; rest: string } | { ok: false } {
  const text = caption ?? "";
  const insta = channelPhrase(CHANNEL_WORD.instagram);
  const web = channelPhrase(CHANNEL_WORD.website);
  const saysInsta = insta.test(text);
  const saysWeb = web.test(text);
  if (saysInsta && saysWeb) return { ok: false };
  const channel: SalesChannel = saysInsta ? "instagram" : saysWeb ? "website" : "both";
  const rest = text.replace(channelPhrase(CHANNEL_WORD.instagram), " ").replace(channelPhrase(CHANNEL_WORD.website), " ").replace(/\s+/g, " ").trim();
  return { ok: true, channel, rest };
}

/** How the reply says where it is sold. */
export function soldOnWords(channel: SalesChannel): string {
  return SALES_CHANNELS.find((c) => c.value === channel)?.label ?? "Website and Instagram";
}

const digitsOf = (n: number) => String(n).replace(/\.0+$/, "");
const plainCaption = (c: string) => c.replace(/,/g, "");

/**
 * The model's reading, accepted only where the caption itself says it.
 * Returns the fields, or what is missing in words the seller can act on.
 */
export function checkAgainstCaption(value: any, caption: string): { ok: true; fields: ProductFields } | { ok: false; missing: string } {
  const text = plainCaption(caption).toLowerCase();
  const name: string = typeof value?.name === "string" ? value.name.replace(/\s+/g, " ").trim().slice(0, 120) : "";
  const words: string[] = name.toLowerCase().split(/[\s–—|/-]+/).filter(Boolean);
  if (!name || !words.every((w) => text.includes(w))) return { ok: false, missing: "the product's name" };

  const price = Number(value?.price);
  if (!Number.isFinite(price) || price <= 0 || !text.includes(digitsOf(price))) return { ok: false, missing: "the price" };

  let inventory: number | null = null;
  if (value?.inventory != null) {
    const n = Number(value.inventory);
    if (Number.isInteger(n) && n >= 0 && n <= 100000 && text.includes(String(n))) inventory = n;
  }
  return { ok: true, fields: { name, price, inventory } };
}

/** Read the caption into fields — never throws; null when it can't be read. */
export async function readCaption(caption: string, logContext: { supabase: any; dealershipId: string }): Promise<any | null> {
  const r = await callClaude(
    {
      model: modelForTask("whatsapp_photo_product"),
      max_tokens: 150,
      messages: [
        {
          role: "user",
          content: `A shop owner sent a product photo with this caption: ${JSON.stringify(caption.slice(0, 500))}
Read ONLY what the caption says. name: the product's name in the caption's own words. price: the price in rupees as a number. inventory: how many are in stock as a whole number, or null if not said. Never invent a value: null for anything the caption doesn't say.
Return JSON only: {"name":"...","price":899,"inventory":5}`,
        },
      ],
    },
    { operation: "whatsapp_photo_product", logContext }
  );
  if (!r.ok) return null;
  const parsedReply = parseModelJson(r.text);
  if (!parsedReply.ok) {
    console.error(`[photo-product] ${parsedReply.cause}: ${parsedReply.detail}`);
    return null;
  }
  return parsedReply.value;
}

/**
 * Where a product photo lives: the same bucket and folder the Products
 * tab's own uploader uses (api/website-builder/upload), so a photo from
 * WhatsApp is indistinguishable from one uploaded there.
 */
export async function storeProductPhoto(service: any, dealershipId: string, bytes: Buffer, mimeType: string): Promise<string> {
  const ext = mimeType.split("/")[1].replace("jpeg", "jpg");
  const filePath = `website-assets/${dealershipId}/product-${Date.now()}.${ext}`;
  const { error } = await service.storage.from("ad-creatives").upload(filePath, bytes, { contentType: mimeType, upsert: true });
  if (error) throw new Error(error.message);
  return service.storage.from("ad-creatives").getPublicUrl(filePath).data.publicUrl;
}

export const ASK_FOR_CAPTION =
  "Got the photo. To add it as a product, send it again with a caption — the name, price and stock, like: Red kurta M ₹899 5 pcs. To change an existing product's photo, caption it: photo: <product name>";

/**
 * E3 (28 Nov 2026): "photo: Clay mug" asks to REPLACE that product's main
 * photo rather than add a product. The product is named exactly — never
 * guessed from the picture or from part of a name.
 */
export function photoReplaceName(caption: string): string | null {
  const m = /^\s*photo\s*[:\-–]\s*(.+?)\s*$/i.exec(caption ?? "");
  const name = m?.[1]?.replace(/\s+/g, " ").trim() ?? "";
  return name ? name.slice(0, 120) : null;
}

export type PhotoChangeRequest = (product: { id: string; name: string }, imageUrl: string) => Promise<
  { ok: true; approvalId: string; summary: string } | { ok: false; reason: string }
>;

/**
 * The E3 step: find the ONE product with exactly that name, store the
 * photo, and ask for approval through the publish pipeline — the same
 * card, code and "haan CODE" as every other product edit. Nothing on the
 * product changes until the owner approves.
 */
export async function replacePhotoFromWhatsApp(
  deps: {
    supabase: any;
    dealershipId: string;
    download: (mediaId: string) => Promise<{ bytes: Buffer; mimeType: string }>;
    store: (bytes: Buffer, mimeType: string) => Promise<string>;
    requestChange: PhotoChangeRequest;
    codeFor: (approvalId: string) => string;
  },
  photo: PhotoMessage,
  name: string
): Promise<string> {
  const { data, error } = await deps.supabase.from("products").select("id, name").eq("dealership_id", deps.dealershipId);
  if (error) return "I couldn't read your products just now, so the photo wasn't changed. Please try again.";
  // EXACT, ignoring only letter case and spacing — "photo: mug" must not
  // replace the photo of "Clay mug".
  const wanted = name.toLowerCase();
  const same = (Array.isArray(data) ? data : []).filter((p: any) => String(p?.name ?? "").replace(/\s+/g, " ").trim().toLowerCase() === wanted);
  if (same.length === 0) return `No product is called "${name}", so the photo wasn't changed. Send it again with the exact name from your Products tab, like: photo: ${name}`;
  if (same.length > 1) return `More than one product is called "${name}", so the photo wasn't changed. Rename one on the Products tab, then send it again.`;
  const product = { id: String(same[0].id), name: String(same[0].name) };

  let imageUrl: string;
  try {
    const file = await deps.download(photo.mediaId);
    imageUrl = await deps.store(file.bytes, file.mimeType);
  } catch (err: any) {
    return `The photo couldn't be saved (${err?.message ?? err}), so nothing was changed. Please send it again.`;
  }

  const asked = await deps.requestChange(product, imageUrl);
  if (!asked.ok) return `The photo change couldn't be set up (${asked.reason}). Nothing was changed.`;
  const code = deps.codeFor(asked.approvalId);
  return `Waiting for your OK:\n• ${code}: ${asked.summary}\n\nReply "haan ${code}" to approve, or "nahi ${code}" to reject. Nothing changes until you do.`;
}

/**
 * The whole W1 step, given ways to download, store and insert — so it can
 * be tested without Meta or storage. Returns the reply to send the seller.
 */
export async function addProductFromPhoto(
  deps: {
    supabase: any;
    dealershipId: string;
    download: (mediaId: string) => Promise<{ bytes: Buffer; mimeType: string }>;
    store: (bytes: Buffer, mimeType: string) => Promise<string>;
    read: (caption: string) => Promise<any | null>;
  },
  photo: PhotoMessage
): Promise<string> {
  if (!photo.caption) return ASK_FOR_CAPTION;

  // Where it is sold — read first, and taken out of what the model reads.
  const where = captionSalesChannel(photo.caption);
  if (!where.ok) return 'Your caption says both Instagram only and website only, so nothing was added. Send it again with one — "instagram only", "website only" — or neither, to sell it on both.';
  const caption = where.rest;

  const reading = await deps.read(caption);
  if (!reading) return "I couldn't read that caption just now — please send the photo again in a minute.";
  const checked = checkAgainstCaption(reading, caption);
  if (!checked.ok) return `I couldn't find ${checked.missing} in your caption, so nothing was added. ${ASK_FOR_CAPTION.replace("Got the photo. ", "")}`;
  const { name, price, inventory } = checked.fields;

  // NOT A SECOND COPY of a product that already exists.
  const { data: same, error: sameError } = await deps.supabase
    .from("products")
    .select("id")
    .eq("dealership_id", deps.dealershipId)
    .ilike("name", name)
    .limit(1);
  if (sameError) return "I couldn't check your products just now, so nothing was added. Please try again.";
  if (Array.isArray(same) && same.length) return `"${name}" is already in your products, so nothing was added. Change it on the Products tab.`;

  let imageUrl: string;
  try {
    const file = await deps.download(photo.mediaId);
    imageUrl = await deps.store(file.bytes, file.mimeType);
  } catch (err: any) {
    return `The photo couldn't be saved (${err?.message ?? err}), so nothing was added. Please send it again.`;
  }

  const { error } = await deps.supabase.from("products").insert({
    dealership_id: deps.dealershipId,
    name,
    price,
    inventory_count: inventory,
    images: [imageUrl],
    is_active: true,
    sales_channel: where.channel,
  });
  if (error) return `The product couldn't be saved (${error.message}). Please try again.`;
  return `Added to your products: "${name}" · ₹${price.toLocaleString("en-IN")}${inventory != null ? ` · ${inventory} in stock` : " · stock not tracked"} · Sold on: ${soldOnWords(where.channel)}. Change anything on the Products tab.`;
}
