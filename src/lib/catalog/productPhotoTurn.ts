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

import { addProductFromPhoto, replacePhotoFromWhatsApp, photoReplaceName, readCaption, storeProductPhoto, captionSalesChannel, photoGuide } from "@/lib/whatsapp/photoProduct";
import { decidePhotoIntent, readPhotoIntent, type ReadIntent } from "@/lib/catalog/photoIntent";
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

/**
 * The whole step: a caption that asks to replace a product's photo makes a
 * card; anything else adds a product (W1's rules, unchanged). Returns the
 * reply to show the owner.
 */
export async function handleProductPhoto(deps: PhotoTurnDeps, caption: string): Promise<string> {
  const store = deps.store ?? ((bytes: Buffer, mimeType: string) => storeProductPhoto(deps.supabase, deps.dealershipId, bytes, mimeType));
  const download = async () => deps.download();
  const photo = { phone: "", mediaId: "", caption: caption ?? "" };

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
        requestChange: async (product, imageUrl) => {
          const created = await createPublishAction(deps.supabase, createHawlaiShopPlatform({ supabase: deps.supabase }), {
            dealershipId: deps.dealershipId,
            platform: "hawlai_shop",
            actionKey: "update_product_image",
            targetRef: product.id,
            targetLabel: product.name,
            requestedChanges: { image: imageUrl },
            requestedBy: null,
            resolutionPath: "exact",
            resolutionDetail: { query: photo.caption.slice(0, 200), candidateCount: 1, matchType },
          });
          if (!created.ok) return { ok: false, reason: created.reason };
          if (!created.approvalId) return { ok: false, reason: "no approval card was made" };
          made = { actionId: created.actionId, imageUrl };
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

  // "photo: <exact name>" — said outright (E3).
  const replaceName = photoReplaceName(photo.caption);
  if (replaceName) return photoChangeCard(replaceName, "exact");

  const ctx = await photoGuideContext(deps.supabase, deps.dealershipId);

  // O2: what else the caption might mean. Where-it-is-sold words are set
  // aside first ("instagram only" is not part of any product's name).
  const { data: catalog, error: catalogError } = await deps.supabase.from("products").select("id, name").eq("dealership_id", deps.dealershipId);
  if (!catalogError && Array.isArray(catalog) && catalog.length) {
    const where = captionSalesChannel(photo.caption);
    const intent = await decidePhotoIntent(
      where.ok ? where.rest : photo.caption,
      catalog.map((p: any) => ({ id: String(p.id), name: String(p.name ?? "") })),
      deps.readIntent ?? ((c: string) => readPhotoIntent(c, { supabase: deps.supabase, dealershipId: deps.dealershipId }))
    );
    if (intent.kind === "replace") return photoChangeCard(intent.product.name, intent.how === "named" ? "exact" : "fuzzy");
    if (intent.kind === "which") return photoGuide("which_product", ctx.language, ctx.exampleProduct, null, intent.suggestions);
  }

  return addProductFromPhoto(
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
}
