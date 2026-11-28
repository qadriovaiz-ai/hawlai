// A photo sent in the dashboard chat — D2/D3 of docs/PLAN-PHOTO-PRODUCTS.md,
// 28 November 2026.
//
// The founder's ask: add a product, or change a product's photo, from the
// dashboard chat as well as from WhatsApp — and for TEAM MEMBERS too
// (decision D), since the chat belongs to the business, not one phone.
//
// The decision itself is the shared core (lib/catalog/productPhotoTurn),
// so the two channels cannot drift. What is the dashboard's: the photo
// arrives as an upload, a photo-change card is shown WITH ITS BUTTONS
// (not a code to type), and the exchange is saved in the conversation so
// the chat remembers it (the DD23 lesson).
//
// Handled BEFORE the model, like WhatsApp: a photo is not a sentence for
// Master Chat, and nothing here calls it.

import { handleProductPhoto, answerWaitingPhoto, keepWaitingPhoto, type PhotoCard } from "@/lib/catalog/productPhotoTurn";

/** The same limits as the Products tab's own uploader. */
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const TYPES = ["image/jpeg", "image/png", "image/webp"];

/** A data URL from the chat box, made safe — or why it can't be used. */
export function readPhotoUpload(dataUrl: unknown): { ok: true; bytes: Buffer; mimeType: string } | { ok: false; error: string } {
  const m = /^data:(image\/[a-z]+);base64,(.+)$/.exec(String(dataUrl ?? ""));
  if (!m) return { ok: false, error: "That isn't a photo I can read." };
  if (!TYPES.includes(m[1])) return { ok: false, error: "Only JPG, PNG or WEBP photos." };
  const bytes = Buffer.from(m[2], "base64");
  if (!bytes.length) return { ok: false, error: "That photo is empty." };
  if (bytes.length > MAX_PHOTO_BYTES) return { ok: false, error: "That photo is over 5MB — send a smaller one." };
  return { ok: true, bytes, mimeType: m[1] };
}

/** The card a photo change shows in the chat: the existing approval card, with buttons. */
export function photoCardArtifact(card: PhotoCard) {
  return {
    kind: "record" as const,
    label: "Photo change requested",
    summary: card.summary,
    cardLine: card.summary,
    imageUrl: card.imageUrl,
    approval: { id: card.approvalId, publishActionId: card.publishActionId },
  };
}

/**
 * Whether this business has ever added a product from a photo in the
 * dashboard chat (O1's one-time tip). A failed read means "not first" —
 * no tip, never an error.
 */
export async function firstPhotoInChat(service: any, dealershipId: string): Promise<boolean> {
  try {
    const { data: convos, error } = await service.from("chat_conversations").select("id").eq("dealership_id", dealershipId).limit(500);
    if (error) return false;
    const ids = (convos ?? []).map((c: any) => c.id);
    if (!ids.length) return true;
    const { data: seen, error: seenError } = await service
      .from("chat_messages")
      .select("id")
      .in("conversation_id", ids)
      .eq("role", "assistant")
      .like("content", "Added to your products:%")
      .limit(1);
    if (seenError) return false;
    return !(seen ?? []).length;
  } catch {
    return false;
  }
}

/** What the owner said, as the conversation records it — so later turns know a photo was sent. */
export function photoUserLine(caption: string): string {
  return `[Sent a product photo${caption.trim() ? ` with the caption "${caption.trim().slice(0, 200)}"` : ""}]`;
}

export async function runPhotoTurn(
  service: any,
  dealershipId: string,
  upload: { bytes: Buffer; mimeType: string },
  caption: string,
  overrides: { read?: (caption: string) => Promise<any | null>; store?: (bytes: Buffer, mimeType: string) => Promise<string>; conversationId?: string | null } = {}
): Promise<{ reply: string; artifacts: ReturnType<typeof photoCardArtifact>[] }> {
  const artifacts: ReturnType<typeof photoCardArtifact>[] = [];
  const { conversationId, ...rest } = overrides;
  const reply = await handleProductPhoto(
    {
      supabase: service,
      dealershipId,
      channel: "web",
      download: async () => upload,
      isFirstPhoto: () => firstPhotoInChat(service, dealershipId),
      onCard: (card) => artifacts.push(photoCardArtifact(card)),
      // O3: kept for this conversation's next message.
      ...(conversationId ? { keep: (imageUrl: string) => keepWaitingPhoto(service, dealershipId, "web", conversationId, imageUrl) } : {}),
      ...rest,
    },
    caption
  );
  return { reply, artifacts };
}

/**
 * O3: the owner's next message in a conversation where a photo of theirs
 * is waiting. The reply (and any card) when the message was about the
 * photo; null otherwise — then it goes to Master Chat as usual.
 */
export async function runWaitingPhotoTurn(
  service: any,
  dealershipId: string,
  conversationId: string,
  text: string
): Promise<{ reply: string; artifacts: ReturnType<typeof photoCardArtifact>[] } | null> {
  const artifacts: ReturnType<typeof photoCardArtifact>[] = [];
  const reply = await answerWaitingPhoto(
    {
      supabase: service,
      dealershipId,
      channel: "web",
      channelRef: conversationId,
      isFirstPhoto: () => firstPhotoInChat(service, dealershipId),
      onCard: (card) => artifacts.push(photoCardArtifact(card)),
    },
    text
  );
  return reply ? { reply, artifacts } : null;
}
