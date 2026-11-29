// Approving on WhatsApp with a tap — 29 November 2026.
//
// A tap is a second way into the SAME decision path a typed "haan 3A4F"
// takes. Before it gets there, two checks must both pass: the tap is on the
// exact message stored for the approval (Meta's context.id), and the
// approval still says what the button was made for (a digest of its id,
// type, amount and details, recomputed from the row as it is now).

import { describe, it, expect, vi, afterEach } from "vitest";
import { code } from "./helpers/source";
import {
  cardDigest,
  buttonId,
  parseApprovalTap,
  approvalCard,
  postCard,
  checkTap,
  readInteractiveTaps,
  tapAsTyped,
  cardTextFromRow,
  storeCardMessageId,
  type ApprovalRow,
} from "@/lib/whatsapp/approvalButtons";
import { BUTTON_LIMITS } from "@/lib/whatsapp/metaClient";
import { sendPostPreviews } from "@/lib/whatsapp/postPreview";
import { readButtonTaps } from "@/lib/whatsapp/paymentButton";

const ID = "3a4f9c10-1111-4222-8333-944455556666";
const BIZ = "biz-1";
const WAMID = "wamid.HBgMOTE5ODAwMDAwMDAxFQIAERgSQ0FSRA==";

const row = (over: Partial<ApprovalRow> = {}): ApprovalRow => ({
  id: ID,
  dealership_id: BIZ,
  action_type: "update_product_price",
  amount: null,
  action_details: { confirm: 'Lavender candle — Price ₹999 → ₹499', product_id: "p1", new_price: 499 },
  status: "pending",
  whatsapp_message_id: WAMID,
  ...over,
});

const tapFor = (r: ApprovalRow, over: Partial<{ contextId: string | null; digest: string }> = {}) => ({
  dealershipId: BIZ,
  contextId: WAMID,
  digest: cardDigest(r),
  ...over,
});

describe("the digest — what the button was made for", () => {
  it("is stable for the same content, whatever order the details' keys are in", () => {
    const a = row({ action_details: { a: 1, b: { c: 2, d: 3 } } });
    const b = row({ action_details: { b: { d: 3, c: 2 }, a: 1 } });
    expect(cardDigest(a)).toBe(cardDigest(b));
    expect(cardDigest(a)).toMatch(/^[0-9a-f]{8}$/);
  });

  it("CHANGES WHEN ANYTHING MATERIAL CHANGES — the price, the amount, the type, the id", () => {
    const base = cardDigest(row());
    expect(cardDigest(row({ action_details: { confirm: "Lavender candle — Price ₹999 → ₹599", product_id: "p1", new_price: 599 } }))).not.toBe(base);
    expect(cardDigest(row({ amount: 500 }))).not.toBe(base);
    expect(cardDigest(row({ action_type: "publish_social_post" }))).not.toBe(base);
    expect(cardDigest(row({ id: "3a4f9c10-1111-4222-8333-944455556667" }))).not.toBe(base);
  });

  it("an amount of 0 is not the same as no amount", () => {
    expect(cardDigest(row({ amount: 0 }))).not.toBe(cardDigest(row({ amount: null })));
  });
});

describe("the button payload", () => {
  it("round-trips, and only our exact shape is read", () => {
    const d = cardDigest(row());
    expect(parseApprovalTap(buttonId("yes", ID, d))).toEqual({ choice: "yes", approvalId: ID, digest: d });
    expect(parseApprovalTap(buttonId("no", ID, d))).toEqual({ choice: "no", approvalId: ID, digest: d });
    expect(parseApprovalTap(buttonId("info", ID, d))).toEqual({ choice: "info", approvalId: ID, digest: d });
    for (const bad of ["", `appr:maybe:${ID}:${d}`, `appr:yes:${ID}`, `appr:yes:${ID}:${d}x`, `pay_yes:${ID}`, `appr:yes:3A4F:${d}`, ` appr:yes:${ID}:zzzzzzzz`]) {
      expect(parseApprovalTap(bad), bad).toBeNull();
    }
  });

  it("a passed tap becomes exactly the typed reply the resolver already reads", () => {
    expect(tapAsTyped("yes", ID)).toBe("haan 3A4F");
    expect(tapAsTyped("no", ID)).toBe("nahi 3A4F");
  });
});

