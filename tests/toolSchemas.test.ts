// THE 59 CHAT TOOL SCHEMAS, AND THE PROMPT-CACHE PREFIX THEY ARE —
// S6/P3a.
//
// The schemas moved out of `masterBrainV2.ts` (5,180 lines down to
// 4,522) into `businessBrain/toolSchemas.ts`, byte for byte. The move
// was verified against the committed file before it was made: 658
// lines, identical.
//
// WHY A FINGERPRINT AND NOT JUST A COUNT. `cachedTools()` marks the
// LAST entry with `cache_control: ephemeral`, which makes this array
// the Anthropic prompt-cache prefix. A prefix must be byte-identical
// every request or the cache misses and every chat turn pays full
// price — this project has already spent nine days of unattended
// credit on a change nobody was watching (1 November 2026). So a
// change here is allowed, sometimes necessary, and must be DELIBERATE:
// the fingerprint below fails, and whoever changed a schema updates it
// in the same commit and says why.
//
// WHAT THIS FILE DOES NOT ASSERT: that the schemas are good. What each
// tool accepts is tested where the tool is tested. This is about the
// array being one thing, in one place, in one order.

import { describe, it, expect } from "vitest";
import crypto from "crypto";
import { TOOLS } from "@/lib/businessBrain/toolSchemas";
import { TOOLS as REEXPORTED, cachedTools } from "@/lib/agents/masterBrainV2";
import { TOOL_FAMILIES, familyOf } from "@/lib/businessBrain/toolRegistry";
import { code, sourceWithComments } from "./helpers/source";

/**
 * The prompt-cache prefix, as it stands.
 *
 * Updated deliberately, in the same commit as the schema change, with
 * the reason in the commit message. 59 tools, 51,770 characters of
 * JSON, recorded 2026-11-04 when the array moved.
 *
 * 60 tools, recorded 2026-11-12: get_growth_report (R3). The daily
 * email stopped in R2b on the founder'"'"'s decision, so the report had to
 * become something he can ask for — from the Strategy page and from
 * chat, which were his words. The tool was APPENDED rather than slotted
 * in beside the other report tool, because the cache prefix is the
 * array up to the marker: an insertion in the middle would have missed
 * the cache on every tool after it, on every turn, until it warmed
 * again.
 */
// CHANGED DELIBERATELY, 13 November 2026 (V5b). `create_workflow`'s
// triggerType enum gained "visitor_intent" — the first trigger that is
// about what a visitor DID rather than what the CRM recorded. The tool
// count is unchanged; one existing schema gained one enum value.
//
// The cost is stated rather than waved past: this invalidates the
// Anthropic prompt-cache prefix, so chat turns pay full price until the
// cache warms again. A one-value enum change was judged worth it
// because the alternative is a trigger the owner can only reach through
// the dashboard, in a product whose premise is that chat can do it.
// Updated 21 November 2026 for the three Shopify content tools —
// edit_collection_text, publish_blog_post, upload_store_image — taking
// the count from 60 to 63. The owner approved them under rule 5 with
// the reason recorded in DECISIONS.md: depth, not breadth, connecting
// a write path that was already built and live-verified.
//
// ALL THREE WENT IN ONE COMMIT ON PURPOSE. Each change to this
// fingerprint invalidates the Anthropic prompt-cache prefix, and every
// chat turn pays full price until it warms again. Three tools in three
// commits would have paid that three times for one approved change.
// Changed again on 21 November 2026: propose_page_meta gained a
// `surface` parameter so it can route to a Shopify page instead of
// growing a Shopify twin. One more tool avoided, at the cost of one
// more cache warm.
// Changed again, same day and last time for this piece of work:
// read_page and edit_page_text gained `surface` too, so all four
// Shopify content actions are reachable. Four cache warms in one
// session is the cost of one approved change landing in four commits;
// splitting the tools themselves was avoided for exactly this reason.
// 21 November 2026, after a live failure: the chat told the owner his
// real collection "is not a collection, it's a regular website page".
// A collection can be named anything and Shopify's own default is
// called "Home page", so edit_collection_text now says that outright
// and both page tools point at it when the request is about a group of
// products. One cache warm for a wrong answer the owner actually got.
// 21 November 2026. The owner had a graphic made, then asked to upload
// "isi image" — and the chat offered to generate a NEW one and charge
// again. It could not know the URL: generate_graphic returns a quote,
// and the real URL was produced inside the approval and sent only to
// the browser. upload_store_image now points at the context list that
// carries them, and says outright not to generate first.
// 28 November 2026, Seller Mode (F4 of docs/PLAN-INSTAGRAM-SELLER-MODE.md):
// set_automation_toggle gained `instagram_selling` in its enum and its
// description, so the owner can switch Seller Mode on from chat — through
// the same approval every other toggle uses. No new tool; one cache warm.
// 28 November 2026, E1 of docs/PLAN-INSTAGRAM-STORE-AND-PRODUCT-EDITS.md:
// propose_price_change gained new_stock, new_compare_at_price,
// new_category and visibility, and its description names them — the
// founder asked for any product field to be editable from chat and
// WhatsApp. Same tool, same one-field-per-card rule. One cache warm.
// Employee chat adds briefing, preparation and progress. Voice task assignment adds an optional assignee email.
// Milestone 4 adds seven administration, finance and research tools and task deadlines.
// Milestone 5 adds the browser task planner to the typed and voice inventories.
const FINGERPRINT = "efe7e4d1f9c71aef6413e2ee04a6abfd3c88f80701431ee8fbe995f4db2537a9";
const TOOL_COUNT = 74;

