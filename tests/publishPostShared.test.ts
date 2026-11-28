// S2 of docs/PLAN-WHATSAPP-SOCIAL-POSTS.md, 29 November 2026 — approving a
// post with "haan CODE" publishes it, through the SAME function as the
// dashboard's Publish button (lib/social/publishPost.ts).
//
// The founder's decision D: an Instagram post that can't go is refused and
// the approval keeps waiting — never sent to Facebook instead.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { code } from "./helpers/source";

const calls: string[] = [];
let igAccount: string | null = "ig-1";
let landed: string | undefined;
vi.mock("@/lib/agents/socialMediaAgent", () => ({
  postPhotoToPage: async () => (calls.push("fb_photo"), { id: "fb-1" }),
  postTextToPage: async () => (calls.push("fb_text"), { id: "fb-2" }),
  getConnectedInstagramAccountId: async () => igAccount,
  postPhotoToInstagram: async () => (calls.push("ig_photo"), { id: "ig-post-1" }),
  readPostMessage: async () => landed,
}));
vi.mock("@/lib/crypto/oauthSecrets", () => ({ readMetaPageToken: () => "page-token" }));
vi.mock("@/lib/attribution/pieces", () => ({ registerPiece: async () => null }));

import { publishPost } from "@/lib/social/publishPost";

let approval: any;
let spent: any[];
function db() {
  return {
    from: (table: string) => {
      let op = "select";
      let values: any = {};
      const filters: [string, any][] = [];
      const api: any = {
        select: () => api,
        eq: (k: string, v: any) => (filters.push([k, v]), api),
        update: (v: any) => ((op = "update"), (values = v), api),
        maybeSingle: async () => ({ data: table === "pending_approvals" ? approval : null, error: null }),
        single: async () => ({ data: table === "dealerships" ? { fb_page_id: "page-1" } : null, error: null }),
        then: (res: any) => {
          if (op === "update" && table === "pending_approvals") spent.push({ values, filters });
          return res({ error: null });
        },
      };
      return api;
    },
  };
}

const TEXT = "Some evenings just need to be softer.";
const row = (over: Record<string, any> = {}) => ({ id: "ap-1", dealership_id: "d1", status: "pending", action_type: "publish_social_post", action_details: { expect_text: TEXT }, ...over });

beforeEach(() => {
  calls.length = 0;
  spent = [];
  igAccount = "ig-1";
  landed = TEXT;
  approval = row();
});
afterEach(() => vi.restoreAllMocks());

describe("1. INSTAGRAM IS INSTAGRAM — never Facebook instead (decision D)", () => {
  it("POSTED TO INSTAGRAM ONLY, and the approval spent after", async () => {
    const r = await publishPost(db(), "d1", { caption: TEXT, imageUrl: "https://cdn.example/p.jpg", destination: "instagram", approvalId: "ap-1", expectText: TEXT });
    expect(r).toMatchObject({ ok: true, body: { destination: "instagram", post_id: "ig-post-1" } });
    expect(calls).toEqual(["ig_photo"]);
    expect(spent).toHaveLength(1);
  });

  it("NO PICTURE: REFUSED BEFORE ANYTHING IS POSTED — nothing to Facebook, approval still waiting", async () => {
    const r = await publishPost(db(), "d1", { caption: TEXT, imageUrl: null, destination: "instagram", approvalId: "ap-1" });
    expect(r).toEqual({ ok: false, status: 400, error: "Instagram needs an image — nothing was posted." });
    expect(calls).toEqual([]);
    expect(spent).toEqual([]);
  });

  it("THE INSTAGRAM LINK GONE (expired connection): REFUSED, said plainly, nothing to Facebook, approval still waiting", async () => {
    igAccount = null;
    const r = await publishPost(db(), "d1", { caption: TEXT, imageUrl: "https://cdn.example/p.jpg", destination: "instagram", approvalId: "ap-1" });
    expect(r).toEqual({ ok: false, status: 400, error: "No Instagram professional account is linked to your Facebook Page, so nothing was posted." });
    expect(calls).toEqual([]);
    expect(spent).toEqual([]);
  });
});

describe("1b. A POST INSTAGRAM REFUSES LEAVES THE APPROVAL WAITING", () => {
  it("INSTAGRAM THROWS: an error, and the approval is NOT spent — the owner can say 'haan' again", async () => {
    const agent: any = await import("@/lib/agents/socialMediaAgent");
    const spy = vi.spyOn(agent, "postPhotoToInstagram").mockRejectedValueOnce(new Error("Media upload failed"));
    const r = await publishPost(db(), "d1", { caption: TEXT, imageUrl: "https://cdn.example/p.jpg", destination: "instagram", approvalId: "ap-1" });
    expect(r).toEqual({ ok: false, status: 500, error: "Media upload failed" });
    expect(spent).toEqual([]);
    spy.mockRestore();
  });
});

