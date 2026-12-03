import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";
import { runMasterBrainChat } from "@/lib/agents/masterBrainV2";
import { checkAndRecordMessageUsage } from "@/lib/usage/messageLimits";
import { createServiceClient } from "@/lib/supabase/service";
import { readPhotoUpload, runPhotoTurn, runWaitingPhotoTurn, photoUserLine } from "@/lib/chat/photoTurn";
import { voiceLanguage } from "@/lib/chat/webVoice";
import { canUseWebVoice } from "@/lib/chat/webVoiceAccess";
import { readBusinessDocument } from "@/lib/chat/businessDocument";
import { reviewBusinessDocument } from "@/lib/businessBrain/employeeDocument";

// Vercel's default serverless timeout (as low as 10s on some plans)
// is nowhere near enough for slow tool calls in Master Chat's
// multi-step loop — Opus writing an 8000-token 3D scene, or even a
// few Sonnet calls chained together, can genuinely take 30-90+
// seconds. Without this, the request gets silently cut off mid-
// generation with no useful error. Vercel caps this automatically to
// whatever the actual plan allows if 300 exceeds it, so setting the
// higher number here is safe regardless of plan.
export const maxDuration = 300;

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: profile } = await supabase
    .from("profiles").select("dealership_id").eq("id", user.id).single();
  const dealershipId = profile?.dealership_id;
  if (!dealershipId) return NextResponse.json({ error: "No dealership" }, { status: 400 });

  const body = await request.json();
  const { message, history, conversationId } = body;
  const voice = body.inputMode === "voice" ? { language: voiceLanguage(body.spokenLanguage) } : undefined;
  const document = body.businessDocument == null ? null : readBusinessDocument(body.businessDocument);
  if (body.businessDocument != null && (!document || body.photo != null)) {
    return NextResponse.json({ error: "Attach one supported document at a time." }, { status: 400 });
  }
  if ((voice || document) && !await canUseWebVoice(supabase, user.id, dealershipId)) {
    return NextResponse.json({ error: document ? "Document review is unavailable for this business." : "Voice is unavailable for this business." }, { status: 403 });
  }
  if (conversationId != null) {
    if (typeof conversationId !== "string" || !conversationId.trim()) {
      return NextResponse.json({ error: "Invalid conversation" }, { status: 400 });
    }
    const { data: conversation, error } = await supabase.from("chat_conversations").select("id")
      .eq("id", conversationId).eq("dealership_id", dealershipId).maybeSingle();
    if (error || !conversation) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  }

  // A PHOTO (D2 of docs/PLAN-PHOTO-PRODUCTS.md, 28 Nov 2026): add a
  // product, or a card to change one's photo — the same rules as WhatsApp,
  // for anyone on the business's team (the founder's decision D). Handled
  // before Master Chat, which never sees it; the caption may be empty.
  if (body.photo !== undefined && body.photo !== null) {
    if (voice) return NextResponse.json({ error: "Send the photo and voice instruction separately." }, { status: 400 });
    return photoMessage(supabase, dealershipId, body.photo, typeof message === "string" ? message : "", conversationId);
  }

  if (typeof message !== "string" || message.trim().length < 1) {
    return NextResponse.json({ error: "Please type something" }, { status: 400 });
  }

  const limitCheck = await checkAndRecordMessageUsage(dealershipId);
  if (!limitCheck.allowed) {
    return NextResponse.json(
      {
        error: `You've hit today's message limit (${limitCheck.messagesPerDay}/day) for your plan. Upgrade for more, or try again tomorrow.`,
        limitReached: true,
      },
      { status: 429 }
    );
  }

  // Auto-create a conversation on the first message if the caller
  // didn't already have one (e.g. sending from a fresh /chat screen).
  let activeConversationId = conversationId;
  if (!activeConversationId) {
    const { data: newConvo } = await supabase
      .from("chat_conversations")
      .insert({ dealership_id: dealershipId, title: message.trim().slice(0, 60) })
      .select("id")
      .single();
    activeConversationId = newConvo?.id ?? null;
  }

  if (activeConversationId) {
    await supabase.from("chat_messages").insert({ conversation_id: activeConversationId, role: "user", content: message });
  }

  try {
    // O3 (28 Nov 2026): a photo the owner sent earlier in THIS
    // conversation, still waiting for its words. Only a message that
    // plainly speaks of it is taken for it; anything else is an ordinary
    // turn, below.
    if (activeConversationId && !voice && !document) {
      const forPhoto = await runWaitingPhotoTurn(createServiceClient(), dealershipId, activeConversationId, message).catch((err: any) => {
        console.error(`[master-brain] waiting photo check failed — dealership ${dealershipId}:`, err?.message ?? err);
        return null;
      });
      if (forPhoto) {
        const { data: saved } = await supabase
          .from("chat_messages")
          .insert({ conversation_id: activeConversationId, role: "assistant", content: forPhoto.reply, tools_used: [], artifacts: forPhoto.artifacts })
          .select("id")
          .single();
        await supabase.from("chat_conversations").update({ updated_at: new Date().toISOString() }).eq("id", activeConversationId);
        return NextResponse.json({ reply: forPhoto.reply, artifacts: forPhoto.artifacts, toolsUsed: [], conversationId: activeConversationId, messageId: saved?.id ?? null });
      }
    }

    // activeConversationId travels so the turn can read its own
    // earlier output back — see recallSection in masterBrainV2.
    const result = document ? await reviewBusinessDocument(document, message, supabase, dealershipId) : await runMasterBrainChat(
      supabase,
      dealershipId,
      Array.isArray(history) ? history : [],
      message,
      activeConversationId,
      // Passed rather than left to the default, so the surface is a
      // decision at both call sites instead of an omission at one.
      "web",
      voice
    );

    let savedMessageId: string | null = null;
    if (activeConversationId) {
      const { data: saved } = await supabase.from("chat_messages").insert({
        conversation_id: activeConversationId, role: "assistant", content: result.reply, tools_used: result.toolsUsed ?? [], artifacts: result.artifacts ?? [],
      }).select("id").single();
      savedMessageId = saved?.id ?? null;
      // Touch updated_at so the sidebar re-sorts this conversation to the top.
      await supabase.from("chat_conversations").update({ updated_at: new Date().toISOString() }).eq("id", activeConversationId);
    }

    return NextResponse.json({ ...result, conversationId: activeConversationId, messageId: savedMessageId });
  } catch (err: any) {
    // Correlated by dealership + conversation + time so a production
    // incident can actually be traced back to this request — the raw
    // err.message alone (previous behavior) gave no way to tell which
    // business or conversation hit it, or whether it was a one-off.
    console.error(
      `[master-brain] unhandled error — dealership ${dealershipId}, conversation ${activeConversationId ?? "new"}, at ${new Date().toISOString()}:`,
      err
    );
    // Never surface a raw internal error (Supabase/JS message text)
    // straight into the chat UI — same friendly message as the
    // handled Anthropic-API-failure path in masterBrainV2.ts, so the
    // person sees one consistent, non-leaky failure message either way.
    return NextResponse.json({ error: "Sorry, something went wrong on my end — try again in a moment." }, { status: 500 });
  }
}

