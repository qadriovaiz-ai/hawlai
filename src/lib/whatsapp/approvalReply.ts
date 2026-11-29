// Approving from WhatsApp, without ever guessing which one — H2.
//
// The owner asked to approve from his phone, and decided — with the
// trade in front of him — that this includes the critical tier:
// spending, sending, publishing. That decision is what makes
// everything below a safety control rather than a convenience.
//
// ─────────────────────────────────────────────────────────────────────
// A BARE "YES" MUST NEVER DECIDE SOMETHING WE PICKED
// ─────────────────────────────────────────────────────────────────────
//
// On the dashboard the owner presses a button attached to a card: the
// thing he is approving is the thing under his finger. A WhatsApp
// message has no such attachment, and "haan" arriving two minutes after
// two notifications is a sentence, not a choice.
//
// A POSITION WOULD NOT FIX IT. "APPROVE 2" looks unambiguous and is
// not: the second item in a list he saw this morning is a different row
// by lunchtime, and with the critical tier included that difference
// spends money. So the reference is the approval's OWN identity, which
// nothing can reorder.
//
// ONE EXCEPTION, AND IT IS STRUCTURAL RATHER THAN LENIENT. When exactly
// ONE approval is pending there is nothing to confuse it with, so a
// bare yes is as attached as a button press. With two or more, a bare
// yes gets the list back and decides nothing — the product asks rather
// than guesses, which is the same rule the rest of it follows.
//
// ─────────────────────────────────────────────────────────────────────
// SAYING NO IS NEVER THE SLOW PATH
// ─────────────────────────────────────────────────────────────────────
//
// Switching an automation OFF is ungated throughout this codebase
// because the safe direction must not be the difficult one. Rejecting
// follows it: it needs no authority check, it is accepted in the same
// breath as an approval, and an ambiguous rejection is still refused
// only because rejecting the WRONG thing is its own harm.

/** How many characters of an approval's id identify it in a message. */
export const CODE_CHARS = 4;

/** One pending approval, as far as this file cares. */
export type PendingApproval = {
  id: string;
  action_type?: string | null;
  amount?: number | null;
};

/**
 * The short reference the owner types back.
 *
 * TAKEN FROM THE ROW'S OWN ID, so it means the same thing tomorrow, in
 * a different order, after three more arrive. Uppercase because it is
 * read off a phone screen and typed by a person — and matching is
 * case-insensitive anyway.
 */
export function approvalCode(id: string): string {
  return String(id ?? "").replace(/-/g, "").slice(0, CODE_CHARS).toUpperCase();
}

/**
 * The approval cards a chat turn created, as WhatsApp can show them —
 * E2 of docs/PLAN-INSTAGRAM-STORE-AND-PRODUCT-EDITS.md, 28 Nov 2026.
 *
 * THE GAP THIS CLOSES. On the web a card sits in the chat with its
 * buttons. WhatsApp has no card: the chat's reply ("approve it on the
 * card") arrived alone, and the owner had no CODE to type — so a price
 * change asked for over WhatsApp could never be approved from WhatsApp,
 * though "haan CODE" was built for exactly that. Each card now becomes
 * one line with its code and what it will do, in the card's own words.
 *
 * Null when the turn made no card.
 *
 * THE CARD'S OWN LINE FIRST (8C68, 28 Nov 2026). A product-edit card had
 * no `confirm`, so WhatsApp printed its label — "Price change
 * requested" — and the owner was asked to approve without knowing which
 * product or which numbers. `cardLine` carries the preview's summary.
 */
type CardArtifact = {
  approval?: { id: string } | null;
  cardLine?: string | null;
  confirm?: string | null;
  label?: string | null;
  publish?: { target?: string; label?: string; payload?: Record<string, unknown> } | null;
};

/**
 * A SOCIAL POST'S CARD, as WhatsApp can show it — S3 of
 * docs/PLAN-WHATSAPP-SOCIAL-POSTS.md, 29 Nov 2026. That card keeps its own
 * Publish button on the dashboard, so its approval rides on the button's
 * payload rather than as `approval`; WhatsApp never saw it, and the owner
 * got no code. Read from there, and said as: where it goes, and whether the
 * photo sent just before goes with it.
 */
