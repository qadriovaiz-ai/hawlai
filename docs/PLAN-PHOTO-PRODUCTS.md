# Plan: product photos that a first-time owner gets right — and in the dashboard chat

28 November 2026. Sized, not built. Two asks from the founder:

1. **The photo format is too strict.** "Name ₹price stock" to add, `photo: <exact name>` to replace. A new owner will get it wrong the first time, as we did. Better first-time help; try harder to understand what they meant.
2. **The same thing in the dashboard chat**, not only from the owner's WhatsApp number.

## What is there today

- WhatsApp only (`src/lib/whatsapp/photoProduct.ts`, W1 + E3). Any caption is either *add* (name + price required, checked against the caption by code) or `photo: <exact name>` (replace, an approval card). Anything else is an error message.
- The dashboard chat box **cannot take a photo at all**. The only picker is inside a social-post card. `/api/master-brain` carries text only. An upload endpoint exists (`/api/social/post-image/upload`), so storing a photo is solved.
- Adding a product from a photo writes directly (W1, as decided). Replacing a photo is an approval card (E3).

## The rule this keeps

**The model may read; code decides; a guess is never a write.** Anything the system works out about *which* product is shown on an approval card, with the product's name and photo, before anything changes. A guess the owner rejects costs one tap. A silent wrong guess changes a live product.

---

## 1. Clearer, more forgiving photos (every business, both channels)

| # | Piece | Size | Hours |
|---|---|---|---|
| **O1** | **A real guide, with examples.** Whenever a photo can't be used, the reply is a short guide in the owner's language with three copy-ready examples: add a product (`Red kurta ₹899 5 pcs`), replace a photo (`Lavender candle ki nayi photo`), and where it is sold (`… instagram only`). The **first** photo an owner ever sends also gets a one-line tip after the success reply. | S | 1–1.5 |
| **O2** | **Understand the caption, then confirm it on a card.** Fixed phrases are no longer required. If the caption names **exactly one** existing product and no price, it is a photo replacement, made as a card (`"Lavender candle" — Main photo: replaced`). Natural wording ("isko lavender ki photo bana do", "nayi photo for mug") is classified by a small model call (add / replace / unclear) and extracts a product name. Code then checks that exactly one product matches. None or several matches: the guide replies with the closest names. Adding still needs a price written in the caption. | M | 2.5–3 |
| **O3** | **Photo first, words after.** A photo with no usable caption is kept for 30 minutes. The owner's next message ("ye Lavender candle ki photo hai", "Red kurta ₹899") applies to it, through the same O2 path. Needs **one small migration** (a `pending_product_photos` table: business, photo URL, channel, expiry). | M | 2.5–3 |

"Remembering once it has learned" is O2 + O3. The system doesn't learn a private format per owner. It stops needing one: any reasonable wording works, and the card catches mistakes.

## 2. The same in the dashboard chat

| # | Piece | Size | Hours |
|---|---|---|---|
| **D1** | **One shared core.** The add / replace / sold-on logic is taken out of the WhatsApp route into a channel-free function: given a stored photo URL and a caption, return the reply plus any card. WhatsApp keeps working unchanged (its tests must stay green). | S | 1.5 |
| **D2** | **A photo button on the chat box.** A 📎 next to the message box; the photo is uploaded through the existing upload endpoint and shown as a thumbnail in the message. Sending it runs D1 (**not a new chat tool**; Rule 5), handled before the model, as WhatsApp does. | M | 2 |
| **D3** | **The answer in the conversation.** The reply is saved to the chat history like any message, with the card **inline, with Approve / Reject**: the existing approval card, as for price changes. The chat then knows what was added or is waiting (the DD23 lesson). | S–M | 1.5–2 |
| **D4** | Tests and a mutation check per guard; a live check on the dashboard. | S | 1–1.5 |

**Item 2: about 6–7 hours. No migration.** Team members get it too, since the chat is the dashboard's (decision B of the store plan).

---

## Recommended order

1. **O1** (an hour, helps every new owner from tomorrow, WhatsApp only at first)
2. **D1 → D2 → D3 → D4** (the shared core first, so the chat and WhatsApp can't drift)
3. **O2** (now lands in **both** places at once, because it sits in the shared core)
4. **O3** (needs the migration; worth it once O2 shows how often captions are empty)

**Total: about 13–16 hours** for everything. O1 + D alone: about 7–8.

## Decisions for the founder

- **A.** Order as above, or O2 before the dashboard work?
- **B.** O2's understanding uses one small, cheap model call per photo caption (no call on a caption that already reads clearly). OK?
- **C.** O3 needs migration 250 (one small table). Build it, or stop at O2?
- **D.** In the dashboard chat, can **team members** add products from a photo, or only the owner? (On WhatsApp it is only the owner's verified number.)
