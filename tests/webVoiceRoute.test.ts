import { beforeEach, describe, expect, it, vi } from "vitest";
import { encodeVoiceWav, MAX_WEB_VOICE_BYTES } from "@/lib/chat/webVoice";
import { __resetRateLimits } from "@/lib/security/rateLimit";
import { POST } from "@/app/api/master-brain/transcribe/route";

const fake = vi.hoisted(() => ({
  role: "owner" as "owner" | "member" | "invited" | "stranger" | "signed-out",
  transcribe: vi.fn(),
}));

vi.mock("@/lib/ai/transcribe", () => ({ transcribeVoiceNote: fake.transcribe }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: fake.role === "signed-out" ? null : { id: "user-a" } } }) },
    from(table: string) {
      const filters: Record<string, string> = {};
      const query = {
        select: () => query, limit: () => query,
        eq(column: string, value: string) { filters[column] = value; return query; },
        single: async () => ({ data: table === "profiles" && filters.id === "user-a" ? { dealership_id: "shop-a" } : null }),
        maybeSingle: async () => ({
          data: (table === "dealerships" && fake.role === "owner" && filters.owner_id === "user-a" && filters.id === "shop-a")
            || (table === "team_members" && fake.role === "member" && filters.user_id === "user-a"
              && filters.dealership_id === "shop-a" && filters.status === "active") ? { id: "row-a" } : null,
        }),
      };
      return query;
    },
  }),
}));

const audio = () => encodeVoiceWav({ numberOfChannels: 1, length: 8_000, sampleRate: 16_000, getChannelData: () => new Float32Array(8_000) });
const post = (body = audio(), headers: Record<string, string> = { "Content-Type": "audio/wav" }) =>
  POST(new Request("http://localhost/api/master-brain/transcribe", { method: "POST", body, headers }));

beforeEach(() => {
  __resetRateLimits();
  fake.role = "owner";
  fake.transcribe.mockReset().mockResolvedValue({ ok: true, text: "Call Neha on 12 December about ₹2,450.", language: "en" });
});

describe("the voice transcription API", () => {
  it.each(["owner", "member"] as const)("returns the transcript only after scoped %s authorization", async (role) => {
    fake.role = role;
    const result = await post();
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ text: "Call Neha on 12 December about ₹2,450.", language: "en" });
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(fake.transcribe).toHaveBeenCalledExactlyOnceWith(
      { bytes: expect.any(Buffer), mimeType: "audio/wav" }, { supabase: expect.anything(), dealershipId: "shop-a" },
      { surface: "web", signal: expect.any(AbortSignal) },
    );
  });

  it.each([["signed-out", 401], ["stranger", 403], ["invited", 403]] as const)("rejects %s before the model", async (role, status) => {
    fake.role = role;
    expect((await post()).status).toBe(status);
    expect(fake.transcribe).not.toHaveBeenCalled();
  });

  it("refuses malformed, unsupported, and oversized recordings before billing a model", async () => {
    expect((await post(audio(), { "Content-Type": "audio/mp4" })).status).toBe(415);
    expect((await post(new ArrayBuffer(8_100))).status).toBe(400);
    expect((await post(audio(), { "Content-Type": "audio/wav", "Content-Length": String(MAX_WEB_VOICE_BYTES + 1) })).status).toBe(413);
    expect((await post(new ArrayBuffer(MAX_WEB_VOICE_BYTES + 1))).status).toBe(400);
    expect(fake.transcribe).not.toHaveBeenCalled();
  });

  it("limits repeated recordings and reports unclear audio without a transcript", async () => {
    fake.transcribe.mockResolvedValue({ ok: false, reason: "unclear" });
    for (let n = 0; n < 5; n++) {
      const result = await post();
      expect(result.status).toBe(422);
      expect(await result.json()).not.toHaveProperty("text");
    }
    const limited = await post();
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
    expect(fake.transcribe).toHaveBeenCalledTimes(5);
  });
});
