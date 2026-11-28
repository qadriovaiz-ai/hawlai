// One photo, one caption, one answer — for EVERY channel.
//
// D1 of docs/PLAN-PHOTO-PRODUCTS.md, 28 November 2026. Adding a product
// from a photo (W1) and replacing a product's photo (E3) were wired inside
// the WhatsApp webhook. The founder asked for the same in the dashboard
// chat; two copies would drift, so the decision lives here and both the
// WhatsApp route and the dashboard chat call it.
//
// WHAT DIFFERS BY CHANNEL is passed in, never branched on inside the
// rules: where the photo's bytes come from, how a card is offered (a code
// to type on WhatsApp, buttons on the dashboard), and how "first photo
// ever" is remembered.

import { addProductFromPhoto, replacePhotoFromWhatsApp, photoReplaceName, readCaption, storeProductPhoto, captionSalesChannel, photoGuide, keptPhotoLine } from "@/lib/whatsapp/photoProduct";
import { decidePhotoIntent, readPhotoIntent, norm, PHOTO_FILLER, type ReadIntent } from "@/lib/catalog/photoIntent";
import { approvalCode } from "@/lib/whatsapp/approvalReply";
import { createPublishAction } from "@/lib/publish/create";
import { createHawlaiShopPlatform } from "@/lib/publish/platforms/hawlaiShop";
import { normaliseLanguage, type CopyLanguage } from "@/lib/content/language";

/** A card this turn raised, for a channel that shows cards (the dashboard). */
export type PhotoCard = { approvalId: string; publishActionId: string; summary: string; imageUrl: string };

export type PhotoTurnDeps = {
  supabase: any;
  dealershipId: string;
  channel: "whatsapp" | "web";
  /** The photo's bytes — a WhatsApp media download, or the dashboard's upload. */
  download: () => Promise<{ bytes: Buffer; mimeType: string }>;
  /** Whether this business has never added a product from a photo on this channel. */
  isFirstPhoto: () => Promise<boolean>;
  /** Told about a card as it is made, so the dashboard can show it with buttons. */
  onCard?: (card: PhotoCard) => void;
  /** Read the caption (a model call); defaults to the real one. Tests pass a fake. */
  read?: (caption: string) => Promise<any | null>;
  /** O2's model call (intent + the owner's words for the product); defaults to the real one. */
  readIntent?: ReadIntent;
  /** Store the bytes; defaults to where the Products tab keeps photos. */
  store?: (bytes: Buffer, mimeType: string) => Promise<string>;
  /** O3: keep a photo nothing could be done with, for the owner's next message. True when kept. */
  keep?: (imageUrl: string) => Promise<boolean>;
};

/** How a card is offered: a code on WhatsApp, the card's own buttons on the dashboard. */
function cardText(channel: "whatsapp" | "web", code: string, summary: string): string {
  return channel === "web"
    ? `${summary}\n\nApprove or reject it on the card. Nothing changes until you do.`
    : `Waiting for your OK:\n• ${code}: ${summary}\n\nReply "haan ${code}" to approve, or "nahi ${code}" to reject. Nothing changes until you do.`;
}

/** The owner's language and one of their own products, for the guide (O1). Never throws. */
export async function photoGuideContext(supabase: any, dealershipId: string): Promise<{ language: CopyLanguage; exampleProduct: string | null }> {
  try {
    const [brand, product] = await Promise.all([
      supabase.from("brand_profiles").select("preferred_language").eq("dealership_id", dealershipId).maybeSingle(),
      supabase.from("products").select("name").eq("dealership_id", dealershipId).order("updated_at", { ascending: false }).limit(1),
    ]);
    return { language: normaliseLanguage(brand?.data?.preferred_language), exampleProduct: (product?.data as any)?.[0]?.name ?? null };
  } catch {
    return { language: normaliseLanguage(null), exampleProduct: null };
  }
}

/** What one decision did: the reply, and whether a product was added or a card made. */
export type PhotoOutcome = { reply: string; done: boolean };

/**
 * The decision, given a way to get the photo's stored address. Stores the
 * photo at most once, and only when something needs it.
 */
