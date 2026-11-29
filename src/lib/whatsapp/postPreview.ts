// A social post on WhatsApp, written by CODE — 29 November 2026.
//
// THE BUG. The owner asked for a post on Instagram and Facebook. The chat
// replied that both were ready, their approval cards "saved on the Content
// Marketing page". None of it was true: both drafts were Instagram posts,
// neither had an approval, and the captions were not in the message. Two
// rounds of rewording the model's instructions had not stopped it.
//
// So for a post, what the owner reads is built from the records:
//   • with an approval: its photo, the EXACT text that will be posted, and
//     the code. Nobody can be asked to approve words they were not shown.
//   • without one: the text, and the exact reason there is no code. No
//     code is ever promised that doesn't exist.
// When a turn made posts and nothing else, the model's reply isn't sent.

import { approvalCode, socialPostCard } from "./approvalReply";

type PostArtifact = {
  postPlatform?: "facebook" | "instagram";
  noCodeReason?: string;
  claimsNote?: string;
  cannotPublish?: { reason: string; text: string };
  publish?: { target?: string; label?: string; payload?: Record<string, unknown> } | null;
};

export type PostPreview = {
  imageUrl: string | null;
  /** What is sent, after the photo when there is one. */
  text: string;
  /** Sent instead when the photo couldn't be: no code, because the owner
   *  would be approving a picture they never saw. */
  textIfPhotoFails: string;
  /** The post's approval, when it has one — its card can then carry buttons. */
  approvalId?: string | null;
  /** What a button card shows: the post and where it goes, without the typed-reply line. */
  buttonText?: string | null;
};

const NAME = { instagram: "Instagram", facebook: "Facebook" } as const;

/** One message per social post in the turn, in order. */
export function postPreviews(artifacts: PostArtifact[]): PostPreview[] {
  return (artifacts ?? []).flatMap((a): PostPreview[] => {
    if (!a?.postPlatform) return [];
    const name = NAME[a.postPlatform];
    const card = socialPostCard(a);
    const words = String(a.publish?.payload?.expect_text ?? a.cannotPublish?.text ?? "").trim();
    // What the claims check took out or couldn't confirm. The model used to
    // be the one to say this, and its reply may not be sent.
    const note = a.claimsNote ? `\n\nNote: ${a.claimsNote}` : "";
    const post = `${name} post:\n\n${words}${note}`;
    const noCode = (why: string) => `${post}\n\nThis post can't be approved yet, so there is no code and nothing was posted. ${why}`;

    if (!card || !words) {
      return [{ imageUrl: null, text: noCode(a.noCodeReason ?? a.cannotPublish?.reason ?? "Ask me to try again."), textIfPhotoFails: "" }];
    }
    const code = approvalCode(card.id);
    return [
      {
        imageUrl: card.imageUrl,
        text: `${post}\n\n• ${code}: ${card.line}\n\nReply "haan ${code}" to post it publicly right away, or "nahi ${code}" to drop it. Nothing is posted until you do.`,
        textIfPhotoFails: noCode("Its photo couldn't be sent here, and you should see the photo before approving it. Ask me to make the post again."),
        approvalId: card.id,
        buttonText: `${post}

${code}: ${card.line}

Nothing is posted until you tap.`,
      },
    ];
  });
}

/**
 * The part of the model's reply to send alongside the previews, or null.
 * Null when the turn made posts and nothing else. When something else
 * happened too (a question answered, a post that failed), its words are
 * kept, minus any line pointing to Content Marketing.
 */
export function replyBesidePosts(reply: string, toolsUsed: string[], artifacts: PostArtifact[], previews: PostPreview[]): string | null {
  const onlyPosts =
    toolsUsed.length === previews.length &&
    toolsUsed.every((t) => t === "generate_content") &&
    artifacts.length === previews.length;
  if (onlyPosts) return null;
  const kept = String(reply ?? "")
    .split("\n")
    .filter((line) => !/content marketing/i.test(line))
    .join("\n")
    .trim();
  return kept || null;
}

/** Send each preview, photo first. Returns exactly what was said, for the chat's memory. */
export async function sendPostPreviews(
  previews: PostPreview[],
  send: {
    text: (said: string) => Promise<unknown>;
    image: (url: string) => Promise<unknown>;
    /** Sends the post as a card with buttons; false when it couldn't (the text is sent instead). */
    buttons?: (preview: PostPreview) => Promise<boolean>;
  }
): Promise<string[]> {
  const said: string[] = [];
  for (const p of previews) {
    let text = p.text;
    let photoShown = true;
    if (p.imageUrl) {
      try {
        await send.image(p.imageUrl);
      } catch (err: any) {
        console.error(`[whatsapp] a post's photo couldn't be sent, so its code was held back: ${err?.message ?? err}`);
        text = p.textIfPhotoFails;
        photoShown = false;
      }
    }
    // BUTTONS ONLY WHEN THE PHOTO WAS SEEN — the same rule as the code: a
    // post is never approvable from a message that left its picture out.
    // REMEMBERED AS THE TYPED VERSION either way, so the chat's memory and a
    // typed "haan CODE" still know which code this card had.
    const tapped = photoShown && p.approvalId && send.buttons ? await send.buttons(p).catch(() => false) : false;
    if (!tapped) await send.text(text);
    said.push(text);
  }
  return said;
}
