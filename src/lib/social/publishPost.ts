// Publishing one post — the ONE place it happens.
//
// S2 of docs/PLAN-WHATSAPP-SOCIAL-POSTS.md, 29 November 2026. This was the
// body of /api/social/post. It moved here so that approving a post with
// "haan CODE" (lib/approvals/decide.ts) publishes through exactly the same
// rules as the dashboard's Publish button — a route calling its own app
// gets a Vercel 508 after about four hops, so decide.ts cannot fetch the
// route, and a second copy of these rules would drift.
//
// EVERY RULE CAME WITH IT, unchanged:
//   • the approved text and the posted text must be the same text
//     (expect_text, after the 8 October 2026 incident);
//   • an approval row is single-use and spent only AFTER the post is out;
//   • an Instagram post never touches Facebook, and is refused before
//     anything is published if it has no picture or no linked account —
//     the founder's decision D (29 Nov 2026): never Facebook instead;
//   • a Facebook post is read back and compared with what was sent.
//
// Every read is scoped to the business by its id; the caller has already
// established which business that is.

import { postPhotoToPage, postTextToPage, getConnectedInstagramAccountId, postPhotoToInstagram, readPostMessage } from "@/lib/agents/socialMediaAgent";
import { samePostText } from "@/lib/chat/socialPost";
import { readMetaPageToken } from "@/lib/crypto/oauthSecrets";
import { isPieceId, markTrackedLinks } from "@/lib/attribution/contentLink";
import { checkPostApproval, spendPostApproval } from "@/lib/social/approvalForPost";
import { registerPiece } from "@/lib/attribution/pieces";

export type PublishPostInput = {
  caption: string;
  imageUrl?: string | null;
  /** "instagram": Instagram only, never Facebook. "facebook" or absent: the Page (and Instagram too when postToInstagram). */
  destination?: string | null;
  postToInstagram?: boolean;
  scheduledTime?: string | null;
  contentPieceId?: unknown;
  imageSource?: string | null;
  expectText?: unknown;
  approvalId?: unknown;
};

export type PublishPostResult = { ok: true; body: Record<string, unknown> } | { ok: false; status: number; error: string };

