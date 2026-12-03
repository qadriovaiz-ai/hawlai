export const TRAINING_ORIGIN = "https://hawlai-browser.example";
export const BROWSER_PURPOSES = ["research", "report", "form"] as const;
export type BrowserPurpose = typeof BROWSER_PURPOSES[number];

export type BrowserTask = {
  url: string;
  purpose: BrowserPurpose;
  ownerId: string;
  simulated: boolean;
};

export type BrowserCheckpoint = {
  path: string;
  state: "paused" | "review" | "handoff" | "cancelled";
  proof?: string;
  revision?: string;
};

export type BrowserEvidence = {
  kind: "page" | "report" | "handoff";
  url: string;
  title: string;
  excerpts: string[];
  links: { path: string; label: string }[];
  form: boolean;
  observedAt: string;
  proof: string;
  simulated: boolean;
};

export type BrowserFormPreview = { item: string; quantity: number };

export function safeBrowserPath(path: unknown): path is string {
  // Canonical named routes only. No query, fragment, encoding, dot segments or network-path references.
  return typeof path === "string" && path.length <= 180 && /^\/(?:[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)?\/?)*$/.test(path);
}

export function readBrowserUrl(input: unknown) {
  if (typeof input !== "string" || input.length > 245 || /[^\x21-\x7E]/.test(input)) return null;
  const raw = /^https:\/\/([a-z0-9]+(?:[a-z0-9.-]*[a-z0-9])?)(\/[^?#]*)?$/i.exec(input);
  if (!raw || !raw[1].includes(".") || !/[a-z]/i.test(raw[1].split(".").at(-1) ?? "")) return null;
  const host = raw[1].toLowerCase();
  if (!host.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  let url: URL;
  try { url = new URL("https://" + host); } catch { return null; }
  if (url.hostname !== host) return null;
  const path = raw[2] ?? "/";
  if (!safeBrowserPath(path)) return null;
  url.pathname = path;
  return url;
}

export function readBrowserTask(value: unknown): BrowserTask | null {
  if (!value || typeof value !== "object") return null;
  const task = value as BrowserTask;
  const url = readBrowserUrl(task.url);
  if (!url || !BROWSER_PURPOSES.includes(task.purpose) || typeof task.ownerId !== "string" || !task.ownerId ||
      task.simulated !== (url.origin === TRAINING_ORIGIN)) return null;
  return { url: url.href, purpose: task.purpose, ownerId: task.ownerId, simulated: task.simulated };
}

export function readBrowserForm(input: unknown): BrowserFormPreview | null {
  if (!input || typeof input !== "object") return null;
  const data = input as BrowserFormPreview;
  if (Object.keys(data).length !== 2 || !["BOX-A17", "LINEN-B25"].includes(data.item) ||
      !Number.isInteger(data.quantity) || data.quantity < 1 || data.quantity > 5000) return null;
  return { item: data.item, quantity: data.quantity };
}

export function readBrowserCheckpoint(value: unknown): BrowserCheckpoint | null {
  if (!value || typeof value !== "object") return null;
  const current = value as BrowserCheckpoint;
  if (!safeBrowserPath(current.path) || !["paused", "review", "handoff", "cancelled"].includes(current.state) ||
      (current.proof !== undefined && !/^[a-f0-9]{64}$/.test(current.proof)) ||
      (current.revision !== undefined && !/^[a-f0-9-]{36}$/.test(current.revision))) return null;
  return { path: current.path, state: current.state, proof: current.proof, ...(current.revision && { revision: current.revision }) };
}
