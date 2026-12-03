import { createServiceClient } from "@/lib/supabase/service";
import { sendWhatsAppText, sendWhatsAppImage, sendWhatsAppButtons, activeProvider, type WhatsAppProvider } from "@/lib/whatsapp/client";
import { readInbound } from "@/lib/whatsapp/inbound";
import { runMasterBrainChat } from "@/lib/agents/masterBrainV2";
import { checkAndRecordMessageUsage } from "@/lib/usage/messageLimits";
import { getDealershipPlanLimits, hasFeature } from "@/lib/plans";
import { applyApprovalDecision } from "@/lib/approvals/decide";
import { describeApproval, cardsForWhatsApp, approvalCode, withoutApprovalInstructions } from "@/lib/whatsapp/approvalReply";
import { approvalCard, postCard, cardTextFromRow, checkTap, parseApprovalTap, readInteractiveTaps, tapAsTyped, storeCardMessageId, type ApprovalRow, type InteractiveTap } from "@/lib/whatsapp/approvalButtons";
import { readVoiceMessages, voiceNeedsCode, heardLine, needsEcho, FORWARDED_AUDIO, UNCLEAR_VOICE, VOICE_NOT_READ, type VoiceMessage } from "@/lib/whatsapp/voiceNote";
import { transcribeVoiceNote } from "@/lib/ai/transcribe";
import { postPreviews, replyBesidePosts, sendPostPreviews, type PostPreview } from "@/lib/whatsapp/postPreview";
import { parseDecision, resolvePending, cannotTell, isDecisionHere, wasJustShown, type Pending } from "@/lib/whatsapp/pendingReply";
import { pendingSuggestionRows, applySuggestionDecision } from "@/lib/whatsapp/suggestionReply";
import { pendingSuggestions } from "@/lib/onboarding/suggestions";
import { verifyWhatsAppSender, describeWhatsAppRejection, whatsappChallenge } from "@/lib/whatsapp/verifySender";
import { recordDeliveryStandalone } from "@/lib/webhooks/deliveryLog";
import { readButtonTaps, handlePaymentTap } from "@/lib/whatsapp/paymentButton";
import { rememberInWhatsAppChat, lastSaidInWhatsAppChat } from "@/lib/whatsapp/sessionHistory";
import { readPhotoMessages, type PhotoMessage } from "@/lib/whatsapp/photoProduct";
import { handleProductPhoto, answerWaitingPhoto, keepWaitingPhoto } from "@/lib/catalog/productPhotoTurn";
import { downloadWhatsAppMedia } from "@/lib/whatsapp/metaClient";
import { readMessageIds, claimDelivery, afterResponse } from "@/lib/whatsapp/deliveryOnce";
import { NextResponse } from "next/server";

export const maxDuration = 300; // Master Chat's tool loop can take a while, same reasoning as the web route

// WHERE THE PAYLOAD SHAPE LIVES NOW: src/lib/whatsapp/inbound.ts.
//
// `extractIncoming` used to sit here — built against Gupshup's
// documented v2 format, with its own comment admitting it had never
// met live traffic and tried "a couple of plausible field paths". That
// is a reasonable way to ship ahead of credentials and a bad way to
// keep running once there are two providers whose shapes overlap.
//
// It moved out on 23 November 2026 so it could be tested: nothing
// executes this route's POST, and a pure function is the only part of
// this file that can be checked exhaustively.

/**
 * One message, start to finish.
 *
 * EXTRACTED 23 NOVEMBER 2026, because Meta batches: `messages` is an
 * array, and the version of this route that read [0] would have
 * dropped the rest — possibly the "APPROVE 2" that mattered.
 *
 * Every exit here is "done with THIS message", not "done with the
 * request", which is why they are bare returns. The conversion was
 * checked by the compiler rather than by eye: a missed
 * `return NextResponse.json(...)` is a NextResponse where void is
 * expected, and nothing in this file is covered by a test that
 * executes it.
 */
/**
 * How a message reached handleOneMessage, when it wasn't typed.
 *
 * `isVoice`: the words are a transcript (voice rules a and b apply). A tap
 * needs no flag: it arrives as the "haan 3A4F" it stands for, and is
 * remembered as that.
 */
type Arrival = { isVoice?: boolean };