describe("THE TWO CHECKS, AGAINST THE ROW AS IT IS NOW", () => {
  it("a tap on the stored message, for unchanged content, passes", () => {
    expect(checkTap(row(), tapFor(row()))).toEqual({ ok: true });
  });

  it("LAYER 1: A TAP ON ANY OTHER MESSAGE IS REFUSED — and so is one with no message id on either side", () => {
    const r = row();
    for (const [what, check] of [
      ["an older message", checkTap(r, tapFor(r, { contextId: "wamid.OLDER" }))],
      ["no context id on the tap", checkTap(r, tapFor(r, { contextId: null }))],
      ["no id stored (before migration 252)", checkTap(row({ whatsapp_message_id: null }), tapFor(r))],
      ["empty id stored", checkTap(row({ whatsapp_message_id: "" }), tapFor(r, { contextId: "" }))],
    ] as const) {
      expect(check.ok, what).toBe(false);
      if (!check.ok) {
        expect(check.reason, what).toBe("other_message");
        expect(check.resend, what).toBe(false);
        expect(check.said, what).toMatch(/nothing was done/);
        expect(check.said, what).toMatch(/haan 3A4F/);
      }
    }
  });

  it("LAYER 2: CONTENT THAT CHANGED SINCE THE CARD IS REFUSED, and the card is sent again as it now stands", () => {
    const shown = row();
    const now = row({ action_details: { confirm: "Lavender candle — Price ₹999 → ₹599", product_id: "p1", new_price: 599 } });
    const check = checkTap(now, tapFor(shown));
    expect(check).toMatchObject({ ok: false, reason: "changed", resend: true });
    if (!check.ok) expect(check.said).toMatch(/has changed since I showed it to you, so nothing was done/);
  });

  it("BOTH LAYERS ARE NEEDED — the right message with the wrong content fails, and the right content on the wrong message fails", () => {
    const r = row();
    expect(checkTap(r, tapFor(r, { digest: "00000000" })).ok).toBe(false);
    expect(checkTap(r, tapFor(r, { contextId: "wamid.OTHER" })).ok).toBe(false);
  });

  it("another business's card reads exactly like a missing one", () => {
    const mine = checkTap(null, tapFor(row()));
    const theirs = checkTap(row({ dealership_id: "someone-else" }), tapFor(row()));
    expect(theirs).toEqual(mine);
    expect(mine).toMatchObject({ ok: false, reason: "not_waiting" });
  });

  it("a card already decided is never decided again", () => {
    for (const status of ["approved", "rejected", "expired"]) {
      const check = checkTap(row({ status }), tapFor(row()));
      expect(check, status).toMatchObject({ ok: false, reason: "decided", resend: false });
    }
  });
});

describe("the card", () => {
  it("fits Meta's limits, carries the code in the footer, and has Approve / Reject", () => {
    const card = approvalCard(row(), cardTextFromRow(row()));
    expect(card.body.length).toBeLessThanOrEqual(BUTTON_LIMITS.body);
    expect(card.footer!.length).toBeLessThanOrEqual(BUTTON_LIMITS.footer);
    expect(card.footer).toBe('Or reply "haan 3A4F" / "nahi 3A4F"');
    expect(card.body).toContain("Lavender candle — Price ₹999 → ₹499");
    expect(card.buttons.map((b) => b.title)).toEqual(["Approve", "Reject"]);
    for (const b of card.buttons) {
      expect(b.title.length).toBeLessThanOrEqual(BUTTON_LIMITS.title);
      expect(b.id.length).toBeLessThanOrEqual(BUTTON_LIMITS.id);
      expect(parseApprovalTap(b.id)?.digest).toBe(cardDigest(row()));
    }
  });

  it("a description too long to fit is cut AND gets a Details button — never cut silently", () => {
    const card = approvalCard(row(), "x".repeat(5000));
    expect(card.body.length).toBeLessThanOrEqual(BUTTON_LIMITS.body);
    expect(card.body).toContain("…");
    expect(card.buttons.map((b) => b.title)).toEqual(["Approve", "Reject", "Details"]);
  });

  it("A POST IS NEVER SHOWN SHORTENED: too long for a card means no card (the typed version goes instead)", () => {
    expect(postCard(row(), "y".repeat(BUTTON_LIMITS.body + 1))).toBeNull();
    const ok = postCard(row(), "Instagram post:\n\nSoft evenings.");
    expect(ok?.body).toBe("Instagram post:\n\nSoft evenings.");
    expect(ok?.buttons.map((b) => b.title)).toEqual(["Post it", "Don't post"]);
  });

  it("the card's words come from what was stored on the approval", () => {
    expect(cardTextFromRow(row())).toBe("Lavender candle — Price ₹999 → ₹499");
    expect(cardTextFromRow({ action_type: "publish_social_post", action_details: { expect_text: "Soft evenings." } })).toBe("Soft evenings.");
    expect(cardTextFromRow({ action_type: "send_email", action_details: {} })).toBe("send email");
  });
});

