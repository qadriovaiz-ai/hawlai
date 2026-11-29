// Voice notes from the owner's WhatsApp — 29 November 2026.
//
// A VOICE NOTE IS A TYPED MESSAGE THAT WAS SPOKEN. Once read, its words go
// through exactly the path a typed message takes (handleOneMessage in the
// webhook). There is no voice-only way to do anything. Two rules are added
// for it, because a transcript can be wrong in a way typing can't:
//
// (a) A BARE "HAAN" BY VOICE NEVER DECIDES. Typed, a bare yes is accepted
//     right after a card with a code was shown (isDecisionHere). Spoken, a
//     misheard code fails safe — it matches nothing and the list comes back —
//     but a misheard bare yes is a wrong action nobody can see. So by voice,
//     a decision needs its code, or a tap.
//
// (b) WHAT WAS HEARD IS SAID BACK before anything with money or high risk —
//     even when the code matched. A matching code says nothing about whether
//     the amount in the request was heard right (₹499 heard as ₹599).

import { normalizePhoneNumber } from "./gupshupClient";
import { parseDecision, isDecisionHere } from "./pendingReply";
import { getActionPolicy } from "@/lib/executionPolicy";

export type VoiceMessage = {
  phone: string;
  mediaId: string;
  mimeType: string;
  /** True only for a note RECORDED in the chat. A forwarded audio file is false. */
  recorded: boolean;
};

/** Audio messages in a Meta webhook body. */
export function readVoiceMessages(body: any): VoiceMessage[] {
  const notes: VoiceMessage[] = [];
  for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      if (change?.field && change.field !== "messages") continue;
      for (const m of Array.isArray(change?.value?.messages) ? change.value.messages : []) {
        if (m?.type !== "audio") continue;
        const from = typeof m?.from === "string" ? m.from.trim() : "";
        const mediaId = typeof m?.audio?.id === "string" ? m.audio.id.trim() : "";
        if (!from || !mediaId) continue;
        notes.push({
          phone: normalizePhoneNumber(from),
          mediaId,
          mimeType: typeof m?.audio?.mime_type === "string" ? m.audio.mime_type : "",
          // ONLY `true` IS A RECORDING. Missing or anything else is treated
          // as a forwarded file: someone else's voice is not an instruction.
          recorded: m?.audio?.voice === true,
        });
      }
    }
  }
  return notes;
}

/** Said when audio arrives that wasn't recorded in this chat. */
export const FORWARDED_AUDIO =
  "That looks like a forwarded audio file, so I haven't acted on it. To ask me something by voice, record a voice note here — or just type it.";

/** Said when the words couldn't be made out. Nothing is acted on. */
export const UNCLEAR_VOICE =
  "I couldn't make out that voice note clearly, so I haven't done anything. Please send it again, or type it.";

/**
 * Said when the problem is OURS — the download or the transcription
 * service failed. NOT "unclear": on 29 Nov 2026 a retired model answered
 * 404 twice and the owner was told twice that his recording was unclear,
 * which blamed his voice for our fault and asked him to repeat something
 * that could not have worked.
 */
export const VOICE_NOT_READ =
  "I couldn't read voice notes just now — the problem is on my side, not your recording — so I haven't done anything. Please type it for now.";

/**
 * Rule (a). When a spoken message is a bare yes/no that, typed, would have
 * decided the card just shown — the answer asking for its code instead.
 * Null when it isn't such a message (it then goes on as usual).
 */
export function voiceNeedsCode(transcript: string, lastSaid: string | null): string | null {
  const reply = parseDecision(transcript);
  if (!reply || reply.code) return null;
  if (!isDecisionHere(transcript, reply, lastSaid)) return null;
  const word = reply.decision === "approved" ? "haan" : "nahi";
  return `🎤 I heard "${transcript.trim()}". By voice I need the code too, so nothing was done yet — tap the button on the card, or say "${word}" with the card's code.`;
}

/** The line said back before acting on a voice note (rule b). */
export function heardLine(transcript: string): string {
  const said = transcript.trim();
  return `🎤 I heard: "${said.length > 500 ? `${said.slice(0, 499)}…` : said}"`;
}

/** Rule (b): does deciding this approval by voice need the transcript said back first? */
export function needsEcho(approval: { action_type?: string | null; amount?: number | null }): boolean {
  if (approval.amount !== null && approval.amount !== undefined) return true;
  const risk = getActionPolicy(String(approval.action_type ?? ""))?.riskLevel;
  // An action nobody classified is treated as the riskiest kind.
  return risk === undefined || risk === "high" || risk === "critical";
}