async function handleOneMessage(phone: string, text: string, supabase: ReturnType<typeof createServiceClient>, opts: Arrival = {}): Promise<void> {
  try {
    // ---------- Verification flow ----------
    if (text.toUpperCase() === "CONNECT") {
      const { data: pending } = await supabase
        .from("whatsapp_verification_codes")
        .select("id")
        .eq("phone_number", phone)
        .is("verified_at", null)
        .gt("expires_at", new Date().toISOString())
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!pending) {
        await sendWhatsAppText(phone, "This number isn't waiting on a Hawlai connection right now — start the connection from the Hawlai dashboard first (Business → Integrations → Connect WhatsApp), then send CONNECT again.");
        return;
      }

      const code = String(Math.floor(100000 + Math.random() * 900000));
      await supabase.from("whatsapp_verification_codes").update({ code }).eq("id", pending.id);
      await sendWhatsAppText(phone, `Your Hawlai connection code: ${code}\n\nEnter this on the dashboard to finish connecting.`);
      return;
    }

    // ---------- Identify who's messaging ----------
    const { data: dealership } = await supabase.from("dealerships").select("id, dealership_name, owner_id").eq("owner_whatsapp_number", phone).eq("owner_whatsapp_verified", true).maybeSingle();

    // A dealership can connect WhatsApp automation while on a plan that
    // includes it, then later downgrade — re-check on every inbound
    // message rather than only at connect time.
    if (dealership) {
      const limits = await getDealershipPlanLimits(supabase, dealership.id);
      if (!hasFeature(limits, "whatsappAutomation")) {
        await sendWhatsAppText(phone, "WhatsApp automation isn't included in your current plan anymore — upgrade from the Hawlai dashboard to keep controlling Hawlai from WhatsApp.");
        return;
      }
    }

    if (!dealership) {
      // Not the owner — check if it's a verified team member (restricted, task-only access).
      const { data: member } = await supabase.from("team_members").select("id, dealership_id, role").eq("whatsapp_number", phone).eq("whatsapp_verified", true).eq("status", "active").maybeSingle();
      if (!member) {
        await sendWhatsAppText(phone, "This number isn't connected to a Hawlai account. Connect it first from the Hawlai dashboard.");
        return;
      }
      // Team members get a deliberately narrow, safe surface over
      // WhatsApp — their own tasks only, matching the same
      // restriction the dashboard's Task Inbox already enforces.
      // Full Master Chat tool access here would bypass that boundary.
      const { data: tasks } = await supabase.from("tasks").select("title, status").eq("assigned_to", member.id).neq("status", "done").order("created_at", { ascending: false }).limit(10);
      const list = (tasks ?? []).map((t) => `• ${t.title} (${t.status})`).join("\n");
      await sendWhatsAppText(phone, list ? `Your open tasks:\n\n${list}` : "You have no open tasks right now.");
      return;
    }

    // ---------- Owner: approving from the phone — H2 ----------
    //
    // BEFORE MASTER CHAT, because "haan A3F2" is an instruction about a
    // record and not a sentence for a model to interpret. Handing it to
    // the chat would mean a language model deciding whether money gets
    // spent, which is the one thing a registry of approvals exists to
    // stop.
    //
    // PARSING IS DELIBERATELY NARROW (see lib/whatsapp/approvalReply):
    // anything that is not plainly a short approval instruction falls
    // through to the chat exactly as before, so an ordinary message
    // containing "no" is still an ordinary message.
    // VOICE RULE (a), 29 Nov 2026: by voice, a bare yes/no that would have
    // decided the card just shown asks for its code instead. Checked BEFORE
    // the typed decision path, so that path never sees one.
    if (opts.isVoice) {
      const needCode = voiceNeedsCode(text, await lastSaidInWhatsAppChat(supabase, phone));
      if (needCode) {
        await sendWhatsAppText(phone, needCode);
        await rememberInWhatsAppChat(supabase, dealership.id, phone, [
          { role: "user", content: text },
          { role: "assistant", content: needCode },
        ]);
        return;
      }
    }

    const reply = parseDecision(text);
    // A YES WITHOUT A CODE IS A DECISION ONLY IF WE JUST ASKED FOR ONE
    // (29 Nov 2026). "Ha ready hu", answering the chat's own question, was
    // taken as approving something; with one item waiting it would have
    // been approved. Anything else goes to the chat, which can't approve.
    const lastSaid = reply && !reply.code ? await lastSaidInWhatsAppChat(supabase, phone) : null;
    if (reply && isDecisionHere(text, reply, lastSaid)) {
      // REMEMBERED IN THE CHAT (28 Nov 2026, the founder's bug): this
      // decision is handled here, before Master Chat, so the chat never
      // heard about it — and told him an approved price card was still
      // waiting. Each reply below is sent AND written into the chat's
      // history, with his own words before it.
      const tell = async (said: string) => {
        await sendWhatsAppText(phone, said);
        await rememberInWhatsAppChat(supabase, dealership.id, phone, [
          { role: "user", content: text },
          { role: "assistant", content: said },
        ]);
      };
      // ───────────────────────────────────────────────────────────────
      // ONE POOL, AND THAT IS THE WHOLE POINT — D4
      // ───────────────────────────────────────────────────────────────
      //
      // Approvals and onboarding suggestions both wait on a one-word
      // answer from this phone. Resolving them SEPARATELY is the bug
      // this shape exists to prevent: with one of each waiting, two
      // resolvers would each find exactly one match and each act, so a
      // "haan" meant for a phone number would approve a spend.
      //
      // Together, "two things are waiting" is the honest answer and the
      // owner is asked which — the same refusal H2 already makes when
      // two approvals are waiting.
      const [{ data: approvals }, { data: answers }] = await Promise.all([
        supabase
          .from("pending_approvals")
          .select("id, action_type, amount")
          .eq("dealership_id", dealership.id)
          .eq("status", "pending")
          .order("created_at", { ascending: true }),
        supabase
          .from("interview_answers")
          .select("id, question_key, status, attempts, weak, source, suggested_value, evidence")
          .eq("dealership_id", dealership.id),
      ]);

      const pending: Pending[] = [
        ...(approvals ?? []).map((a: any) => ({ id: String(a.id), kind: "approval" as const, describe: describeApproval(a) })),
        ...pendingSuggestionRows(answers ?? []),
      ];

      const found = resolvePending(pending, reply, lastSaid);
      if (!found.ok) {
        // NEVER A BEST GUESS. Every failure is a question back, which
        // costs him one message; guessing costs him whatever the wrong
        // one did.
        await tell(cannotTell(found.reason, pending));
        return;
      }
      // The only item waiting now may not be the one we showed.
      if (!wasJustShown(found.row, reply, lastSaid)) {
        await tell(cannotTell("ambiguous", pending));
        return;
      }

      if (found.row.kind === "suggestion") {
        // CONFIRMING GOES THROUGH saveInterviewAnswer, the same
        // function the web form calls — judged, written to
        // business_knowledge, origin kept. Anything less would record
        // the fact where nothing reads it.
        const service = createServiceClient();
        const match = pendingSuggestions(answers ?? []).find(
          (s) => String((answers ?? []).find((r: any) => r.question_key === s.questionKey)?.id ?? s.questionKey) === found.row.id
        );
        if (!match) {
          await tell("That one isn't waiting any more.");
          return;
        }
        const outcome = await applySuggestionDecision(service, dealership.id, match, reply.decision, answers ?? []);
        await tell(outcome.said);
        return;
      }

      const approval = (approvals ?? []).find((a: any) => String(a.id) === found.row.id);
      if (!approval) {
        await tell("That one isn't waiting any more.");
        return;
      }

      // VOICE RULE (b): what was heard is said back before money or a
      // high-risk action is decided — even though the code matched.
      if (opts.isVoice && needsEcho(approval)) await tell(heardLine(text));

      // THE OWNER'S OWN auth.users ID, which is truthful: he really is
      // the one deciding. `label` is what the audit trail records, and
      // it says whatsapp — so nothing later claims a button was pressed
      // in a browser nobody opened.
      const outcome = await applyApprovalDecision(
        approval.id,
        { status: reply.decision },
        { userId: String(dealership.owner_id ?? ""), dealershipId: dealership.id, role: "owner", label: `whatsapp:${phone}` }
      );
      const result = await outcome.json().catch(() => ({} as any));

      const said = describeApproval(approval);
      if (!outcome.ok) {
        await tell(`Couldn't do that one (${said}): ${result?.error ?? "something went wrong"}`);
        return;
      }
      await tell(
        reply.decision === "approved"
          ? `Done — approved ${said}.${result?.publish?.message ? `

${result.publish.message}` : ""}${result?.produced?.note ? `

${result.produced.note}` : ""}`
          : `Rejected ${said}. Nothing was done.`
      );
      return;
    }

    // ---------- Owner: normal Master Chat turn ----------
    // Deliberately no separate "pending confirmation" state machine —
    // Master Chat already handles a "yes, go ahead" reply correctly
    // through ordinary conversation history (exactly how the web chat
    // works: the model asked something in its last reply, sees the
    // stored history, and understands "yes" in context). Reinventing
    // a parallel confirmation system here would only risk diverging
    // from that already-correct behavior.
    const limitCheck = await checkAndRecordMessageUsage(dealership.id);
    if (!limitCheck.allowed) {
      await sendWhatsAppText(phone, `You've hit today's message limit (${limitCheck.messagesPerDay}/day) for your plan. Upgrade from the Hawlai dashboard for more, or try again tomorrow.`);
      return;
    }

    // O3 (28 Nov 2026): A PHOTO OF THEIRS IS WAITING FOR ITS WORDS. Only a
    // message that plainly speaks of it ("ye Lavender candle ki photo hai",
    // "Tote bag ₹499", "photo: Clay mug") is taken for it; anything else
    // goes to the chat below as usual. Remembered like every reply made
    // outside the chat (the DD23 fix).
    const forPhoto = await answerWaitingPhoto(
      { supabase, dealershipId: dealership.id, channel: "whatsapp", channelRef: phone, isFirstPhoto: () => firstPhotoOnWhatsApp(supabase, phone) },
      text
    ).catch((err: any) => {
      console.error("[whatsapp] waiting photo check failed:", err?.message ?? err);
      return null;
    });
    if (forPhoto) {
      await sendWhatsAppText(phone, forPhoto);
      await rememberInWhatsAppChat(supabase, dealership.id, phone, [
        { role: "user", content: text },
        { role: "assistant", content: forPhoto },
      ]);
      return;
    }

    const { data: session } = await supabase.from("whatsapp_chat_sessions").select("id, history").eq("phone_number", phone).maybeSingle();
    const history = (session?.history ?? []).slice(-20);
    // `null` conversationId, "whatsapp" surface. There is no chat
    // conversation row for a WhatsApp turn — the history lives in
    // whatsapp_chat_sessions — and the surface is passed rather than
    // inferred from that absence, because a fresh /chat screen has no
    // conversation either.
    const result = await runMasterBrainChat(supabase, dealership.id, history, text, null, "whatsapp");
    // CODES ONLY FROM CODE (29 Nov 2026, see withoutApprovalInstructions):
    // when this turn made a card, the model's own "approve with haan …"
    // lines go — BEFORE anything below sends the reply or remembers it, so
    // a wrong code is neither shown nor learned from on the next turn.
    if (cardsForWhatsApp(result.artifacts as any[]) || postPreviews(result.artifacts as any[]).length) {
      result.reply = withoutApprovalInstructions(result.reply);
    }

    // SOCIAL POSTS ARE SHOWN BY CODE, NOT BY THE MODEL (29 Nov 2026): the
    // photo, the exact words, then the code, or the exact reason there is
    // no code. See lib/whatsapp/postPreview.
    const previews = postPreviews(result.artifacts as any[]);
    // VOICE RULE (b) for cards made from a voice note: the owner sees what
    // was heard ABOVE the card, before deciding. Said for every voice turn
    // that made a card, not only the risky ones — it costs one line, and the
    // card's own risk isn't on the artifact to check.
    if (opts.isVoice && (previews.length || cardsForWhatsApp(result.artifacts as any[]))) {
      await sendWhatsAppText(phone, heardLine(text));
    }
    if (previews.length) {
      const beside = replyBesidePosts(result.reply, result.toolsUsed, result.artifacts as any[], previews);
      if (beside) await sendWhatsAppText(phone, beside);
      const shown = await sendPostPreviews(previews, {
        text: (said) => sendWhatsAppText(phone, said),
        image: (url) => sendWhatsAppImage(phone, url, "The photo for this post"),
        buttons: (preview) => sendPostButtons(phone, supabase, preview),
      });
      const otherCards = cardsForWhatsApp(result.artifacts as any[]);
      if (otherCards && !(await sendCardsWithButtons(phone, supabase, result.artifacts as any[]))) await sendWhatsAppText(phone, otherCards);
      for (const artifact of result.artifacts) {
        if (artifact.type === "image" && artifact.url) await sendWhatsAppImage(phone, artifact.url, artifact.label);
      }
      await rememberInWhatsAppChat(supabase, dealership.id, phone, [
        { role: "user", content: text },
        { role: "assistant", content: [beside, ...shown, otherCards].filter(Boolean).join("\n\n") },
      ]);
      return;
    }

    // E2 (28 Nov 2026): a card made in this turn, shown the way WhatsApp
    // can — its code, and how to say yes or no. Without it the owner had
    // nothing to type. Remembered WITH the reply, so a later "haan" and the
    // chat's own memory agree on which card had which code.
    const cards = cardsForWhatsApp(result.artifacts as any[]);
    const assistantSaid = cards ? `${result.reply}\n\n${cards}` : result.reply;
    const newHistory = [...history, { role: "user", content: text }, { role: "assistant", content: assistantSaid }];
    await supabase.from("whatsapp_chat_sessions").upsert({ dealership_id: dealership.id, phone_number: phone, history: newHistory, updated_at: new Date().toISOString() }, { onConflict: "phone_number" });

    // A reply that was ONLY approve instructions is empty now: the card says it all.
    if (result.reply.trim()) await sendWhatsAppText(phone, result.reply);
    // Buttons when every card could be sent with them; otherwise the typed
    // codes, for all of them. The memory above keeps the typed version.
    if (cards && !(await sendCardsWithButtons(phone, supabase, result.artifacts as any[]))) await sendWhatsAppText(phone, cards);
    for (const artifact of result.artifacts) {
      if (artifact.type === "image" && artifact.url) await sendWhatsAppImage(phone, artifact.url, artifact.label);
    }

    return;
  } catch (err: any) {
    // Never let a webhook exception surface as a 500 that makes the
    // provider retry-storm us — log the intent, reply with something
    // useful to the person if possible, and always 200 back.
    console.error("[whatsapp] handling failed:", err?.message ?? err);
    try { await sendWhatsAppText(phone, "Something went wrong on my end — try again in a moment."); } catch {}
    return;
  }
}

