import { describe, expect, it, vi } from "vitest";
import { builtinEnvironments } from "vitest/runtime";
import { createElement, act } from "react";
import { BrowserTaskCard } from "@/components/chat/BrowserTaskCard";
import { TRAINING_ORIGIN, type BrowserTask } from "@/lib/chat/browserTask";

describe("browser task in employee chat", () => {
  it("waits for a click, aborts a paused read, resumes, and restores a cancelled checkpoint", async () => {
    const dom = await builtinEnvironments.jsdom.setup(globalThis, { jsdom: { url: "http://localhost" } });
    const { createRoot } = await import("react-dom/client");
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const place = document.createElement("div");
    document.body.append(place);
    const task: BrowserTask = { url: TRAINING_ORIGIN + "/catalog", ownerId: "owner", purpose: "research", simulated: true };
    const button = (text: string) => [...place.querySelectorAll("button")].find((el) => el.textContent === text)!;
    let saved = { path: "/catalog", state: "paused", proof: undefined as string | undefined };
    let reads = 0;
    const fetcher = vi.fn(async (_url, { body, signal }) => {
      const { action } = JSON.parse(body);
      const respond = (evidence?: unknown) => ({ ok: true, json: async () => ({ checkpoint: saved, evidence }) });
      if (action === "read" && ++reads === 1) return new Promise<ReturnType<typeof respond>>((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
      if (action === "read") {
        saved = { ...saved, state: "review", proof: "a".repeat(64) };
        return respond({ kind: "page", title: "Training catalogue", url: task.url, simulated: true,
          links: [], excerpts: ["<script>no executable page content</script>"], form: false,
          proof: saved.proof, observedAt: "2026-12-02T09:00:00Z" });
      }
      if (action === "cancel") saved = { ...saved, state: "cancelled" };
      return respond();
    });
    vi.stubGlobal("fetch", fetcher);
    const props = { task, conversationId: "chat", messageId: "message", renderReview: () => null };
    let root = createRoot(place);
    try {
      await act(async () => root.render(createElement(BrowserTaskCard, props)));
      expect(fetcher).toHaveBeenCalledTimes(1); // Checkpoint only. Reading waits for the user.
      expect(reads).toBe(0);
      expect(place.textContent).toContain("Training simulation");
      await act(async () => button("Start reading").click());
      expect(reads).toBe(1);
      await act(async () => button("Pause").click());
      expect(fetcher.mock.calls[1][1].signal.aborted).toBe(true);
      await act(async () => button("Start reading").click());
      expect(place.textContent).toContain("Training catalogue");
      expect(place.textContent).toContain("<script>no executable page content</script>");
      expect(place.querySelector("script")).toBeNull();
      await act(async () => button("Cancel task").click());
      expect(place.textContent).toContain("Cancelled");
      await act(async () => root.unmount());
      root = createRoot(place);
      await act(async () => root.render(createElement(BrowserTaskCard, props)));
      expect(place.textContent).toContain("Cancelled");
      expect(reads).toBe(2);
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
      await dom.teardown(globalThis);
    }
  });
});
