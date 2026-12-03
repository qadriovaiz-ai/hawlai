type ClaimableApproval = {
  id: string;
  dealership_id: string;
  action_type: string;
  action_details: Record<string, unknown>;
  amount: number | null;
};

export function needsExecutionClaim(action: string, details?: Record<string, unknown> | null) {
  return action === "place_outbound_call" || action === "publish_video" ||
    (action === "send_email" && details?.recipient_kind === "team");
}

export function approvalExecutionState(status: unknown, result: unknown, now = Date.now()) {
  if (status !== "pending" || !result || typeof result !== "object") return null;
  const { executionStartedAt } = result as { executionStartedAt?: unknown };
  if (typeof executionStartedAt !== "string") return null;
  const started = Date.parse(executionStartedAt);
  if (!Number.isFinite(started)) return "needs_reconciliation";
  return now - started < 120_000 ? "in_progress" : "needs_reconciliation";
}

export async function claimApprovalExecution(service: any, approval: ClaimableApproval, at: string) {
  let claim = service.from("pending_approvals")
    .update({ reviewed_at: at, result_details: { executionStartedAt: at } })
    .eq("id", approval.id)
    .eq("dealership_id", approval.dealership_id)
    .eq("status", "pending")
    .is("reviewed_at", null)
    .eq("action_type", approval.action_type)
    .eq("action_details", JSON.stringify(approval.action_details));
  claim = approval.amount === null ? claim.is("amount", null) : claim.eq("amount", approval.amount);
  const { data, error } = await claim.select("id").maybeSingle();
  return error ? "unavailable" : data?.id ? "claimed" : "conflict";
}

export const EXECUTION_RECONCILIATION = "This action has an execution claim. Check its provider outcome before trying again.";