/**
 * One tap on a template button — Seller Mode O3, 28 November 2026.
 *
 * ONLY THE BUSINESS'S OWN VERIFIED NUMBER, the same lookup a typed message
 * gets: a "Yes, received" confirms a payment and moves stock, so it must
 * come from the person the order notice was sent to. Anyone else's tap is
 * ignored rather than answered — nothing was sent to them.
 *
 * NOT PLAN-GATED, unlike Master Chat over WhatsApp: this is the seller
 * confirming their own customer's payment, and the same decision is
 * open to them on the dashboard on every plan.
 */
async function handleOneTap(phone: string, payload: string, supabase: ReturnType<typeof createServiceClient>): Promise<void> {
  try {
    const { data: dealership } = await supabase
      .from("dealerships")
      .select("id, owner_id")
      .eq("owner_whatsapp_number", phone)
      .eq("owner_whatsapp_verified", true)
      .maybeSingle();
    if (!dealership) {
      console.error("[whatsapp] a button tap from a number that isn't a verified owner was ignored");
      return;
    }
    const reply = await handlePaymentTap(supabase, dealership, phone, payload);
    if (reply) {
      await sendWhatsAppText(phone, reply);
      // Remembered, like a typed decision: the chat must know this payment
      // was confirmed (or not yet) when he next writes to it.
      const tapped = /^pay_yes:/i.test(payload) ? "Yes, received" : /^pay_no:/i.test(payload) ? "Not yet" : "a button";
      await rememberInWhatsAppChat(supabase, dealership.id, phone, [
        { role: "user", content: `[Tapped "${tapped}" on a payment check]` },
        { role: "assistant", content: reply },
      ]);
    }
  } catch (err: any) {
    console.error("[whatsapp] button tap failed:", err?.message ?? err);
    try { await sendWhatsAppText(phone, "Something went wrong confirming that — open the Orders tab in Hawlai to check the order."); } catch {}
  }
}

