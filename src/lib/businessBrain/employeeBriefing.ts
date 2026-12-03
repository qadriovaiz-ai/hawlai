import { INTEGRATIONS } from "@/lib/integrations/registry";

const DAY = 86_400_000;
type ReadResult<T> = { data?: T | null; count?: number | null; error?: unknown };
type IntegrationRow = { integration: string; state: string; checked_at: string };
type GoalRow = { title: string; deadline: string | null };
type TaskRow = { id: string; title: string; status: string; goal_id: string | null; result: unknown };

export type EmployeeSignal = {
  key: string; title: string; why: string; next: string; count: number | null; href: string;
};

const preparation = {
  enquiries: ["Confirm the latest customer contact.", "Prepare a reply using confirmed products, terms and hours.", "Show the recipient and exact reply for approval before sending."],
  commitments: ["Check the latest update and who owns each overdue task.", "Propose the next update or due date with the task owner.", "Confirm the proposed change before updating the task."],
  bookings: ["Check the original calendar record and whether the appointment happened.", "If it needs rescheduling, confirm the proposed slot is available.", "Show any change or customer message for approval."],
  payments: ["Check which orders still show payment pending.", "Compare payment references against authoritative settlement records.", "Prepare a follow-up for approval only for orders still unresolved."],
  integrations: ["Review the last stored check and its timestamp.", "Identify which work depends on that connection.", "Prepare reconnect guidance or defer dependent work until it is verified."],
} as const;

export type EmployeeWorkArea = keyof typeof preparation;

export function prepareEmployeeWork(signals: EmployeeSignal[], area: unknown) {
  if (typeof area !== "string" || !Object.hasOwn(preparation, area)) return null;
  const signal = signals.find(({ key }) => key === area);
  if (!signal) return null;
  const blocked = signal.count === null;
  const empty = signal.count === 0;
  return {
    area, signal, status: blocked ? "source_unavailable" : empty ? "no_matching_work" : "prepared",
    steps: empty ? [] : preparation[area as EmployeeWorkArea].map((action, index) => ({
      id: index + 1, action, dependsOn: index === 0 ? [] : [index],
      status: index === 0 && !blocked ? "ready_to_review" : "waiting_on_prerequisite",
    })),
  };
}

async function read<T>(query: () => PromiseLike<ReadResult<T>>) {
  try {
    const result = await query();
    return result.error ? null : result;
  } catch {
    return null;
  }
}

function count(result: ReadResult<unknown> | null) {
  return typeof result?.count === "number" ? result.count : null;
}

export async function getEmployeeBriefing(supabase: any, dealershipId: string, now = new Date()) {
  const olderThan = (days: number) => new Date(now.getTime() - days * DAY).toISOString();
  const scoped = (table: string) => supabase.from(table).select("id", { count: "exact", head: true }).eq("dealership_id", dealershipId);
  const [leads, tasks, bookings, orders, integrations, goals] = await Promise.all([
    read(() => scoped("leads").in("status", ["new", "ready_to_call"]).lt("created_at", olderThan(2))),
    read(() => scoped("tasks").in("status", ["open", "in_progress"]).lt("due_at", now.toISOString())),
    read(() => scoped("appointments").eq("status", "scheduled").lt("appointment_date", now.toISOString())),
    read(() => scoped("orders").eq("payment_status", "pending").neq("status", "cancelled").lt("created_at", olderThan(2))),
    read<IntegrationRow[]>(() => supabase.from("integration_health").select("integration, state, checked_at")
      .eq("dealership_id", dealershipId).order("checked_at", { ascending: false }).limit(50)),
    read<GoalRow[]>(() => supabase.from("goals").select("title, deadline").eq("dealership_id", dealershipId)
      .eq("status", "active").order("deadline", { ascending: true, nullsFirst: false }).limit(5)),
  ]);
  const registry = new Map(INTEGRATIONS.map(({ key, label }) => [key, label]));
  const observed = new Map<string, { name: string; state: string; checkedAt: string }>();
  for (const item of integrations?.data ?? []) {
    const name = registry.get(item.integration);
    if (name && !observed.has(item.integration) && Number.isFinite(Date.parse(item.checked_at))) {
      observed.set(item.integration, { name, state: item.state, checkedAt: item.checked_at });
    }
  }
  const integrationChecks = [...observed.values()];
  const recentProblems = integrationChecks.filter(({ state, checkedAt }) =>
    (state === "needs_reconnect" || state === "not_responding") && Date.parse(checkedAt) >= now.getTime() - 7 * DAY
      && Date.parse(checkedAt) <= now.getTime());
  const signals: EmployeeSignal[] = [
    { key: "enquiries", title: "Enquiries to check", count: count(leads), href: "/dashboard/leads-hub",
      why: "These leads are still marked new or ready to call after two days. Their status does not prove nobody replied.",
      next: "Check the last contact before preparing a follow-up." },
    { key: "commitments", title: "Overdue commitments", count: count(tasks), href: "/dashboard/tasks",
      why: "These tasks still show as open or in progress after their due date.",
      next: "Check the owner and agree the next update or revised due date." },
    { key: "bookings", title: "Past bookings to review", count: count(bookings), href: "/dashboard/appointments",
      why: "The appointment time has passed, but the records are still marked scheduled.",
      next: "Confirm what happened before changing a booking or contacting anyone." },
    { key: "payments", title: "Pending order payments", count: count(orders), href: "/dashboard/website-builder",
      why: "These non-cancelled orders are more than two days old and still recorded as payment pending.",
      next: "Check the settlement or order record before preparing a reminder." },
    { key: "integrations", title: "Recorded integration problems", count: integrations ? recentProblems.length : null, href: "/dashboard/settings/integrations",
      why: "Recent stored checks reported a reconnect or no response. These are previous observations, not live checks.",
      next: recentProblems.length ? `Review ${recentProblems.map(({ name }) => name).join(", ")}.` : "Review the connection before depending on it." },
  ];
  return { checkedAt: now.toISOString(), signals, goals: goals?.data ?? null, integrationChecks: integrations ? integrationChecks : null };
}

export async function getEmployeeProgress(supabase: any, dealershipId: string) {
  const [agent, team] = await Promise.all([
    read<TaskRow[]>(() => supabase.from("agent_tasks").select("id, title, status, goal_id, result")
      .eq("dealership_id", dealershipId).order("created_at", { ascending: false }).limit(8)),
    read<TaskRow[]>(() => supabase.from("tasks").select("id, title, status, goal_id")
      .eq("dealership_id", dealershipId).order("updated_at", { ascending: false }).limit(8)),
  ]);
  return {
    agent: agent?.data?.map(({ id, title, status, goal_id, result }) => {
      const evidence = result && typeof result === "object" ? result as Record<string, unknown> : {};
      const simulated = evidence.simulated === true;
      return {
        id, title, status, goalId: goal_id, simulated,
        verified: status === "done" && !simulated && evidence.verified === true,
        draftId: status === "done" && !simulated && typeof evidence.contentPieceId === "string" ? evidence.contentPieceId : null,
      };
    }) ?? null,
    team: team?.data?.map(({ id, title, status, goal_id }) => ({ id, title, status, goalId: goal_id })) ?? null,
  };
}
