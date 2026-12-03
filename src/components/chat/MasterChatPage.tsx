"use client";

import { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import { ArrowUp, AudioLines, CalendarDays, Brain, Loader2, Paperclip, User, Sparkles, ExternalLink, Globe, Box, PenTool, X, FileText, CheckCircle2, BarChart3, Link2, ThumbsUp, ThumbsDown, Copy, Check, Pencil, TrendingUp, TrendingDown, Minus, AlertTriangle } from "lucide-react";
import { cn, titleCaseFromSnake } from "@/lib/utils";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { EditableOutput } from "@/components/shared/GeneratedOutputEditor";
import type { PublishAction } from "@/lib/chat/publishActions";
import { isSimpleConfirmation } from "@/lib/chat/cardLayout";
import { publicPostConfirm } from "@/lib/chat/postConfirm";
import { imageSourceLabel, type ImageSource, type OwnImage } from "@/lib/chat/postImages";
import { shrinkPhoto } from "@/lib/chat/shrinkPhoto";
import { matchEmployeeWork } from "@/lib/chat/employeeWork";
import { EmployeeWork } from "./EmployeeWork";
import { SpeakReply, VoiceRecorder } from "./VoiceControls";
import type { VoiceLanguage } from "@/lib/chat/webVoice";
import type { BusinessDocument, BusinessField } from "@/lib/chat/businessDocument";
import { readBusinessFile } from "@/lib/chat/readBusinessFile";
import { BrowserTaskCard } from "./BrowserTaskCard";
import type { BrowserTask } from "@/lib/chat/browserTask";
import employeeStyles from "./employee.module.css";

const EXAMPLES = [
  { label: "Morning briefing", message: "Show me my morning briefing" },
  { label: "Customer enquiries", message: "Which customer enquiries need a reply?" },
  { label: "Orders", message: "Which orders need a follow-up?" },
  { label: "Bookings", message: "Check for booking conflicts" },
  { label: "Payments", message: "Which payments need checking?" },
];

interface Artifact {
  kind: "visual" | "document" | "record" | "metric" | "link" | "aeo_report";
  /**
   * A decision the person can take WITHOUT leaving the chat.
   *
   * Set when a tool created a pending_approvals row. The first live
   * test sent the merchant to a separate Approvals page to find the
   * request they had just been shown — most people will not know to
   * go there, and it defeats the point of a chat-first product. The
   * Approvals page stays as the audit view; it is no longer the only
   * way to say yes.
   */
  approval?: { id: string; publishActionId?: string };
  /**
   * The sentence to read before approving (G-3).
   *
   * Mirrored from masterBrainV2's Artifact, and that mirroring is why
   * this comment exists: the two are separate declarations, and the
   * first live test found this one missing `approval` entirely. A card
   * that drops this field shows an Approve button for an action that
   * spends money without saying what it costs.
   */
  confirm?: string;
  /** Set when this can be pushed live from the chat (src/lib/chat/publishActions.ts). */
  publish?: PublishAction;
  /** An email about to be sent, exactly as the recipient will see it. */
  emailPreview?: { to: string; subject: string; html: string | null; text: string };
  type?: "image" | "image_quote" | "website" | "3d_scene" | "canvas_design";
  /**
   * A picture to render INSIDE the card.
   *
   * Deliberately separate from `url`. On a record card `url` means "a
   * link to open" and is ignored unless kind === "link" — so an ad
   * creative passed as `url` rendered nothing at all, and the only
   * reason an image ever appeared was the model happening to write
   * markdown into its reply. That made "can I see what I am approving?"
   * depend on the model's mood.
   */
  imageUrl?: string;
  label: string;
  summary?: string;
  url?: string;
  html?: string;
  fields?: BusinessField[];
  browserTask?: BrowserTask;
  changes?: { label: string; before: string; after: string }[];
  /**
   * There is nowhere to post this, so there is no publish button.
   *
   * The card offers Copy caption / Download image instead and says why
   * — rather than a button whose destination the owner discovers after
   * pressing it (src/lib/chat/destinations.ts).
   */
  cannotPublish?: { reason: string; text: string };
  groups?: { heading: string; items: { label: string; note?: string; imageUrl?: string }[] }[];
  draft?: { heading: string; subheading?: string; body: string; wordCount: number; id?: string; raw?: any; patchUrl?: string };
  metric?: { heroValue: string; heroLabel: string; trend?: { direction: "up" | "down" | "flat"; label: string }; sparkline?: number[]; cells?: { label: string; value: string }[] };
  variants?: { label: string; heading?: string; body?: string; cta?: string }[];
  columns?: { heading: string; tone: "positive" | "negative" | "neutral"; items: string[] }[];
  brandKit?: { colors: { name: string; hex: string; role: string }[]; tagline: string; typography: { headingFont: string; bodyFont: string }; mission?: string };
  influencerPlan?: { searchTerms: string[]; message: string; collabIdeas: string[] };
  aeoReport?: {
    visibilityScore: number;
    scoreLabel: string;
    scoreBreakdown: { label: string; value: string }[];
    competitivePositioning: { promptTested: string; mentioned: boolean; competitorsMentioned: string[] }[];
    recommendations: { title: string; detail: string }[];
    disclosure: string;
  };
  // Master audit Part C1.1 — advertising-claim compliance flags,
  // rendered as a visible warning on the card (unlike brandVoiceFlags,
  // which is data-layer only) since pre-publish visibility of real
  // legal-exposure risk is the entire point of this check.
  complianceFlags?: { rule: string; detail: string }[];
  /** The piece used nothing of the owner's own story (lib/content/storyEcho.ts). */
  storyNote?: string;
  /**
   * What the claims layer did to this piece. MIRRORED from the Artifact
   * interface in masterBrainV2.ts — the two are separate declarations,
   * and that one's own comment records a live test finding a field
   * missing HERE entirely. Added to both in the same commit.
   */
  claimsNote?: string;
  departmentHref?: string;
}

interface ChatMessage {
  id?: string | null;
  role: "user" | "assistant";
  content: string;
  /** A photo the owner sent with this message (D2), shown as a thumbnail. */
  photoPreview?: string;
  toolsUsed?: string[];
  artifacts?: Artifact[];
  feedback?: "up" | "down" | null;
  spokenLanguage?: VoiceLanguage;
}

export default function MasterChatPage({
  conversationId: initialConversationId,
  initialMessages = [],
  workSurface,
  employeeDemo = false,
  demoStorageScope,
}: {
  conversationId?: string | null;
  initialMessages?: ChatMessage[];
  /**
   * Optional server-rendered content for the empty state — the AI
   * Employee work surface. Taken as a ReactNode rather than fetched
   * here so its queries stay on the server: this is a client
   * component, and moving them in would mean new API endpoints and a
   * bigger bundle for something the server already knows.
   */
  workSurface?: React.ReactNode;
  employeeDemo?: boolean;
  demoStorageScope?: string;
}) {
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [thread, setThread] = useState<ChatMessage[]>(initialMessages);
  const [voiceDraft, setVoiceDraft] = useState<{ language?: VoiceLanguage } | null>(null);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [workFocus, setWorkFocus] = useState<{ kind: ReturnType<typeof matchEmployeeWork>; visit: number }>({ kind: null, visit: 0 });
  const briefingRef = useRef<HTMLDivElement>(null);

  async function submitFeedback(index: number, value: "up" | "down") {
    const msg = thread[index];
    if (!msg.id) return;
    // Toggle off if clicking the same value again.
    const next = msg.feedback === value ? null : value;
    setThread((prev) => prev.map((m, i) => (i === index ? { ...m, feedback: next } : m)));
    if (next) {
      await fetch("/api/chat/feedback", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messageId: msg.id, feedback: next }) });
    }
    // Toggling off isn't persisted as a separate "clear" state server-side
    // (the column just keeps the last value) — acceptable since the
    // main signal captured is "did someone actively react," and a
    // second click is rare enough not to warrant a DELETE endpoint too.
  }
  const [conversationId, setConversationId] = useState<string | null | undefined>(initialConversationId);
  const [activeArtifact, setActiveArtifact] = useState<Artifact | null>(null);
  const [panelClosed, setPanelClosed] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const router = useRouter();
  // D2 (28 Nov 2026): a product photo attached to the next message.
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const documentInputRef = useRef<HTMLInputElement>(null);
  const [businessDocument, setBusinessDocument] = useState<BusinessDocument | null>(null);
  const [documentError, setDocumentError] = useState("");
  const [readingDocument, setReadingDocument] = useState(false);

  async function attachBusinessDocument(file: File) {
    setDocumentError("");
    setReadingDocument(true);
    try {
      setBusinessDocument(await readBusinessFile(file));
      textareaRef.current?.focus();
    } catch (error) {
      setDocumentError(error instanceof Error ? error.message : "This file couldn’t be read.");
    } finally {
      setReadingDocument(false);
    }
  }

  async function attachPhoto(file: File) {
    setPhotoError(null);
    const shrunk = await shrinkPhoto(file);
    if (!shrunk.ok) {
      setPhotoError(shrunk.error);
      return;
    }
    setPhoto(shrunk.dataUrl);
  }

  async function sendPhoto() {
    if (!photo || loading || voiceBusy || voiceDraft) return;
    const caption = message.trim();
    const sent = photo;
    setThread((prev) => [...prev, { role: "user", content: caption, photoPreview: sent }]);
    setMessage("");
    setPhoto(null);
    setLoading(true);
    try {
      const res = await fetch("/api/master-brain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: caption, photo: sent, conversationId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Something went wrong");
      // What the conversation recorded for the photo, so the chat's next
      // turn knows one was sent (the server saved the same line).
      setThread((prev) => {
        const next = [...prev];
        const mine = next.length - 1;
        if (mine >= 0 && next[mine].photoPreview === sent) next[mine] = { ...next[mine], content: data.userLine ?? caption };
        return [...next, { id: data.messageId, role: "assistant", content: data.reply, toolsUsed: [], artifacts: data.artifacts, feedback: null }];
      });
      if (!conversationId && data.conversationId) {
        setConversationId(data.conversationId);
        router.replace(`/chat/${data.conversationId}`, { scroll: false });
      }
    } catch (err: any) {
      setThread((prev) => [...prev, { role: "assistant", content: err.message ?? "Something went wrong. Try again." }]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!employeeDemo && thread.length) scrollRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [thread, loading, employeeDemo]);

  useEffect(() => {
    if (!employeeDemo || !workFocus.visit) return;
    const target = workFocus.kind && workFocus.kind !== "briefing"
      ? document.getElementById(`employee-work-${workFocus.kind}`)
      : briefingRef.current;
    target?.scrollIntoView({ block: "nearest" });
  }, [employeeDemo, workFocus]);

  // Auto-grow the composer up to a capped height (then it scrolls
  // internally) — a real gap the single-line <input> it replaced had no
  // way to address: a genuine business brief runs to a few sentences,
  // and this is meant to be used the way Claude/ChatGPT's own composer
  // is, per this screen's own layout comment.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [message]);

  async function handleSend(text?: string) {
    const toSend = (text ?? message).trim();
    if (toSend.length < 1 || loading || voiceBusy || readingDocument) return;
    const submittedVoice = text === undefined ? voiceDraft : null;
    const submittedDocument = text === undefined ? businessDocument : null;

    if (employeeDemo) {
      const kind = matchEmployeeWork(toSend);
      setWorkFocus(({ visit }) => ({ kind, visit: visit + 1 }));
      const reply = !kind ? "This demo can check sample enquiries, orders, bookings, and payments. Which would you like to look at?"
        : kind === "briefing" ? "Here’s your morning briefing. Open an item to see what I found and what I can do next."
          : "I opened the matching item in your briefing. You can review the source and proposed action there.";
      setThread((previous) => [...previous, { role: "user", content: toSend }, { role: "assistant", content: reply }]);
      setMessage("");
      return;
    }

    const newThread = [...thread, { role: "user" as const, content: toSend }];
    setThread(newThread);
    setMessage("");
    setVoiceDraft(null);
    setLoading(true);

    try {
      const res = await fetch("/api/master-brain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: toSend,
          history: thread.map((m) => ({ role: m.role, content: m.content })),
          conversationId,
          ...(submittedVoice ? { inputMode: "voice", spokenLanguage: submittedVoice.language } : {}),
          ...(submittedDocument ? { businessDocument: submittedDocument } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Something went wrong");
      if (submittedDocument) setBusinessDocument(null);
      setThread((prev) => [...prev, { id: data.messageId, role: "assistant", content: data.reply, toolsUsed: data.toolsUsed,
        artifacts: data.artifacts, feedback: null, spokenLanguage: submittedVoice?.language }]);
      const lastVisual = Array.isArray(data.artifacts) ? [...data.artifacts].reverse().find((a: Artifact) => a.kind === "visual") : null;
      if (lastVisual) {
        setActiveArtifact(lastVisual);
        setPanelClosed(false);
      }

      // First message of a brand-new chat — now that the conversation
      // exists in the DB, update the URL to /chat/[id] so a refresh
      // (or the sidebar list) keeps this thread, without losing what's
      // already on screen.
      if (!conversationId && data.conversationId) {
        setConversationId(data.conversationId);
        router.replace(`/chat/${data.conversationId}`, { scroll: false });
      }
    } catch (err: any) {
      if (submittedDocument) setMessage(toSend);
      setThread((prev) => [...prev, { role: "assistant", content: err.message ?? "Something went wrong. Try again." }]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={cn("flex h-full", employeeStyles.canvas)}>
    <div className={cn("flex flex-col h-full flex-1 mx-auto px-4 sm:px-6 min-w-0", employeeStyles.chatColumn)}>
      <header className={employeeStyles.top}>
        <span className={employeeStyles.brandIcon}><AudioLines size={19} aria-hidden /></span>
        <div>
          <p className={employeeStyles.brandName}>Hawlai</p>
          <p className={employeeStyles.brandRole}>Your AI business employee</p>
        </div>
        {(employeeDemo || (workSurface && !thread.length)) && <button type="button" className={employeeStyles.today}
          onClick={() => {
            setWorkFocus(({ visit }) => ({ kind: "briefing", visit: visit + 1 }));
            briefingRef.current?.scrollIntoView({ block: "start" });
          }}><CalendarDays size={15} aria-hidden /> Today</button>}
      </header>

      <div className={cn("flex-1 overflow-y-auto pb-4 space-y-4", employeeStyles.scroller)}>
        {thread.length === 0 && (
          <div className={employeeStyles.welcome}>
            <h1>What needs doing today?</h1>
            <p>Tell me what needs attention. I’ll help you find the facts, prepare the next step, and follow it through.</p>
            <div className={employeeStyles.prompts}>
              {EXAMPLES.map(({ label, message: prompt }) => (
                <button key={label} type="button" className={employeeStyles.prompt}
                  onClick={() => {
                    if (employeeDemo) {
                      const kind = matchEmployeeWork(prompt);
                      setWorkFocus(({ visit }) => ({ kind, visit: visit + 1 }));
                    } else if (label === "Morning briefing" && workSurface) {
                      briefingRef.current?.scrollIntoView({ block: "start" });
                    } else {
                      setMessage(prompt);
                      setVoiceDraft(null);
                      textareaRef.current?.focus();
                    }
                  }}>{label}</button>
              ))}
            </div>
          </div>
        )}

        {thread.map((msg, i) => (
          <div key={i} className={cn("flex gap-2.5", msg.role === "user" ? "justify-end" : "justify-start")}>
            {msg.role === "assistant" && (
              <div className="w-7 h-7 rounded-full bg-gradient-to-br from-brand-500 to-brand-700 flex items-center justify-center shrink-0 mt-0.5">
                <Brain className="w-3.5 h-3.5 text-white" />
              </div>
            )}
            <div className={cn("max-w-[80%] space-y-1", msg.role === "user" && "flex flex-col items-end")}>
              {msg.role === "assistant" && msg.toolsUsed && msg.toolsUsed.length > 0 && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-brand-500/10 text-brand-600 border border-brand-400/30">
                  Used: {msg.toolsUsed.map(titleCaseFromSnake).join(", ")}
                </span>
              )}
              {msg.role === "assistant" && msg.artifacts && msg.artifacts.length > 0 && (
                <div className="w-full space-y-1.5">
                  {msg.artifacts.map((artifact, ai) =>
                    artifact.browserTask && conversationId && msg.id ? (
                      <BrowserTaskCard key={ai} task={artifact.browserTask} conversationId={conversationId} messageId={msg.id}
                        renderReview={(review) => <ArtifactCard reviewOnly reviewProof={review.reviewProof} artifact={{
                          kind: "record", label: "Review training worksheet", approval: review.approval,
                          confirm: review.confirm, fields: [{ label: "Preview evidence", value: review.reviewProof.slice(0, 12) }],
                        }} />} />
                    ) : artifact.kind === "visual" ? (
                      <VisualArtifactStrip
                        key={ai}
                        artifact={artifact}
                        onOpen={() => { setActiveArtifact(artifact); setPanelClosed(false); }}
                        onEdit={(text) => setMessage(text)}
                        /* THE PANEL STOPS LYING. It renders by `type`,
                           so an approved quote kept showing "Not made
                           yet" about a picture that now existed. The
                           artifact becomes the real image, which is
                           what the panel was always able to show. */
                        onProduced={({ imageUrl }) => {
                          const made: Artifact = { ...artifact, type: "image", url: imageUrl, label: "Generated Image" };
                          setActiveArtifact(made);
                          setPanelClosed(false);
                        }}
                      />
                    ) : (
                      <ArtifactCard key={ai} artifact={artifact} onEdit={(text) => setMessage(text)} />
                    )
                  )}
                </div>
              )}
              {msg.photoPreview && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={msg.photoPreview} alt="Product photo you sent" className="w-40 rounded-xl border border-slate-200" />
              )}
              {(msg.content || !msg.photoPreview) && (
              <div
                className={cn(
                  "rounded-2xl px-4 py-2.5 text-sm leading-relaxed",
                  msg.role === "user"
                    ? cn("rounded-tr-sm whitespace-pre-wrap", employeeStyles.userBubble)
                    : cn("rounded-tl-sm", employeeStyles.assistantBubble)
                )}
              >
                {msg.role === "assistant" ? (
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    components={{
                      p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
                      h1: ({ children }) => <h3 className="text-base font-bold mt-3 mb-1.5 first:mt-0">{children}</h3>,
                      h2: ({ children }) => <h3 className="text-sm font-bold mt-3 mb-1.5 first:mt-0">{children}</h3>,
                      h3: ({ children }) => <h4 className="text-sm font-semibold mt-2.5 mb-1 first:mt-0">{children}</h4>,
                      ul: ({ children }) => <ul className="list-disc pl-4 mb-2 space-y-0.5 last:mb-0">{children}</ul>,
                      ol: ({ children }) => <ol className="list-decimal pl-4 mb-2 space-y-0.5 last:mb-0">{children}</ol>,
                      li: ({ children }) => <li>{children}</li>,
                      strong: ({ children }) => <strong className="font-semibold text-slate-900">{children}</strong>,
                      a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer" className="text-brand-600 underline">{children}</a>,
                      hr: () => <hr className="my-2.5 border-slate-200" />,
                      code: ({ children }) => <code className="bg-slate-200/70 px-1 py-0.5 rounded text-xs">{children}</code>,
                      img: ({ src, alt }) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={src as string} alt={alt ?? ""} className="rounded-lg max-w-full my-2 border border-slate-200" />
                      ),
                      table: ({ children }) => (
                        <div className="my-2.5 overflow-x-auto rounded-lg border border-slate-200">
                          <table className="w-full text-xs border-collapse">{children}</table>
                        </div>
                      ),
                      thead: ({ children }) => <thead className="bg-slate-100">{children}</thead>,
                      tbody: ({ children }) => <tbody className="divide-y divide-slate-200">{children}</tbody>,
                      tr: ({ children }) => <tr>{children}</tr>,
                      th: ({ children }) => <th className="text-left font-semibold text-slate-700 px-2.5 py-1.5 whitespace-nowrap">{children}</th>,
                      td: ({ children }) => <td className="px-2.5 py-1.5 text-slate-600 whitespace-nowrap">{children}</td>,
                    }}
                  >
                    {msg.content}
                  </ReactMarkdown>
                ) : (
                  <span className="whitespace-pre-wrap">{msg.content}</span>
                )}
              </div>
              )}
              {msg.role === "assistant" && (msg.id || (!employeeDemo && msg.content)) && (
                <div className="flex items-center gap-1.5 mt-1 pl-1">
                  {msg.id && <>
                  <button
                    onClick={() => submitFeedback(i, "up")}
                    className={cn("p-1 rounded transition-colors", msg.feedback === "up" ? "text-green-500" : "text-slate-300 hover:text-slate-500")}
                    aria-label="Good response"
                  >
                    <ThumbsUp className="w-3 h-3" />
                  </button>
                  <button
                    onClick={() => submitFeedback(i, "down")}
                    className={cn("p-1 rounded transition-colors", msg.feedback === "down" ? "text-red-400" : "text-slate-300 hover:text-slate-500")}
                    aria-label="Not helpful"
                  >
                    <ThumbsDown className="w-3 h-3" />
                  </button>
                  </>}
                  {!employeeDemo && msg.content && <SpeakReply text={msg.content} language={msg.spokenLanguage} />}
                </div>
              )}
            </div>
            {msg.role === "user" && (
              <div className="w-7 h-7 rounded-full bg-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                <User className="w-3.5 h-3.5 text-slate-500" />
              </div>
            )}
          </div>
        ))}

        {loading && (
          <div className="flex gap-2.5">
            <div className="w-7 h-7 rounded-full bg-gradient-to-br from-brand-500 to-brand-700 flex items-center justify-center shrink-0">
              <Brain className="w-3.5 h-3.5 text-white" />
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-2xl rounded-tl-sm px-4 py-2.5">
              <Loader2 className="w-4 h-4 animate-spin text-slate-400" />
            </div>
          </div>
        )}
        <div ref={briefingRef}>
          {employeeDemo
            ? <EmployeeWork key={demoStorageScope} focus={workFocus.kind} focusVersion={workFocus.visit} storageScope={demoStorageScope} />
            : !thread.length && workSurface}
        </div>
        <div ref={scrollRef} />
      </div>

      <div className={cn("pt-3 border-t border-slate-200 shrink-0", employeeStyles.footer)}>
        {(photo || photoError) && (
          <div className="mb-2 flex items-center gap-2 px-1">
            {photo && (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo} alt="Attached product photo" className="w-12 h-12 rounded-lg object-cover border border-slate-200" />
                <p className="text-xs text-slate-500 flex-1">Add the name and price to add a product, or <span className="font-medium">photo: product name</span> to change its photo.</p>
                <button onClick={() => setPhoto(null)} aria-label="Remove the photo" className="text-slate-400 hover:text-slate-700"><X className="w-4 h-4" /></button>
              </>
            )}
            {photoError && <p role="alert" className="text-xs text-red-400">{photoError}</p>}
          </div>
        )}
        {(businessDocument || readingDocument || documentError) && (
          <div className="mb-2 flex items-start gap-2 px-1 text-xs text-slate-600">
            <FileText className="mt-0.5 h-4 w-4 shrink-0" />
            {documentError && <span role="alert">{documentError}</span>}
            {readingDocument && <span role="status">Reading document…</span>}
            {businessDocument && <>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{businessDocument.name}</p>
                <p>{businessDocument.kind === "pdf" ? "Sending shares the PDF with Hawlai’s AI provider for review." : "Tell Hawlai what to check. Findings will appear in this chat."}</p>
              </div>
              <button type="button" disabled={loading} onClick={() => setBusinessDocument(null)} aria-label="Remove document"><X className="h-4 w-4" /></button>
            </>}
          </div>
        )}
        <div className={cn("flex items-end gap-2 p-1.5", employeeStyles.composer)}>
          {!employeeDemo && <>
          <input
            ref={photoInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) attachPhoto(file);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => photoInputRef.current?.click()}
            disabled={loading || voiceBusy || Boolean(voiceDraft) || Boolean(businessDocument) || readingDocument}
            aria-label="Attach a product photo"
            title="Attach a product photo"
            className="w-9 h-9 shrink-0 flex items-center justify-center text-slate-400 hover:text-slate-700 rounded-lg disabled:opacity-40"
          >
            <Paperclip className="w-4 h-4" />
          </button>
          <input ref={documentInputRef} type="file" accept=".csv,.xlsx,.pdf" className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void attachBusinessDocument(file);
              event.target.value = "";
            }} />
          <button type="button" onClick={() => documentInputRef.current?.click()}
            disabled={loading || voiceBusy || Boolean(photo) || readingDocument}
            aria-label="Attach a business document" title="Attach CSV, Excel, or PDF"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 disabled:opacity-40">
            <FileText className="h-4 w-4" />
          </button>
          </>}
          <textarea
            ref={textareaRef}
            value={message}
            onChange={(e) => {
              setMessage(e.target.value);
              if (!e.target.value.trim()) setVoiceDraft(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (voiceBusy) return;
                if (!loading) (photo ? sendPhoto() : handleSend());
              }
            }}
            placeholder="Message Hawlai…"
            aria-label="Message Hawlai"
            disabled={loading}
            rows={1}
            className="flex-1 px-3 py-2 text-sm bg-transparent focus:outline-none disabled:opacity-50 resize-none max-h-40 overflow-y-auto"
          />
          {!employeeDemo && <VoiceRecorder disabled={loading || Boolean(photo)} onBusy={setVoiceBusy}
            onTranscript={(text, language) => {
              setMessage((draft) => draft.trim() ? `${draft.trimEnd()}\n${text}` : text);
              setVoiceDraft({ language });
              textareaRef.current?.focus();
            }} />}
          <button
            type="button"
            aria-label="Send message"
            onClick={() => (photo ? sendPhoto() : handleSend())}
            disabled={loading || voiceBusy || readingDocument || (!photo && message.trim().length < 1)}
            className={cn("w-10 h-10 shrink-0 flex items-center justify-center rounded-xl disabled:opacity-40", employeeStyles.send)}
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowUp className="w-5 h-5" />}
          </button>
        </div>
        {!employeeDemo && <p className={employeeStyles.footerNote}>
          {voiceDraft ? "Check the transcript before sending, especially names, dates and amounts." : "Hold the mic to speak, or tap to start and stop."}
        </p>}
      </div>
    </div>

    {/* Desktop: persistent side panel. Mobile: full-screen overlay, opened via the "View X" chip on a message. */}
    {activeArtifact && !panelClosed && (
      <div className="hidden lg:flex flex-col w-[420px] border-l border-slate-200 shrink-0 bg-slate-50">
        <WorkspacePanel artifact={activeArtifact} onClose={() => setPanelClosed(true)} />
      </div>
    )}
    {activeArtifact && !panelClosed && (
      <div className="lg:hidden fixed inset-0 z-50 bg-slate-50 flex flex-col">
        <WorkspacePanel artifact={activeArtifact} onClose={() => setPanelClosed(true)} />
      </div>
    )}
    </div>
  );
}