// ─────────────────────────────────────────────────────────────────────
// APPROVAL CARDS WITH BUTTONS — 29 Nov 2026 (lib/whatsapp/approvalButtons)
// ─────────────────────────────────────────────────────────────────────

const APPROVAL_COLUMNS = "id, dealership_id, action_type, amount, action_details, status, whatsapp_message_id, rejection_reason";

/**
 * Send one approval's card with buttons, and store the id Meta gives the
 * message so only a tap on THIS message counts. False when the buttons
 * couldn't go (Gupshup, the column not there yet, a refused send): the
 * caller sends the typed code instead, so the owner always has a way to answer.
 */
async function sendApprovalButtons(
  phone: string,
  supabase: ReturnType<typeof createServiceClient>,
  approvalId: string,
  build: (row: ApprovalRow) => ReturnType<typeof approvalCard> | null
): Promise<boolean> {
  try {
    const { data: row, error } = await supabase.from("pending_approvals").select(APPROVAL_COLUMNS).eq("id", approvalId).maybeSingle();
    if (error || !row || (row as any).status !== "pending") return false;
    // THE PROBE. Clearing the stored id first does two things: it fails
    // before migration 252 has run (so no card is sent whose taps would all
    // be refused), and it retires any older card for this approval at once.
    const probe = await storeCardMessageId(supabase, approvalId, null);
    if (probe) return false;
    const card = build(row as ApprovalRow);
    if (!card) return false;
    const { messageId } = await sendWhatsAppButtons(phone, card);
    const stored = await storeCardMessageId(supabase, approvalId, messageId);
    // Sent but not stored: its taps will be refused (closed, not open), and
    // its footer still carries the code — so it still counts as shown.
    if (stored) console.error(`[whatsapp] card ${approvalCode(approvalId)} was sent but its message id couldn't be saved; its buttons will be refused: ${stored}`);
    return true;
  } catch (err: any) {
    console.error(`[whatsapp] buttons for ${approvalCode(approvalId)} couldn't be sent, so the typed code is used: ${err?.message ?? err}`);
    return false;
  }
}

