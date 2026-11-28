// S1 + S3 + decision B of docs/PLAN-WHATSAPP-SOCIAL-POSTS.md, 29 Nov 2026 —
// "aaj [topic] pe post karna hai" on WhatsApp → the product's own photo +
// the caption → a code → "haan CODE" publishes (S2).

import { describe, it, expect } from "vitest";
import { code } from "./helpers/source";
import { platformsNamed, productForPost } from "@/lib/social/postPicture";
import { cardsForWhatsApp, socialPostCard, approvalCode } from "@/lib/whatsapp/approvalReply";

describe("DECISION B — the platform the owner named, read from their own words", () => {
  it("INSTAGRAM, FACEBOOK, BOTH, OR NONE", () => {
    expect(platformsNamed("Lavender candle pr ek instagram post banao")).toEqual(["instagram"]);
    expect(platformsNamed("insta pe daal do")).toEqual(["instagram"]);
    expect(platformsNamed("FB post chahiye")).toEqual(["facebook"]);
    expect(platformsNamed("facebook aur instagram dono")).toEqual(["instagram", "facebook"]);
    expect(platformsNamed("aaj lavender candle pe post karna hai")).toEqual([]);
  });

  it("A WORD MERELY CONTAINING IT IS NOT IT", () => {
    expect(platformsNamed("instant offer post")).toEqual([]);
    expect(platformsNamed("big sale")).toEqual([]);
  });

  it("THE TOOL ASKS BEFORE WRITING ANYTHING when no platform was named, and the owner's word overrides the model's", () => {
    const src = code("src/lib/agents/masterBrainV2.ts");
    const tool = src.slice(src.indexOf('case "generate_content": {'), src.indexOf('case "generate_seo": {'));
    const ask = tool.indexOf("needs_platform: true,");
    expect(ask).toBeGreaterThan(-1);
    expect(tool).toMatch(/const said = platformsNamed\(ownerMessage\);\s*if \(!said\.length\) \{\s*return \{\s*needs_platform: true,/);
    expect(ask).toBeLessThan(tool.indexOf("await generateContent("));
    expect(tool).toMatch(/if \(said\.length === 1\) contentType = said\[0\] === "instagram" \? "instagram_post" : "facebook_post";/);
    expect(tool).toMatch(/await generateContent\(contentType, ctx\.name,/);
  });

  it("THE OWNER'S OWN WORDS REACH THE TOOL", () => {
    expect(code("src/lib/agents/masterBrainV2.ts")).toMatch(/result = await executeTool\(supabase, ctx, block\.name, block\.input, groundingContext, conversationId, message\);/);
  });
});

describe("S1 / DECISION A — the product's own photo", () => {
  const P = [
    { name: "Lavender candle", images: ["https://cdn.example/lav.jpg"] },
    { name: "Mamra Badam from Kashmir", images: ["https://cdn.example/mamra.jpg"] },
    { name: "Badam Oil", images: [] },
    { name: "Candle", images: ["https://cdn.example/c.jpg"] },
  ];

  it("THE WHOLE NAME IN THE REQUEST: that product", () => {
    expect(productForPost("Lavender candle pr ek instagram post banao", P)?.name).toBe("Lavender candle");
  });

  it("TWO OF A LONGER NAME'S OWN WORDS: that product — 'mamra badam' is Mamra Badam from Kashmir", () => {
    expect(productForPost("aaj mamra badam pe post", P)?.name).toBe("Mamra Badam from Kashmir");
  });

  it("ONE SHARED WORD IS NOT ENOUGH, AND TWO FITTING IS NO GUESS", () => {
    expect(productForPost("badam ki post", P)).toBeNull();
    expect(productForPost("Diwali sale post", P)).toBeNull();
    // Two different products, both fitting: no photo rather than a guess.
    expect(productForPost("lavender candle aur mamra badam ki combo post", P)).toBeNull();
  });

  it("THE PICTURE GOES ON THE APPROVAL ROW — what 'haan' publishes — and on the card", () => {
    const src = code("src/lib/agents/masterBrainV2.ts");
    expect(src).toMatch(/\.\.\.\(picture \? \{ image_url: picture\.url, image_source: "site", image_product: picture\.product \} : \{\}\),/);
    expect(src).toMatch(/imageUrl: typeof result\?\._imageUrl === "string" \? result\._imageUrl : null,/);
    expect(src).toMatch(/const postConfirm = publicPostConfirm\(postTo, \{ hasImage: Boolean\(picture\) \}\);/);
  });

  it("AN INSTAGRAM POST WITH NO PICTURE GETS NO CODE — it could never post", () => {
    const src = code("src/lib/agents/masterBrainV2.ts");
    expect(src).toMatch(/const instagramWithoutPicture = wantedPlatform === "instagram" && !picture;\s*if \(postTo\?\.connected && !_fallback && !instagramWithoutPicture\) \{/);
  });
});

describe("S3 — the preview and the code on WhatsApp", () => {
  const ID = "5a1e0000-0000-4000-8000-000000000000";
  const postCard = (over: Record<string, any> = {}) => ({
    kind: "document",
    label: "instagram post",
    publish: { target: "social_post", label: "Publish to your Instagram", payload: { approval_id: ID, image_url: "https://cdn.example/lav.jpg", ...over } },
  });

  it("A POST'S CARD BECOMES A CODE: where it goes, and that the photo above goes with it", () => {
    const text = cardsForWhatsApp([postCard() as any])!;
    expect(text).toBe(
      `Waiting for your OK:\n• ${approvalCode(ID)}: Post to your Instagram — the caption above, with the photo above, exactly as shown. Public as soon as you say haan.\n\nReply "haan ${approvalCode(ID)}" to approve, or "nahi ${approvalCode(ID)}" to reject. Nothing changes until you do.`
    );
  });

  it("WORDS ONLY (Facebook) SAY SO", () => {
    expect(socialPostCard({ publish: { target: "social_post", label: "Publish to your Facebook Page: Shop", payload: { approval_id: ID } } } as any)?.line).toBe(
      "Post to your Facebook Page: Shop — the caption above, exactly as shown. Public as soon as you say haan."
    );
  });

  it("NO APPROVAL ON THE CARD, NO CODE — a card that can't be approved is not offered", () => {
    expect(cardsForWhatsApp([postCard({ approval_id: null }) as any])).toBeNull();
    expect(socialPostCard({ publish: { target: "website", payload: { approval_id: ID } } } as any)).toBeNull();
  });

  it("THE PHOTO IS SENT AFTER THE CAPTION AND BEFORE THE CODE — read with comments stripped", () => {
    const route = code("src/app/api/webhooks/whatsapp/route.ts");
    expect(route).toMatch(/if \(post\?\.imageUrl\) await sendWhatsAppImage\(phone, post\.imageUrl, "The photo for this post"\);/);
  });

  it("THE DASHBOARD CARD IS UNTOUCHED: its own Publish button, no second set of approval buttons", () => {
    expect(code("src/components/chat/MasterChatPage.tsx")).toMatch(/\{artifact\.approval && !artifact\.publish && \(/);
  });
});

// 29 Nov 2026, the founder's live test: "aaj lavender candle pr post kro",
// then "schedule it for both instagram and facebook". The chat never called
// the tool — it said it couldn't post from chat and sent him to the
// dashboard, because the tool's description only said "generate".
describe("WHAT THE MODEL IS TOLD THE TOOL DOES", () => {
  it("A POST IS PUBLISHED ON APPROVAL — 'haan CODE' on WhatsApp — and the chat must not send the owner to the dashboard", async () => {
    const { TOOLS } = await import("@/lib/businessBrain/toolSchemas");
    const d: string = (TOOLS as any[]).find((t) => t.name === "generate_content").description;
    expect(d).toMatch(/for instagram_post and facebook_post this ALSO makes the post ready to publish/);
    expect(d).toMatch(/on WhatsApp by replying "haan CODE", and it is posted to that platform right then/);
    expect(d).toMatch(/NEVER tell them to go to the dashboard or the Content Marketing page to post it, and never say you can't post from chat\./);
  });

  it("IT IS CALLED FOR 'schedule it' TOO — and says plainly a post goes out when approved, not later", async () => {
    const { TOOLS } = await import("@/lib/businessBrain/toolSchemas");
    const d: string = (TOOLS as any[]).find((t) => t.name === "generate_content").description;
    expect(d).toMatch(/including "post it", "schedule it" or "daal do"/);
    expect(d).toMatch(/there is no posting at a later time, so if they ask to schedule, say plainly it posts when they approve/);
  });

  it("THE MODEL DOESN'T ASK THE PLATFORM ITSELF; 'both' IS TWO CALLS — two posts, two codes", async () => {
    const { TOOLS } = await import("@/lib/businessBrain/toolSchemas");
    const d: string = (TOOLS as any[]).find((t) => t.name === "generate_content").description;
    expect(d).toMatch(/this tool asks "Instagram or Facebook\?" when they didn't say/);
    expect(d).toMatch(/If they want both Instagram and Facebook, call this twice: once as instagram_post and once as facebook_post\./);
  });
});
