// Sending through Meta's WhatsApp Cloud API, directly.
//
// The same three jobs `gupshupClient.ts` does, against Meta instead of
// a reseller. Gupshup is kept rather than deleted — a BSP is a real
// fallback if a direct integration is ever rate-limited or suspended —
// so this sits beside it and `client.ts` chooses between them.
//
// SESSION MESSAGES, AND ONE TEMPLATE PATH. Free-form text and images
// are replies inside the 24-hour window after the person messaged
// Hawlai first; `channelRules` holds that to the inbound webhook. The
// template sender below is the only shape Meta accepts outside the
// window, and `channelRules` holds IT to its own, separate list —
// since 28 November 2026, the seller's order notice (WA-T).
//
// ──────────────────────────────────────────────────────────────────
// THE SENDER IS AN ID, NOT A PHONE NUMBER, and this is the mistake
// worth naming before anything else. Gupshup's `source` is the
// business's number in digits. Meta's path segment is
// `PHONE_NUMBER_ID` — an opaque numeric id from the app's WhatsApp
// setup screen, which looks enough like a phone number that pasting
// the real one is the obvious error. It fails as a 400 from Graph
// with an "Unsupported post request" message that names an object id,
// not a phone number, so the error does not point at the cause.
// `describeSendFailure` surfaces Meta's own words for that reason.
//
// UNVERIFIED AGAINST A LIVE API. Written from Meta's documented Cloud
// API shape and nothing else, because there is no token yet. The
// calibration for what that costs is in this repo: the Shopify
// adapter needed FOUR corrections after meeting a real store, three
// invisible to a green suite; the WordPress adapter, probed against a
// live site before a line was written, needed none. So this is M1 and
// the live run is M4 — see docs/RESEARCH-WHATSAPP-META-DIRECT.md.
// ──────────────────────────────────────────────────────────────────

/**
 * The Graph version, pinned.
 *
 * Meta deprecates versions on a schedule, and an unpinned call silently
 * changes behaviour the day they roll one. Pinned here rather than in
 * an env var because a version is a code-level compatibility claim: the
 * payload shapes below were written against THIS one, and moving it is
 * a change that should be read and tested, not configured.
 */
const GRAPH_VERSION = "v21.0";

type MetaConfig = { phoneNumberId: string; accessToken: string };

function getConfig(): MetaConfig {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  if (!phoneNumberId || !accessToken) {
    // THE SAME SHAPE AS gupshupClient's refusal: throw rather than
    // return null, so a caller cannot mistake "not configured" for
    // "sent". The message names both variables because a half-set pair
    // is the common case.
    throw new Error(
      "WhatsApp isn't set up for Meta yet — WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN aren't configured."
    );
  }
  return { phoneNumberId, accessToken };
}

/**
 * Meta's own words when a send fails.
 *
 * Graph answers errors as `{ error: { message, type, code, fbtrace_id } }`
 * and the message is written for a developer — "(#131030) Recipient
 * phone number not in allowed list" tells you the test number is not
 * registered; "400" does not. The fbtrace_id is what Meta support asks
 * for, so it travels too.
 *
 * NEVER THE TOKEN, and never the message body.
 */
function describeSendFailure(status: number, body: string): string {
  try {
    const parsed = JSON.parse(body);
    const err = parsed?.error;
    if (err?.message) {
      const code = err.code ? ` [${err.code}${err.error_subcode ? `/${err.error_subcode}` : ""}]` : "";
      const trace = err.fbtrace_id ? ` (fbtrace ${err.fbtrace_id})` : "";
      return `Meta refused the message${code}: ${err.message}${trace}`;
    }
  } catch {
    // Not JSON. A gateway or a WAF in front of Graph answers with
    // HTML, and quoting a page of it at the owner helps nobody.
  }
  return `Meta refused the message (HTTP ${status}).`;
}

async function post(body: Record<string, unknown>): Promise<any> {
  const { phoneNumberId, accessToken } = getConfig();
  const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    // `messaging_product` IS REQUIRED on every Cloud API send and is
    // the field most often forgotten — Graph rejects the whole call
    // without it, with a message about a missing parameter rather than
    // about WhatsApp.
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...body }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(describeSendFailure(res.status, text));
  try {
    return JSON.parse(text);
  } catch {
    // A 200 that is not JSON means something answered in front of
    // Graph. It is NOT a successful send, and returning {} would let
    // the caller report one that never happened.
    throw new Error("Meta's API answered, but not with a result we could read.");
  }
}