/** Every approval card in a turn with buttons — all of them, or false and the caller sends the typed list. */
async function sendCardsWithButtons(phone: string, supabase: ReturnType<typeof createServiceClient>, artifacts: any[]): Promise<boolean> {
  const cards = (artifacts ?? []).filter((a) => a?.approval?.id);
  if (!cards.length) return false;
  let all = true;
  for (const a of cards) {
    const what = String(a.cardLine || a.confirm || a.label || "the change above").replace(/\s+/g, " ").trim();
    const sent = await sendApprovalButtons(phone, supabase, String(a.approval.id), (row) => approvalCard(row, what));
    if (!sent) all = false;
  }
  return all;
}

/** A social post's card with buttons; false sends the typed version instead. */
async function sendPostButtons(phone: string, supabase: ReturnType<typeof createServiceClient>, preview: PostPreview): Promise<boolean> {
  const text = preview.buttonText;
  if (!preview.approvalId || !text) return false;
  return sendApprovalButtons(phone, supabase, preview.approvalId, (row) => postCard(row, text));
}

/**
 * One tap on an approval card's button.
 *
 * ONLY THE BUSINESS'S OWN VERIFIED NUMBER, the same lookup a typed message
 * gets; anyone else's tap is ignored. Then BOTH binding checks (the message,
 * the content) against the row read fresh. Only then is the tap turned into
 * the typed reply it stands for and handed to handleOneMessage — the same
 * pool, the same resolver, the same applyApprovalDecision as "haan 3A4F",
 * with that path's own plan and authority checks unchanged.
 */
