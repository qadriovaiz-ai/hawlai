import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planBrowserTask, runBrowserRead } from "@/lib/chat/browserRunner";

const network = vi.hoisted(() => ({ lookup: vi.fn(), https: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: network.lookup }));
vi.mock("node:https", () => ({ request: network.https }));

describe("browser task HTTPS transport", () => {
  const url = "https://supplier-test.example/";
  beforeEach(() => {
    vi.stubEnv("HAWLAI_BROWSER_READ_POLICY", JSON.stringify({ "https://supplier-test.example": { read: ["/"], handoff: [] } }));
    network.lookup.mockReset();
    network.https.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("does not connect if a DNS answer contains an internal address", async () => {
    network.lookup.mockResolvedValue([{ address: "8.8.8.8" }, { address: "127.0.0.1" }]);
    await expect(runBrowserRead(planBrowserTask(url, "research", url, "user")!, "/")).rejects.toThrow(/destination/);
    expect(network.https).not.toHaveBeenCalled();
  });

  it("pins the vetted address while verifying TLS for the allowed hostname and sends no credentials", async () => {
    network.lookup.mockResolvedValue([{ address: "8.8.8.8" }]);
    const checkAddress = vi.fn();
    network.https.mockImplementation((_url, options, emitResponse) => {
      options.lookup("supplier-test.example", {}, checkAddress);
      const response = Object.assign(new EventEmitter(), { statusCode: 200, headers: { "content-type": "text/html" } });
      queueMicrotask(() => {
        emitResponse(response);
        response.emit("data", Buffer.from("<p>Transport test result</p>"));
        response.emit("end");
      });
      return new EventEmitter();
    });
    const result = await runBrowserRead(planBrowserTask(url, "research", url, "user")!, "/");
    expect(result.excerpts).toEqual(["Transport test result"]);
    expect(checkAddress).toHaveBeenCalledWith(null, "8.8.8.8", 4);
    expect(network.https.mock.calls[0][1]).toMatchObject({ method: "GET", agent: false, servername: "supplier-test.example", rejectUnauthorized: true, minVersion: "TLSv1.2" });
    expect(Object.keys(network.https.mock.calls[0][1].headers).map((name) => name.toLowerCase())).not.toEqual(expect.arrayContaining(["cookie"]));
    expect(Object.keys(network.https.mock.calls[0][1].headers).map((name) => name.toLowerCase())).not.toEqual(expect.arrayContaining(["authorization"]));
  });
});
