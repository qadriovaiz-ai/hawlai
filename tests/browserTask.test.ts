import { afterEach, describe, expect, it, vi } from "vitest";
import { isPublicBrowserIPv4, planBrowserTask, runBrowserRead } from "@/lib/chat/browserRunner";
import { readBrowserCheckpoint, readBrowserForm, readBrowserUrl, TRAINING_ORIGIN } from "@/lib/chat/browserTask";

afterEach(() => vi.unstubAllEnvs());

describe("browser task scope and evidence", () => {
  const fixture = (path = "/", purpose: "research" | "report" | "form" = "research") =>
    planBrowserTask(TRAINING_ORIGIN + path, purpose, "Open " + TRAINING_ORIGIN + path, "owner")!;

  function permit(paths: string[] = ["/", "/catalog", "/portal"]) {
    vi.stubEnv("HAWLAI_BROWSER_READ_POLICY", JSON.stringify({ "https://supplier.example": { read: paths, handoff: ["/portal"] } }));
    return planBrowserTask("https://supplier.example", "research", "Read https://supplier.example.", "owner")!;
  }

  it("requires an explicitly provided URL and exact configured origin and path", () => {
    permit(["/catalog"]);
    expect(planBrowserTask("https://supplier.example/catalog", "research", "ये देखें https://supplier.example/catalog।", "owner")).toMatchObject({ ownerId: "owner" });
    expect(planBrowserTask("https://supplier.example/catalog", "research", "https://supplier.example/catalog-more", "owner")).toBeNull();
    expect(planBrowserTask("https://supplier.example/catalog", "research", "https://supplier.example/catalog?token=secret", "owner")).toBeNull();
    expect(planBrowserTask("https://supplier.example/catalog", "report", "Read my recent files", "owner")).toBeNull();
    expect(planBrowserTask("https://supplier.example/admin", "research", "https://supplier.example/admin", "owner")).toBeNull();
    expect(planBrowserTask("https://sub.supplier.example/catalog", "research", "https://sub.supplier.example/catalog", "owner")).toBeNull();
  });

  it.each([
    "http://supplier.example", "https://supplier.example.evil.invalid:443/", "https://supplier.example@evil.invalid",
    "https://supplier.example//evil.invalid", "https://supplier.example/%2e%2e/private", "https://supplier.example/a/../private",
    "https://supplier.example/catalog?key=secret", "https://supplier.example/#secret", "https://a..com", "https://0x7f.0.0.1",
  ])("refuses noncanonical URLs: %s", (url) => expect(readBrowserUrl(url)).toBeNull());

  it.each(["127.0.0.1", "10.0.0.1", "169.254.169.254", "100.100.100.200", "172.31.0.1", "192.168.2.1",
    "192.0.0.99", "198.19.0.1", "203.0.113.1", "224.1.1.1", "::ffff:127.0.0.1"])("rejects internal and special addresses: %s", (ip) => {
    expect(isPublicBrowserIPv4(ip)).toBe(false);
  });

  it("keeps real network reads disabled in production even with a configured site", () => {
    permit();
    vi.stubEnv("NODE_ENV", "production");
    expect(planBrowserTask("https://supplier.example", "research", "https://supplier.example", "owner")).toBeNull();
    expect(isPublicBrowserIPv4("8.8.8.8")).toBe(true);
  });

  it("runs the controlled catalogue, report and form through the same reader without network", async () => {
    const network = vi.fn(() => Promise.reject(new Error("unexpected connection")));
    const home = await runBrowserRead(fixture(), "/", "", undefined, network);
    expect(home).toMatchObject({ kind: "page", simulated: true });
    expect(home.links).toContainEqual({ path: "/catalog", label: "Open catalogue" });
    const catalogue = await runBrowserRead(fixture("/catalog"), "/catalog", "linen", undefined, network);
    expect(catalogue.excerpts).toEqual(["LINEN-B25 is a fictional hotel linen pack."]);
    expect(catalogue.links).toEqual([]);
    const report = await runBrowserRead(fixture("/reports", "report"), "/report.csv", "", undefined, network);
    expect(report).toMatchObject({ kind: "report", excerpts: ["item,stock", "BOX-A17,24", "LINEN-B25,12"] });
    expect((await runBrowserRead(fixture("/quote", "form"), "/quote", "", undefined, network)).form).toBe(true);
    expect(network).not.toHaveBeenCalled();
  });

  it("extracts plain text only and never sends the page search to the website", async () => {
    const task = permit();
    const transport = vi.fn(async () => ({ status: 200, type: "text/html",
      body: '<title>Safe source title</title><script>script payload</script><img src="https://tracker.example/x"><p hidden>hidden payload</p><p>Relevant item</p><a href="/catalog">Catalogue</a><a href="https://evil.invalid">Outside</a>' }));
    const page = await runBrowserRead(task, "/", "item", undefined, transport);
    expect(page).toMatchObject({ title: "Safe source title", excerpts: ["Relevant item"], links: [{ path: "/catalog", label: "Catalogue" }] });
    expect(page.proof).toMatch(/^[0-9a-f]{64}$/);
    expect(transport.mock.calls).toHaveLength(1);
    expect(String((transport.mock.calls as unknown[][])[0][0])).toBe("https://supplier.example/");
  });

  it("does not follow redirects or make a request for out-of-scope links, private handoffs or cancelled work", async () => {
    const task = permit();
    const transport = vi.fn(async () => ({ status: 302, type: "text/html", body: "Redirect" }));
    await expect(runBrowserRead(task, "/", "", undefined, transport)).rejects.toThrow(/scope/);
    await expect(runBrowserRead(task, "//evil.invalid", "", undefined, transport)).rejects.toThrow(/scope/);
    await expect(runBrowserRead(task, "/unknown", "", undefined, transport)).rejects.toThrow(/scope/);
    expect((await runBrowserRead(task, "/portal", "", undefined, transport)).kind).toBe("handoff");
    await expect(runBrowserRead(task, "/", "", AbortSignal.abort(), transport)).rejects.toThrow();
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("stops at login, CAPTCHA, MFA and excessive response bodies", async () => {
    const task = permit();
    for (const marker of ['<input type="password">', '<input autocomplete="one-time-code">', '<div class="g-recaptcha"></div>']) {
      const hit = await runBrowserRead(task, "/catalog", "", undefined, async () =>
        ({ status: 200, type: "text/html", body: "<p>untrusted information</p>" + marker }));
      expect(hit).toMatchObject({ kind: "handoff", excerpts: [], links: [], form: false });
    }
    await expect(runBrowserRead(task, "/catalog", "", undefined, async () => ({ status: 200, type: "text/html", body: "x".repeat(180_001) }))).rejects.toThrow();
  });

  it("rejects credential fields, arbitrary typed values and invalid checkpoints", () => {
    expect(readBrowserForm({ item: "BOX-A17", quantity: 5 })).toEqual({ item: "BOX-A17", quantity: 5 });
    expect(readBrowserForm({ item: "BOX-A17", quantity: 5, password: "secret" })).toBeNull();
    expect(readBrowserForm({ item: "OTHER", quantity: 5 })).toBeNull();
    expect(readBrowserCheckpoint({ path: "/catalog", state: "paused", proof: "a".repeat(64), rawPage: "do not store" }))
      .toEqual({ path: "/catalog", state: "paused", proof: "a".repeat(64) });
    expect(readBrowserCheckpoint({ path: "//outside.invalid", state: "paused" })).toBeNull();
  });
});