async function handleOneApprovalTap(tap: InteractiveTap, supabase: ReturnType<typeof createServiceClient>): Promise<void> {
  try {
    const parsed = parseApprovalTap(tap.payload);
    if (!parsed) return;
    const { data: dealership } = await supabase
      .from("dealerships")
      .select("id, owner_id")
      .eq("owner_whatsapp_number", tap.phone)
      .eq("owner_whatsapp_verified", true)
      .maybeSingle();
    if (!dealership) {
      console.error("[whatsapp] an approval tap from a number that isn't a verified owner was ignored");
      return;
    }
    const tapped = `[Tapped "${tap.title}" on the ${approvalCode(parsed.approvalId)} card]`;
    const say = async (said: string) => {
      await sendWhatsAppText(tap.phone, said);
      await rememberInWhatsAppChat(supabase, dealership.id, tap.phone, [
        { role: "user", content: tapped },
        { role: "assistant", content: said },
      ]);
    };

    const { data: row } = await supabase.from("pending_approvals").select(APPROVAL_COLUMNS).eq("id", parsed.approvalId).maybeSingle();
    const check = checkTap((row as ApprovalRow | null) ?? null, { dealershipId: String(dealership.id), contextId: tap.contextId, digest: parsed.digest });
    if (!check.ok) {
      await say(check.said);
      if (check.resend && row) {
        const fresh = row as ApprovalRow;
        const resent = await sendApprovalButtons(tap.phone, supabase, fresh.id, (r) => approvalCard(r, cardTextFromRow(r)));
        const typed = cardsForWhatsApp([{ approval: { id: fresh.id }, cardLine: cardTextFromRow(fresh) }]);
        if (!resent && typed) await sendWhatsAppText(tap.phone, typed);
      }
      return;
    }

    if (parsed.choice === "info") {
      const site = process.env.NEXT_PUBLIC_SITE_URL ?? "https://hawlai.online";
      const code = approvalCode(parsed.approvalId);
      await say(`The full details of ${code} are on your Approvals page: ${site}/dashboard/approvals\n\nYou can still decide here: tap Approve or Reject on the card, or reply "haan ${code}".`);
      return;
    }

    await handleOneMessage(tap.phone, tapAsTyped(parsed.choice, parsed.approvalId), supabase);
  } catch (err: any) {
    console.error("[whatsapp] approval tap failed:", err?.message ?? err);
    try { await sendWhatsAppText(tap.phone, 'Something went wrong with that tap, so nothing was done. Reply with the card\'s code instead, like "haan CODE".'); } catch {}
  }
}

// ─────────────────────────────────────────────────────────────────────
// VOICE NOTES — 29 Nov 2026 (lib/whatsapp/voiceNote, lib/ai/transcribe)
// ─────────────────────────────────────────────────────────────────────

/**
 * A voice note from the business's own number: read into words, then
 * handled EXACTLY as if those words were typed. The same owner and plan
 * checks a photo gets come first, so nobody else's audio is ever paid for.
 */
