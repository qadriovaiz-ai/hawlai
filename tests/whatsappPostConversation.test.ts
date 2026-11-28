// THE FOUNDER'S SECOND LIVE TEST, 29 November 2026, replayed.
//
//   chat:  "... dono ke liye approval card aayega ... Ready hain?"
//   owner: "Ha ready hu"      -> nine unrelated approvals were listed
//   owner: "Haan123E"         -> a paid graphic's code, suggested BY us
//   owner: "Ha dono k liye"   -> asked for the platform again
//   owner: "Instagram"        -> two Instagram drafts, no Facebook post, no
//                                approvals; told both cards were saved on
//                                the Content Marketing page
//
// The live records showed 123E still pending and nothing spent.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { code } from "./helpers/source";
import { parseDecision, isDecisionHere, wasJustShown, codesShown, cannotTell, resolvePending, type Pending } from "@/lib/whatsapp/pendingReply";
import { lastSaidInWhatsAppChat } from "@/lib/whatsapp/sessionHistory";
import { platformsForRequest } from "@/lib/social/postPicture";
import { postPreviews, replyBesidePosts, sendPostPreviews } from "@/lib/whatsapp/postPreview";
import { describeApproval } from "@/lib/whatsapp/approvalReply";
import { extractArtifact } from "@/lib/agents/masterBrainV2";
import { TOOLS } from "@/lib/businessBrain/toolSchemas";

