import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { canUseWebVoice } from "@/lib/chat/webVoiceAccess";
import { requestApproval } from "@/lib/chat/requestApproval";
import { readBrowserCheckpoint, readBrowserForm, readBrowserTask, safeBrowserPath, type BrowserCheckpoint } from "@/lib/chat/browserTask";
import { runBrowserRead } from "@/lib/chat/browserRunner";

export const runtime = "nodejs";

const failure = (error: string, status: number) => NextResponse.json({ error }, { status });
const identifier = (value: unknown) => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

async function readControlRequest(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return "";
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size).toString("utf8");
      size += value.byteLength;
      if (size > 3000) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return failure("Use a JSON browser task request.", 415);
  }
  if (Number(request.headers.get("content-length")) > 3000) return failure("The browser task request is too large.", 413);
  const raw = await readControlRequest(request).catch(() => "");
  if (raw === null) return failure("The browser task request is too large.", 413);
  let body;
  try { body = JSON.parse(raw); } catch { return failure("Invalid browser task request.", 400); }
  if (!body || !identifier(body.conversationId) || !identifier(body.messageId) ||
      !["read", "review", "state", "pause", "cancel"].includes(body.action) ||
      (["read", "review"].includes(body.action) && !safeBrowserPath(body.path)) ||
      (body.revision != null && !identifier(body.revision))) return failure("Invalid browser task request.", 400);

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return failure("Sign in to open your browser task.", 401);
  const { data: profile } = await supabase.from("profiles").select("dealership_id").eq("id", user.id).single();
  const business = profile?.dealership_id;
  if (!business || !await canUseWebVoice(supabase, user.id, business)) return failure("This browser task is unavailable.", 404);

  const { data: conversation, error: conversationError } = await supabase.from("chat_conversations").select("id")
    .eq("id", body.conversationId).eq("dealership_id", business).maybeSingle();
  if (conversationError || !conversation) return failure("This browser task is unavailable.", 404);
  const { data: message, error: messageError } = await supabase.from("chat_messages").select("artifacts")
    .eq("id", body.messageId).eq("conversation_id", conversation.id).eq("role", "assistant").maybeSingle();
  const artifacts = Array.isArray(message?.artifacts) ? message.artifacts : [];
  const planIndex = artifacts.findIndex((artifact: any) => readBrowserTask(artifact?.browserTask) !== null);
  const task = readBrowserTask(artifacts[planIndex]?.browserTask);
  if (messageError || !task || task.ownerId !== user.id) return failure("This browser task is unavailable.", 404);
  const budget = checkRateLimit("browser:" + business + ":" + user.id, 16, 60_000);
  if (!budget.allowed) return failure("Too many browser task requests. Try again in a minute.", 429);
  const checkpoint: BrowserCheckpoint = readBrowserCheckpoint(artifacts[planIndex]?.browserCheckpoint) ??
    { path: new URL(task.url).pathname, state: "paused" };
  const respond = (payload: unknown, status = 200) => NextResponse.json(payload, { status, headers: { "Cache-Control": "no-store" } });
  if (body.action === "state") return respond({ checkpoint });
  if ((body.revision ?? null) !== (checkpoint.revision ?? null) || checkpoint.state === "cancelled") {
    return respond({ error: "The task changed. Review its latest checkpoint before continuing.", checkpoint }, 409);
  }

  const commit = async (next: BrowserCheckpoint) => {
    next.revision = randomUUID();
    const changed = artifacts.map((artifact: unknown, index: number) => index === planIndex
      ? { ...artifacts[planIndex], browserCheckpoint: next } : artifact);
    const { data, error } = await supabase.from("chat_messages").update({ artifacts: changed })
      .eq("id", body.messageId).eq("conversation_id", conversation.id).eq("role", "assistant")
      .eq("artifacts", JSON.stringify(artifacts)).select("id").maybeSingle();
    return error ? "unavailable" : data?.id ? "saved" : "changed";
  };
  const checkpointError = (result: string) => result === "changed"
    ? failure("The task changed in another session. Refresh its status before retrying.", 409)
    : failure("The checkpoint could not be saved. Check the task status before retrying.", 503);

  if (body.action === "pause" || body.action === "cancel") {
    const next: BrowserCheckpoint = { ...checkpoint, state: body.action === "cancel" ? "cancelled" : "paused" };
    const saved = await commit(next);
    return saved === "saved" ? respond({ checkpoint: next }) : checkpointError(saved);
  }

  if (body.action === "review") {
    const form = readBrowserForm(body.form);
    if (!task.simulated || task.purpose !== "form" || body.path !== "/quote" ||
        checkpoint.path !== body.path || checkpoint.state !== "review" || !checkpoint.proof || !form) {
      return failure("Only the training quote worksheet can request this review.", 400);
    }
    const reviewProof = createHash("sha256").update(JSON.stringify([business, user.id, body.messageId, body.path, checkpoint.proof, form])).digest("hex");
    const confirm = "Review the training quote worksheet for " + form.quantity + " × " + form.item + ". Approval records the review only.";
    const { data: prior, error } = await supabase.from("pending_approvals").select("id, status").eq("dealership_id", business)
      .eq("action_type", "review_browser_form").contains("action_details", { reviewProof }).limit(1).maybeSingle();
    if (error) return failure("The review status is unavailable. Try again later.", 503);
    if (prior && prior.status !== "pending") return failure("A decision is already recorded for this worksheet.", 409);
    const approval = prior ? { approvalId: prior.id, confirm } : await requestApproval(supabase, business, {
      actionType: "review_browser_form", details: { ...form, reviewProof, simulated: true }, confirm, requestedBy: "browser_task",
    });
    if ("error" in approval) return failure("The review could not be recorded.", 503);
    return NextResponse.json({ approval: { id: approval.approvalId }, confirm: approval.confirm, reviewProof }, { headers: { "Cache-Control": "no-store" } });
  }

  try {
    const evidence = await runBrowserRead(task, body.path, typeof body.query === "string" ? body.query : "", request.signal);
    request.signal.throwIfAborted();
    const next: BrowserCheckpoint = { path: body.path, proof: evidence.proof, state: evidence.kind === "handoff" ? "handoff" : "review" };
    const saved = await commit(next);
    return saved === "saved" ? respond({ checkpoint: next, evidence }) : checkpointError(saved);
  } catch {
    return failure("The page could not be read within this task’s approved scope.", 422);
  }
}