// Mirrors masterBrainV2.ts's extractDraft() closely enough to re-derive
// the compact preview after an inline edit, without a round-trip fetch
// — same heading-field priority, same "join every other string field"
// body, same hashtags handling.
function flattenDraftBody(raw: Record<string, any>): { heading: string | null; body: string } {
  const headingKeys = ["headline", "title", "subject", "heroHeadline", "hook"];
  const headingField = headingKeys.find((k) => typeof raw[k] === "string");
  const skip = new Set([headingField, "note", "_fallback", "hashtags"].filter(Boolean) as string[]);
  const parts: string[] = [];
  for (const [k, v] of Object.entries(raw)) {
    if (skip.has(k)) continue;
    if (typeof v === "string" && v.trim()) parts.push(v.trim());
  }
  if (Array.isArray(raw.hashtags)) {
    const tags = raw.hashtags.map((h: string) => (h.startsWith("#") ? h : `#${h}`)).join(" ");
    if (tags) parts.push(tags);
  }
  return { heading: headingField ? raw[headingField] : null, body: parts.join("\n\n") };
}


/**
 * Acting on generated content without leaving the chat.
 *
 * Publishing a site or posting to a Page is not undone by clicking
 * again, and neither path has been verified in production yet — so the
 * button ASKS first, in words naming exactly what goes live. The
 * endpoints are the ones the department pages already use
 * (src/lib/chat/publishActions.ts); chat never gets its own publish
 * route.
 */
