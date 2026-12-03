export const VOICE_SAMPLE_RATE = 16_000;
export const VOICE_SECONDS = 45;
const WAV_HEADER = 44;
export const MAX_WEB_VOICE_BYTES = WAV_HEADER + VOICE_SECONDS * VOICE_SAMPLE_RATE * 2;

export type VoiceLanguage = "en" | "hi" | "hinglish";

export function voiceLanguage(value: unknown): VoiceLanguage | undefined {
  return value === "en" || value === "hi" || value === "hinglish" ? value : undefined;
}

export function encodeVoiceWav(audio: Pick<AudioBuffer, "numberOfChannels" | "length" | "sampleRate" | "getChannelData">): ArrayBuffer {
  const count = Math.floor(audio.length * VOICE_SAMPLE_RATE / audio.sampleRate);
  if (!audio.numberOfChannels || !Number.isFinite(count) || count < VOICE_SAMPLE_RATE / 4 || count > VOICE_SECONDS * VOICE_SAMPLE_RATE) {
    throw new Error("Record between a quarter of a second and 45 seconds.");
  }
  const channels = Array.from({ length: audio.numberOfChannels }, (_, index) => audio.getChannelData(index));
  const buffer = new ArrayBuffer(WAV_HEADER + count * 2);
  const view = new DataView(buffer);
  const word = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++) view.setUint8(offset + index, value.charCodeAt(index));
  };
  word(0, "RIFF");
  view.setUint32(4, buffer.byteLength - 8, true);
  word(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, VOICE_SAMPLE_RATE, true);
  view.setUint32(28, VOICE_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  word(36, "data");
  view.setUint32(40, count * 2, true);
  const ratio = audio.sampleRate / VOICE_SAMPLE_RATE;
  for (let index = 0; index < count; index++) {
    const start = Math.floor(index * ratio);
    const end = Math.max(start + 1, Math.floor((index + 1) * ratio));
    let sum = 0;
    for (const channel of channels) for (let frame = start; frame < end; frame++) sum += channel[frame];
    const sample = Math.max(-1, Math.min(1, sum / ((end - start) * channels.length)));
    view.setInt16(WAV_HEADER + index * 2, sample * (sample < 0 ? 32768 : 32767), true);
  }
  return buffer;
}

export function isWebVoiceWav(bytes: Uint8Array) {
  if (bytes.length < WAV_HEADER + VOICE_SAMPLE_RATE / 2 || bytes.length > MAX_WEB_VOICE_BYTES || bytes.length % 2 !== 0) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(0) === 0x52494646 && view.getUint32(4, true) === bytes.length - 8
    && view.getUint32(8) === 0x57415645 && view.getUint32(12) === 0x666d7420 && view.getUint32(16, true) === 16
    && view.getUint16(20, true) === 1 && view.getUint16(22, true) === 1 && view.getUint32(24, true) === VOICE_SAMPLE_RATE
    && view.getUint32(28, true) === VOICE_SAMPLE_RATE * 2 && view.getUint16(32, true) === 2 && view.getUint16(34, true) === 16
    && view.getUint32(36) === 0x64617461 && view.getUint32(40, true) === bytes.length - WAV_HEADER;
}

export function isSpokenDecision(text: string) {
  return /^(?:(?:yes|no|haan|han|nahi|nahin|approve|approved|reject|decline|confirm|go ahead|send it|kar do|हाँ|हां|नहीं|मंज़ूर|मंजूर|कर दो|भेज दो)(?:\s+[A-F0-9]{4})?)[.!?।\s]*$/iu.test(text.trim());
}

const VOICE_TOOLS = new Set([
  "get_employee_briefing", "prepare_employee_work", "get_employee_progress",
  "get_follow_up_reminders", "get_website_analytics", "get_analytics_summary",
  "get_report_links", "get_growth_report", "diagnose_business", "read_page",
  "generate_email", "generate_whatsapp", "assign_task", "set_goal", "remember_insight",
  "send_email", "trigger_call",
  "get_business_agenda", "record_business_commitment", "get_order_receivables",
  "get_customer_followups", "prepare_business_followup", "research_business_sources", "prepare_business_quote",
  "prepare_browser_task",
]);

export const voiceToolAllowed = (toolName: string) => VOICE_TOOLS.has(toolName);

export function speechText(markdown: string) {
  return markdown.replace(/```[\s\S]*?```/g, "").replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/https?:\/\/\S+/g, "")
    .replace(/^[\s#>*-]+/gm, "").replace(/[*_`]+/g, "").replace(/\s+/g, " ").trim();
}

export function speechVoice<T extends { lang: string; localService: boolean }>(voices: readonly T[], reply: string, hint?: VoiceLanguage) {
  const script = /[\u0900-\u097f]/u.test(reply);
  const romanHindi = (hint === "hi" || hint === "hinglish") && /\b(?:aap|hai|hain|nahi|karein|ke liye|taiyaar|abhi|kal|karna)\b/iu.test(reply);
  const preferred = script || romanHindi ? "hi-IN" : "en-IN";
  const local = voices.filter(({ localService }) => localService);
  const matching = local.find(({ lang }) => lang.toLowerCase() === preferred.toLowerCase())
    ?? local.find(({ lang }) => lang.toLowerCase().startsWith(preferred.slice(0, 2)));
  return matching ?? (script ? undefined : local.find(({ lang }) => lang.toLowerCase() === "en-in")
    ?? local.find(({ lang }) => lang.toLowerCase().startsWith("en")));
}
