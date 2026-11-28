import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { NextResponse } from "next/server";
import { publishPost } from "@/lib/social/publishPost";

// The Social page's and the chat card's door to publishing. The rules —
// the approved text, single-use approvals, Instagram never becoming a
// Facebook post, the read-back — live in lib/social/publishPost.ts, which
// is also what approving a post with "haan CODE" runs (S2 of
// docs/PLAN-WHATSAPP-SOCIAL-POSTS.md, 29 Nov 2026). This route only
// establishes WHO is asking and turns an uploaded photo into an address.

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: profile } = await supabase.from("profiles").select("dealership_id").eq("id", user.id).single();
  const dealershipId = profile?.dealership_id;
  if (!dealershipId) return NextResponse.json({ error: "No dealership" }, { status: 400 });

  // Three ways in, one posting path: an uploaded photo (the Social
  // page), an image already in storage (chat, which generated it a
  // moment ago and has its URL), or words alone.
  const { photo_base64, image_url, caption, scheduled_time, post_to_instagram, content_piece_id, destination, expect_text, image_source, approval_id } =
    await request.json();
  if (!caption || caption.trim().length < 1) return NextResponse.json({ error: "Caption is required" }, { status: 400 });

  const service = createServiceClient();

  let imageUrl: string | null = typeof image_url === "string" && image_url.trim() ? image_url.trim() : null;
  if (photo_base64) {
    const match = String(photo_base64).match(/^data:(image\/\w+);base64,(.+)$/);
    const mimeType = match?.[1] ?? "image/jpeg";
    const rawBase64 = match?.[2] ?? photo_base64;
    const buffer = Buffer.from(rawBase64, "base64");
    const ext = mimeType.includes("png") ? "png" : "jpg";
    const filePath = `social/${dealershipId}/${Date.now()}.${ext}`;
    const { error: uploadError } = await service.storage.from("ad-creatives").upload(filePath, buffer, { contentType: mimeType, upsert: true });
    if (uploadError) return NextResponse.json({ error: uploadError.message }, { status: 500 });
    imageUrl = service.storage.from("ad-creatives").getPublicUrl(filePath).data.publicUrl;
  }

  const posted = await publishPost(service, dealershipId, {
    caption,
    imageUrl,
    destination,
    postToInstagram: Boolean(post_to_instagram),
    scheduledTime: scheduled_time ?? null,
    contentPieceId: content_piece_id,
    imageSource: image_source ?? null,
    expectText: expect_text,
    approvalId: approval_id,
  });
  if (!posted.ok) return NextResponse.json({ error: posted.error }, { status: posted.status });
  return NextResponse.json(posted.body);
}