describe("storing which message holds the buttons", () => {
  const db = (error: any = null) => {
    const calls: any[] = [];
    const q: any = {
      update: (v: any) => (calls.push(["update", v]), q),
      eq: (c: string, v: any) => (calls.push(["eq", c, v]), q),
      then: (res: any, rej: any) => Promise.resolve({ error }).then(res, rej),
    };
    return { calls, client: { from: (t: string) => (calls.push(["from", t]), q) } };
  };

  it("WRITES ONE COLUMN, ONLY ON A PENDING ROW — never the status, never what the card says", async () => {
    const { calls, client } = db();
    expect(await storeCardMessageId(client, ID, WAMID)).toBeNull();
    expect(calls).toEqual([["from", "pending_approvals"], ["update", { whatsapp_message_id: WAMID }], ["eq", "id", ID], ["eq", "status", "pending"]]);
  });

  it("says when it couldn't save (before migration 252 the column is missing)", async () => {
    const { client } = db({ message: 'column "whatsapp_message_id" does not exist' });
    expect(await storeCardMessageId(client, ID, null)).toMatch(/does not exist/);
  });

  it("THE WEBHOOK ITSELF NEVER WRITES AN APPROVAL ROW", () => {
    expect(code("src/app/api/webhooks/whatsapp/route.ts")).not.toMatch(/from\("pending_approvals"\)\s*\.update/);
  });
});

describe("reading taps", () => {
  const delivery = (messages: any[], field = "messages") => ({ entry: [{ changes: [{ field, value: { messages } }] }] });

  it("reads a reply-button tap with Meta's context id", () => {
    const d = cardDigest(row());
    const taps = readInteractiveTaps(
      delivery([{ from: "919800000001", id: "wamid.IN", type: "interactive", context: { from: "15550000000", id: WAMID }, interactive: { type: "button_reply", button_reply: { id: buttonId("yes", ID, d), title: "Approve" } } }])
    );
    expect(taps).toEqual([{ phone: "919800000001", payload: buttonId("yes", ID, d), title: "Approve", contextId: WAMID }]);
  });

  it("a tap with no context id is read with contextId null — which the check then refuses", () => {
    const [tap] = readInteractiveTaps(delivery([{ from: "91", type: "interactive", interactive: { type: "button_reply", button_reply: { id: "appr:x", title: "Approve" } } }]));
    expect(tap.contextId).toBeNull();
  });

  it("text, template buttons, other fields and empty taps are not interactive taps", () => {
    expect(
      readInteractiveTaps(
        delivery([
          { from: "91", type: "text", text: { body: "haan" } },
          { from: "91", type: "button", button: { payload: "pay_yes:x" } },
          { from: "91", type: "interactive", interactive: { type: "button_reply", button_reply: { title: "Approve" } } },
        ])
      )
    ).toEqual([]);
    expect(readInteractiveTaps(delivery([{ from: "91", type: "interactive", interactive: { button_reply: { id: "a", title: "b" } } }], "account_update"))).toEqual([]);
    expect(readInteractiveTaps(null)).toEqual([]);
  });

  it("Seller Mode's payment taps are still read only by their own reader, unchanged", () => {
    const body = delivery([{ from: "91", type: "interactive", interactive: { type: "button_reply", button_reply: { id: "pay_yes:x", title: "Yes" } } }]);
    expect(readButtonTaps(body)).toEqual([]);
  });
});

describe("a post's card with buttons", () => {
  afterEach(() => vi.restoreAllMocks());
  const preview = { imageUrl: "https://cdn.test/p.png", text: "TYPED • 3A4F: Post to Instagram", textIfPhotoFails: "NO CODE", approvalId: ID, buttonText: "Instagram post:\n\nSoft evenings." };

  it("is sent with buttons when the photo went, and REMEMBERED AS THE TYPED VERSION", async () => {
    const sent: string[] = [];
    const said = await sendPostPreviews([preview], {
      image: async () => void sent.push("image"),
      text: async (t) => void sent.push(`text:${t}`),
      buttons: async () => (sent.push("buttons"), true),
    });
    expect(sent).toEqual(["image", "buttons"]);
    expect(said).toEqual(["TYPED • 3A4F: Post to Instagram"]);
  });

  it("NO BUTTONS WHEN THE PHOTO FAILED — the post can't be approved from a message without its picture", async () => {
    const sent: string[] = [];
    await sendPostPreviews([preview], {
      image: async () => {
        throw new Error("down");
      },
      text: async (t) => void sent.push(`text:${t}`),
      buttons: async () => (sent.push("buttons"), true),
    });
    expect(sent).toEqual(["text:NO CODE"]);
  });

  it("buttons that couldn't be sent fall back to the typed version", async () => {
    const sent: string[] = [];
    await sendPostPreviews([preview], { image: async () => {}, text: async (t) => void sent.push(t), buttons: async () => false });
    expect(sent).toEqual(["TYPED • 3A4F: Post to Instagram"]);
    sent.length = 0;
    await sendPostPreviews([preview], { image: async () => {}, text: async (t) => void sent.push(t), buttons: async () => { throw new Error("x"); } });
    expect(sent).toEqual(["TYPED • 3A4F: Post to Instagram"]);
  });
});

