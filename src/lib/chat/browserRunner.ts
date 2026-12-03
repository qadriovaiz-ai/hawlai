import "server-only";
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { isPublicHost } from "@/lib/net/publicUrl";
import { BROWSER_PURPOSES, readBrowserUrl, safeBrowserPath, TRAINING_ORIGIN, type BrowserEvidence, type BrowserTask } from "./browserTask";

type Site = { read: string[]; handoff: string[] };
type ReadResponse = { status: number; type?: string; body?: string };
type Reader = (url: URL, signal?: AbortSignal) => Promise<ReadResponse>;
type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

const MAX_PAGE_BYTES = 180_000;
const FIXTURE: Site = { read: ["/", "/catalog", "/quote", "/reports", "/report.csv", "/portal"], handoff: ["/portal"] };
const HTML: Record<string, string> = {
  "/": '<title>HawlAI training supplier</title><main><h1>Supplier research sandbox</h1><p>Fictional supplier site for browser workflow tests.</p><a href="/catalog">Open catalogue</a><a href="/reports">Browse reports</a><a href="/quote">Prepare a quote request</a><a href="/portal">Portal sign-in</a></main>',
  "/catalog": '<title>Training catalogue</title><main><h1>Warehouse supplies</h1><p>BOX-A17 is a fictional corrugated carton for product comparison.</p><p>LINEN-B25 is a fictional hotel linen pack.</p><script>fetch("https://outside.invalid")</script><a href="https://outside.invalid/catalog">External catalogue</a></main>',
  "/quote": '<title>Training quote worksheet</title><main><h1>Request a quote</h1><p>Use an item code and quantity to prepare your draft.</p><form><input name="item"><input name="quantity"></form></main>',
  "/reports": '<title>Training reports</title><main><h1>Warehouse report</h1><a href="/report.csv">View sample CSV report</a></main>',
  "/portal": '<title>Training portal</title><main><h1>Sign-in needed</h1><form><input name="login"><input type="password" name="password"></form></main>',
};

export function readSitePolicy(url: URL): Site | null {
  if (url.origin === TRAINING_ORIGIN) return FIXTURE;
  // Live HTTP is opt-in in non-production only. Each semantic GET path has to be listed individually.
  if (process.env.NODE_ENV === "production" || !isPublicHost(url.hostname)) return null;
  const setting = process.env.HAWLAI_BROWSER_READ_POLICY;
  if (!setting || setting.length > 8192) return null;
  try {
    const config = JSON.parse(setting);
    if (!config || !Object.hasOwn(config, url.origin)) return null;
    const site = config[url.origin];
    const paths = (value: unknown) => Array.isArray(value) && value.length <= 20 && value.every(safeBrowserPath);
    if (!site || !paths(site.read) || !paths(site.handoff)) return null;
    return { read: site.read, handoff: site.handoff };
  } catch {
    return null;
  }
}