/** A photo from the chat box: one message in, one answer out, both kept in the conversation. */
async function photoMessage(supabase: any, dealershipId: string, photo: unknown, caption: string, conversationId: string | null | undefined) {
  const upload = readPhotoUpload(photo);
  if (!upload.ok) return NextResponse.json({ error: upload.error }, { status: 400 });

  // Counted like any chat message — a photo is one.
  const limitCheck = await checkAndRecordMessageUsage(dealershipId);
  if (!limitCheck.allowed) {
    return NextResponse.json(
      { error: `You've hit today's message limit (${limitCheck.messagesPerDay}/day) for your plan. Upgrade for more, or try again tomorrow.`, limitReached: true },
      { status: 429 }
    );
  }

  let activeConversationId = conversationId ?? null;
  if (!activeConversationId) {
    const { data: newConvo } = await supabase
      .from("chat_conversations")
      .insert({ dealership_id: dealershipId, title: caption.trim().slice(0, 60) || "Product photo" })
      .select("id")
      .single();
    activeConversationId = newConvo?.id ?? null;
  }
  if (activeConversationId) {
    await supabase.from("chat_messages").insert({ conversation_id: activeConversationId, role: "user", content: photoUserLine(caption) });
  }

  try {
    // The service client, as WhatsApp's photo step and the Products tab's
    // uploader use: the business was established above from the signed-in
    // user's own profile, and every write below is scoped to it.
    const { reply, artifacts } = await runPhotoTurn(createServiceClient(), dealershipId, { bytes: upload.bytes, mimeType: upload.mimeType }, caption, { conversationId: activeConversationId });

    let savedMessageId: string | null = null;
    if (activeConversationId) {
      const { data: saved } = await supabase
        .from("chat_messages")
        .insert({ conversation_id: activeConversationId, role: "assistant", content: reply, tools_used: [], artifacts })
        .select("id")
        .single();
      savedMessageId = saved?.id ?? null;
      await supabase.from("chat_conversations").update({ updated_at: new Date().toISOString() }).eq("id", activeConversationId);
    }
    return NextResponse.json({ reply, artifacts, toolsUsed: [], conversationId: activeConversationId, messageId: savedMessageId, userLine: photoUserLine(caption) });
  } catch (err: any) {
    console.error(`[master-brain] photo failed — dealership ${dealershipId}, conversation ${activeConversationId ?? "new"}:`, err);
    return NextResponse.json({ error: "Something went wrong with that photo — nothing was changed. Try again in a moment." }, { status: 500 });
  }
}