export function socialPostCard(a: CardArtifact): { id: string; line: string; imageUrl: string | null } | null {
  if (a?.publish?.target !== "social_post") return null;
  const id = a.publish.payload?.approval_id;
  if (typeof id !== "string" || !id.trim()) return null;
  const imageUrl = typeof a.publish.payload?.image_url === "string" && a.publish.payload.image_url ? String(a.publish.payload.image_url) : null;
  const where = String(a.publish.label ?? "Publish").replace(/^Publish to /, "Post to ");
  return { id, imageUrl, line: `${where} — the words above${imageUrl ? ", with the photo above" : ""}, exactly as shown.` };
}

export function cardsForWhatsApp(artifacts: CardArtifact[]): string | null {
  const cards = (artifacts ?? [])
    .map((a) => {
      if (a?.approval?.id) {
        const what = String(a.cardLine || a.confirm || a.label || "the change above").replace(/\s+/g, " ").trim();
        return { id: a.approval.id, what };
      }
      // A social post is NOT listed here: its own message carries its photo,
      // its exact words and its code together (lib/whatsapp/postPreview).
      return null;
    })
    .filter((c): c is { id: string; what: string } => Boolean(c));
  if (!cards.length) return null;
  const lines = cards.map((c) => `• ${approvalCode(c.id)}: ${c.what.length > 300 ? `${c.what.slice(0, 299)}…` : c.what}`);
  const code = approvalCode(cards[0].id);
  return `Waiting for your OK:\n${lines.join("\n")}\n\nReply "haan ${code}" to approve, or "nahi ${code}" to reject. Nothing changes until you do.`;
}

/**
 * The model's reply, minus any line telling the owner how to approve.
 *
 * CODES COME ONLY FROM CODE — 29 Nov 2026. The chat's own reply said
 * 'Approve with "haan 5999f96d"' while the card under it said 380C: the
 * model had cut the PRICE-CHANGE TASK's id to eight characters, not the
 * approval's (for the next card it cut the approval's — a different id each
 * time). Typed back, it matched nothing. The model reads full ids in tool
 * results and "haan CODE" lines in its own history, and nothing stopped it
 * writing its own. So when a turn made a card, the card — written by code,
 * the same as a post's (lib/whatsapp/postPreview) — is the only place a
 * code or an approve instruction appears.
 *
 * A LINE GOES WHEN IT: names a decision word right before something that
 * looks like a code ("haan 5999f96d", "approve 380C", "code: C783"), or
 * tells the owner what to send to approve ("Approve with…", "reply haan…").
 * Everything else stays — the product, the numbers, the question.
 */