export async function publishPost(service: any, dealershipId: string, input: PublishPostInput): Promise<PublishPostResult> {
  const caption = String(input.caption ?? "");
  if (caption.trim().length < 1) return { ok: false, status: 400, error: "Caption is required" };

  // The approval row, if this post carries one: single-use, and the text
  // on it must be the text being posted (src/lib/social/approvalForPost.ts).
  const approvalCheck = await checkPostApproval(service, dealershipId, input.approvalId, caption);
  if (!approvalCheck.ok) return { ok: false, status: approvalCheck.status, error: approvalCheck.error };
  const usedApproval = approvalCheck.approvalId;

  // The text the card showed and the text being posted must be the same
  // text — 8 Oct 2026, the owner approved one post and Facebook got another.
  if (typeof input.expectText === "string" && !samePostText(input.expectText, caption)) {
    return { ok: false, status: 400, error: "The text being posted isn't the text that was approved, so nothing was posted." };
  }

  // Which piece of content this post is (Hawlai Brain, Phase 0), confirmed
  // to belong to this business before it is used.
  let pieceId: string | null = null;
  let draftRow: { id: string; output?: Record<string, unknown> | null } | null = null;
  if (isPieceId(input.contentPieceId)) {
    const { data: draft } = await service
      .from("content_pieces")
      .select("id, topic, output")
      .eq("id", input.contentPieceId)
      .eq("dealership_id", dealershipId)
      .maybeSingle();
    draftRow = draft ?? null;
    if (draft?.id) pieceId = await registerPiece(service, { dealershipId, kind: "content", sourceId: draft.id, label: draft.topic });
  }

  const { data: dealership } = await service
    .from("dealerships")
    .select("fb_page_id, fb_page_access_token, fb_page_access_token_encrypted")
    .eq("id", dealershipId)
    .single();
  const pageId = dealership?.fb_page_id;
  const pageAccessToken = readMetaPageToken(dealership) ?? process.env.META_PAGE_ACCESS_TOKEN;
  if (!pageId || !pageAccessToken) {
    return { ok: false, status: 400, error: "Facebook Page isn't connected. Connect it from Settings first." };
  }

  const imageUrl: string | null = typeof input.imageUrl === "string" && input.imageUrl.trim() ? input.imageUrl.trim() : null;
  const keepPicture = async () => {
    if (!draftRow?.id || !(imageUrl || input.imageSource)) return;
    const existing = draftRow.output && typeof draftRow.output === "object" ? draftRow.output : {};
    await service
      .from("content_pieces")
      .update({ output: { ...existing, _imageUrl: imageUrl, _imageSource: input.imageSource ?? null } })
      .eq("id", draftRow.id)
      .eq("dealership_id", dealershipId);
  };

  // AN INSTAGRAM POST IS NOT A FACEBOOK POST (the 8 Oct 2026 incident).
  // Whether Instagram can take it is settled before anything is published.
  if (input.destination === "instagram") {
    if (!imageUrl) return { ok: false, status: 400, error: "Instagram needs an image — nothing was posted." };
    try {
      const igUserId = await getConnectedInstagramAccountId(pageId, pageAccessToken);
      if (!igUserId) {
        return { ok: false, status: 400, error: "No Instagram professional account is linked to your Facebook Page, so nothing was posted." };
      }
      const igRes = await postPhotoToInstagram(igUserId, pageAccessToken, imageUrl, caption);
      await keepPicture();
      // Spent only now, after Instagram has it.
      await spendPostApproval(service, usedApproval);
      return { ok: true, body: { success: true, destination: "instagram", post_id: igRes.id, hadImage: true, verified: "unchecked" } };
    } catch (err: any) {
      return { ok: false, status: 500, error: err?.message ?? "Instagram refused the post." };
    }
  }

  try {
    const scheduledPublishTime = input.scheduledTime ? Math.floor(new Date(input.scheduledTime).getTime() / 1000) : undefined;
    // Facebook keeps real links, so its copy carries the attribution mark.
    const fbCaption = markTrackedLinks(caption, pieceId).text;
    const result = imageUrl
      ? await postPhotoToPage(pageId, pageAccessToken, imageUrl, fbCaption, scheduledPublishTime)
      : await postTextToPage(pageId, pageAccessToken, fbCaption, scheduledPublishTime);

    let instagramResult: { posted: boolean; id?: string; error?: string } = { posted: false };
    if (input.postToInstagram && !imageUrl) {
      instagramResult.error = "Instagram needs an image — this went to Facebook only.";
    } else if (input.postToInstagram) {
      if (scheduledPublishTime) {
        instagramResult.error = "Instagram doesn't support scheduled posts — post immediately instead, or post to Instagram separately when it's time.";
      } else {
        try {
          const igUserId = await getConnectedInstagramAccountId(pageId, pageAccessToken);
          if (!igUserId) throw new Error("No Instagram Business account connected to this Facebook Page");
          const igRes = await postPhotoToInstagram(igUserId, pageAccessToken, imageUrl!, caption);
          instagramResult = { posted: true, id: igRes.id };
        } catch (igErr: any) {
          instagramResult.error = igErr.message;
        }
      }
    }

    await keepPicture();

    // WHAT FACEBOOK ACTUALLY SHOWS — read back and compared with what was sent.
    let verified: "match" | "differs" | "unreadable" | "scheduled" = "scheduled";
    let landedText: string | undefined;
    if (!scheduledPublishTime) {
      landedText = await readPostMessage(result.id, pageAccessToken);
      verified = landedText === undefined ? "unreadable" : samePostText(fbCaption, landedText) ? "match" : "differs";
    }

    await spendPostApproval(service, usedApproval);
    return {
      ok: true,
      body: {
        success: true,
        destination: "facebook",
        post_id: result.id,
        scheduled: !!scheduledPublishTime,
        hadImage: Boolean(imageUrl),
        instagram: instagramResult,
        verified,
        ...(verified === "differs" ? { landed_text: landedText ?? "" } : {}),
      },
    };
  } catch (err: any) {
    return { ok: false, status: 500, error: err.message };
  }
}
