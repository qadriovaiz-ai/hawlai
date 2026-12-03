import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { transcribeVoiceNote } from "@/lib/ai/transcribe";
import { isWebVoiceWav, MAX_WEB_VOICE_BYTES } from "@/lib/chat/webVoice";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { canUseWebVoice } from "@/lib/chat/webVoiceAccess";

export const runtime = "nodejs";

async function readAudio(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_WEB_VOICE_BYTES) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, total);
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to record a voice note." }, { status: 401 });
  const { data: profile } = await supabase.from("profiles").select("dealership_id").eq("id", user.id).single();
  const dealershipId = profile?.dealership_id;
  if (!dealershipId) return NextResponse.json({ error: "No active business." }, { status: 403 });
  if (!await canUseWebVoice(supabase, user.id, dealershipId)) {
    return NextResponse.json({ error: "Voice is unavailable for this business." }, { status: 403 });
  }
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "audio/wav") {
    return NextResponse.json({ error: "This recording format isn’t supported." }, { status: 415 });
  }
  if (Number(request.headers.get("content-length")) > MAX_WEB_VOICE_BYTES) {
    return NextResponse.json({ error: "Please keep the recording under 45 seconds." }, { status: 413 });
  }
  const allowance = checkRateLimit(`web-voice:${user.id}:${dealershipId}`, 5, 60_000);
  if (!allowance.allowed) return NextResponse.json({ error: "Too many recordings. Try again shortly or type your message." },
    { status: 429, headers: { "Retry-After": String(allowance.retryAfterSeconds) } });
  const bytes = await readAudio(request).catch(() => null);
  if (!bytes || !isWebVoiceWav(bytes)) {
    return NextResponse.json({ error: "This recording couldn’t be read. Record a short voice note or type your message." }, { status: 400 });
  }
  const result = await transcribeVoiceNote({ bytes, mimeType: "audio/wav" }, { supabase, dealershipId }, { surface: "web", signal: request.signal });
  if (result.ok) return NextResponse.json({ text: result.text, language: result.language }, { headers: { "Cache-Control": "no-store" } });
  if (result.reason === "unclear" || result.reason === "too_long") {
    return NextResponse.json({ error: "I couldn’t make out the whole instruction. Try a shorter recording or type it." }, { status: 422 });
  }
  return NextResponse.json({ error: "Voice transcription isn’t available right now. You can still type." }, { status: 503 });
}
