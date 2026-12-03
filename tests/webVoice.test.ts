import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinEnvironments, type EnvironmentReturn } from "vitest/runtime";
import { encodeVoiceWav, isSpokenDecision, isWebVoiceWav, MAX_WEB_VOICE_BYTES, speechText, speechVoice, voiceToolAllowed } from "@/lib/chat/webVoice";
import MasterChatPage from "@/components/chat/MasterChatPage";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

const originalBlob = Blob;
const sample = (length = 24_000) => ({
  numberOfChannels: 2, length, sampleRate: 48_000,
  getChannelData: (index: number) => new Float32Array(length).fill(index ? 0.6 : 0.4),
});

describe("small, compatible voice payloads", () => {
  it("downmixes and resamples an existing recording to 16 kHz PCM WAV", () => {
    const wav = encodeVoiceWav(sample());
    const view = new DataView(wav);
    expect(isWebVoiceWav(new Uint8Array(wav))).toBe(true);
    expect(wav.byteLength).toBe(16_044);
    expect(view.getInt16(44, true)).toBeCloseTo(16_383, 0);
    view.setUint32(40, 1, true);
    expect(isWebVoiceWav(new Uint8Array(wav))).toBe(false);
  });

  it("rejects clipped, empty, and oversized audio rather than transcribing half an instruction", () => {
    expect(() => encodeVoiceWav(sample(0))).toThrow();
    expect(() => encodeVoiceWav(sample(48_000 * 46))).toThrow();
    expect(isWebVoiceWav(new Uint8Array(MAX_WEB_VOICE_BYTES + 2))).toBe(false);
  });

  it("excludes unsafe tools and chooses device-local voices as the reply language changes", () => {
    expect(voiceToolAllowed("pause_meta_campaign")).toBe(false);
    expect(voiceToolAllowed("update_website_url")).toBe(false);
    expect(voiceToolAllowed("generate_whatsapp")).toBe(true);
    expect(voiceToolAllowed("trigger_call")).toBe(true);
    expect(isSpokenDecision("Haan 3A4F.")).toBe(true);
    expect(isSpokenDecision("हाँ।")).toBe(true);
    expect(isSpokenDecision("Neha ko payment check assign karo")).toBe(false);
    const en = { lang: "en-IN", localService: true };
    const hi = { lang: "hi-IN", localService: true };
    const remote = { lang: "hi-IN", localService: false };
    expect(speechVoice([remote, en, hi], "नमस्ते, ₹2,450 की रसीद तैयार है।")).toBe(hi);
    expect(speechVoice([remote, en, hi], "Agla step taiyaar hai", "hinglish")).toBe(hi);
    expect(speechVoice([remote, en, hi], "Your next step is ready.", "hinglish")).toBe(en);
    expect(speechVoice([remote], "रसीद तैयार है")).toBeUndefined();
    expect(speechText("**Hi** [receipt](https://example.com) ₹2,450")).toBe("Hi receipt ₹2,450");
  });
});

describe("the chat microphone", () => {
  let dom: EnvironmentReturn;
  let container: HTMLDivElement;
  let root: ReturnType<typeof import("react-dom/client").createRoot>;
  const stopTrack = vi.fn();
  const getUserMedia = vi.fn();
  const fetchMock = vi.fn<typeof fetch>();

  class Recorder {
    state = "inactive";
    mimeType = "audio/mock";
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start() { this.state = "recording"; }
    stop() {
      this.state = "inactive";
      this.ondataavailable?.({ data: new originalBlob(["small recording"]) });
      this.onstop?.();
    }
  }

  function button(label: string) {
    const match = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    expect(match).not.toBeNull();
    return match!;
  }

  beforeEach(async () => {
    dom = await builtinEnvironments.jsdom.setup(globalThis, { jsdom: { url: "http://localhost" } });
    const { createRoot } = await import("react-dom/client");
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    Element.prototype.scrollIntoView = vi.fn();
    stopTrack.mockClear();
    getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
    vi.stubGlobal("Blob", originalBlob);
    vi.stubGlobal("MediaRecorder", Recorder);
    vi.stubGlobal("AudioContext", class {
      async decodeAudioData() { return sample(); }
      async close() {}
    });
    fetchMock.mockReset().mockImplementation(async (url) => {
      if (url === "/api/master-brain/transcribe") return Response.json({ text: "Neha को 12 December का ₹2450 वाला काम दो।", language: "hinglish" });
      if (url === "/api/master-brain") return Response.json({ reply: "I’ll prepare the task.", toolsUsed: [] });
      throw new Error("Unexpected connection");
    });
    vi.stubGlobal("fetch", fetchMock);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(createElement(MasterChatPage)));
  });

  afterEach(async () => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    await dom.teardown(globalThis);
  });

  it("holds and releases to transcribe, then sends only after the user reviews the exact words", async () => {
    vi.useFakeTimers();
    const mic = button("Record voice note");
    act(() => mic.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(container.textContent).toContain("Listening");
    await act(async () => { mic.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0 })); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/master-brain/transcribe");
    expect(container.querySelector("textarea")?.value).toBe("Neha को 12 December का ₹2450 वाला काम दो।");
    expect(stopTrack).toHaveBeenCalled();
    expect(container.textContent).toContain("Check the transcript before sending");
    await act(async () => button("Send message").click());
    expect(fetchMock.mock.calls[1][0]).toBe("/api/master-brain");
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({
      message: "Neha को 12 December का ₹2450 वाला काम दो।", inputMode: "voice", spokenLanguage: "hinglish",
    });
  });

  it("stops microphone access and does not upload on cancel", async () => {
    await act(async () => button("Record voice note").click());
    expect(container.textContent).toContain("Listening");
    act(() => button("Cancel voice note").click());
    expect(stopTrack).toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps typing available when the microphone is denied", async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
    await act(async () => button("Record voice note").click());
    expect(container.textContent).toContain("Microphone access is off");
    expect(container.querySelector("textarea")?.disabled).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