async function decideProductPhoto(
  deps: PhotoTurnDeps,
  caption: string,
  imageUrl: () => Promise<string>,
  ctx: { language: CopyLanguage; exampleProduct: string | null }
): Promise<PhotoOutcome> {
  // The inner steps ask for bytes and then store them; here both lead to
  // the one stored photo (O3: a kept photo is never uploaded twice).
  const download = async () => ({ bytes: Buffer.alloc(0), mimeType: "image/jpeg" });
  const store = async () => imageUrl();
  const photo = { phone: "", mediaId: "", caption: caption ?? "" };
  let done = false;

  // A photo-change card for the product named `name` — exactly, as
  // replacePhotoFromWhatsApp matches. `matchType` records how it was found.
  const photoChangeCard = async (name: string, matchType: "exact" | "fuzzy") => {
    let made: { actionId: string; imageUrl: string } | null = null;
    return replacePhotoFromWhatsApp(
      {
        supabase: deps.supabase,
        dealershipId: deps.dealershipId,
        download,
        store,
        requestChange: async (product, url) => {
          const created = await createPublishAction(deps.supabase, createHawlaiShopPlatform({ supabase: deps.supabase }), {
            dealershipId: deps.dealershipId,
            platform: "hawlai_shop",
            actionKey: "update_product_image",
            targetRef: product.id,
            targetLabel: product.name,
            requestedChanges: { image: url },
            requestedBy: null,
            resolutionPath: "exact",
            resolutionDetail: { query: photo.caption.slice(0, 200), candidateCount: 1, matchType },
          });
          if (!created.ok) return { ok: false, reason: created.reason };
          if (!created.approvalId) return { ok: false, reason: "no approval card was made" };
          made = { actionId: created.actionId, imageUrl: url };
          done = true;
          return { ok: true, approvalId: created.approvalId, summary: created.preview.summary };
        },
        codeFor: approvalCode,
        cardText: (code, summary) => cardText(deps.channel, code, summary),
        onCard: (approvalId, summary) => {
          if (made) deps.onCard?.({ approvalId, publishActionId: made.actionId, summary, imageUrl: made.imageUrl });
        },
      },
      photo,
      name
    );
  };
  const finish = (reply: string): PhotoOutcome => ({ reply, done });

  // "photo: <exact name>" — said outright (E3).
  const replaceName = photoReplaceName(photo.caption);
  if (replaceName) return finish(await photoChangeCard(replaceName, "exact"));

  // O2: what else the caption might mean. Where-it-is-sold words are set
  // aside first ("instagram only" is not part of any product's name).
  const { data: catalog, error: catalogError } = await deps.supabase.from("products").select("id, name").eq("dealership_id", deps.dealershipId);
  if (!catalogError && Array.isArray(catalog) && catalog.length) {
    const where = captionSalesChannel(photo.caption);
    const intent = await decidePhotoIntent(
      where.ok ? where.rest : photo.caption,
      catalog.map((p: any) => ({ id: String(p.id), name: String(p.name ?? "") })),
      deps.readIntent ?? ((c: string, names: string[]) => readPhotoIntent(c, names, { supabase: deps.supabase, dealershipId: deps.dealershipId }))
    );
    if (intent.kind === "replace") return finish(await photoChangeCard(intent.product.name, intent.how === "named" ? "exact" : "fuzzy"));
    if (intent.kind === "which") return finish(photoGuide("which_product", ctx.language, ctx.exampleProduct, null, intent.suggestions));
  }

  const reply = await addProductFromPhoto(
    {
      supabase: deps.supabase,
      dealershipId: deps.dealershipId,
      download,
      store,
      read: deps.read ?? ((c: string) => readCaption(c, { supabase: deps.supabase, dealershipId: deps.dealershipId })),
      language: ctx.language,
      exampleProduct: ctx.exampleProduct,
      isFirstPhoto: deps.isFirstPhoto,
    },
    photo
  );
  done = reply.startsWith("Added to your products:");
  return finish(reply);
}

/**
 * The whole step for a photo just sent. If nothing could be done with it
 * (no caption, or one that didn't say enough), and the channel can keep it
 * (O3), it is kept for 30 minutes and the reply says so: the owner's next
 * message can say what it is.
 */