/**
 * One line of copy changing, old and new, both in full.
 *
 * WHY NOT A `fields` ROW: a field renders on one line with `truncate`,
 * and on 3 Oct 2026 that meant an owner approving a page edit saw the
 * OLD wording, cut off mid-sentence, while the new wording sat in the
 * chat message beside the card. They were approving what the chat said
 * rather than what the card said — and the card is the thing with the
 * button on it.
 *
 * Long text collapses rather than truncating: a clamp the owner can
 * open is a different promise from an ellipsis they cannot.
 */
function CopyChange({ label, before, after }: { label: string; before: string; after: string }) {
  const long = before.length + after.length > 220;
  const [open, setOpen] = useState(!long);

  return (
    <div className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</p>
      <div className={`mt-1 space-y-1 ${open ? "" : "line-clamp-3"}`}>
        <p className="text-[11px] text-slate-500 leading-snug">
          <span className="text-slate-400">Now: </span>
          {before.trim() ? before : "(empty)"}
        </p>
        <p className="text-[11px] text-slate-800 font-medium leading-snug">
          <span className="text-emerald-600 font-semibold">New: </span>
          {after}
        </p>
      </div>
      {long && (
        <button onClick={() => setOpen((v) => !v)} className="mt-1 text-[10px] font-medium text-brand-500 hover:underline">
          {open ? "Show less" : "Show the full wording"}
        </button>
      )}
    </div>
  );
}

/**
 * THREE HONEST PLACES TO GET A PICTURE.
 *
 * The chat stopped inventing product photos on 8 October 2026, which
 * left captions with nothing to post. "No image, because we can't draw
 * your candle" is correct and useless — the owner has photos of her
 * candles on her phone and on her own site.
 *
 * Her own photo first, her own site second, an AI graphic last, because
 * that is the order of how truthful each one is: the first two ARE the
 * product, the third never can be, and it is also the only one that
 * costs money.
 */
function ImageChooser({
  onPick,
  onAsk,
  compact,
}: {
  onPick: (url: string, source: ImageSource) => void;
  onAsk: (text: string) => void;
  compact?: boolean;
}) {
  const [mode, setMode] = useState<"idle" | "library" | "busy">("idle");
  const [library, setLibrary] = useState<OwnImage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  async function upload(file: File) {
    setMode("busy");
    setError(null);
    try {
      const imageBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("read failed"));
        reader.readAsDataURL(file);
      });
      const res = await fetch("/api/social/post-image/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageBase64 }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.url) {
        setError(data?.error ?? "That didn't upload.");
        setMode("idle");
        return;
      }
      onPick(data.url, "uploaded");
    } catch {
      setError("Couldn't read that file.");
      setMode("idle");
    }
  }

  async function openLibrary() {
    setMode("busy");
    setError(null);
    try {
      const res = await fetch("/api/social/post-image/library");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error ?? "Couldn't load your photos.");
        setMode("idle");
        return;
      }
      setLibrary(data.images ?? []);
      setMode("library");
    } catch {
      setError("Couldn't load your photos.");
      setMode("idle");
    }
  }

  if (mode === "library") {
    return (
      <div className="space-y-1.5">
        {library && library.length > 0 ? (
          <div className="grid grid-cols-4 gap-1.5">
            {library.map((image) => (
              <button
                key={image.url}
                onClick={() => onPick(image.url, "site")}
                title={image.label}
                className="relative aspect-square rounded-md overflow-hidden border border-slate-200 hover:border-emerald-500 transition-colors"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={image.url} alt={image.label} className="w-full h-full object-cover" />
              </button>
            ))}
          </div>
        ) : (
          <p className="text-[11px] text-slate-500 leading-snug">
            You don&apos;t have any photos on file yet — add one to a product, or upload one here.
          </p>
        )}
        <button
          onClick={() => setMode("idle")}
          className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 text-slate-600 hover:bg-slate-100 transition-colors"
        >
          Back
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      {!compact && (
        <p className="text-[11px] text-slate-600 leading-snug">This post has no picture yet. Three ways to give it one:</p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) upload(file);
            e.target.value = "";
          }}
        />
        <button
          onClick={() => fileRef.current?.click()}
          disabled={mode === "busy"}
          className="px-2.5 py-1 text-[11px] font-semibold rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition-colors"
        >
          {mode === "busy" ? "Working..." : "Upload a photo"}
        </button>
        <button
          onClick={openLibrary}
          disabled={mode === "busy"}
          className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition-colors"
        >
          Use one of your photos
        </button>
        <button
          onClick={() => onAsk("Make a graphic for this post")}
          disabled={mode === "busy"}
          className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition-colors"
          // Asks in the chat rather than spending here: the price is
          // shown on its own card, which is the whole point of the quote.
          title="Costs about ₹3.39 and won't show your product"
        >
          Make an AI graphic
        </button>
      </div>
      {error && <p className="text-[11px] text-amber-600 leading-snug">{error}</p>}
    </div>
  );
}

