# Plan: a social post from WhatsApp, start to finish — and the duplicate replies

28 November 2026. Sized, not built.

## First: why one request gave five captions (a bug, not the feature)

**Read from the live records.** The owner sent "Lavender candle pr ek instagram post banao" **once**. The WhatsApp memory holds that message **five times**, each with its own different caption, and `api_usage_logs` shows five `content_generation` runs between 18:24:21 and 18:26:15 UTC, 20–35 seconds apart.

**The mechanism.** The WhatsApp webhook does all the work — writing the post, its revision pass, Master Chat — **before** answering Meta with "received". A post takes 20–35 seconds. Meta does not wait that long; it decides the delivery failed and **sends the same message again**, and the webhook treats every resend as a new message. Nothing records which messages were already handled.

**It is not only posts.** Any slow WhatsApp turn can be repeated: answers, product photos, approvals. Each repeat costs another full AI run, and the owner sees several replies.

| # | Piece | Size | Hours |
|---|---|---|---|
| **F0** | **Each WhatsApp message handled once.** (a) Read Meta's message id for every message, photo and button tap. (b) A tiny table (**migration 251**) where a message id is claimed before any work — a second delivery of the same id does nothing. (c) Answer Meta at once and do the work just after (Next's `after()`), so Meta stops resending at all. | S–M | 2–3 |

**Recommended first, before the feature.** The feature makes slow turns slower (a picture is added), so it would repeat more.

---

## The feature: "aaj [topic] pe post karna hai" → picture + caption → preview → "haan CODE" → posted

### What happens today

- The caption is written and saved as a draft. On the **dashboard**, the card has its own Publish button, which calls `/api/social/post`, with an approval record beside it only to stop a replay.
- "haan CODE" runs `lib/approvals/decide.ts`, which has a branch for email, website publish, pictures, payments… and **none for a social post**. So from WhatsApp, approving would do nothing — which is why the chat says "go to the dashboard".
- **No picture is made.** Instagram does not accept a post without one. AI pictures exist (`generate_graphic`), but as a **separate** approval card, and they are behind the `NEXT_PUBLIC_GRAPHIC_DESIGN_ENABLED` hold.

### The pieces

| # | Piece | Size | Hours |
|---|---|---|---|
| **S1** | **The picture.** When the post is about one of the shop's products, use **that product's own photo** (the real one, free, instant). An AI picture only when the owner asks for one, or there is no product photo — through the existing graphic approval. *(Decision A.)* | M | 2–3 |
| **S2** | **Approving publishes.** The publishing done by `/api/social/post` moves into one shared function (no route calls its own app — the Vercel 508 rule), and `decide.ts` gets the missing `publish_social_post` branch: it posts **exactly** the approved text and picture, reads the post back, and the approval is single-use. The dashboard button calls the same function, so the two cannot drift. Registered already (`publish_social_post`, **high** risk, always asked) — Rule 6 holds. | M | 3–4 |
| **S3** | **The preview on WhatsApp.** The picture is sent as an image, then the caption, then one line: where it will go ("Instagram: @handle") and `Reply "haan CODE" to post, "nahi CODE" to drop it.` Remembered in the chat (the DD23 rule). | S | 1.5 |
| **S4** | Tests, a mutation check per guard, and a live test on a real post. | S | 1.5 |

**Feature: about 8–10 hours. No migration** (F0 needs 251).

### What will not change

- Nothing is posted without "haan CODE" (or the dashboard button). A post is public and cannot be taken back cleanly; it stays the highest risk level.
- The text posted is the text approved, character for character (`expect_text`), as after the 8 October incident.
- No new chat tool (Rule 5): the existing content tool, card and approval do the work.

## Recommended order

**F0 → S2 → S1 → S3 → S4.** S2 first among the feature pieces because it is the one that publishes, and it is useful on its own (the dashboard and WhatsApp then share one publishing path).

**Total: about 10–13 hours.**

## Decisions for the founder

- **A. The picture:** the product's own photo when the post is about a product, AI picture only on request (recommended) — or always an AI picture (costs per picture, needs the graphic hold lifted), or always ask the owner to send one?
- **B. Where it posts:** Instagram when asked for Instagram, Facebook when asked for Facebook, and ask when not said (recommended) — or always both?
- **C.** F0 first (recommended), with migration 251?
- **D.** If the Instagram connection has lapsed when "haan" is said: tell the owner and keep the approval waiting (recommended), never post to Facebook instead.