describe("2. FACEBOOK", () => {
  it("WORDS ALONE GO TO THE PAGE, AND ARE READ BACK", async () => {
    const r = await publishPost(db(), "d1", { caption: TEXT, destination: "facebook", approvalId: "ap-1" });
    expect(r).toMatchObject({ ok: true, body: { destination: "facebook", post_id: "fb-2", verified: "match" } });
    expect(calls).toEqual(["fb_text"]);
  });

  it("WHAT LANDED DIFFERS: SAID, with the words", async () => {
    landed = "something else";
    const r = await publishPost(db(), "d1", { caption: TEXT, destination: "facebook" });
    expect(r).toMatchObject({ ok: true, body: { verified: "differs", landed_text: "something else" } });
  });
});

describe("3. THE APPROVAL", () => {
  it("THE TEXT MUST BE THE APPROVED TEXT", async () => {
    const r = await publishPost(db(), "d1", { caption: "a different post", destination: "facebook", approvalId: "ap-1" });
    expect(r).toMatchObject({ ok: false, status: 400 });
    expect(calls).toEqual([]);
  });

  it("THE CARD'S OWN expect_text MUST MATCH TOO — even with no approval row (the 8 Oct 2026 check)", async () => {
    const r = await publishPost(db(), "d1", { caption: "what is being posted", destination: "facebook", expectText: "what the card showed" });
    expect(r).toEqual({ ok: false, status: 400, error: "The text being posted isn't the text that was approved, so nothing was posted." });
    expect(calls).toEqual([]);
  });

  it("SINGLE USE: an approval already used posts nothing again", async () => {
    approval = row({ status: "approved" });
    const r = await publishPost(db(), "d1", { caption: TEXT, destination: "facebook", approvalId: "ap-1" });
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(calls).toEqual([]);
  });

  it("ANOTHER BUSINESS'S APPROVAL POSTS NOTHING", async () => {
    approval = row({ dealership_id: "someone-else" });
    expect(await publishPost(db(), "d1", { caption: TEXT, destination: "facebook", approvalId: "ap-1" })).toMatchObject({ ok: false, status: 400 });
    expect(calls).toEqual([]);
  });
});

describe("4. 'haan CODE' PUBLISHES — the missing decide.ts branch, read with comments stripped", () => {
  const decide = code("src/lib/approvals/decide.ts");
  const branch = decide.slice(decide.indexOf('if (approval?.action_type === "publish_social_post") {'), decide.indexOf('if (approval?.action_type === "create_discount_code") {'));

  it("THE BRANCH EXISTS, AND PUBLISHES THROUGH THE SHARED FUNCTION", () => {
    expect(branch.length).toBeGreaterThan(200);
    expect(branch).toMatch(/const posted = await publishPost\(service, approval\.dealership_id, \{/);
  });

  it("EXACTLY THE APPROVED TEXT, TO EXACTLY THE ROW'S DESTINATION, WITH THIS APPROVAL", () => {
    expect(branch).toMatch(/caption: String\(d\?\.expect_text \?\? ""\),/);
    expect(branch).toMatch(/expectText: d\?\.expect_text,/);
    expect(branch).toMatch(/approvalId: String\(id\),/);
    expect(branch).toMatch(/postToInstagram: false,/);
  });

  it("NO DESTINATION ON THE ROW: NOTHING IS POSTED", () => {
    expect(branch).toMatch(/if \(!destination\) \{\s*return NextResponse\.json\(\{ error: [^}]*nothing was posted\.?" \}, \{ status: 400 \}\);/);
  });

  it("A REFUSAL RETURNS BEFORE THE ROW IS MARKED APPROVED — so it keeps waiting", () => {
    expect(branch).toMatch(/if \(!posted\.ok\) return NextResponse\.json\(\{ error: posted\.error \}, \{ status: posted\.status \}\);/);
  });

  it("THE DASHBOARD BUTTON'S ROUTE USES THE SAME FUNCTION — the two cannot drift", () => {
    const route = code("src/app/api/social/post/route.ts");
    expect(route).toMatch(/const posted = await publishPost\(service, dealershipId, \{/);
    expect(route).not.toMatch(/postPhotoToInstagram|postPhotoToPage|postTextToPage/);
  });
});
