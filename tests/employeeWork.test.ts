import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinEnvironments, type EnvironmentReturn } from "vitest/runtime";
import { applyWorkEvent, createEmployeeWork, createWorkEvent, demoReceipt, matchEmployeeWork, restoreEmployeeWork } from "@/lib/chat/employeeWork";
import MasterChatPage from "@/components/chat/MasterChatPage";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

describe("employee briefing sample workflows", () => {
  it.each(createEmployeeWork().map(({ kind }) => kind))("records ownership, approval, progress and a receipt for %s", (kind) => {
    let task = createEmployeeWork().find((item) => item.kind === kind)!;
    task = applyWorkEvent(task, createWorkEvent(task, { type: "assign", owner: "Store team" }));
    task = applyWorkEvent(task, createWorkEvent(task, { type: "review" }));
    const approval = createWorkEvent(task, { type: "approve" });
    task = applyWorkEvent(task, approval);
    expect(applyWorkEvent(task, approval)).toBe(task);
    task = applyWorkEvent(task, createWorkEvent(task, { type: "start" }));
    const restored = restoreEmployeeWork(JSON.stringify(task.events)).find((item) => item.kind === kind)!;
    expect(restored).toEqual(task);
    expect(restored.status).toBe("running");
    const receipt = demoReceipt(restored);
    const complete = applyWorkEvent(restored, createWorkEvent(restored, { type: "finish", receipt }));
    expect(complete).toMatchObject({ status: "complete", owner: "Store team", receipt });
    expect(restoreEmployeeWork(JSON.stringify(complete.events)).find((item) => item.kind === kind)).toEqual(complete);
  });

  it("prevents execution before approval and rejects receipts with the wrong reference", () => {
    let [task] = createEmployeeWork();
    expect(applyWorkEvent(task, createWorkEvent(task, { type: "start" }))).toBe(task);
    task = applyWorkEvent(task, createWorkEvent(task, { type: "review" }));
    expect(applyWorkEvent(task, createWorkEvent(task, { type: "finish", receipt: demoReceipt(task) }))).toBe(task);
    task = applyWorkEvent(task, createWorkEvent(task, { type: "approve" }));
    task = applyWorkEvent(task, createWorkEvent(task, { type: "start" }));
    expect(applyWorkEvent(task, createWorkEvent(task, { type: "finish", receipt: "other-receipt" }))).toBe(task);
  });

  it("keeps a declined action closed and rejects a stale or cross-task approval", () => {
    const [first, second] = createEmployeeWork();
    const review = applyWorkEvent(first, createWorkEvent(first, { type: "review" }));
    const approval = createWorkEvent(review, { type: "approve" });
    const declined = applyWorkEvent(review, createWorkEvent(review, { type: "decline" }));
    expect(applyWorkEvent(declined, approval)).toBe(declined);
    expect(applyWorkEvent(second, approval)).toBe(second);
    expect(applyWorkEvent(declined, createWorkEvent(declined, { type: "start" }))).toBe(declined);
  });

  it("falls back safely when demo storage is absent or corrupt", () => {
    expect(restoreEmployeeWork("{corrupt")).toEqual(createEmployeeWork());
    expect(restoreEmployeeWork('[null, {"at":"unknown","type":"finish"}]')).toEqual(createEmployeeWork());
  });

  it.each([
    ["Morning briefing, please", "briefing"], ["सुबह क्या ज़रूरी है?", "briefing"],
    ["Check this booking", "booking"], ["Orders to dispatch", "order"],
    ["Which payments need checking?", "payment"], ["Any customer enquiries?", "enquiry"],
    ["Generate a logo", null],
  ])("finds the right view for %s", (message, expected) => {
    expect(matchEmployeeWork(message)).toBe(expected);
  });
});

describe("offline employee chat", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof import("react-dom/client").createRoot>;
  let createRoot: typeof import("react-dom/client").createRoot;
  let dom: EnvironmentReturn;
  let fetchSpy: ReturnType<typeof vi.fn<typeof fetch>>;

  function mount() {
    root = createRoot(container);
    act(() => root.render(createElement(MasterChatPage, { employeeDemo: true })));
  }

  function click(text: string) {
    const button = [...container.querySelectorAll("button")].find((item) => item.textContent?.trim().startsWith(text));
    expect(button, text).toBeDefined();
    act(() => button!.click());
  }

  beforeEach(async () => {
    // Install the DOM after the repository's shared server test setup has run.
    dom = await builtinEnvironments.jsdom.setup(globalThis, { jsdom: { url: "http://localhost" } });
    ({ createRoot } = await import("react-dom/client"));
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    Element.prototype.scrollIntoView = vi.fn();
    window.localStorage.clear();
    vi.useFakeTimers();
    fetchSpy = vi.fn<typeof fetch>().mockRejectedValue(new Error("Demo must run without network requests"));
    vi.stubGlobal("fetch", fetchSpy);
    container = document.createElement("div");
    document.body.appendChild(container);
    mount();
  });

  afterEach(async () => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    await dom.teardown(globalThis);
  });

  it("restores ownership and resumes an approved simulation after a reload", () => {
    expect(container.textContent).toContain("4 need attention");
    click("Orders");
    const ownership = container.querySelector("select")!;
    act(() => {
      ownership.value = "Store team";
      ownership.dispatchEvent(new Event("change", { bubbles: true }));
    });
    click("Request approval");
    expect(container.textContent).toContain("Awaiting approval");
    click("Approve demo action");
    click("Run simulation");
    expect(container.textContent).toContain("Verifying the simulated result");

    act(() => root.unmount());
    mount();
    click("Follow up on order");
    expect(container.querySelector("select")?.value).toBe("Store team");
    act(() => vi.advanceTimersByTime(650));
    expect(container.querySelector("[data-testid=demo-receipt]")?.textContent).toContain("DEMO-ORD-218");
    expect(container.textContent).toContain("Mock receipt verified");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("shows a declined booking and leaves payment evidence separate", () => {
    click("Bookings");
    expect(container.textContent).toContain("We’ll keep your existing slot until you confirm.");
    click("Request approval");
    click("Decline");
    expect(container.textContent).toContain("Declined. The action was not run.");
    click("Payments");
    expect(container.textContent).toContain("Flag for reconciliation");
    click("Request approval");
    click("Approve demo action");
    click("Run simulation");
    act(() => vi.advanceTimersByTime(650));
    expect(container.querySelector("[data-testid=demo-receipt]")?.textContent).toContain("No order was marked paid");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("opens and executes a sample enquiry from a message in chat", () => {
    const composer = container.querySelector("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(composer, "Which customer enquiries need a reply?");
      composer.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const send = container.querySelector<HTMLButtonElement>('button[aria-label="Send message"]')!;
    expect(send.disabled).toBe(false);
    act(() => send.click());
    expect(container.textContent).toContain("I opened the matching item in your briefing.");
    expect(container.textContent).toContain("Ananya · sample inbox");
    click("Request approval");
    click("Approve demo action");
    click("Run simulation");
    act(() => vi.advanceTimersByTime(650));
    expect(container.querySelector("[data-testid=demo-receipt]")?.textContent).toContain("DEMO-ENQ-104");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
