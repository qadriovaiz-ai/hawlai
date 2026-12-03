// Voice notes from the owner's WhatsApp — 29 November 2026.
//
// A voice note becomes words, and the words take the typed path. Two rules
// are added because a transcript can be wrong in ways typing can't:
// (a) a bare spoken "haan" never decides a card — it needs the code or a tap;
// (b) what was heard is said back before money or a high-risk action.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { code } from "./helpers/source";

const logged: any[] = [];
vi.mock("@/lib/usage/logUsage", () => ({
  logGeminiAudioUsage: async (...args: any[]) => void logged.push(args),
}));

import { readVoiceMessages, voiceNeedsCode, heardLine, needsEcho, FORWARDED_AUDIO, UNCLEAR_VOICE, VOICE_NOT_READ } from "@/lib/whatsapp/voiceNote";
import { AUDIO_MEDIA_TYPES, MAX_AUDIO_BYTES, MEDIA_TYPES, MAX_MEDIA_BYTES, baseMimeType, downloadWhatsAppMedia } from "@/lib/whatsapp/metaClient";
import { transcribeVoiceNote, MAX_TRANSCRIBE_BYTES, MODEL } from "@/lib/ai/transcribe";

const CARD_SHOWN = 'Waiting for your OK:\n• 3A4F: "Lavender candle" — Price ₹999 → ₹499\n\nReply "haan 3A4F" to approve.';

describe("reading a voice note", () => {
  const delivery = (messages: any[]) => ({ entry: [{ changes: [{ field: "messages", value: { messages } }] }] });

  it("reads a recorded voice note, keeping the codec in the type", () => {
    const notes = readVoiceMessages(delivery([{ from: "919800000001", type: "audio", audio: { id: "123456789", mime_type: "audio/ogg; codecs=opus", voice: true } }]));
    expect(notes).toEqual([{ phone: "919800000001", mediaId: "123456789", mimeType: "audio/ogg; codecs=opus", recorded: true }]);
  });

  it("ONLY voice: true IS A RECORDING — forwarded or unmarked audio is not an instruction", () => {
    const notes = readVoiceMessages(
      delivery([
        { from: "91", type: "audio", audio: { id: "1", voice: false } },
        { from: "91", type: "audio", audio: { id: "2" } },
        { from: "91", type: "audio", audio: { id: "3", voice: "true" } },
      ])
    );
    expect(notes.map((n) => n.recorded)).toEqual([false, false, false]);
  });

  it("text, images and audio with no id are not voice notes", () => {
    expect(readVoiceMessages(delivery([{ from: "91", type: "text", text: { body: "hi" } }, { from: "91", type: "image", image: { id: "1" } }, { from: "91", type: "audio", audio: {} }]))).toEqual([]);
    expect(readVoiceMessages(null)).toEqual([]);
  });
});