describe("1. ONE DEFINITION, IN ONE PLACE, IN ONE ORDER", () => {
  it("THE PROMPT-CACHE PREFIX IS WHAT IT WAS", () => {
    const json = JSON.stringify(TOOLS);
    const actual = crypto.createHash("sha256").update(json).digest("hex");
    expect(TOOLS).toHaveLength(TOOL_COUNT);
    expect(
      actual,
      `The tool schemas changed. That is allowed — but it invalidates the Anthropic prompt-cache prefix, so every chat turn pays full price until the cache warms again.\nIf the change is deliberate, update FINGERPRINT to ${actual} in this file, in the same commit, and say why in the message.`
    ).toBe(FINGERPRINT);
  });

  it("AND masterBrainV2 RE-EXPORTS THE SAME ARRAY, not a copy", () => {
    // Ten test files and every caller import `TOOLS` from
    // masterBrainV2. If the move had left a copy behind, the two would
    // drift and the cached prefix would depend on which one a caller
    // reached.
    expect(REEXPORTED).toBe(TOOLS);
  });

  it("AND THE SCHEMAS ARE NO LONGER IN masterBrainV2", () => {
    // The point of the move. A second declaration there would make
    // this file decorative.
    const brain = code("src/lib/agents/masterBrainV2.ts");
    expect(brain).not.toMatch(/export const TOOLS = \[/);
    expect(brain).toMatch(/from "@\/lib\/businessBrain\/toolSchemas"/);
  });

  it("the cache marker is still on the last entry, and only there", () => {
    // promptCaching.test.ts owns this rule; asserted here too because
    // the move is what could have broken it.
    const cached = cachedTools();
    expect(cached).toHaveLength(TOOL_COUNT);
    expect((cached[cached.length - 1] as any).cache_control).toEqual({ type: "ephemeral" });
    expect(cached.filter((t: any) => t.cache_control)).toHaveLength(1);
  });
});

describe("2. EVERY SCHEMA IS A CLASSIFIED TOOL", () => {
  it("the schemas and classified tool families match", () => {
    // S6/P2 classified the tools by reading `executeTool`'s cases.
    // This ties the classification to the SCHEMAS as well, so a tool
    // the model can call but nobody classified cannot exist — and
    // neither can a family entry for a tool the model cannot call.
    const schemaNames = TOOLS.map((t: any) => t.name).sort();
    const classified = Object.keys(TOOL_FAMILIES).sort();
    expect(schemaNames).toEqual(classified);
  });

  it("and every schema names a family that exists", () => {
    for (const tool of TOOLS as any[]) {
      expect(familyOf(tool.name), tool.name).toBeTruthy();
    }
  });

  it("NO TWO SCHEMAS SHARE A NAME", () => {
    // A duplicate name is a tool the model can call and this product
    // cannot tell apart, and `JSON.stringify` would hide it from the
    // count above.
    const names = TOOLS.map((t: any) => t.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("3. what the registry must not copy", () => {
  it("THE SCHEMAS KEEP WHAT THE REGISTRY'S PARAMETER SHAPE CANNOT HOLD", () => {
    // 24 of these schemas constrain a choice with an `enum`, and four
    // use an array with `items`. `BusinessBrainToolParam` is
    // string | number | boolean with a description — it can express
    // NEITHER. That is why P3b derives the registry's chat-tool
    // parameters from here and never the reverse: a definition can
    // only flow in the direction that loses nothing.
    const json = JSON.stringify(TOOLS);
    const withEnum = (TOOLS as any[]).filter((t) => JSON.stringify(t.input_schema ?? {}).includes('"enum"'));
    expect(withEnum.length).toBeGreaterThanOrEqual(20);
    expect(json).toContain('"type":"array"');
    const shape = code("src/lib/businessBrain/toolRegistry.ts");
    expect(shape).toMatch(/type: "string" \| "number" \| "boolean"/);
  });

  it("and the four entries that already disagree are named, not hidden", () => {
    // Measured 2026-11-04. None is call-enabled, so none is a live
    // fault — and P3b is where they stop being possible. Written down
    // because a drift nobody recorded is a drift somebody later calls
    // intentional.
    // sourceWithComments AND THE HEADER ONLY — both halves matter, and
    // the first version of this had neither. The note IS a comment, so
    // `code()` strips it (CLAUDE.md rule 8); and every string it looks
    // for — trigger_call, send_email, leadName, recipient — also appears
    // in the schemas below, so the assertion passed on the data while
    // the note it was about could have been deleted.
    const whole = sourceWithComments("src/lib/businessBrain/toolSchemas.ts");
    const header = whole.slice(0, whole.indexOf("import {"));
    expect(header.length, "the header is gone").toBeGreaterThan(500);
    for (const phrase of ["trigger_call", "leadName", "send_email", "recipient", "enum"]) {
      expect(header, `the drift note no longer mentions ${phrase}`).toContain(phrase);
    }
  });
});