export function planBrowserTask(urlText: unknown, purpose: unknown, ownerMessage: string, ownerId: string): BrowserTask | null {
  const url = readBrowserUrl(urlText);
  if (!url || typeof urlText !== "string" || !BROWSER_PURPOSES.includes(purpose as BrowserTask["purpose"])) return null;
  // The model may use only an entire, current user-supplied URL. Punctuation such as ',' can end a URL in chat.
  const typed = ownerMessage.match(/https:\/\/[^\s<>"'！？。，।॥]+/gi) ?? [];
  if (!typed.some((entry) => (readBrowserUrl(entry)?.href ?? readBrowserUrl(entry.replace(/[),.!]+$/u, ""))?.href) === url.href)) return null;
  const site = readSitePolicy(url);
  if (!site || (!site.read.includes(url.pathname) && !site.handoff.includes(url.pathname))) return null;
  return { url: url.href, purpose: purpose as BrowserTask["purpose"], ownerId, simulated: url.origin === TRAINING_ORIGIN };
}

export function isPublicBrowserIPv4(address: string) {
  const parts = address.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255)) return false;
  const [a, b, c] = parts.map(Number);
  return !(
    a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && ([0, 168].includes(b) || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}

async function readHttps(url: URL, outer?: AbortSignal): Promise<ReadResponse> {
  const timeout = AbortSignal.timeout(6_000);
  const signal = outer ? AbortSignal.any([outer, timeout]) : timeout;
  signal.throwIfAborted();
  const addresses = await new Promise<{ address: string }[]>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    lookup(url.hostname, { all: true, family: 4 }).then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
  signal.throwIfAborted();
  if (!addresses.length || addresses.some(({ address }) => !isPublicBrowserIPv4(address))) throw new Error("Unapproved network destination.");
  // Pin the vetted address for this single connection, while TLS still verifies the original hostname.
  const address = addresses[0].address;
  return new Promise((resolve, reject) => {
    const req = request(url, {
      agent: false, method: "GET", family: 4, servername: url.hostname,
      minVersion: "TLSv1.2", rejectUnauthorized: true, signal,
      lookup: (_name, _options, done) => done(null, address, 4),
      headers: { Accept: "text/html,text/csv", "Accept-Encoding": "identity", "User-Agent": "HawlAI-ReadOnly/1" },
    }, (res) => {
      res.on("error", reject);
      const status = res.statusCode ?? 0;
      const type = String(res.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
      if (status !== 200 || !["text/html", "text/csv"].includes(type)) {
        resolve({ status, type });
        res.destroy();
        return;
      }
      if (Number(res.headers["content-length"]) > MAX_PAGE_BYTES ||
          (res.headers["content-encoding"] && res.headers["content-encoding"] !== "identity")) {
        res.destroy(new Error("Unsupported response size or encoding."));
        return;
      }
      let bytes = 0;
      const chunks: Buffer[] = [];
      res.on("data", (value: Buffer) => {
        bytes += value.length;
        if (bytes > MAX_PAGE_BYTES) res.destroy(new Error("Page exceeds the reading limit."));
        else chunks.push(value);
      });
      res.on("end", () => resolve({ status, type, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
  });
}

function readFixture(url: URL): ReadResponse {
  if (url.pathname === "/report.csv") return { status: 200, type: "text/csv", body: "item,stock\nBOX-A17,24\nLINEN-B25,12\n" };
  if (Object.hasOwn(HTML, url.pathname)) return { status: 200, type: "text/html", body: HTML[url.pathname] };
  return { status: 404 };
}

const hidden = new Set(["script", "style", "template", "noscript", "iframe", "object", "embed", "svg", "math", "input", "option"]);
const sections = new Set(["title", "h1", "h2", "h3", "p", "li", "dt", "dd", "caption", "tr"]);
const children = (node: Node): Node[] => "childNodes" in node ? node.childNodes : [];
const asElement = (node: Node): Element | null => "tagName" in node ? node : null;
const attribute = (node: Element, name: string) => node.attrs.find((attr) => attr.name === name)?.value;
const visible = (el: Element) => !hidden.has(el.tagName) && attribute(el, "hidden") === undefined &&
  attribute(el, "aria-hidden") !== "true" && !/display\s*:\s*none|visibility\s*:\s*hidden/i.test(attribute(el, "style") ?? "");
const clean = (value: string, limit: number) => value.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, limit);

function extractPage(html: string, url: URL, policy: Site, search: string) {
  const root = parse(html);
  const rawText = (start: Node) => {
    const pending: Node[] = [start];
    let text = "";
    for (let visited = 0; visited < 250 && pending.length && text.length < 1000; visited++) {
      const node = pending.pop()!;
      if (node.nodeName === "#text" && "value" in node) text += " " + node.value.slice(0, 1000);
      else {
        const element = asElement(node);
        if (!element || visible(element)) for (const child of [...children(node)].reverse()) pending.push(child);
      }
    }
    return clean(text, 350);
  };
  let title = url.hostname;
  let credentialForm = false;
  const excerpts: string[] = [];
  const links = new Map<string, string>();
  const pending: Node[] = [root];
  for (let visited = 0; visited < 12_000 && pending.length; visited++) {
    const node = pending.pop()!;
    const element = asElement(node);
    if (element?.tagName === "input" &&
        (/^(?:password|one-time-code)$/i.test(attribute(element, "type") ?? "") ||
        /one-time-code|current-password/i.test(attribute(element, "autocomplete") ?? ""))) credentialForm = true;
    if (element && (attribute(element, "data-sitekey") !== undefined ||
        /\b(?:g-recaptcha|h-captcha|cf-turnstile)\b/i.test(attribute(element, "class") ?? "") ||
        (element.tagName === "iframe" && /recaptcha|hcaptcha|challenges\.cloudflare\.com/i.test(attribute(element, "src") ?? "")))) {
      credentialForm = true;
    }
    if (element && !visible(element)) continue;
    if (element && sections.has(element.tagName)) {
      const value = rawText(node);
      if (value && element.tagName === "title") title = value;
      else if (value && excerpts.length < 12 && (!search || value.toLocaleLowerCase().includes(search))) excerpts.push(value);
    }
    if (element?.tagName === "a" && links.size < 10) {
      const href = attribute(element, "href") ?? "";
      const target = safeBrowserPath(href) ? new URL(url.origin + href) : readBrowserUrl(href);
      if (target?.origin === url.origin && (policy.read.includes(target.pathname) || policy.handoff.includes(target.pathname))) {
        links.set(target.pathname, rawText(node) || target.pathname);
      }
    }
    for (const child of [...children(node)].reverse()) pending.push(child);
  }
  return { title, credentialForm, excerpts, links: [...links].map(([path, label]) => ({ path, label })) };
}

export async function runBrowserRead(task: BrowserTask, path: unknown, query = "", signal?: AbortSignal, transport: Reader = readHttps): Promise<BrowserEvidence> {
  const base = readBrowserUrl(task.url);
  if (!base || !safeBrowserPath(path)) throw new Error("This page is outside the task scope.");
  const policy = readSitePolicy(base);
  if (!policy || (!policy.read.includes(path) && !policy.handoff.includes(path))) throw new Error("This page is outside the task scope.");
  const url = new URL(base.origin + path);
  if (task.simulated !== (url.origin === TRAINING_ORIGIN)) throw new Error("Task mode mismatch.");
  const search = clean(query, 60).toLocaleLowerCase();
  signal?.throwIfAborted();
  const observedAt = new Date().toISOString();
  const evidence = (kind: BrowserEvidence["kind"], title: string, excerpts: string[], links: BrowserEvidence["links"], form = false): BrowserEvidence => ({
    kind, url: url.href, title, excerpts, links, form, observedAt, simulated: task.simulated,
    proof: createHash("sha256").update(JSON.stringify([url.href, kind, title, excerpts, links])).digest("hex"),
  });
  if (policy.handoff.includes(path)) return evidence("handoff", "Human sign-in required", [], []);
  const response = task.simulated ? readFixture(url) : await transport(url, signal);
  signal?.throwIfAborted();
  if (response.status === 401 || response.status === 403) return evidence("handoff", "Human access required", [], []);
  if (response.status !== 200 || !response.body || Buffer.byteLength(response.body) > MAX_PAGE_BYTES) {
    throw new Error("This page could not be read within the task scope.");
  }
  if (response.type === "text/csv" && task.purpose === "report") {
    const lines = response.body.split(/\r?\n/u).map((line) => clean(line, 300)).filter(Boolean);
    return evidence("report", "CSV report preview", lines.slice(0, 12), []);
  }
  if (response.type !== "text/html") throw new Error("This document type cannot be read by the task.");
  const page = extractPage(response.body, url, policy, search);
  if (page.credentialForm) return evidence("handoff", "Human sign-in required", [], []);
  return evidence("page", page.title, page.excerpts, page.links, task.purpose === "form" && task.simulated && path === "/quote");
}