export async function sendWhatsAppText(destination: string, text: string) {
  // `preview_url: false` deliberately. A link preview is rendered by
  // Meta from whatever the URL resolves to at send time, which for an
  // approval card means an unrelated image can appear under a decision
  // the owner is about to take.
  return post({ to: destination, type: "text", text: { preview_url: false, body: text } });
}

/**
 * A template variable Meta will accept, or a refusal before anything is
 * sent.
 *
 * META REFUSES A BAD VARIABLE AT SEND TIME, not at approval — a newline,
 * a tab, four consecutive spaces, or an empty value. The template passes
 * review either way. So the value is collapsed to one line and capped
 * here rather than trusted. Restored 28 November 2026 from the H3-b
 * version deleted in 49cf3d8f, unchanged.
 */
export function templateVariable(value: string, limit = 600): string {
  const flat = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!flat) throw new Error("A WhatsApp template variable came out empty, so nothing was sent.");
  return flat.length > limit ? `${flat.slice(0, limit - 1).trimEnd()}…` : flat;
}

/**
 * A template message — the only thing Meta accepts outside the 24-hour
 * session window.
 *
 * WHY IT EXISTS AGAIN: WA-T, 28 November 2026. The seller is told about
 * a new Instagram order and asked whether the payment arrived, and the
 * seller has usually not written to Hawlai in the last 24 hours.
 * `channelRules` constrains this function to its own list of callers.
 *
 * PARAMETER ORDER IS THE CALLER'S, AND IT IS POSITIONAL. {{1}}, {{2}},
 * {{3}} are filled in array order, and a count that does not match the
 * APPROVED body is Graph error 132000 — not a message about the thing
 * that is actually wrong. The approved body is the contract; this
 * function does not know it.
 *
 * QUICK-REPLY PAYLOADS ARE SET PER SEND, one per button, in the
 * template's own button order — buttons are addressed by index. That is
 * what lets a tap be trusted: it comes back carrying exactly what was
 * put here (an order id), so the reply never has to guess which order
 * it is about.
 */
export async function sendWhatsAppTemplate(
  destination: string,
  template: { name: string; language?: string; variables: string[]; buttonPayloads?: string[] }
) {
  const parameters = template.variables.map((value) => ({ type: "text", text: templateVariable(value) }));
  const buttons = (template.buttonPayloads ?? []).map((payload, index) => ({
    type: "button",
    sub_type: "quick_reply",
    index: String(index),
    parameters: [{ type: "payload", payload: templateVariable(payload, 128) }],
  }));

  return post({
    to: destination,
    type: "template",
    template: {
      name: template.name,
      // Pinned per call rather than defaulted globally: a template is
      // approved per language, and sending `en` against an `en_US`
      // approval fails as "template not found" — which reads like the
      // template was never approved at all.
      language: { code: template.language ?? "en" },
      components: [...(parameters.length ? [{ type: "body", parameters }] : []), ...buttons],
    },
  });
}

/** The photo types and size a product image may be (the Products tab's own limits). */
export const MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const MAX_MEDIA_BYTES = 5 * 1024 * 1024;

/**
 * A photo someone sent the business's WhatsApp number — W1, 28 Nov 2026.
 *
 * READING, NOT SENDING: two GETs (the media's URL, then its bytes), both
 * with the WhatsApp token. Meta's media URLs are short-lived and need that
 * token, so the bytes are fetched here and stored by the caller. Refuses
 * anything that isn't a JPG, PNG or WEBP under 5MB. UNVERIFIED against
 * the live API: written from Meta's documented media endpoints.
 */
/**
 * The audio a voice note may be — 29 Nov 2026. Meta's own list of
 * supported audio types, and its 16MB audio cap, which is separate from
 * (and larger than) the photo cap above. A voice note arrives as
 * "audio/ogg; codecs=opus": THE CODEC PARAMETER IS WHY these are matched
 * on the base type, never by comparing the whole string, or every real
 * voice note would be refused.
 */
export const AUDIO_MEDIA_TYPES = ["audio/ogg", "audio/opus", "audio/aac", "audio/amr", "audio/mpeg", "audio/mp4"];
export const MAX_AUDIO_BYTES = 16 * 1024 * 1024;

/** The base type of a MIME string: "audio/ogg; codecs=opus" → "audio/ogg". */
export function baseMimeType(mime: unknown): string {
  return String(mime ?? "").split(";")[0].trim().toLowerCase();
}

/**
 * A file someone sent the business's WhatsApp number: a PHOTO (W1, 28 Nov
 * 2026) or, since 29 Nov 2026, a VOICE NOTE. Each kind keeps its own types
 * and its own cap — asking for a photo never accepts audio, and the reverse.
 */