async function handleOneVoice(note: VoiceMessage, supabase: ReturnType<typeof createServiceClient>): Promise<void> {
  try {
    const { data: dealership } = await supabase
      .from("dealerships")
      .select("id")
      .eq("owner_whatsapp_number", note.phone)
      .eq("owner_whatsapp_verified", true)
      .maybeSingle();
    if (!dealership) {
      console.error("[whatsapp] a voice note from a number that isn't a verified owner was ignored");
      return;
    }
    const limits = await getDealershipPlanLimits(supabase, dealership.id);
    if (!hasFeature(limits, "whatsappAutomation")) {
      await sendWhatsAppText(note.phone, "WhatsApp automation isn't included in your current plan anymore — upgrade from the Hawlai dashboard to keep controlling Hawlai from WhatsApp.");
      return;
    }
    const remember = (said: string) =>
      rememberInWhatsAppChat(supabase, dealership.id, note.phone, [
        { role: "user", content: "[Sent a voice note]" },
        { role: "assistant", content: said },
      ]);
    if (!note.recorded) {
      await sendWhatsAppText(note.phone, FORWARDED_AUDIO);
      await remember(FORWARDED_AUDIO);
      return;
    }
    const audio = await downloadWhatsAppMedia(note.mediaId, "audio").catch((err: any) => {
      console.error("[whatsapp] voice note download failed:", err?.message ?? err);
      return null;
    });
    const heard = audio ? await transcribeVoiceNote(audio, { supabase, dealershipId: dealership.id }) : null;
    if (!heard || !heard.ok) {
      if (heard && !heard.ok) console.error(`[whatsapp] voice note not read: ${heard.reason}`);
      // "UNCLEAR" IS ABOUT THE RECORDING; everything else is on our side
      // and must say so (see VOICE_NOT_READ).
      const said = heard && !heard.ok && heard.reason === "unclear" ? UNCLEAR_VOICE : VOICE_NOT_READ;
      await sendWhatsAppText(note.phone, said);
      await remember(said);
      return;
    }
    await handleOneMessage(note.phone, heard.text, supabase, { isVoice: true });
  } catch (err: any) {
    console.error("[whatsapp] voice note failed:", err?.message ?? err);
    try { await sendWhatsAppText(note.phone, VOICE_NOT_READ); } catch {}
  }
}

/**
 * A product photo from the business's own number — Seller Mode W1, 28 Nov
 * 2026. The same identity and plan checks a typed message gets: only a
 * verified owner, and only on a plan with WhatsApp automation. Anyone
 * else's photo is ignored, not answered.
 */
/**
 * Whether this owner has ever added a product from a photo on WhatsApp
 * (O1's one-time tip). The WhatsApp chat's own memory records every photo
 * reply. A failed read means "not first" — no tip, never an error.
 */
async function firstPhotoOnWhatsApp(supabase: ReturnType<typeof createServiceClient>, phone: string): Promise<boolean> {
  const { data, error } = await supabase.from("whatsapp_chat_sessions").select("history").eq("phone_number", phone).maybeSingle();
  if (error) return false;
  const history: any[] = Array.isArray((data as any)?.history) ? (data as any).history : [];
  return !history.some((t) => t?.role === "assistant" && String(t?.content ?? "").startsWith("Added to your products:"));
}

async function handleOnePhoto(photo: PhotoMessage, supabase: ReturnType<typeof createServiceClient>): Promise<void> {
  try {
    const { data: dealership } = await supabase
      .from("dealerships")
      .select("id")
      .eq("owner_whatsapp_number", photo.phone)
      .eq("owner_whatsapp_verified", true)
      .maybeSingle();
    if (!dealership) {
      console.error("[whatsapp] a photo from a number that isn't a verified owner was ignored");
      return;
    }
    const limits = await getDealershipPlanLimits(supabase, dealership.id);
    if (!hasFeature(limits, "whatsappAutomation")) {
      await sendWhatsAppText(photo.phone, "Adding products from WhatsApp isn't included in your current plan — add it on the Products tab, or upgrade from the Hawlai dashboard.");
      return;
    }
    // D1 (28 Nov 2026): the decision — add a product, or a card to
    // replace a product's photo (E3) — lives in one place, shared with the
    // dashboard chat. Only where the photo comes from is WhatsApp's.
    const reply = await handleProductPhoto(
      {
        supabase,
        dealershipId: dealership.id,
        channel: "whatsapp",
        download: () => downloadWhatsAppMedia(photo.mediaId),
        isFirstPhoto: () => firstPhotoOnWhatsApp(supabase, photo.phone),
        // O3: a photo nothing could be done with waits 30 minutes for the
        // owner's next message.
        keep: (imageUrl) => keepWaitingPhoto(supabase, dealership.id, "whatsapp", photo.phone, imageUrl),
      },
      photo.caption
    );
    await sendWhatsAppText(photo.phone, reply);
    // Remembered like every exchange handled outside the chat (the DD23
    // fix, 28 Nov 2026): the chat must know this product was just added.
    await rememberInWhatsAppChat(supabase, dealership.id, photo.phone, [
      { role: "user", content: `[Sent a product photo${photo.caption ? ` with the caption "${photo.caption.slice(0, 200)}"` : ""}]` },
      { role: "assistant", content: reply },
    ]);
  } catch (err: any) {
    console.error("[whatsapp] photo handling failed:", err?.message ?? err);
    try { await sendWhatsAppText(photo.phone, "Something went wrong adding that photo — please try again in a moment."); } catch {}
  }
}

