// Reading a WhatsApp voice note — 29 November 2026.
//
// Gemini, because it is already integrated here and Meta gives no
// transcription for audio sent to a business number (the founder's
// decision). READ-ONLY: this turns sound into words and does nothing else.
// What the words ask for is decided by the same path a typed message takes.
//
// ROMAN SCRIPT, ON PURPOSE. Everything downstream — the yes/no reader, the
// 4-character codes, the chat's Hinglish — reads Latin letters. A Hindi
// "हाँ" would be invisible to the approval reader and could only fall
// through to conversation. That direction is safe, but it would make voice
// decisions silently fail, so the model is asked for Hinglish as typed.
//
// EVERY CALL IS LOGGED, clear or not: it was paid for either way.

import { parseModelJson } from "./modelJson";
import { logGeminiAudioUsage } from "../usage/logUsage";

// 3.8, NOT 2.5 (29 Nov 2026). The first two voice notes ever sent came
// back HTTP 404: "models/gemini-2.5-flash is no longer available to new
// users. Please update your code to use models/gemini-3.8-flash". Google's
// own error names the replacement; that is the source for this name.
export const MODEL = "gemini-3.8-flash";

/**
 * The largest note sent to the model. Gemini takes audio inline up to
 * 20MB per request, and base64 adds a third — so the 16MB Meta allows
 * is cut to what still fits. About two hours of voice-note audio, so
 * nothing real comes near it.
 */
export const MAX_TRANSCRIBE_BYTES = 14 * 1024 * 1024;

const PROMPT = `Transcribe this WhatsApp voice note from a small-business owner to their assistant.

Rules:
- Write exactly what was said. Do not translate, summarise, correct or add anything.
- The speaker may use Hindi, English, or a mix (Hinglish). Write ALL of it in Latin (Roman) letters, the way Hinglish is typed on a phone: "haan", "nahi", "kar do", "kal subah".
- Write numbers, prices and quantities as digits: 499, 2, 10:30.
- If a short code is spoken (four characters, digits and the letters A-F, like "3A4F"), write it as one uppercase word with no spaces.
- If there is no clear speech (silence, noise, music, unclear mumbling), set "clear" to false.

Answer with JSON only: {"clear": true or false, "heard": "the words"}`;

export type Transcript = { ok: true; text: string } | { ok: false; reason: "not_configured" | "too_long" | "failed" | "unclear" };

export async function transcribeVoiceNote(
  audio: { bytes: Buffer; mimeType: string },
  ctx: { supabase: any; dealershipId: string }
): Promise<Transcript> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return { ok: false, reason: "not_configured" };
  if (audio.bytes.length > MAX_TRANSCRIBE_BYTES) return { ok: false, reason: "too_long" };

  let res: Response;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: PROMPT }, { inline_data: { mime_type: audio.mimeType, data: audio.bytes.toString("base64") } }] }],
        generationConfig: { temperature: 0, responseMimeType: "application/json" },
      }),
    });
  } catch (err: any) {
    console.error("[transcribe] the call didn't go through:", err?.message ?? err);
    return { ok: false, reason: "failed" };
  }
  const data = await res.json().catch(() => null);
  const usage = data?.usageMetadata;
  if (usage) {
    await logGeminiAudioUsage(ctx.supabase, ctx.dealershipId, "whatsapp_voice_note", Number(usage.promptTokenCount ?? 0), Number(usage.candidatesTokenCount ?? 0));
  }
  if (!res.ok) {
    // Google's words go to the log, never to the owner — a key or quota
    // message means nothing to them and the reply says what to do instead.
    console.error(`[transcribe] Gemini refused (HTTP ${res.status}):`, String(data?.error?.message ?? "").slice(0, 300));
    return { ok: false, reason: "failed" };
  }
  const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("");
  const read = parseModelJson(text);
  if (!read.ok) {
    console.error(`[transcribe] the reply wasn't readable (${read.cause}):`, read.detail);
    return { ok: false, reason: "failed" };
  }
  const heard = typeof read.value?.heard === "string" ? read.value.heard.replace(/\s+/g, " ").trim() : "";
  // "clear" MUST BE EXACTLY true. Missing, "yes", or anything else is not
  // a confident transcript, and nothing is acted on from one.
  if (read.value?.clear !== true || !heard) return { ok: false, reason: "unclear" };
  return { ok: true, text: heard.slice(0, 2000) };
}