export async function downloadWhatsAppMedia(mediaId: string, kind: "photo" | "audio" = "photo"): Promise<{ bytes: Buffer; mimeType: string }> {
  const noun = kind === "audio" ? "voice note" : "photo";
  if (!/^\d{5,30}$/.test(String(mediaId ?? ""))) throw new Error(`That ${noun} couldn't be identified.`);
  const types = kind === "audio" ? AUDIO_MEDIA_TYPES : MEDIA_TYPES;
  const cap = kind === "audio" ? MAX_AUDIO_BYTES : MAX_MEDIA_BYTES;
  const tooBig = kind === "audio" ? "The voice note is over 16MB." : "The photo is over 5MB.";
  const { accessToken } = getConfig();
  const meta = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${mediaId}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  const info = await meta.json().catch(() => null);
  if (!meta.ok || typeof info?.url !== "string") throw new Error(`WhatsApp didn't give the ${noun}.`);
  const mimeType = baseMimeType(info.mime_type);
  if (!types.includes(mimeType)) throw new Error(kind === "audio" ? "That audio format can't be read." : "Only JPG, PNG or WEBP photos can be used.");
  if (Number(info.file_size) > cap) throw new Error(tooBig);
  const file = await fetch(info.url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!file.ok) throw new Error(`The ${noun} couldn't be downloaded.`);
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length > cap) throw new Error(tooBig);
  return { bytes, mimeType };
}

/** Meta's limits on a reply-button message (Cloud API, interactive "button"). */
export const BUTTON_LIMITS = { buttons: 3, title: 20, id: 256, body: 1024, footer: 60 } as const;

export type ReplyButtons = {
  body: string;
  footer?: string;
  buttons: { id: string; title: string }[];
};

/**
 * Reply buttons — an approval card the owner can tap (29 Nov 2026).
 *
 * ONLY INSIDE THE 24-HOUR WINDOW, like every free-form send: it is only
 * ever a reply to the owner's own message. Outside it Meta needs a
 * template; nothing sends one for approvals (H3, 24 Nov 2026).
 *
 * LIMITS ARE CHECKED HERE, BEFORE SENDING. Meta refuses an over-long title
 * or body with a 400 that names a parameter path, and a card that silently
 * failed would leave the owner with nothing to answer. The caller falls
 * back to the typed code when this throws.
 *
 * RETURNS META'S OWN ID FOR THE MESSAGE. A tap comes back carrying it as
 * `context.id`, which is what ties the tap to this exact card.
 */
export async function sendWhatsAppButtons(destination: string, card: ReplyButtons): Promise<{ messageId: string }> {
  const buttons = card.buttons ?? [];
  if (!buttons.length || buttons.length > BUTTON_LIMITS.buttons) throw new Error(`A WhatsApp card needs 1-${BUTTON_LIMITS.buttons} buttons.`);
  for (const b of buttons) {
    if (!b.title || b.title.length > BUTTON_LIMITS.title) throw new Error(`A WhatsApp button title must be 1-${BUTTON_LIMITS.title} characters.`);
    if (!b.id || b.id.length > BUTTON_LIMITS.id) throw new Error(`A WhatsApp button id must be 1-${BUTTON_LIMITS.id} characters.`);
  }
  if (!card.body?.trim() || card.body.length > BUTTON_LIMITS.body) throw new Error(`A WhatsApp card's text must be 1-${BUTTON_LIMITS.body} characters.`);
  if (card.footer && card.footer.length > BUTTON_LIMITS.footer) throw new Error(`A WhatsApp card's footer must be at most ${BUTTON_LIMITS.footer} characters.`);

  const sent = await post({
    to: destination,
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: card.body },
      ...(card.footer ? { footer: { text: card.footer } } : {}),
      action: { buttons: buttons.map((b) => ({ type: "reply", reply: { id: b.id, title: b.title } })) },
    },
  });
  const messageId = sent?.messages?.[0]?.id;
  // NO ID, NO CARD. Without it a tap can never be matched to this message,
  // so every tap on it would be refused; saying "sent" would be untrue in
  // the way that matters.
  if (typeof messageId !== "string" || !messageId) throw new Error("Meta sent the card but gave no message id, so its buttons couldn't be trusted.");
  return { messageId };
}

export async function sendWhatsAppImage(destination: string, imageUrl: string, caption?: string) {
  // `link` rather than an uploaded media id: the images this product
  // sends already live at a public storage URL, and uploading them
  // first would be a second round trip and a second thing to clean up.
  return post({
    to: destination,
    type: "image",
    image: { link: imageUrl, ...(caption ? { caption } : {}) },
  });
}