const READY = "Pehle Instagram ke liye post banata hun, fir Facebook ke liye — dono ke liye approval card aayega. Ready hain?";
const PROMPT = 'Waiting for your OK:\n• 372A: "Clay mug" — Main photo: replaced\n\nReply "haan 372A" to approve, or "nahi 372A" to reject.';
const decides = (text: string, lastSaid: string | null) => {
  const reply = parseDecision(text);
  return Boolean(reply && isDecisionHere(text, reply, lastSaid));
};
const item = (id: string): Pending => ({ id, kind: "approval", describe: describeApproval({ id, action_type: "generate_graphic", amount: 3.393 } as any) });

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("1. A YES WITHOUT A CODE IS A DECISION ONLY WHEN WE JUST ASKED FOR ONE", () => {
  it("'Ha ready hu', ANSWERING THE CHAT'S OWN QUESTION, GOES TO THE CHAT", () => {
    expect(decides("Ha ready hu", READY)).toBe(false);
  });

  it("SO DOES A PLAIN 'haan' — with one paid item waiting, it would have been approved", () => {
    expect(resolvePending([item("123e0000")], parseDecision("haan")!).ok).toBe(true); // the resolver alone would act
    expect(decides("haan", READY)).toBe(false);
    expect(decides("ok", "Done — approved 372A: update product image.")).toBe(false);
  });

  it("RIGHT AFTER WE SHOWED A CODE, A PLAIN YES OR NO IS STILL THE DECISION", () => {
    for (const t of ["haan", "Haan ji", "theek hai", "ok kar do", "yes please", "nahi", "no"]) expect(decides(t, PROMPT), t).toBe(true);
  });

  it("BUT NOT WHEN IT SAYS ANYTHING MORE THAN YES — 'ok thanks' must not publish a post", () => {
    for (const t of ["Ha ready hu", "ok thanks", "ha dono", "done bhai"]) expect(decides(t, PROMPT), t).toBe(false);
  });

  it("WITH A CODE, IT ALWAYS IS ONE — whatever was said before", () => {
    expect(decides("haan 372A", null)).toBe(true);
    expect(decides("nahi 372A", READY)).toBe(true);
  });

  it("'Haan123E' (no space) IS NOT A DECISION — the founder's question", () => {
    expect(parseDecision("Haan123E")).toBeNull();
  });

  it("WHAT WE LAST SAID COULDN'T BE READ, OR THERE IS NONE: not a decision", async () => {
    expect(decides("haan", null)).toBe(false);
    const db = (r: any) => ({ from: () => { const api: any = { select: () => api, eq: () => api, maybeSingle: async () => r }; return api; } });
    expect(await lastSaidInWhatsAppChat(db({ data: null, error: { message: "down" } }), "91")).toBeNull();
    expect(await lastSaidInWhatsAppChat(db({ data: null, error: null }), "91")).toBeNull();
    expect(await lastSaidInWhatsAppChat(db({ data: { history: [{ role: "assistant", content: PROMPT }] }, error: null }), "91")).toBe(PROMPT);
    expect(await lastSaidInWhatsAppChat(db({ data: { history: [{ role: "assistant", content: PROMPT }, { role: "user", content: "x" }] }, error: null }), "91")).toBeNull();
  });

  it("A PLAIN YES ACTS ONLY ON THE ITEM WE SHOWED — not on whichever one is left", () => {
    const yes = parseDecision("haan")!;
    expect(codesShown(PROMPT)).toEqual(["372A"]);
    expect(wasJustShown(item("372a0000"), yes, PROMPT)).toBe(true);
    expect(wasJustShown(item("123e0000"), yes, PROMPT)).toBe(false);
    expect(wasJustShown(item("123e0000"), parseDecision("haan 123E")!, PROMPT)).toBe(true);
  });

  it("OUR HELP NEVER SUGGESTS A REAL CODE, AND NAMES EACH CODE ONCE", () => {
    const said = cannotTell("ambiguous", [item("123e0000"), item("22100000")]);
    expect(said).not.toMatch(/haan 123E/);
    expect(said).not.toMatch(/123E: 123E/);
    expect(said).toMatch(/• 123E: generate graphic/);
    expect(said).toMatch(/Reply with the code of the one you mean: "haan CODE"/);
  });

  it("THE WEBHOOK CHECKS BOTH BEFORE DECIDING — read with comments stripped", () => {
    const route = code("src/app/api/webhooks/whatsapp/route.ts");
    const branch = route.slice(route.indexOf("const reply = parseDecision(text);"), route.indexOf("applyApprovalDecision(\n"));
    expect(branch).toMatch(/const lastSaid = reply && !reply\.code \? await lastSaidInWhatsAppChat\(supabase, phone\) : null;\s*if \(reply && isDecisionHere\(text, reply, lastSaid\)\) \{/);
    expect(branch).toMatch(/if \(!wasJustShown\(found\.row, reply, lastSaid\)\) \{\s*await tell\(cannotTell\("ambiguous", pending\)\);\s*return;/);
    // Before EITHER kind of item is acted on.
    expect(branch.indexOf("wasJustShown(found.row")).toBeLessThan(branch.indexOf("applySuggestionDecision("));
  });
});

describe("2. THE PLATFORM, READ ACROSS THE OWNER'S ANSWERS", () => {
  const u = (content: string) => ({ role: "user", content });
  const a = (content: string) => ({ role: "assistant", content });

  it("'Ha dono k liye' ANSWERING 'Instagram aur Facebook dono?' IS BOTH", () => {
    expect(platformsForRequest("Ha dono k liye", [u("x"), a("Instagram aur Facebook dono ke liye post banani hai, sahi hai?")])).toEqual(["instagram", "facebook"]);
  });

  it("THE CLEAR REQUEST NEEDS NO QUESTION AT ALL", () => {
    expect(platformsForRequest("Lavender candle pe post karo instagram aur facebook dono pe", [])).toEqual(["instagram", "facebook"]);
  });

  it("AN ANSWER CARRIES ON THE REQUEST IT ANSWERS", () => {
    expect(platformsForRequest("clay mug", [u("instagram pe post karo"), a("Kis product ki?")])).toEqual(["instagram"]);
    expect(platformsForRequest("haan", [u("facebook pe post karo"), a("Kis product ki?"), u("clay mug"), a("Yehi wala?")])).toEqual(["facebook"]);
  });

  it("A NEW REQUEST NEVER TAKES AN OLDER ONE'S PLATFORM (decision B: not named means asked)", () => {
    const old = [u("clay mug pe instagram post banao"), a("Ho gaya. Aur kuch chahiye?")];
    expect(platformsForRequest("ab rose soap pe post karo", old)).toEqual([]);
    expect(platformsForRequest("rose soap ke liye kuch banao", old)).toEqual([]);
  });

  it("A MESSAGE THAT ANSWERS NO QUESTION CARRIES NOTHING ON", () => {
    expect(platformsForRequest("accha", [u("instagram pe post karo"), a("Ho gaya.")])).toEqual([]);
  });

  it("'dono' ABOUT TWO PRODUCTS, OR A YES TO 'Instagram ya Facebook?', IS NOT BOTH", () => {
    expect(platformsForRequest("dono", [u("x"), a("Clay mug ya rose soap?")])).toEqual([]);
    expect(platformsForRequest("haan", [u("clay mug ka post"), a("Instagram ya Facebook?")])).toEqual([]);
  });
});

describe("3. THE POST MESSAGE IS WRITTEN BY CODE", () => {
  const ID = "5a1e0000-0000-4000-8000-000000000000";
  const ig = { connected: true, platform: "instagram", name: null, why: null };
  const result = (over: Record<string, any> = {}) => ({
    caption: "Slow evenings, softer light.",
    hashtags: ["#handmade"],
    _contentType: "instagram_post",
    _destinations: { instagram: ig, facebook: { connected: true, platform: "facebook", name: "Shop", why: null } },
    _postApprovalId: ID,
    _imageUrl: "https://cdn.example/p.jpg",
    _imageSource: "site",
    _savedId: "c1",
    ...over,
  });
  const card = (over: Record<string, any> = {}, type = "instagram_post") => extractArtifact("generate_content", { contentType: type }, result({ _contentType: type, ...over })) as any;

  it("WITH AN APPROVAL: the photo, the EXACT words that will be posted, then the code", () => {
    const artifact = card();
    const [p] = postPreviews([artifact]);
    expect(p.imageUrl).toBe("https://cdn.example/p.jpg");
    expect(p.text).toContain(artifact.publish.payload.expect_text);
    expect(p.text).toContain("Slow evenings, softer light.");
    expect(p.text).toMatch(/^Instagram post:\n\n/);
    expect(p.text).toContain("• 5A1E: Post to your Instagram");
    expect(p.text).toContain('Reply "haan 5A1E" to post it publicly right away, or "nahi 5A1E" to drop it.');
    // And a plain "haan" right after it is a decision about exactly it.
    expect(codesShown(p.text)).toEqual(["5A1E"]);
  });

  it("WITHOUT ONE: the exact reason, and NO code — what the founder should have been told", () => {
    const why = "Posting to Instagram isn't connected.";
    const [p] = postPreviews([card({ _postApprovalId: undefined, _noCodeReason: why, _destinations: { instagram: { ...ig, connected: false, why }, facebook: null } })]);
    expect(p.text).toContain("Slow evenings, softer light.");
    expect(p.text).toContain(`This post can't be approved yet, so there is no code and nothing was posted. ${why}`);
    expect(p.text).not.toMatch(/haan/);
    expect(codesShown(p.text)).toEqual([]);
  });

  it("CONNECTED BUT NO PICTURE: the dashboard keeps its own button, and WhatsApp says why there is no code", () => {
    const artifact = card({ _postApprovalId: undefined, _imageUrl: undefined, _noCodeReason: "Instagram needs a picture." });
    expect(artifact.publish).toBeTruthy();
    const [p] = postPreviews([artifact]);
    expect(p.text).toMatch(/there is no code and nothing was posted\. Instagram needs a picture\.$/);
  });

  it("INSTAGRAM AND FACEBOOK: two posts, each with its own words and code", () => {
    const fb = card({ _postApprovalId: "fb110000-0000-4000-8000-000000000000", caption: "For Facebook." }, "facebook_post");
    const [one, two] = postPreviews([card(), fb]);
    expect(one.text).toContain("• 5A1E:");
    expect(two.text).toMatch(/^Facebook post:\n\nFor Facebook\./);
    expect(two.text).toContain("• FB11: Post to your Facebook Page: Shop");
  });

  it("WHAT THE CLAIMS CHECK SAID IS SHOWN, since the model's reply may not be", () => {
    const [p] = postPreviews([{ ...card(), claimsNote: "Took out: no shortcuts." }]);
    expect(p.text).toContain("Note: Took out: no shortcuts.");
  });

  it("THE TOOL ASKED OR REFUSED: no card, and no message about a post that wasn't written", () => {
    expect(extractArtifact("generate_content", { contentType: "instagram_post" }, { needs_platform: true, note: "x" })).toBeNull();
    expect(extractArtifact("generate_content", { contentType: "facebook_post" }, { wrong_platform: true, note: "x" })).toBeNull();
    expect(postPreviews([{ claimsNote: "x" }])).toEqual([]);
  });

  it("A PHOTO THAT COULDN'T BE SENT MEANS NO CODE — and what was really said is what is remembered", async () => {
    const texts: string[] = [];
    const said = await sendPostPreviews(postPreviews([card()]), {
      text: async (t) => texts.push(t),
      image: async () => { throw new Error("refused"); },
    });
    expect(texts).toEqual(said);
    expect(codesShown(said[0])).toEqual([]);
    expect(said[0]).toMatch(/Its photo couldn't be sent here/);
  });

  it("THE PHOTO GOES FIRST", async () => {
    const order: string[] = [];
    await sendPostPreviews(postPreviews([card()]), { text: async () => order.push("text"), image: async () => order.push("image") });
    expect(order).toEqual(["image", "text"]);
  });

  it("THE FOUNDER'S FALSE REPLY IS NOT SENT when the turn made posts and nothing else", () => {
    const lie = "Dono posts ready hain!\nApproval cards Content Marketing page pe save ho gaye hain.";
    const arts = [card(), card()];
    expect(replyBesidePosts(lie, ["generate_content", "generate_content"], arts, postPreviews(arts))).toBeNull();
  });

  it("WHEN SOMETHING ELSE HAPPENED TOO its words are kept, minus any line about Content Marketing", () => {
    const arts = [card()];
    const reply = "Aaj 3 orders aaye.\n\n✅ Saved to Content Marketing — view it there.";
    expect(replyBesidePosts(reply, ["get_analytics_summary", "generate_content"], arts, postPreviews(arts))).toBe("Aaj 3 orders aaye.");
    // A second post that failed makes no card: its explanation is kept.
    expect(replyBesidePosts("Facebook wala nahi bana.", ["generate_content", "generate_content"], arts, postPreviews(arts))).toBe("Facebook wala nahi bana.");
    // So is anything else the turn made.
    expect(replyBesidePosts("Blog bhi.", ["generate_content"], [...arts, {}], postPreviews(arts))).toBe("Blog bhi.");
  });

  it("THE WEBHOOK USES IT, AND REMEMBERS WHAT WAS SHOWN — read with comments stripped", () => {
    const route = code("src/app/api/webhooks/whatsapp/route.ts");
    const block = route.slice(route.indexOf("const previews = postPreviews("), route.indexOf("const cards = cardsForWhatsApp("));
    expect(block).toMatch(/if \(previews\.length\) \{\s*const beside = replyBesidePosts\(result\.reply, result\.toolsUsed, result\.artifacts as any\[\], previews\);\s*if \(beside\) await sendWhatsAppText\(phone, beside\);/);
    expect(block).toMatch(/const shown = await sendPostPreviews\(previews,/);
    expect(block).toMatch(/\{ role: "assistant", content: \[beside, \.\.\.shown, otherCards\]\.filter\(Boolean\)\.join\("\\n\\n"\) \},\s*\]\);\s*return;/);
    expect(block).not.toMatch(/sendWhatsAppText\(phone, result\.reply\)/);
  });
});

describe("4. NOTHING THE MODEL READS SENDS THE OWNER TO A PAGE FOR A POST", () => {
  const src = code("src/lib/agents/masterBrainV2.ts");
  const tool = src.slice(src.indexOf('case "generate_content": {'), src.indexOf('case "generate_seo": {'));

  it("THE MAIN PROMPT'S 'SAVED TO' LINE — the instruction the last fix missed — no longer covers posts", () => {
    const rule = src.slice(src.indexOf("- Everything you GENERATE"), src.indexOf("- You CAN set the search title"));
    expect(rule).toMatch(/EXCEPTION — this does NOT apply to an Instagram or Facebook post/);
    expect(rule).toMatch(/never name Content Marketing or any page for it/);
  });

  it("NOR DOES THE TOOL'S OWN NOTE", () => {
    expect(tool).toMatch(/wantedPlatform \? "" : `Saved as a draft on the Content Marketing page\.`,/);
    expect(tool).toMatch(/wantedPlatform \? "Do NOT mention Content Marketing, the dashboard or where it was saved\." : "",/);
  });

  it("NO APPROVAL ALWAYS COMES WITH ITS REASON — connection, picture, or a failed approval", () => {
    expect(tool).toMatch(/!wantedPlatform \|\| postApprovalId\s*\? null/);
    expect(tool).toMatch(/: !postTo\?\.connected\s*\? postTo\?\.why \?\?/);
    expect(tool).toMatch(/: instagramWithoutPicture\s*\? "Instagram needs a picture/);
    expect(tool).toMatch(/else postApprovalError = askedPost\.error;/);
    expect(tool).toMatch(/: postApprovalError \?\?/);
    expect(tool).toMatch(/\.\.\.\(noCodeReason \? \{ _noCodeReason: noCodeReason \} : \{\}\),/);
    expect(tool).toMatch(/There is NO approval and NO code for this post, so never say there is/);
  });

  it("AND IT IS TOLD NOT TO ASK 'READY?' — approving the post is the confirmation", () => {
    const d: string = (TOOLS as any[]).find((t) => t.name === "generate_content").description;
    expect(d).toMatch(/Don't ask them yourself whether they are ready/);
    expect(d).toMatch(/approving the post IS the confirmation/);
    expect(d).toMatch(/Only say a post has an approval or a code if its result says so/);
  });
});