describe("the webhook route", () => {
  const route = () => code("src/app/api/webhooks/whatsapp/route.ts");
  const tapFn = () => {
    const s = route();
    const start = s.indexOf("async function handleOneApprovalTap(");
    const end = s.indexOf("async function handleOneVoice(", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return s.slice(start, end);
  };

  it("ONLY THE VERIFIED OWNER'S TAP IS READ — anyone else's is ignored before the row is even read", () => {
    const fn = tapFn();
    expect(fn).toMatch(/\.eq\("owner_whatsapp_number", tap\.phone\)\s*\.eq\("owner_whatsapp_verified", true\)/);
    const refused = fn.indexOf("if (!dealership) {");
    expect(refused).toBeGreaterThan(-1);
    expect(refused).toBeLessThan(fn.indexOf('.from("pending_approvals")'));
  });

  it("THE ROW IS READ FRESH AND BOTH CHECKS RUN BEFORE ANYTHING IS DECIDED", () => {
    const fn = tapFn();
    const read = fn.indexOf('.from("pending_approvals").select(APPROVAL_COLUMNS).eq("id", parsed.approvalId)');
    const check = fn.indexOf("const check = checkTap(");
    const refused = fn.indexOf("if (!check.ok) {");
    const decided = fn.indexOf("await handleOneMessage(");
    for (const [name, at] of Object.entries({ read, check, refused, decided })) expect(at, name).toBeGreaterThan(-1);
    expect(read).toBeLessThan(check);
    expect(check).toBeLessThan(refused);
    expect(refused).toBeLessThan(decided);
    // The refusal block returns before the decision.
    expect(fn.slice(refused, decided)).toMatch(/return;\s*\}/);
    expect(fn).toMatch(/checkTap\(\(row as ApprovalRow \| null\) \?\? null, \{ dealershipId: String\(dealership\.id\), contextId: tap\.contextId, digest: parsed\.digest \}\)/);
  });

  it("A TAP NEVER DECIDES ON ITS OWN — it goes through the typed path, the same pool and the same decision", () => {
    const fn = tapFn();
    expect(fn).toMatch(/await handleOneMessage\(tap\.phone, tapAsTyped\(parsed\.choice, parsed\.approvalId\), supabase\);/);
    expect(fn).not.toMatch(/applyApprovalDecision|resolvePending|\.update\(/);
    expect(fn).not.toMatch(/from\("pending_approvals"\)\s*\.update/);
  });

  it("the stored message id is cleared before a card is sent, and set from Meta's answer after", () => {
    const s = route();
    const start = s.indexOf("async function sendApprovalButtons(");
    const fn = s.slice(start, s.indexOf("async function sendCardsWithButtons(", start));
    const probe = fn.indexOf("const probe = await storeCardMessageId(supabase, approvalId, null);");
    const send = fn.indexOf("await sendWhatsAppButtons(phone, card)");
    const store = fn.indexOf("const stored = await storeCardMessageId(supabase, approvalId, messageId);");
    expect(probe).toBeGreaterThan(-1);
    expect(fn.slice(probe, send)).toMatch(/if \(probe\) return false;/);
    expect(probe).toBeLessThan(send);
    expect(send).toBeLessThan(store);
  });

  it("taps are read only from Meta, and both new readers run inside the claimed delivery", () => {
    const s = route();
    expect(s).toMatch(/const approvalTaps = provider === "meta" \? readInteractiveTaps\(body\) : \[\];\s*for \(const tap of approvalTaps\) \{\s*await handleOneApprovalTap\(tap, supabase\);/);
    const work = s.slice(s.indexOf("await afterResponse(async () => {"));
    expect(work.indexOf("readInteractiveTaps(body)")).toBeGreaterThan(-1);
  });

  it("a card that couldn't go with buttons falls back to the typed codes", () => {
    const s = route();
    expect(s).toMatch(/if \(cards && !\(await sendCardsWithButtons\(phone, supabase, result\.artifacts as any\[\]\)\)\) await sendWhatsAppText\(phone, cards\);/);
    expect(s).toMatch(/if \(otherCards && !\(await sendCardsWithButtons\(phone, supabase, result\.artifacts as any\[\]\)\)\) await sendWhatsAppText\(phone, otherCards\);/);
  });
});