describe("the audio download's own limits", () => {
  it("A VOICE NOTE'S TYPE IS MATCHED WITHOUT ITS CODEC — or every real note would be refused", () => {
    expect(baseMimeType("audio/ogg; codecs=opus")).toBe("audio/ogg");
    expect(AUDIO_MEDIA_TYPES).toContain(baseMimeType("audio/ogg; codecs=opus"));
    expect(AUDIO_MEDIA_TYPES).not.toContain("audio/ogg; codecs=opus");
  });

  it("audio has its own 16MB cap; photos keep theirs, and neither list accepts the other", () => {
    expect(MAX_AUDIO_BYTES).toBe(16 * 1024 * 1024);
    expect(MAX_MEDIA_BYTES).toBe(5 * 1024 * 1024);
    for (const t of AUDIO_MEDIA_TYPES) expect(MEDIA_TYPES).not.toContain(t);
    for (const t of MEDIA_TYPES) expect(AUDIO_MEDIA_TYPES).not.toContain(t);
  });

  describe("against a fake Graph", () => {
    beforeEach(() => {
      process.env.WHATSAPP_PHONE_NUMBER_ID = "100000000000001";
      process.env.WHATSAPP_ACCESS_TOKEN = "test-token";
    });
    afterEach(() => vi.unstubAllGlobals());
    const graph = (info: Record<string, unknown>, bytes = Buffer.from("OggS")) =>
      vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).includes("cdn") ? new Response(bytes) : new Response(JSON.stringify({ url: "https://cdn.test/a", ...info })))));

    it("a real voice note's type, codec and all, is accepted as audio", async () => {
      graph({ mime_type: "audio/ogg; codecs=opus", file_size: 4 });
      await expect(downloadWhatsAppMedia("123456789", "audio")).resolves.toMatchObject({ mimeType: "audio/ogg" });
    });

    it("ASKING FOR A PHOTO NEVER ACCEPTS AUDIO, and asking for audio never accepts a photo", async () => {
      graph({ mime_type: "audio/ogg; codecs=opus", file_size: 4 });
      await expect(downloadWhatsAppMedia("123456789")).rejects.toThrow(/Only JPG, PNG or WEBP/);
      graph({ mime_type: "image/jpeg", file_size: 4 });
      await expect(downloadWhatsAppMedia("123456789", "audio")).rejects.toThrow(/audio format can't be read/);
    });

    it("over 16MB is refused for audio; 6MB audio passes where a 6MB photo would not", async () => {
      graph({ mime_type: "audio/ogg", file_size: MAX_AUDIO_BYTES + 1 });
      await expect(downloadWhatsAppMedia("123456789", "audio")).rejects.toThrow(/over 16MB/);
      graph({ mime_type: "audio/ogg", file_size: 6 * 1024 * 1024 });
      await expect(downloadWhatsAppMedia("123456789", "audio")).resolves.toBeTruthy();
      graph({ mime_type: "image/jpeg", file_size: 6 * 1024 * 1024 });
      await expect(downloadWhatsAppMedia("123456789")).rejects.toThrow(/over 5MB/);
    });
  });
});

describe("RULE (a): A BARE SPOKEN YES NEVER DECIDES", () => {
  it("a bare haan right after a card — which, typed, would decide it — asks for the code instead", () => {
    for (const said of ["haan", "Haan ji", "ok kar do", "yes", "nahi"]) {
      const answer = voiceNeedsCode(said, CARD_SHOWN);
      expect(answer, said).toMatch(/By voice I need the code too, so nothing was done yet/);
      expect(answer, said).toContain(`I heard "${said}"`);
    }
  });

  it("with the code spoken, it goes on to the typed path (which reads the code)", () => {
    expect(voiceNeedsCode("haan 3A4F", CARD_SHOWN)).toBeNull();
  });

  it("not a decision at all, or no card just shown — it goes on as conversation", () => {
    expect(voiceNeedsCode("Lavender ka price 599 kar do", CARD_SHOWN)).toBeNull();
    expect(voiceNeedsCode("haan", "Kaunsa product?")).toBeNull();
    expect(voiceNeedsCode("haan", null)).toBeNull();
  });
});

describe("RULE (b): WHAT WAS HEARD IS SAID BACK", () => {
  it("before money, and before high or critical actions — and before anything unclassified", () => {
    expect(needsEcho({ action_type: "send_email", amount: null })).toBe(true); // high
    expect(needsEcho({ action_type: "activate_ad_campaign", amount: null })).toBe(true); // critical
    expect(needsEcho({ action_type: "change_campaign_targeting", amount: 250 })).toBe(true); // an amount
    expect(needsEcho({ action_type: "no_such_action", amount: null })).toBe(true);
    expect(needsEcho({ action_type: "change_campaign_targeting", amount: null })).toBe(false); // medium, no amount
  });

  it("says the words, and only the words", () => {
    expect(heardLine("  Lavender ka price 599 kar do ")).toBe('🎤 I heard: "Lavender ka price 599 kar do"');
    expect(heardLine("x".repeat(900)).length).toBeLessThan(530);
  });
});

