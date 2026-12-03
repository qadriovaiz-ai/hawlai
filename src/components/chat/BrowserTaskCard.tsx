"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Globe, Loader2 } from "lucide-react";
import { readBrowserCheckpoint, type BrowserCheckpoint, type BrowserEvidence, type BrowserTask } from "@/lib/chat/browserTask";

export type BrowserReview = { approval: { id: string }; confirm: string; reviewProof: string };

export function BrowserTaskCard({ task, conversationId, messageId, renderReview }: {
  task: BrowserTask;
  conversationId: string;
  messageId: string;
  renderReview: (review: BrowserReview) => ReactNode;
}) {
  const first = new URL(task.url).pathname;
  const [checkpoint, setCheckpoint] = useState<BrowserCheckpoint>({ path: first, state: "paused" });
  const [page, setPage] = useState<BrowserEvidence | null>(null);
  const [review, setReview] = useState<BrowserReview | null>(null);
  const [busy, setBusy] = useState<"read" | "review" | "state" | "pause" | "cancel" | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [item, setItem] = useState("BOX-A17");
  const [quantity, setQuantity] = useState("1");
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    void act("state", first);
    return () => { active.current?.abort(); active.current = null; };
    // Rehydrate a different task only when its immutable message identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, messageId, first]);

  function pause(cancelled: boolean) {
    active.current?.abort();
    active.current = null;
    void act(cancelled ? "cancel" : "pause", checkpoint.path);
  }

  async function act(action: "read" | "review" | "state" | "pause" | "cancel", path: string, query = "") {
    if (active.current || (action !== "state" && (!ready || checkpoint.state === "cancelled"))) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(action);
    setError("");
    if (action === "read") {
      setPage(null);
      setReview(null);
    }
    try {
      const res = await fetch("/api/master-brain/browser", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, path, query, conversationId, messageId, revision: checkpoint.revision,
          ...(action === "review" ? { form: { item, quantity: Number(quantity) } } : {}) }),
        signal: controller.signal,
      });
      const result = await res.json();
      if (active.current !== controller) return;
      const saved = readBrowserCheckpoint(result.checkpoint);
      if (saved) {
        setCheckpoint(saved);
        setReady(true);
      }
      if (action !== "read" && action !== "review") {
        setPage(null);
        setReview(null);
      }
      if (!res.ok) throw new Error(result.error ?? "This browser task couldn’t continue.");
      if (action === "review") {
        setReview(result);
      } else if (action === "read" && saved) {
        setPage(result.evidence as BrowserEvidence);
      }
    } catch (cause) {
      if (active.current === controller) setError(cause instanceof Error ? cause.message : "The task was interrupted.");
    } finally {
      if (active.current === controller) { active.current = null; setBusy(null); }
    }
  }

  const button = "rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-white disabled:opacity-50";
  const state = checkpoint.state === "cancelled" ? "Cancelled" : busy ? "Working…" : page?.kind === "handoff" ? "Human action needed"
    : page ? "Evidence available" : checkpoint.proof ? "Paused at last checked page" : "Ready to review scope";
  return (
    <section aria-label="Browser task" className="w-full max-w-lg space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
      <div className="flex items-center gap-2 font-medium"><Globe size={16} aria-hidden />
        {task.purpose === "form" ? "Form preparation" : task.purpose === "report" ? "Report retrieval" : "Website research"}
        {task.simulated && <span className="text-xs font-normal text-slate-500">Training simulation</span>}
      </div>
      <p className="break-all text-xs">{task.url}</p>
      <p role="status" className="text-xs text-slate-600">{busy && <Loader2 className="mr-1 inline animate-spin" size={13} />}{state}</p>
      {checkpoint.state !== "cancelled" && <div className="flex flex-wrap gap-2">
        {ready && !page && !busy && <button type="button" className={button} onClick={() => void act("read", checkpoint.path)}>{checkpoint.proof ? "Resume reading" : "Start reading"}</button>}
        {busy === "read" && <button type="button" className={button} onClick={() => pause(false)}>Pause</button>}
        {ready && (!busy || busy === "read") && <button type="button" className={button} onClick={() => pause(true)}>Cancel task</button>}
        {error && !busy && <button type="button" className={button} onClick={() => void act("state", checkpoint.path)}>Refresh status</button>}
      </div>}
      {error && <p role="alert" className="text-xs text-rose-800">{error}</p>}
      {page && <>
        <div>
          <p className="font-medium">{page.title}</p>
          <p className="break-all text-xs text-slate-600">{page.url}</p>
        </div>
        {page.kind === "handoff" ? <div className="space-y-1 text-xs">
          <p>Complete sign-in or verification in your own browser. For a private report, attach the exported file in this chat.</p>
          {!page.simulated && <a className="underline" href={page.url} target="_blank" rel="noopener noreferrer">Open portal in your browser</a>}
        </div> : <>
          {page.kind === "page" && <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void act("read", checkpoint.path, search); }}>
            <input className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2 py-1 text-xs" value={search}
              maxLength={60} onChange={(event) => setSearch(event.target.value)} aria-label="Search the page text" placeholder="Search page text" />
            <button className={button} type="submit" disabled={Boolean(busy)}>Search</button>
          </form>}
          {page.excerpts.length ? <ul className="max-h-52 space-y-1 overflow-auto text-xs">
            {page.excerpts.map((line, index) => <li key={index} className="break-words whitespace-pre-wrap">{line}</li>)}
          </ul> : <p className="text-xs">No matching text was returned.</p>}
          {page.links.length > 0 && <div className="flex flex-wrap gap-2">
            {page.links.map(({ path, label }) => <button key={path} type="button" className={button} disabled={Boolean(busy)} onClick={() => {
              setSearch(""); void act("read", path);
            }}>{label}</button>)}
          </div>}
          {page.form && <form className="space-y-2 border-t border-slate-200 pt-2" onSubmit={(event) => {
            event.preventDefault(); void act("review", checkpoint.path);
          }}>
            <p className="text-xs">Training quote worksheet</p>
            <div className="flex flex-wrap gap-2 text-xs">
              <label>Item <select disabled={Boolean(busy || review)} value={item} onChange={(event) => setItem(event.target.value)}>
                <option>BOX-A17</option><option>LINEN-B25</option>
              </select></label>
              <label>Quantity <input className="w-20" disabled={Boolean(busy || review)} type="number" min={1} max={5000}
                value={quantity} onChange={(event) => setQuantity(event.target.value)} required /></label>
            </div>
            <button type="submit" className={button} disabled={Boolean(busy || review)}>Preview and request review</button>
          </form>}
        </>}
        <p className="break-all text-[10px] text-slate-500">{page.observedAt} · Evidence {page.proof.slice(0, 12)}</p>
      </>}
      {review && renderReview(review)}
    </section>
  );
}