export async function GET(request: Request) {
  const result = whatsappChallenge(request.url);
  if (!result.ok) {
    console.error("[whatsapp] verification handshake refused:", result.detail);
    return NextResponse.json({ error: "Verification failed" }, { status: 403 });
  }
  return new NextResponse(result.challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
}

export async function POST(request: Request) {
  // THE RAW BODY, AND THE ORDER IS THE POINT.
  //
  // Meta's digest is over the exact bytes it sent, so `request.json()`
  // would both consume the stream and make the signature unmatchable —
  // different key order, different whitespace, different bytes. Same
  // reasoning as meta-leads and meta-messaging.
  //
  // And the check happens BEFORE anything is parsed. Until today this
  // route read `phone` straight out of an unauthenticated body and
  // acted on it, so a forged payload reached Master Chat as the owner
  // and `APPROVE n` on their pending actions. The phone number was the
  // only thing identifying the caller, and the caller wrote it.
  const rawBody = await request.text();

  const sender = verifyWhatsAppSender(rawBody, request.headers);
  if (!sender.ok) {
    const why = describeWhatsAppRejection(sender);
    console.error("[whatsapp]", why);
    // RECORDED, NOT ONLY LOGGED (migration 226). A console line in
    // Vercel is invisible to the owner, and "no secret is set",
    // rejecting every delivery, looks identical from outside to the
    // provider never calling at all.
    await recordDeliveryStandalone({ source: "whatsapp", outcome: "signature_rejected", detail: why });
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: any;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ ok: true }); // Providers also post non-message events (delivery receipts, etc.) — always 200 so they don't retry-storm us
  }

  let provider: WhatsAppProvider;
  try {
    provider = activeProvider();
  } catch (err: any) {
    // The payload cannot be read without knowing whose shape it is,
    // and guessing is what M2 exists to stop.
    console.error("[whatsapp]", err?.message ?? err);
    await recordDeliveryStandalone({ source: "whatsapp", outcome: "nothing_to_reply_to", detail: "WHATSAPP_PROVIDER is not set" });
    return NextResponse.json({ ok: true });
  }

  const supabase = createServiceClient();

  // F0 (29 Nov 2026): ONE DELIVERY, ACTED ON ONCE. The ids are claimed
  // before any work (migration 251) — a resend of a delivery already
  // being handled stops here — and the work runs AFTER the answer to the
  // provider, so Meta has no reason to resend at all. One "instagram post
  // banao" was answered five times before this.
  const claim = await claimDelivery(supabase, readMessageIds(body, provider));
  if (claim === "repeat") {
    console.error("[whatsapp] a re-sent delivery was ignored — its messages are already being handled");
    return NextResponse.json({ ok: true });
  }

  await afterResponse(async () => {
    try {
      // EVERY MESSAGE, NOT THE FIRST. Meta can carry several in one
      // delivery, and the dropped one is as likely to be the decision as
      // the chat. Sequentially, because two Master Chat turns for the same
      // owner running at once would interleave their tool calls.
      const read = readInbound(body, provider);
      for (const message of read.messages) {
        await handleOneMessage(message.phone, message.text, supabase);
      }

      // TEMPLATE BUTTON TAPS — Seller Mode O3. Read by their own parser:
      // readInbound still counts a button as skipped (whatsappInbound pins it).
      const taps = provider === "meta" ? readButtonTaps(body) : [];
      for (const tap of taps) {
        await handleOneTap(tap.phone, tap.payload, supabase);
      }

      // PRODUCT PHOTOS — Seller Mode W1. Their own parser too: readInbound
      // still counts an image as skipped (whatsappInbound pins it).
      const photos = provider === "meta" ? readPhotoMessages(body) : [];
      for (const photo of photos) {
        await handleOnePhoto(photo, supabase);
      }

      // APPROVAL BUTTONS AND VOICE NOTES — 29 Nov 2026. Their own readers,
      // like taps and photos: readInbound still counts both as skipped, so
      // what was handled here is taken off that list before it is logged.
      const approvalTaps = provider === "meta" ? readInteractiveTaps(body) : [];
      for (const tap of approvalTaps) {
        await handleOneApprovalTap(tap, supabase);
      }
      const voices = provider === "meta" ? readVoiceMessages(body) : [];
      for (const note of voices) {
        await handleOneVoice(note, supabase);
      }
      if (approvalTaps.length) read.skipped = read.skipped.filter((r) => r !== 'message type "interactive"');
      if (voices.length) read.skipped = read.skipped.filter((r) => r !== 'message type "audio"');

      // WHY NOTHING HAPPENED, recorded rather than guessed at later. An
      // empty read with no explanation is indistinguishable from a
      // provider that never called — which is the hardest WhatsApp report
      // to answer.
      if (!read.messages.length && !taps.length && !photos.length && read.skipped.length) {
        await recordDeliveryStandalone({
          source: "whatsapp",
          outcome: "nothing_to_reply_to",
          detail: `nothing actionable: ${read.skipped.slice(0, 3).join("; ")}`,
        });
      }
    } catch (err: any) {
      console.error("[whatsapp] handling a delivery failed:", err?.message ?? err);
    }
  });

  return NextResponse.json({ ok: true });
}