export async function handleProductPhoto(deps: PhotoTurnDeps, caption: string): Promise<string> {
  const store = deps.store ?? ((bytes: Buffer, mimeType: string) => storeProductPhoto(deps.supabase, deps.dealershipId, bytes, mimeType));
  let stored: Promise<string> | null = null;
  const imageUrl = () => (stored ??= deps.download().then((f) => store(f.bytes, f.mimeType)));
  const ctx = await photoGuideContext(deps.supabase, deps.dealershipId);

  const out = await decideProductPhoto(deps, caption, imageUrl, ctx);
  if (out.done || !deps.keep) return out.reply;
  try {
    if (await deps.keep(await imageUrl())) return `${out.reply}\n\n${keptPhotoLine(ctx.language)}`;
  } catch (err: any) {
    console.error(`[photo] couldn't keep the photo for a later message: ${err?.message ?? err}`);
  }
  return out.reply;
}

// ---- O3: a photo waiting for its words ------------------------------------

export const KEEP_MINUTES = 30;

/** Keep a photo for this conversation; true when it was kept. Never throws. */
export async function keepWaitingPhoto(service: any, dealershipId: string, channel: "whatsapp" | "web", channelRef: string, imageUrl: string): Promise<boolean> {
  if (!channelRef) return false;
  const { error } = await service.from("pending_product_photos").insert({
    dealership_id: dealershipId,
    channel,
    channel_ref: channelRef,
    image_url: imageUrl,
    expires_at: new Date(Date.now() + KEEP_MINUTES * 60 * 1000).toISOString(),
  });
  if (error) {
    console.error(`[photo] couldn't keep a waiting photo: ${error.message}`);
    return false;
  }
  return true;
}

const PRICE_WORDS = /₹|\brs\.?\s*\d|\d\s*rs\b|\brupees?\b|\binr\b/i;
const PHOTO_WORDS = /\b(photo|photos|pic|pics|picture|image|img|tasveer|foto)\b/i;

/**
 * Does this message plainly speak about a photo? Only then may a waiting
 * photo claim it — an ordinary question ("kal ki sales?") must reach the
 * chat untouched, and never become a product.
 */
export function speaksOfAPhoto(text: string, productNames: string[]): boolean {
  const t = String(text ?? "").trim();
  if (!t) return false;
  if (photoReplaceName(t)) return true;
  if (PRICE_WORDS.test(t) || PHOTO_WORDS.test(t)) return true;
  // A product's whole name, with nothing but filler around it.
  return productNames.some((n) => {
    const name = norm(n);
    const words = ` ${norm(t)} `;
    if (!name || !words.includes(` ${name} `)) return false;
    return words.replace(` ${name} `, " ").split(" ").filter(Boolean).every((w) => PHOTO_FILLER.has(w));
  });
}

/**
 * The owner's next message, when a photo of theirs is waiting in this
 * conversation. Returns the reply if the message was about the photo, or
 * null — then the message goes to the chat as usual.
 */
export async function answerWaitingPhoto(
  deps: Omit<PhotoTurnDeps, "download" | "keep"> & { channelRef: string },
  text: string
): Promise<string | null> {
  if (!deps.channelRef) return null;
  const { data: waiting, error } = await deps.supabase
    .from("pending_product_photos")
    .select("id, image_url")
    .eq("dealership_id", deps.dealershipId)
    .eq("channel", deps.channel)
    .eq("channel_ref", deps.channelRef)
    .is("used_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(1);
  if (error || !Array.isArray(waiting) || !waiting.length) return null;
  const row = waiting[0];

  const { data: products } = await deps.supabase.from("products").select("name").eq("dealership_id", deps.dealershipId);
  if (!speaksOfAPhoto(text, (products ?? []).map((p: any) => String(p?.name ?? "")))) return null;

  const ctx = await photoGuideContext(deps.supabase, deps.dealershipId);
  const out = await decideProductPhoto({ ...deps, download: async () => ({ bytes: Buffer.alloc(0), mimeType: "image/jpeg" }) }, text, async () => String(row.image_url), ctx);
  if (out.done) {
    const { error: usedError } = await deps.supabase.from("pending_product_photos").update({ used_at: new Date().toISOString() }).eq("id", row.id);
    if (usedError) console.error(`[photo] couldn't mark a waiting photo used: ${usedError.message}`);
  }
  return out.reply;
}