// THE CODE MUST HOLD A DIGIT: "no added cost" is a sentence, and "added"
// is five hex letters. Every code seen (380C, C783, 2210, 5999f96d) has one;
// an all-letter one slipping through leaves a confusing line, never an action.
const CODE_AFTER_WORD = /\b(?:haan|haa|nahi|nahin|yes|no|ok|approve|approved|reject|code)\b[\s"'*`“”‘’:()-]*(?=[0-9a-f]{0,7}\d)[0-9a-f]{4,8}\b/i;
// Three orders: "approve with …", "reply … haan", and Hinglish's verb-last
// "… haan bhejiye" (29 Nov 2026).
const HOW_TO_DECIDE = /\b(?:approve|reject)\s+(?:it\s+|this\s+|karne\s+ke\s+liye\s+)?(?:with|by\s+(?:replying|typing|sending))\b|\b(?:reply|type|send|bhejo|bhejiye|likho|likhiye)\b[^\n]{0,40}["'*“”]?\b(?:haan|nahi)\b|\b(?:haan|nahi)\b["'*“”]?\s+(?:bhejo|bhejiye|bhej\s+do|likho|likhiye|likh\s+do|type\s+karo|reply\s+karo)\b/i;

export function withoutApprovalInstructions(reply: string): string {
  const kept = String(reply ?? "")
    .split("\n")
    .filter((line) => !CODE_AFTER_WORD.test(line) && !HOW_TO_DECIDE.test(line));
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * What the owner's message is asking for.
 *
 * DELIBERATELY NARROW. Anything that is not plainly an approval
 * instruction returns null and the message goes to Master Chat as
 * usual — this must never swallow an ordinary sentence that happens to
 * contain "no".
 *
 * Hindi and English both, because the owner writes both in the same
 * message and a product that only understood one would be telling him
 * which language to approve in.
 */
export type ApprovalReply = { decision: "approved" | "rejected"; code: string | null };

// NOT ANCHORED TO THE START, because "A3F2 haan" and "haan A3F2" are
// the same intention and a shopkeeper will write both. The length limit
// above is what keeps this narrow, not where the word happens to sit.
const APPROVE = /\b(?:approve|haan|haa|ha|yes|ok|okay|theek|thik|sahi|done)\b/i;
const REJECT = /\b(?:reject|nahi|nahin|na|no|cancel|mat|ruko|rehne)\b/i;

export function parseApprovalReply(text: string | null | undefined): ApprovalReply | null {
  const raw = String(text ?? "").trim();
  if (!raw) return null;
  // ONE SHORT INSTRUCTION, NOT A SENTENCE. "no, the blue one is wrong"
  // is a reply to a conversation, not a rejection of an approval, and
  // treating it as one would decide something nobody decided.
  if (raw.split(/\s+/).length > 3) return null;

  const yes = APPROVE.test(raw);
  const no = REJECT.test(raw);
  // BOTH WORDS IN ONE SHORT MESSAGE IS NOT A DECISION. "haan nahi" is
  // somebody changing their mind mid-sentence, and taking whichever the
  // pattern happened to see first would be deciding it for them.
  if (yes === no) return null;
  const decision = yes ? "approved" : "rejected";

  // A code if one was given — anywhere in the message, because "haan
  // A3F2" and "A3F2 haan" are the same intention.
  const code = raw.match(/\b[0-9a-f]{4,8}\b/i);
  return { decision, code: code ? code[0].toUpperCase() : null };
}

/** Why a message could not be pinned to exactly one approval. */
export type UnresolvedReason = "none_pending" | "ambiguous" | "unknown_code" | "many_match";

export type Resolution =
  | { ok: true; approval: PendingApproval }
  | { ok: false; reason: UnresolvedReason };

/**
 * Which approval the message means, or why that cannot be said.
 *
 * NEVER RETURNS A BEST GUESS. Every failure here becomes a question
 * back to the owner, which costs him one message; the alternative costs
 * him whatever the wrong approval did.
 */
export function resolveApproval(
  pending: PendingApproval[] | null | undefined,
  reply: ApprovalReply
): Resolution {
  const rows = (pending ?? []).filter((r) => r && typeof r.id === "string" && r.id);
  if (!rows.length) return { ok: false, reason: "none_pending" };

  if (!reply.code) {
    // THE ONE-PENDING EXCEPTION. Nothing to confuse it with.
    if (rows.length === 1) return { ok: true, approval: rows[0] };
    return { ok: false, reason: "ambiguous" };
  }

  const code = reply.code.toUpperCase();
  const matches = rows.filter((r) => approvalCode(r.id) === code.slice(0, CODE_CHARS));
  if (!matches.length) return { ok: false, reason: "unknown_code" };
  // TWO ROWS SHARING A PREFIX IS RARE AND NOT IMPOSSIBLE, and a coin
  // toss between them is exactly what this file exists to avoid.
  if (matches.length > 1) return { ok: false, reason: "many_match" };
  return { ok: true, approval: matches[0] };
}

/** How one pending approval reads in a message. */
export function describeApproval(approval: PendingApproval): string {
  const what = String(approval.action_type ?? "")
    .replace(/_/g, " ")
    .trim();
  const amount =
    approval.amount !== null && approval.amount !== undefined && Number.isFinite(Number(approval.amount))
      ? ` — ₹${Number(approval.amount)}`
      : "";
  return `${approvalCode(approval.id)}: ${what || "an action"}${amount}`;
}

/**
 * What to say when the message could not be pinned to one approval.
 *
 * IT ALWAYS SAYS WHAT TO TYPE NEXT. "I'm not sure which" with no way
 * forward is the kind of dead end that sends somebody back to a laptop,
 * which is the whole thing this feature exists to avoid.
 */
export function cannotTell(reason: UnresolvedReason, pending: PendingApproval[]): string {
  if (reason === "none_pending") return "Nothing is waiting for your approval right now.";
  const list = pending.map((p) => `• ${describeApproval(p)}`).join("\n");
  if (reason === "unknown_code" || reason === "many_match") {
    return `I couldn't match that code. Here's what's waiting:\n\n${list}\n\nReply with the code, like "haan ${approvalCode(pending[0].id)}".`;
  }
  return `${pending.length} things are waiting, so I don't want to guess which one you mean:\n\n${list}\n\nReply with the code, like "haan ${approvalCode(pending[0].id)}".`;
}