/**
 * Nowhere to post, so no button that posts.
 *
 * THE LIVE INCIDENT (8 Oct 2026): a card titled "Instagram Post"
 * carried Approve & Publish, the button published to a Facebook Page,
 * and "no Instagram account is connected" arrived after the post was
 * public. A content card for a destination that is not connected now
 * offers the caption and says why, which is the honest version of the
 * same help.
 */
function CannotPublishStrip({ reason, text }: { reason: string; text: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="border-t border-slate-100 px-3 py-2 space-y-1.5">
      <p className="text-[11px] text-amber-600 leading-snug">{reason}</p>
      <button
        onClick={copy}
        className="px-2.5 py-1 text-[11px] font-semibold rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 transition-colors"
      >
        {copied ? "Copied" : "Copy caption"}
      </button>
    </div>
  );
}

/**
 * A visual artifact in the conversation — and its decision, if it has one.
 *
 * THE BUG THIS EXISTS TO FIX, reported 21 November 2026. The graphic
 * quote card is `kind: "visual"`, and this branch rendered only
 * `artifact.publish` and `artifact.cannotPublish`. G-3 step 1b
 * deliberately REPLACED the publish descriptor with an approval id for
 * that card — so `artifact.publish` became undefined, nothing rendered,
 * and the chat said "hit the button above to confirm" above no button.
 * The owner could not generate the image at all.
 *
 * THAT IS THE 10 OCTOBER BUG AGAIN, in a different branch of this same
 * file. tests/approveButtonRenders.test.ts opens with it: the email
 * card's branch "contained `{publishStrip}` ... and never
 * `{approvalStrip}`", for exactly the same reason — G-3 removed the
 * descriptor the branch was built around. That test covered the branch
 * that broke rather than the property, so this one broke next.
 *
 * EXTRACTED RATHER THAN PATCHED IN PLACE, because the reason it broke
 * twice is that neither branch could be rendered on its own: the first
 * lived inside ArtifactCard's four return paths, this one inside a page
 * component with its own hooks and fetches. A component that can be
 * rendered in a test is a component whose button can be asserted.
 *
 * The approval itself is ArtifactCard's — reused, not reimplemented.
 * It already holds the PATCH, the confirm sentence, and the re-check
 * that stops a reloaded card offering a decision twice. Two copies of
 * logic that spends money is not a trade worth making.
 */
export function VisualArtifactStrip({
  artifact,
  onOpen,
  onEdit,
  onProduced,
}: {
  artifact: Artifact;
  onOpen?: () => void;
  onEdit?: (text: string) => void;
  onProduced?: (produced: { imageUrl: string }) => void;
}) {
  return (
    <div className="space-y-1">
      <button
        onClick={onOpen}
        className="text-[10px] px-2 py-0.5 rounded-full bg-brand-500/10 text-brand-600 border border-brand-400/30 flex items-center gap-1"
      >
        <ExternalLink className="w-2.5 h-2.5" /> View {artifact.label}
      </button>
      {/* A website draft is a visual artifact, and publishing it is
          the point of generating it — so the actions live here, not
          only on the department page. */}
      {artifact.cannotPublish && (
        <CannotPublishStrip reason={artifact.cannotPublish.reason} text={artifact.cannotPublish.text} />
      )}
      {artifact.publish && (
        <div className="rounded-lg border border-slate-200 bg-white">
          <PublishStrip artifact={artifact} onEdit={onEdit} />
        </div>
      )}
      {/* THE DECISION, when there is one. Without this a visual card
          carrying an approval renders a "View" link and nothing else,
          which is what happened to the graphic quote. */}
      {artifact.approval && !artifact.publish && (
        <ArtifactCard artifact={artifact} onEdit={onEdit} onProduced={onProduced} />
      )}
    </div>
  );
}

function PublishStrip({ artifact, onEdit }: { artifact: Artifact; onEdit?: (text: string) => void }) {
  const publish = artifact.publish!;
  const [state, setState] = useState<"idle" | "confirming" | "working" | "done" | "rejected" | "error">("idle");
  const [note, setNote] = useState<string | null>(null);
  // What the platform served back, and the id needed to take it down.
  const [landed, setLanded] = useState<{ verified: string; text?: string } | null>(null);
  const [postId, setPostId] = useState<string | null>(null);
  // The message, and whether it is good news: "I couldn't check" must not
  // look like "removed".
  const [removal, setRemoval] = useState<{ text: string; ok: boolean } | null>(null);
  /** The image this card's button paid for, once it exists. */
  const [made, setMade] = useState<string | null>(null);
  /** The picture the owner attached here, and where it came from. */
  const [chosen, setChosen] = useState<{ url: string; source: ImageSource } | null>(null);
  const [swapping, setSwapping] = useState(false);

  const imageUrl = chosen?.url ?? (typeof publish.payload.image_url === "string" ? publish.payload.image_url : null);
  const imageSource: ImageSource | null =
    chosen?.source ?? ((publish.payload.image_source as ImageSource | null | undefined) ?? null);
  const isSocial = publish.target === "social_post";
  // Instagram has no text-only post. Offering a publish button that the
  // endpoint would refuse is the same shape of mistake as the incident,
  // so the chooser comes first and the button waits.
  const needsImage = isSocial && publish.payload.destination === "instagram" && !imageUrl;
  // Rebuilt here because attaching a picture changes what goes public,
  // and the sentence the owner reads has to say so.
  const confirmText = isSocial
    ? publicPostConfirm(
        {
          platform: (publish.payload.destination as "facebook" | "instagram") ?? "facebook",
          name: (publish.payload.destination_name as string | null) ?? null,
          connected: true,
          why: null,
        },
        { hasImage: Boolean(imageUrl) }
      )
    : publish.confirm;

  async function remove() {
    if (!postId) return;
    setRemoval({ text: "Removing...", ok: true });
    try {
      const res = await fetch("/api/social/unpublish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ post_id: postId }),
      });
      const data = await res.json().catch(() => ({}));
      setRemoval({
        text: res.ok ? data?.message ?? "Removed." : data?.error ?? "Couldn't remove it \u2014 delete it from the Page directly.",
        // Only a confirmed removal reads as done. An unchecked one keeps
        // the Remove button, so the owner can try again.
        ok: Boolean(res.ok && data?.removed),
      });
      if (res.ok && data?.removed) setPostId(null);
    } catch {
      setRemoval({ text: "Couldn't reach the server \u2014 the post is still up.", ok: false });
    }
  }

  async function run(action: "publish" | "reject") {
    const spec = action === "publish" ? publish : publish.discard;
    // Nothing saved to throw away — rejecting just leaves it unpublished.
    if (!spec) {
      setState("rejected");
      setNote(publish.target === "email" ? "\u274c Not sent." : "\u274c Rejected \u2014 nothing was published.");
      return;
    }
    setState("working");
    setNote(null);
    try {
      const res = await fetch(spec.endpoint, {
        method: spec.method,
        headers: { "Content-Type": "application/json" },
        // THE IMAGE THE OWNER IS LOOKING AT, not the one the card was
        // built with. The preview above and this payload are the same
        // two values, which is the rule the hashtags broke.
        body: JSON.stringify(
          action === "publish" && isSocial
            ? { ...spec.payload, image_url: imageUrl, image_source: imageSource }
            : spec.payload
        ),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setState("error");
        setNote(data?.error ?? (publish.target === "email" ? "That did not go through \u2014 the email was not sent." : "That did not go through \u2014 nothing was published."));
        return;
      }
      setState(action === "publish" ? "done" : "rejected");
      // Instagram is best-effort inside the same call: say so rather than
      // letting "Posted" imply both channels got it.
      const igError = action === "publish" ? (data?.instagram?.error as string | undefined) : undefined;
      setNote(igError ? `${spec.done.replace(" and Instagram", "")} \u2014 Instagram skipped: ${igError}` : spec.done);
      // An image that was just paid for has to be SHOWN, here, not
      // described and left in another tab.
      if (action === "publish" && publish.target === "image" && typeof data?.url === "string") {
        setMade(data.url);
      }
      if (action === "publish" && publish.target === "social_post") {
        // The read-back, and the id that can undo this. On 8 Oct 2026 the
        // post went out missing its hashtags and the card still said
        // "Posted" \u2014 because nothing compared the two, and nothing
        // offered to take it back down.
        if (typeof data?.post_id === "string") setPostId(data.post_id);
        if (typeof data?.verified === "string") setLanded({ verified: data.verified, text: data?.landed_text });
      }
    } catch {
      setState("error");
      setNote(publish.target === "email" ? "Couldn't reach the server \u2014 the email was not sent." : "Couldn't reach the server \u2014 nothing was published.");
    }
  }

  if (state === "done" || state === "rejected") {
    return (
      <div className="border-t border-slate-100 px-3 py-2 space-y-1.5">
        <p className={`text-[11px] font-medium leading-snug ${state === "done" ? "text-emerald-600" : "text-slate-500"}`}>{note}</p>
        {made && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={made} alt="" className="w-full max-h-64 object-contain rounded-md border border-slate-200" />
        )}
        {landed?.verified === "differs" && (
          <div className="space-y-1">
            <p className="text-[11px] text-amber-600 leading-snug">
              What the Page is showing isn&apos;t what you approved. These are the words that went out:
            </p>
            <pre className="text-[11px] text-slate-700 whitespace-pre-wrap font-sans bg-slate-100 rounded-md px-2 py-1.5">{landed.text || "(no text at all)"}</pre>
          </div>
        )}
        {landed?.verified === "unreadable" && (
          <p className="text-[11px] text-amber-600 leading-snug">
            I couldn&apos;t read the post back, so I can&apos;t confirm the words landed as approved \u2014 check the Page.
          </p>
        )}
        {state === "done" && postId && (
          <button
            onClick={remove}
            className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 transition-colors"
          >
            Remove the post
          </button>
        )}
        {removal && (
          <p className={`text-[11px] leading-snug ${removal.ok ? "text-slate-500" : "text-amber-600"}`}>{removal.text}</p>
        )}
      </div>
    );
  }

  return (
    <div className="border-t border-slate-100 px-3 py-2">
      {state === "confirming" ? (
        <div className="space-y-1.5">
          {publish.target === "social_post" && (
            // THE POST, as the Page will carry it: the image and the
            // caption together, in one place, before it is public. The
            // card used to show the caption in one block and the
            // generated image as a separate artifact further up, so the
            // two were never seen as the single thing being published.
            <div className="rounded-md border border-slate-200 overflow-hidden">
              {imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={imageUrl} alt="" className="w-full max-h-48 object-cover" />
              )}
              {imageUrl && imageSourceLabel(imageSource) && (
                <p className={`text-[10px] px-2 pt-1 ${imageSource === "ai" ? "text-amber-600" : "text-slate-500"}`}>
                  {imageSourceLabel(imageSource)}
                </p>
              )}
              <pre className="text-[11px] text-slate-700 whitespace-pre-wrap font-sans px-2 py-1.5">{String(publish.payload.caption ?? "")}</pre>
            </div>
          )}
          <p className="text-[11px] text-slate-700 leading-snug">{confirmText}</p>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => run("publish")}
              className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-700 transition-colors"
            >
              {publish.target === "website"
                ? "Yes, publish the site"
                : publish.target === "email"
                  ? "Yes, send it now"
                  : publish.target === "image"
                    ? "Yes, generate it"
                    : "Yes, post it now"}
            </button>
            <button
              onClick={() => setState("idle")}
              className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 text-slate-600 hover:bg-slate-100 transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Her own photo, her own site, or a graphic DASH before the
              button, because an Instagram post with no picture cannot be
              published at all and a Facebook one reads better with one. */}
          {isSocial && (!imageUrl || swapping) && (
            <div className="mb-1.5">
              <ImageChooser
                compact={swapping}
                onPick={(url, source) => {
                  setChosen({ url, source });
                  setSwapping(false);
                }}
                onAsk={(text) => onEdit?.(text)}
              />
              {swapping && (
                <button
                  onClick={() => setSwapping(false)}
                  className="mt-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 text-slate-600 hover:bg-slate-100 transition-colors"
                >
                  Keep the one I had
                </button>
              )}
            </div>
          )}
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setState("confirming")}
              disabled={state === "working" || needsImage}
              title={needsImage ? "Instagram posts need a picture" : undefined}
              className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors"
            >
              {state === "working"
                ? publish.target === "email"
                  ? "Sending..."
                  : publish.target === "image"
                    ? "Generating..."
                    : "Publishing..."
                : publish.label}
            </button>
            {isSocial && imageUrl && !swapping && (
              <button
                onClick={() => setSwapping(true)}
                disabled={state === "working"}
                className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition-colors"
              >
                Change image
              </button>
            )}
            {!artifact.draft?.patchUrl &&
              (artifact.departmentHref ? (
                <a
                  href={artifact.departmentHref}
                  className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 transition-colors"
                >
                  Edit
                </a>
              ) : (
                <button
                  onClick={() => onEdit?.("Change it to ")}
                  disabled={state === "working"}
                  className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition-colors"
                >
                  Edit
                </button>
              ))}
            <button
              onClick={() => run("reject")}
              disabled={state === "working"}
              className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 text-slate-600 hover:bg-red-50 hover:text-red-600 hover:border-red-200 disabled:opacity-50 transition-colors"
            >
              Reject
            </button>
          </div>
          {state === "error" && note && <p className="mt-1.5 text-[11px] text-red-600 leading-snug">{note}</p>}
        </>
      )}
    </div>
  );
}