describe("transcribing", () => {
  const audio = { bytes: Buffer.from("OggS-voice"), mimeType: "audio/ogg" };
  const ctx = { supabase: {}, dealershipId: "biz-1" };
  const gemini = (reply: unknown, status = 200) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify(status === 200 ? { candidates: [{ content: { parts: [{ text: typeof reply === "string" ? reply : JSON.stringify(reply) }] } }], usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 20 } } : { error: { message: "quota" } }),
          { status }
        )
      )
    );
  beforeEach(() => {
    process.env.GEMINI_API_KEY = "test-key";
    logged.length = 0;
  });
  afterEach(() => vi.unstubAllGlobals());

  it("returns the words when the model is sure, and logs what the call cost", async () => {
    gemini({ clear: true, heard: "  Lavender ka   price 599 kar do " });
    expect(await transcribeVoiceNote(audio, ctx)).toEqual({ ok: true, text: "Lavender ka price 599 kar do" });
    expect(logged).toEqual([[ctx.supabase, "biz-1", "whatsapp_voice_note", 400, 20]]);
  });

  it.each([
    ["hi", "नेहा से 12 दिसंबर को ₹2,450 की रसीद पूछो।"],
    ["en", "Ask Neha about invoice A-29 on 12 December for ₹2,450."],
    ["hinglish", "Neha से order A-29 का ₹2,450 check करवाओ।"],
  ])("keeps web %s language and business details in the transcript", async (language, heard) => {
    gemini({ clear: true, heard, language });
    const wav = { ...audio, mimeType: "audio/wav" };
    expect(await transcribeVoiceNote(wav, ctx, { surface: "web", signal: new AbortController().signal }))
      .toEqual({ ok: true, text: heard, language });
    expect(logged).toEqual([[ctx.supabase, "biz-1", "web_voice_note", 400, 20]]);
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(String(url)).not.toContain("key=");
    expect(new Headers(init?.headers).get("x-goog-api-key")).toBe("test-key");
    expect(String(init?.body)).toContain("Do not resolve");
  });

  it("ANYTHING SHORT OF clear: true IS UNCLEAR — nothing is acted on", async () => {
    for (const reply of [{ clear: false, heard: "haan" }, { heard: "haan" }, { clear: "yes", heard: "haan" }, { clear: true, heard: "   " }]) {
      gemini(reply);
      expect(await transcribeVoiceNote(audio, ctx), JSON.stringify(reply)).toEqual({ ok: false, reason: "unclear" });
    }
  });

  it("a refused or unreadable call fails — and is still logged when Google says what it cost", async () => {
    gemini("not json at all");
    expect(await transcribeVoiceNote(audio, ctx)).toEqual({ ok: false, reason: "failed" });
    expect(logged.length).toBe(1);
    gemini({}, 429);
    expect(await transcribeVoiceNote(audio, ctx)).toEqual({ ok: false, reason: "failed" });
  });

  it("no key, or a note too big to send inline: refused before any call", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    delete process.env.GEMINI_API_KEY;
    expect(await transcribeVoiceNote(audio, ctx)).toEqual({ ok: false, reason: "not_configured" });
    process.env.GEMINI_API_KEY = "test-key";
    expect(await transcribeVoiceNote({ bytes: Buffer.alloc(MAX_TRANSCRIBE_BYTES + 1), mimeType: "audio/ogg" }, ctx)).toEqual({ ok: false, reason: "too_long" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("calls the model Google named as the replacement, not the retired one", async () => {
    expect(MODEL).toBe("gemini-3.8-flash");
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (seen.push(String(url)), new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"clear":true,"heard":"x"}' }] } }] })))));
    await transcribeVoiceNote(audio, ctx);
    expect(seen[0]).toContain("/models/gemini-3.8-flash:generateContent");
    expect(seen[0]).not.toContain("gemini-2.5-flash");
  });

  it("the prompt asks for Roman script and digits, and names no business", () => {
    const src = code("src/lib/ai/transcribe.ts");
    expect(src).toMatch(/Write ALL of it in Latin \(Roman\) letters/);
    expect(src).toMatch(/Write numbers, prices and quantities as digits/);
  });
});

describe("the webhook route", () => {
  const route = () => code("src/app/api/webhooks/whatsapp/route.ts");
  const fn = (name: string, next: string) => {
    const s = route();
    const start = s.indexOf(`async function ${name}(`);
    const end = s.indexOf(next, start + 1);
    expect(start, name).toBeGreaterThan(-1);
    expect(end, name).toBeGreaterThan(start);
    return s.slice(start, end);
  };

  it("RULE (a) RUNS BEFORE THE TYPED DECISION PATH, and only for voice", () => {
    const s = fn("handleOneMessage", "async function handleOneTap(");
    const guard = s.indexOf("if (opts.isVoice) {");
    const ask = s.indexOf("const needCode = voiceNeedsCode(text, await lastSaidInWhatsAppChat(supabase, phone));");
    const parse = s.indexOf("const reply = parseDecision(text);");
    expect(guard).toBeGreaterThan(-1);
    expect(ask).toBeGreaterThan(guard);
    expect(parse).toBeGreaterThan(ask);
    expect(s.slice(ask, parse)).toMatch(/if \(needCode\) \{[\s\S]*?return;\s*\}/);
  });

  it("RULE (b) IS SAID BEFORE THE DECISION, and above cards a voice turn made", () => {
    const s = fn("handleOneMessage", "async function handleOneTap(");
    // Through tell(), so the echo is remembered like every reply in that branch.
    const echo = s.indexOf("if (opts.isVoice && needsEcho(approval)) await tell(heardLine(text));");
    expect(echo).toBeGreaterThan(-1);
    expect(echo).toBeLessThan(s.indexOf("applyApprovalDecision("));
    const cardEcho = s.indexOf("if (opts.isVoice && (previews.length || cardsForWhatsApp(result.artifacts as any[]))) {");
    expect(cardEcho).toBeGreaterThan(-1);
    expect(cardEcho).toBeLessThan(s.indexOf("const shown = await sendPostPreviews("));
    expect(cardEcho).toBeLessThan(s.indexOf("await sendWhatsAppText(phone, result.reply);"));
  });

  it("A VOICE NOTE IS HANDLED AS TYPED WORDS — no voice-only way to act", () => {
    const s = fn("handleOneVoice", "async function firstPhotoOnWhatsApp(");
    expect(s).toMatch(/await handleOneMessage\(note\.phone, heard\.text, supabase, \{ isVoice: true \}\);/);
    expect(s).not.toMatch(/applyApprovalDecision|runMasterBrainChat|resolvePending/);
  });

  it("only the verified owner on a plan with WhatsApp — checked before anything is downloaded or paid for", () => {
    const s = fn("handleOneVoice", "async function firstPhotoOnWhatsApp(");
    expect(s).toMatch(/\.eq\("owner_whatsapp_number", note\.phone\)\s*\.eq\("owner_whatsapp_verified", true\)/);
    const owner = s.indexOf("if (!dealership) {");
    const plan = s.indexOf('if (!hasFeature(limits, "whatsappAutomation")) {');
    const download = s.indexOf('downloadWhatsAppMedia(note.mediaId, "audio")');
    expect(owner).toBeGreaterThan(-1);
    expect(owner).toBeLessThan(plan);
    expect(plan).toBeLessThan(download);
  });

  it("forwarded audio is never downloaded or acted on; an unclear note is said so", () => {
    const s = fn("handleOneVoice", "async function firstPhotoOnWhatsApp(");
    const forwarded = s.indexOf("if (!note.recorded) {");
    expect(forwarded).toBeGreaterThan(-1);
    expect(forwarded).toBeLessThan(s.indexOf('downloadWhatsAppMedia(note.mediaId, "audio")'));
    expect(s.slice(forwarded, s.indexOf('downloadWhatsAppMedia(note.mediaId, "audio")'))).toMatch(/await sendWhatsAppText\(note\.phone, FORWARDED_AUDIO\);[\s\S]*?return;/);
    expect(s).toMatch(/if \(!heard \|\| !heard\.ok\) \{[\s\S]*?await sendWhatsAppText\(note\.phone, said\);[\s\S]*?return;\s*\}/);
    expect(FORWARDED_AUDIO).toMatch(/haven't acted on it/);
    expect(UNCLEAR_VOICE).toMatch(/haven't done anything/);
  });

  it("OUR FAILURE IS NEVER BLAMED ON THE RECORDING — only an unclear transcript says 'unclear' (29 Nov 2026: a 404 was told to the owner as his voice)", () => {
    const s = fn("handleOneVoice", "async function firstPhotoOnWhatsApp(");
    expect(s).toMatch(/const said = heard && !heard\.ok && heard\.reason === "unclear" \? UNCLEAR_VOICE : VOICE_NOT_READ;/);
    expect(s).not.toMatch(/sendWhatsAppText\(note\.phone, UNCLEAR_VOICE\)/);
    expect(VOICE_NOT_READ).toMatch(/on my side, not your recording/);
    expect(VOICE_NOT_READ).toMatch(/haven't done anything/);
  });

  it("voice notes are read only from Meta", () => {
    expect(route()).toMatch(/const voices = provider === "meta" \? readVoiceMessages\(body\) : \[\];\s*for \(const note of voices\) \{\s*await handleOneVoice\(note, supabase\);/);
  });
});