/**
 * Exported for tests, which RENDER it (2026-10-10).
 *
 * The email card reached live with no Approve button: this function
 * has four return paths and the emailPreview one rendered the old
 * descriptor-driven publishStrip and never the approvalStrip, so
 * deleting that descriptor left the card with no button at all. No
 * source-grep could have caught it - approvalStrip IS in the file.
 * The only question that finds it is "given THIS artifact, which
 * return path runs, and what is in it", and that needs a render.
 *
 * Exactly the cardLayout incident of 3 October, which cost five
 * rounds of diagnosis for the same reason.
 */
export function ArtifactCard({
  artifact,
  onEdit,
  onProduced,
  reviewOnly = false,
  reviewProof,
}: {
  artifact: Artifact;
  onEdit?: (text: string) => void;
  reviewOnly?: boolean;
  reviewProof?: string;
  /**
   * What the approval made, handed up so the side panel can stop
   * saying "not made yet" about a thing that now exists.
   */
  onProduced?: (produced: { imageUrl: string }) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [editingDraft, setEditingDraft] = useState(false);

  // Inline approval state. Local to the card because the decision is
  // about THIS message — hoisting it would mean the parent tracking a
  // list of pending approvals it otherwise has no reason to know about.
  const [decision, setDecision] = useState<"idle" | "working" | "approved" | "rejected" | "error" | "reconcile">("idle");
  const [statusCheck, setStatusCheck] = useState(0);
  const [decisionNote, setDecisionNote] = useState<string | null>(null);
  /**
   * THE PICTURE THE APPROVAL MADE.
   *
   * Approving a graphic used to end at "Applied to your store" and a
   * link to the Design Studio — the owner agreed to an image and then
   * had to leave the conversation to see it. Website copy and social
   * posts come back here after approval; this is the one case where
   * the result IS a picture, and it was the one that did not.
   */
  const [producedImage, setProducedImage] = useState<string | null>(null);
  /**
   * How the decided message should read.
   *   ok     — done, and confirmed.
   *   warn   — written, but the live page did not read back as expected.
   *   muted  — nothing new happened; this card was already spent.
   */
  const [tone, setTone] = useState<"ok" | "warn" | "muted">("ok");

  // A card rendered from history has no memory of being approved — the
  // verdict lived in this component's state, so a new turn or a reload
  // brought the buttons back on a change that had already gone through.
  // Pressing Approve again was harmless and answered in red, which is
  // how a successful change came to look like a failure.
  useEffect(() => {
    const approvalId = artifact.approval?.id;
    if (!approvalId || decision !== "idle") return;
    let cancelled = false;
    fetch(`/api/approvals/${approvalId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        if (data.execution === "in_progress" || data.execution === "needs_reconciliation") {
          setDecision("reconcile");
          setDecisionNote(data.execution === "in_progress" ? "Execution started. Check its status shortly."
            : "The provider outcome is unknown. Check the provider before asking Hawlai to try again.");
          return;
        }
        if (data.status !== "approved" && data.status !== "rejected") return;
        setDecision(data.status);
        setTone(data.publish?.verified === false || data.outcome?.verified === false ? "warn" : "ok");
        setDecisionNote(
          data.status === "rejected"
            ? "Rejected — nothing was changed."
            // The stored read-back, so an old card still says what the
            // live page actually served rather than a vaguer claim.
            : reviewOnly ? "Training review recorded. Submission status: none." : (data.publish?.message ?? data.outcome?.note ?? "Approved.")
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artifact.approval?.id, statusCheck]);

  async function decide(status: "approved" | "rejected") {
    if (!artifact.approval) return;
    setDecision("working");
    setDecisionNote(null);
    try {
      const res = await fetch(`/api/approvals/${artifact.approval.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, ...(status === "approved" && reviewProof ? { review_proof: reviewProof } : {}) }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDecision(data?.execution ? "reconcile" : "error");
        setDecisionNote(data?.error ?? "Couldn't record that.");
        return;
      }
      // Approving runs the change inline, and it can succeed as a
      // DECISION while failing as an ACTION — a stale price, a
      // rejected write. The route says which; reporting only
      // "approved" would claim something the store never received.
      if (status === "approved" && data?.publish && data.publish.status !== "executed") {
        // "Already went through" is not a failure. It is what the
        // executor says when this card was spent earlier — a second
        // click on a card rebuilt from history — and answering in red
        // tells the owner a change that worked did not.
        const spent = data.publish.status === "skipped" && /already went through/i.test(String(data.publish.message ?? ""));
        setTone("muted");
        setDecision(spent ? "approved" : "error");
        setDecisionNote(data.publish.message ?? "Approved, but the change couldn't be applied.");
        return;
      }
      setDecision(status);
      // Some actions verify themselves after writing — a meta change
      // fetches the live page and reads the title back. When the route
      // returns that verdict it IS the answer, and "Applied" would be a
      // weaker claim than the one Hawlai can actually stand behind (or,
      // if the read-back disagreed, a claim it cannot).
      //
      // An unverified write is still a write, so this is not an error —
      // but it must not read as a plain green success either, or the
      // owner walks away believing something nobody confirmed.
      const receipt = typeof data?.produced?.note === "string" ? data.produced.note : undefined;
      setTone(status === "approved" && (data?.publish?.verified === false || (receipt && data.produced.verified !== true)) ? "warn" : "ok");
      setDecisionNote(
        status === "approved"
          ? reviewOnly ? "Training review recorded. Submission status: none." : (data?.publish?.message ?? receipt ?? "Approved.")
          : "Rejected — nothing was changed."
      );
      // SHOWN HERE, IN THE CONVERSATION. The route now returns what it
      // made; without this the URL would arrive and be dropped a
      // second time.
      if (status === "approved" && typeof data?.produced?.imageUrl === "string") {
        setProducedImage(data.produced.imageUrl);
        onProduced?.({ imageUrl: data.produced.imageUrl });
      }
    } catch {
      setDecision("error");
      setDecisionNote("Couldn't reach the server.");
    }
  }


/**
 * The creative on an approval card — and a VISIBLE failure when it
 * cannot be shown.
 *
 * A broken <img> renders as nothing or a sliver of alt text, which is
 * indistinguishable from "no image was attached". That ambiguity cost
 * three rounds of diagnosis: the card said a real product photo was
 * used, the picture was absent, and nothing on screen said which of the
 * two had gone wrong.
 *
 * So a load failure now says so, in the card, with the URL — because
 * the person about to approve an ad is the one who needs to know the
 * preview is not real, and they should not have to read a server log to
 * find that out.
 */
function CardImage({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div className="mt-2 w-full max-w-[260px] rounded-lg border border-amber-300 bg-amber-50 p-2.5">
        <p className="text-[11px] font-semibold text-amber-900">Preview image didn&apos;t load</p>
        <p className="text-[10.5px] text-amber-800 mt-0.5">
          Don&apos;t approve this until you can see the creative — the ad would run with an image nobody checked.
        </p>
        <a href={src} target="_blank" rel="noreferrer" className="text-[10px] text-amber-700 underline break-all mt-1 inline-block">
          {src}
        </a>
      </div>
    );
  }

  return (
    // ABOVE the fields on purpose: on an approval card the picture IS
    // the thing being approved, and a preview that only describes an
    // image in words is not a preview.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      className="mt-2 w-full max-w-[260px] rounded-lg border border-slate-200 bg-slate-50"
    />
  );
}


  /**
   * What was made, under the decision that made it.
   *
   * Deliberately the full image rather than a thumbnail with a link:
   * the owner has just paid for it, and "go to the department page to
   * see what you bought" is the behaviour this fixes.
   */
  const producedStrip = producedImage ? (
    <div className="mt-2 space-y-1">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={producedImage}
        alt={artifact.label ? `${artifact.label} — the image that was made` : "The image that was made"}
        className="w-full rounded-lg border border-slate-200"
      />
      <a
        href={producedImage}
        target="_blank"
        rel="noopener noreferrer"
        className="text-[10px] text-slate-500 underline"
      >
        Open the full size
      </a>
    </div>
  ) : null;

  const approvalStrip = artifact.approval ? (
    <div className="border-t border-slate-100 px-3 py-2">
      {/* WHAT IS ABOUT TO HAPPEN, before the button that does it. The
          image card used to carry its own confirm text through a
          PublishAction; now the server writes it into the approval row
          and sends it here, so the words on screen are the words on
          record. */}
      {artifact.confirm && decision !== "approved" && decision !== "rejected" ? (
        <p className="mb-2 text-[11px] leading-snug text-slate-600">{artifact.confirm}</p>
      ) : null}
      {decision === "reconcile" ? (
        <p className="text-[11px] text-amber-800" role="status">
          {decisionNote} <button type="button" className="underline" onClick={() => {
            setDecision("idle");
            setStatusCheck((last) => last + 1);
          }}>Check status</button>
        </p>
      ) : decision === "approved" || decision === "rejected" ? (
        <p className={`text-[11px] font-medium ${decision !== "approved" || tone === "muted" ? "text-slate-500" : tone === "warn" ? "text-amber-600" : "text-emerald-600"}`}>
          {decisionNote}
        </p>
      ) : (
        <>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => decide("approved")}
              disabled={decision === "working"}
              className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors"
            >
              {decision === "working" ? "Applying..." : "Approve"}
            </button>
            <button
              onClick={() => {
                // Edit is not a modal. In a chat the natural way to
                // change an amount is to say a different one, so this
                // prefills the composer rather than inventing a second
                // editing surface with its own validation.
                onEdit?.("Change it to ");
              }}
              disabled={decision === "working"}
              className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition-colors"
            >
              Edit
            </button>
            <button
              onClick={() => decide("rejected")}
              disabled={decision === "working"}
              className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 text-slate-600 hover:bg-red-50 hover:text-red-600 hover:border-red-200 disabled:opacity-50 transition-colors"
            >
              Reject
            </button>
          </div>
          {decision === "error" && decisionNote && (
            <p className="mt-1.5 text-[11px] text-red-600 leading-snug">{decisionNote}</p>
          )}
        </>
      )}
      {/* INSIDE the approval strip, not beside it at each render site.
          ArtifactCard has several return paths — that is exactly how
          the email card lost its button on 10 October, and how three
          Shopify tools shipped with no card at all. A result nested in
          the strip cannot be forgotten by a path that renders the
          strip. */}
      {producedStrip}
    </div>
  ) : null;
  const publishStrip = artifact.publish ? (
    <PublishStrip artifact={artifact} onEdit={onEdit} />
  ) : artifact.cannotPublish ? (
    <CannotPublishStrip reason={artifact.cannotPublish.reason} text={artifact.cannotPublish.text} />
  ) : null;
  const [draftEdit, setDraftEdit] = useState<any>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Live overrides after a successful inline save — the artifact prop
  // itself never changes (it's the historical message's data). liveRaw
  // is the full structured object (source of truth for the next edit
  // pass); liveDraft is just its flattened heading/body for display.
  const [liveRaw, setLiveRaw] = useState<any>(null);
  const [liveDraft, setLiveDraft] = useState<{ heading: string; body: string } | null>(null);

  const iconMap = { document: FileText, record: CheckCircle2, metric: BarChart3, link: Link2 } as const;
  const Icon = iconMap[artifact.kind as keyof typeof iconMap] ?? FileText;
  const colorMap = {
    document: "text-blue-500 bg-blue-500/10 border-blue-400/20",
    record: "text-emerald-600 bg-emerald-500/10 border-emerald-400/20",
    metric: "text-amber-600 bg-amber-500/10 border-amber-400/20",
    link: "text-brand-600 bg-brand-500/10 border-brand-400/20",
  } as const;

  const displayHeading = liveDraft?.heading ?? artifact.draft?.heading;
  const displayBody = liveDraft?.body ?? artifact.draft?.body;
  const canEditInline = !!(artifact.draft?.id && artifact.draft?.patchUrl && artifact.draft?.raw);

  function copyDraft() {
    if (!displayBody) return;
    navigator.clipboard.writeText(displayBody);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  function startEditingDraft() {
    if (!artifact.draft?.raw) return;
    setDraftEdit(JSON.parse(JSON.stringify(liveRaw ?? artifact.draft.raw)));
    setSaveError(null);
    setEditingDraft(true);
  }

  async function saveDraftEdits() {
    if (!artifact.draft?.id || !artifact.draft?.patchUrl) return;
    setSavingDraft(true);
    setSaveError(null);
    try {
      const res = await fetch(artifact.draft.patchUrl, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: artifact.draft.id, output: draftEdit }),
      });
      if (!res.ok) throw new Error("Save failed — try again");
      const { heading, body } = flattenDraftBody(draftEdit);
      setLiveRaw(draftEdit);
      setLiveDraft({ heading: heading ?? artifact.draft.heading, body });
      setEditingDraft(false);
    } catch (err: any) {
      setSaveError(err.message);
    } finally {
      setSavingDraft(false);
    }
  }

  // extractDraft falls back to the artifact's own label as the heading
  // when the result has no title-ish field of its own — showing that
  // same text twice (once as the card title, once as a "heading" inside
  // the body) would just be noise, so only show it as a distinct line
  // when it actually differs.
  const draftHeadingDiffers = displayHeading && displayHeading.trim().toLowerCase() !== artifact.label.trim().toLowerCase();

  // Master audit Part C1.1 — shown on every card kind that has a flag,
  // not just document/generic cards, since a compliance risk can turn
  // up on any generated text (a record confirmation, an AEO
  // recommendation, anything). Deliberately visible, unlike
  // brandVoiceFlags (data-layer only) — pre-publish visibility of real
  // legal-exposure risk is the whole point of this check.
  // Nothing of this business's own story made it into the piece
  // (lib/content/storyEcho.ts). Not a legal risk, so it sits under the
  // card in amber rather than red — but it is never left unsaid: a
  // generic caption handed over quietly is the bug this exists for.
  const storyWarning = artifact.storyNote ? (
    <div className="px-3 py-2 bg-amber-500/10 border-t border-amber-400/20">
      <p className="text-[10.5px] text-amber-700 leading-snug">{artifact.storyNote}</p>
    </div>
  ) : null;

  /*
    WHAT THE CLAIMS LAYER DID — added 22 November 2026.

    ITS OWN STRIP, not a `fields` row: a field renders on one line with
    `truncate`, and this note is three sentences naming the claim and
    what to write down to keep it. The reason is the one CopyChange
    records for 3 October — an owner approving a page edit saw the
    wording cut off mid-sentence, and an ellipsis is a different promise
    from a clamp they can open.

    RENDERED WHEREVER storyWarning IS, which is every branch. A card
    that shows the piece but not what was taken out of it is the failure
    this exists for.
  */
  const claimsWarning = artifact.claimsNote ? (
    <div className="px-3 py-2 bg-amber-500/10 border-t border-amber-400/20">
      <p className="text-[10px] font-semibold text-amber-600 flex items-center gap-1">
        <AlertTriangle className="w-3 h-3" /> What Hawlai changed, and why
      </p>
      <p className="text-[10.5px] text-amber-700 leading-snug mt-0.5">{artifact.claimsNote}</p>
    </div>
  ) : null;

  const complianceWarning = artifact.complianceFlags && artifact.complianceFlags.length > 0 ? (
    <div className="px-3 py-2 bg-red-500/10 border-t border-red-400/20 space-y-1">
      <p className="text-[10px] font-semibold text-red-500 flex items-center gap-1">
        <AlertTriangle className="w-3 h-3" /> Review before publishing
      </p>
      {artifact.complianceFlags.map((f, i) => (
        <p key={i} className="text-[10.5px] text-red-600/90 leading-snug">{f.detail}</p>
      ))}
    </div>
  ) : null;

  // Action confirmations that already have a natural-language sentence
  // (create_discount_code, assign_task, trigger_call, etc.) read better
  // as a single checkmark + sentence than the generic icon-box + small
  // label + separate fields list used for every other artifact kind.
  // THE EARLY RETURN THAT ATE THE PICTURE.
  //
  // This branch renders a checkmark and a sentence — no fields, no
  // image — and every record card with a summary took it. The Meta
  // approval card is exactly that shape, so the imageUrl block further
  // down NEVER RAN for it, through five rounds of diagnosis. The
  // approvalStrip is rendered here too, which is why the buttons
  // appeared and made the card look complete.
  //
  // The branch is right for what it was written for: "Added to your
  // Products tab" reads better as one sentence than an icon box with a
  // label and a fields list. It is wrong for anything carrying a
  // DECISION — a picture to inspect, values to check, an approval to
  // give. Those go to the full renderer.
  //
  // Same shape as the rest of this run: correct where written, carried
  // unexamined onto a card that needs more.
  // An email about to go to a customer: shown exactly as it will arrive,
  // before the Send button. The HTML renders in a sandboxed frame — no
  // scripts, and its links can't navigate this page.
  if (artifact.emailPreview) {
    const preview = artifact.emailPreview;
    return (
      <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="px-3 py-2 border-b border-slate-100">
          <p className="text-[11px] font-semibold text-slate-800">{artifact.label}</p>
          <p className="text-[11px] text-slate-500 truncate">To: {preview.to}</p>
          <p className="text-[11px] text-slate-500 truncate">Subject: {preview.subject}</p>
        </div>
        {preview.html ? (
          <iframe title={`Preview of the email to ${preview.to}`} sandbox="" srcDoc={preview.html} className="w-full h-[480px] border-0 bg-slate-100" />
        ) : (
          <pre className="px-3 py-2 text-[11.5px] text-slate-700 whitespace-pre-wrap font-sans leading-relaxed max-h-[360px] overflow-y-auto">{preview.text}</pre>
        )}
        {storyWarning}
        {claimsWarning}
        {complianceWarning}
        {/*
          THE LIVE BUG, 10 October 2026.

          This branch had `publishStrip` and NOT `approvalStrip`. The
          button came from the PublishAction descriptor, so when G-3
          step 3 replaced that descriptor with an approval record the
          card arrived with a correct row, a correct confirm sentence,
          chat text saying "press Approve on the card above" — and NO
          BUTTON. The owner could not send the email at all.

          No source grep could have found it: approvalStrip is in this
          file, three return paths down. The only question that finds it
          is "given THIS artifact, which return path runs, and what is
          inside it" — which is why tests/approveButtonRenders.test.ts
          renders the component instead of reading it.

          Both strips, in the same order as the full renderer below, so
          the two paths cannot disagree about which button wins.

          (`storyWarning` was also rendered twice here. One copy.)
        */}
        {approvalStrip}
        {publishStrip}
      </div>
    );
  }

  if (isSimpleConfirmation(artifact)) {
    return (
      <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-slate-50 overflow-hidden">
        <div className="flex items-start gap-2 px-3 py-3">
          <div className="w-[18px] h-[18px] rounded-full bg-emerald-500/15 flex items-center justify-center shrink-0 mt-0.5">
            <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600" />
          </div>
          <p className="text-[11.5px] text-slate-700 leading-relaxed">{artifact.summary}</p>
        </div>
        {storyWarning}
        {claimsWarning}
        {complianceWarning}
        {/*
          NO approvalStrip HERE, AND IT IS NOT AN OVERSIGHT.

          isSimpleConfirmation returns false for any card carrying an
          approval (cardLayout.ts: `if (artifact.approval) return
          false`), so this branch can never be reached by one. The strip
          used to sit here and was DEAD CODE - a mutation deleting it
          broke nothing, correctly.
          
          Removed rather than left, because code that looks like a guard
          and cannot run is what made both card incidents slow to
          diagnose: every source read confirmed the button was "there".
          Twice. The condition is pinned by a test in
          tests/approveButtonRenders.test.ts.

          (`storyWarning` was rendered twice here too. One copy.)
        */}
        {publishStrip}
        {artifact.departmentHref && (
          <a
            href={artifact.departmentHref}
            className="flex items-center gap-1 px-3 py-1.5 text-[11px] font-medium text-brand-600 bg-brand-500/5 border-t border-slate-100 hover:bg-brand-500/10 transition-colors"
          >
            {artifact.approval ? "See it in Approvals" : "Open in department"} <ExternalLink className="w-2.5 h-2.5" />
          </a>
        )}
      </div>
    );
  }

  // AEO check — a hero citability score plus a per-prompt competitive
  // read and grounded recommendations, none of which fit the generic
  // fields/groups/metric card below without losing one of the three.
  // The disclosure is always rendered here, never conditionally — see
  // aeoAgent.ts's DISCLOSURE constant and the architecture proposal's
  // verified-vs-simulated distinction (this is a policy requirement,
  // not a nice-to-have).
  if (artifact.kind === "aeo_report" && artifact.aeoReport) {
    const r = artifact.aeoReport;
    return (
      <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-slate-50 overflow-hidden">
        <div className="px-3 py-3 space-y-2.5">
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">{r.visibilityScore}</span>
            <span className="text-[11px] text-slate-400">/100 · {r.scoreLabel}</span>
          </div>
          {r.scoreBreakdown.length > 0 && (
            <div className="space-y-1">
              {r.scoreBreakdown.map((b, i) => (
                <div key={i} className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-500">{b.label}</span>
                  <span className="text-slate-700 font-medium">{b.value}</span>
                </div>
              ))}
            </div>
          )}
          {r.competitivePositioning.length > 0 && (
            <div className="pt-2 border-t border-slate-200 space-y-1.5">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Competitive positioning</p>
              {r.competitivePositioning.map((p, i) => (
                <div key={i} className="text-[11px]">
                  <p className="text-slate-600 italic">&ldquo;{p.promptTested}&rdquo;</p>
                  <p className={cn("mt-0.5", p.mentioned ? "text-emerald-600" : "text-orange-500")}>
                    {p.mentioned ? "Mentioned" : "Not mentioned"}
                    {p.competitorsMentioned.length > 0 && ` — ${p.competitorsMentioned.join(", ")} ${p.mentioned ? "also came up" : "did instead"}`}
                  </p>
                </div>
              ))}
            </div>
          )}
          {r.recommendations.length > 0 && (
            <div className="pt-2 border-t border-slate-200 space-y-1.5">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Recommendations</p>
              {r.recommendations.map((rec, i) => (
                <div key={i} className="text-[11px]">
                  <p className="font-medium text-slate-700">{rec.title}</p>
                  <p className="text-slate-500 mt-0.5">{rec.detail}</p>
                </div>
              ))}
            </div>
          )}
          {r.disclosure && (
            <p className="pt-2 border-t border-slate-200 text-[10px] text-slate-400 italic leading-snug">{r.disclosure}</p>
          )}
        </div>
        {storyWarning}
        {claimsWarning}
      {complianceWarning}
        {artifact.departmentHref && (
          <a
            href={artifact.departmentHref}
            className="flex items-center gap-1 px-3 py-1.5 text-[11px] font-medium text-brand-600 bg-brand-500/5 border-t border-slate-100 hover:bg-brand-500/10 transition-colors"
          >
            Open in department <ExternalLink className="w-2.5 h-2.5" />
          </a>
        )}
      </div>
    );
  }

  return (
    <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-slate-50 overflow-hidden">
      <div className="flex items-start gap-2.5 px-3 py-2.5">
        <div className={cn("w-6 h-6 rounded-md flex items-center justify-center shrink-0 border", colorMap[artifact.kind as keyof typeof colorMap])}>
          <Icon className="w-3.5 h-3.5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-slate-800 capitalize truncate">{artifact.label}</p>
          {artifact.summary && !artifact.columns && <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">{artifact.summary}</p>}
          {artifact.imageUrl && <CardImage src={artifact.imageUrl} alt={artifact.label} />}
          {artifact.fields && artifact.fields.length > 0 && (
            <dl className="mt-1.5 space-y-0.5">
              {artifact.fields.map((f, i) => (
                <div key={i} className="flex flex-wrap items-baseline gap-x-1.5 text-[11px]">
                  <dt className="max-w-full break-words text-slate-500">
                    {f.href?.startsWith("https://") ? <a className="underline" href={f.href} target="_blank" rel="noopener noreferrer">{f.label}</a> : f.label}
                  </dt>
                  <dd className="min-w-0 max-w-full whitespace-pre-wrap break-words font-medium text-slate-700">{f.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {artifact.changes && artifact.changes.length > 0 && (
            <div className="mt-2 space-y-2">
              {artifact.changes.map((c, i) => (
                <CopyChange key={i} label={c.label} before={c.before} after={c.after} />
              ))}
            </div>
          )}
          {artifact.groups && artifact.groups.length > 0 && (
            <div className="mt-2 space-y-2.5 max-h-64 overflow-y-auto pr-0.5">
              {artifact.groups.map((g, gi) => (
                <div key={gi}>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1">{g.heading}</p>
                  <div className="space-y-1">
                    {g.items.map((item, ii) => (
                      <div key={ii} className="text-[11px] bg-slate-50 rounded-md px-2 py-1.5 flex items-center gap-2">
                        {item.imageUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={item.imageUrl} alt="" loading="lazy" className="w-10 h-10 rounded object-cover border border-slate-200 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <p className="font-medium text-slate-700">{item.label}</p>
                          {item.note && <p className="text-slate-500 mt-0.5">{item.note}</p>}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
          {artifact.draft && (
            <div className="mt-1.5">
              {editingDraft ? (
                <div className="mt-1">
                  <EditableOutput output={draftEdit} onChange={setDraftEdit} />
                  {saveError && <p className="text-[10.5px] text-red-500 mt-1.5">{saveError}</p>}
                  <div className="flex items-center gap-1.5 mt-2">
                    <button
                      onClick={saveDraftEdits}
                      disabled={savingDraft}
                      className="text-[10.5px] font-semibold px-2 py-1 rounded-md bg-brand-600 text-white hover:bg-brand-500 disabled:opacity-50 transition-colors flex items-center gap-1"
                    >
                      {savingDraft ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />} Save
                    </button>
                    <button
                      onClick={() => setEditingDraft(false)}
                      disabled={savingDraft}
                      className="text-[10.5px] font-semibold px-2 py-1 rounded-md bg-slate-100 text-slate-600 hover:bg-slate-200 transition-colors flex items-center gap-1"
                    >
                      <X className="w-3 h-3" /> Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <span className="inline-block text-[9.5px] font-bold tracking-wide px-1.5 py-0.5 rounded-full bg-brand-500/10 text-brand-600">
                    {(displayBody ?? "").split(/\s+/).filter(Boolean).length} word{(displayBody ?? "").split(/\s+/).filter(Boolean).length === 1 ? "" : "s"}
                  </span>
                  {draftHeadingDiffers && <p className="text-xs font-bold text-slate-800 mt-1.5">{displayHeading}</p>}
                  <p className="text-[11px] text-slate-600 leading-relaxed mt-1 whitespace-pre-wrap [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:6] overflow-hidden">
                    {displayBody}
                  </p>
                  <div className="flex items-center gap-1.5 mt-2">
                    <button
                      onClick={copyDraft}
                      className="text-[10.5px] font-semibold px-2 py-1 rounded-md bg-brand-500/10 text-brand-600 hover:bg-brand-500/20 transition-colors flex items-center gap-1"
                    >
                      {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />} {copied ? "Copied" : "Copy"}
                    </button>
                    {canEditInline ? (
                      <button
                        onClick={startEditingDraft}
                        className="text-[10.5px] font-semibold px-2 py-1 rounded-md bg-slate-100 text-slate-600 hover:bg-slate-200 transition-colors flex items-center gap-1"
                      >
                        <Pencil className="w-3 h-3" /> Edit
                      </button>
                    ) : (
                      artifact.departmentHref && (
                        <a
                          href={artifact.departmentHref}
                          className="text-[10.5px] font-semibold px-2 py-1 rounded-md bg-slate-100 text-slate-600 hover:bg-slate-200 transition-colors flex items-center gap-1"
                        >
                          <Pencil className="w-3 h-3" /> Edit
                        </a>
                      )
                    )}
                  </div>
                </>
              )}
            </div>
          )}
          {artifact.metric && (
            <div className="mt-1.5">
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold text-slate-900 tabular-nums tracking-tight">{artifact.metric.heroValue}</span>
                {artifact.metric.trend && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full capitalize",
                      artifact.metric.trend.direction === "up" && "bg-emerald-500/10 text-emerald-600",
                      artifact.metric.trend.direction === "down" && "bg-red-500/10 text-red-500",
                      artifact.metric.trend.direction === "flat" && "bg-slate-100 text-slate-500"
                    )}
                  >
                    {artifact.metric.trend.direction === "up" ? <TrendingUp className="w-2.5 h-2.5" /> : artifact.metric.trend.direction === "down" ? <TrendingDown className="w-2.5 h-2.5" /> : <Minus className="w-2.5 h-2.5" />}
                    {artifact.metric.trend.label}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">{artifact.metric.heroLabel}</p>
              {artifact.metric.sparkline && artifact.metric.sparkline.length > 1 && (
                <div className="flex items-end gap-[3px] h-8 mt-2.5">
                  {artifact.metric.sparkline.map((v, i) => {
                    const max = Math.max(...artifact.metric!.sparkline!, 1);
                    return <div key={i} className="flex-1 rounded-t-sm bg-brand-400/70" style={{ height: `${Math.max((v / max) * 100, v > 0 ? 8 : 2)}%` }} />;
                  })}
                </div>
              )}
              {artifact.metric.cells && artifact.metric.cells.length > 0 && (
                <div className="grid gap-1.5 mt-2.5" style={{ gridTemplateColumns: `repeat(${artifact.metric.cells.length}, minmax(0, 1fr))` }}>
                  {artifact.metric.cells.map((c, i) => (
                    <div key={i} className="bg-slate-50 rounded-md px-2 py-1.5 text-center">
                      <p className="text-xs font-bold text-slate-800 tabular-nums">{c.value}</p>
                      <p className="text-[9px] text-slate-400 mt-0.5">{c.label}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {artifact.variants && artifact.variants.length > 0 && (
            <div className="grid grid-cols-2 gap-1.5 mt-2">
              {artifact.variants.map((v, i) => (
                <div key={i} className="bg-slate-50 border border-slate-100 rounded-md p-2">
                  <p className="text-[9px] font-bold uppercase tracking-wide text-slate-400 mb-1">{v.label}</p>
                  {v.heading && <p className="text-[11px] font-bold text-slate-800 leading-snug mb-0.5">{v.heading}</p>}
                  {v.body && <p className="text-[10px] text-slate-500 leading-snug line-clamp-3">{v.body}</p>}
                  {v.cta && <span className="inline-block mt-1.5 text-[9.5px] font-semibold px-1.5 py-0.5 rounded bg-brand-500/10 text-brand-600">{v.cta}</span>}
                </div>
              ))}
            </div>
          )}
          {artifact.columns && artifact.columns.length > 0 && (
            <div className="mt-2">
              <div className="grid grid-cols-2 gap-2">
                {artifact.columns.map((col, ci) => (
                  <div key={ci}>
                    <p
                      className={cn(
                        "flex items-center gap-1 text-[9px] font-bold uppercase tracking-wide mb-1",
                        col.tone === "positive" && "text-emerald-600",
                        col.tone === "negative" && "text-orange-500",
                        col.tone === "neutral" && "text-slate-400"
                      )}
                    >
                      <span className={cn("w-1.5 h-1.5 rounded-full", col.tone === "positive" && "bg-emerald-500", col.tone === "negative" && "bg-orange-500", col.tone === "neutral" && "bg-slate-400")} />
                      {col.heading}
                    </p>
                    <div className="space-y-1">
                      {col.items.slice(0, 4).map((item, ii) => (
                        <p key={ii} className="text-[10.5px] text-slate-600 leading-snug pb-1 border-b border-dashed border-slate-100 last:border-b-0">{item}</p>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              {artifact.summary && <p className="text-[10.5px] text-slate-500 italic leading-snug mt-2 pt-2 border-t border-slate-100">{artifact.summary}</p>}
            </div>
          )}
          {artifact.brandKit && (
            <div className="mt-2">
              <div className="flex items-center gap-1.5">
                {artifact.brandKit.colors.slice(0, 6).map((c, i) => (
                  <div key={i} className="w-5 h-5 rounded-full border border-black/10 shrink-0" style={{ backgroundColor: c.hex }} title={`${c.name} · ${c.hex} · ${c.role}`} />
                ))}
              </div>
              <p className="text-sm font-bold text-slate-800 italic mt-2 leading-snug">&ldquo;{artifact.brandKit.tagline}&rdquo;</p>
              <p className="text-[10px] text-slate-400 mt-1">{artifact.brandKit.typography.headingFont} + {artifact.brandKit.typography.bodyFont}</p>
              {artifact.brandKit.mission && <p className="text-[10.5px] text-slate-500 leading-snug mt-1.5 line-clamp-2">{artifact.brandKit.mission}</p>}
            </div>
          )}
          {artifact.influencerPlan && (
            <div className="mt-2 space-y-2">
              {artifact.influencerPlan.searchTerms.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {artifact.influencerPlan.searchTerms.slice(0, 4).map((t, i) => (
                    <span key={i} className="text-[9.5px] font-medium px-1.5 py-0.5 rounded-full bg-brand-500/10 text-brand-600">{t}</span>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-slate-600 leading-relaxed bg-slate-50 rounded-md px-2 py-1.5 line-clamp-3">{artifact.influencerPlan.message}</p>
              {artifact.influencerPlan.collabIdeas.length > 0 && (
                <div className="space-y-0.5">
                  {artifact.influencerPlan.collabIdeas.slice(0, 2).map((idea, i) => (
                    <p key={i} className="text-[10.5px] text-slate-500 leading-snug flex items-start gap-1">
                      <span className="text-brand-400 mt-px">&bull;</span> {idea}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {storyWarning}
      {claimsWarning}
      {complianceWarning}
      {/*
        The Approve / Edit / Reject row.
        
        It used to live ONLY in the compact branch, because every card
        carrying an approval was diverted there before reaching this
        renderer — so this one never needed it and never had it.
        Splitting the routing so decision cards get the full layout
        moved those cards here and left the buttons behind: the picture
        and the fields appeared, and the thing that acts on them did
        not.
        
        Gated on artifact.approval, exactly as the compact branch gates
        it. Placed after the body and before the department link, so the
        action sits under what it acts on.
      */}
      {approvalStrip}
      {publishStrip}
      {(artifact.kind === "link" && artifact.url) || artifact.departmentHref ? (
        <a
          href={artifact.kind === "link" && artifact.url ? artifact.url : artifact.departmentHref}
          target={artifact.kind === "link" ? "_blank" : undefined}
          rel="noopener noreferrer"
          className="flex items-center gap-1 px-3 py-1.5 text-[11px] font-medium text-brand-600 bg-brand-500/5 border-t border-slate-100 hover:bg-brand-500/10 transition-colors"
        >
          {artifact.kind === "link" ? "Open link" : "Open in department"} <ExternalLink className="w-2.5 h-2.5" />
        </a>
      ) : null}
    </div>
  );
}

function WorkspacePanel({ artifact, onClose }: { artifact: Artifact; onClose: () => void }) {
  const [sceneHtml, setSceneHtml] = useState<string | null>(null);
  const [loadingScene, setLoadingScene] = useState(false);

  useEffect(() => {
    if (artifact.type !== "3d_scene") return;
    // The artifact only carries a link to 3D Studio (list of scenes),
    // not the specific scene's HTML — fetch the most recent scene so
    // the panel can show it live rather than just linking out.
    setLoadingScene(true);
    fetch("/api/3d-scenes")
      .then((r) => r.json())
      .then(async (d) => {
        const latest = (d.scenes ?? []).find((s: any) => s.status === "ready");
        if (!latest) return;
        const detail = await fetch(`/api/3d-scenes/${latest.id}`).then((r) => r.json());
        setSceneHtml(detail.scene?.html_code ?? null);
      })
      .finally(() => setLoadingScene(false));
  }, [artifact]);

  return (
    <>
      <div className="h-14 flex items-center justify-between px-4 border-b border-slate-200 shrink-0">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          {artifact.type === "image" && <Sparkles className="w-4 h-4 text-brand-500" />}
          {artifact.type === "website" && <Globe className="w-4 h-4 text-brand-500" />}
          {artifact.type === "3d_scene" && <Box className="w-4 h-4 text-brand-500" />}
          {artifact.type === "canvas_design" && <PenTool className="w-4 h-4 text-brand-500" />}
          {artifact.label}
        </div>
        <button onClick={onClose} className="text-slate-400 hover:text-slate-700"><X className="w-4 h-4" /></button>
      </div>
      <div className="flex-1 overflow-y-auto p-4">
        {/* A QUOTE HAS NO PICTURE YET, and the panel had no branch for
            it — so opening a graphic quote showed an empty panel, which
            is what the owner reported on 21 November 2026. The panel
            renders by `type`, and `image_quote` was added by G-3 step
            1b without one.
            What belongs here is what he is deciding about: the brief,
            and the fact that nothing has been made or spent. */}
        {artifact.type === "image_quote" && (
          <div className="space-y-2">
            <p className="text-[11px] uppercase tracking-wide text-slate-500">Not made yet</p>
            {artifact.summary && (
              <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">{artifact.summary}</p>
            )}
            <p className="text-xs text-slate-600 leading-snug">
              Nothing has been generated and nothing has been spent. Approve on the card in the chat to make it.
            </p>
          </div>
        )}
        {artifact.type === "image" && artifact.url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={artifact.url} alt={artifact.label} className="w-full rounded-lg border border-slate-200" />
        )}
        {artifact.type === "3d_scene" && (
          loadingScene ? (
            <div className="aspect-video flex items-center justify-center bg-slate-900 rounded-lg"><Loader2 className="w-5 h-5 animate-spin text-slate-400" /></div>
          ) : sceneHtml ? (
            <iframe srcDoc={sceneHtml} sandbox="allow-scripts" className="w-full aspect-video rounded-lg border-0" title="3D scene" />
          ) : (
            <p className="text-xs text-slate-400">Couldn't load the scene preview.</p>
          )
        )}
        {(artifact.type === "website" || artifact.type === "canvas_design") && (
          <div className="text-center py-8 space-y-3">
            <p className="text-sm text-slate-500">This needs the full editor to view and edit.</p>
            <a href={artifact.url} className="inline-flex items-center gap-1.5 text-sm bg-brand-600 hover:bg-brand-500 text-white px-4 py-2 rounded-lg">
              Open {artifact.label} <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        )}
      </div>
    </>
  );
}
