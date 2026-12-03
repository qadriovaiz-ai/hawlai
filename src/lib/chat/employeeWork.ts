export type WorkKind = "enquiry" | "order" | "booking" | "payment";
export type WorkStatus = "open" | "review" | "approved" | "running" | "complete" | "declined";
export type WorkOwner = "Hawlai" | "Store team" | "Business owner";

type Sample = {
  id: string; kind: WorkKind; label: string; title: string; summary: string;
  source: string; action: string; target: string; draft: string; result: string;
};

export const employeeSamples: readonly Sample[] = [
  {
    id: "ENQ-104", kind: "enquiry", label: "Customer enquiry",
    title: "Reply to a bulk-order enquiry", summary: "Ananya asked about 40 gift boxes. The enquiry is unanswered.",
    source: "Sample enquiries · ENQ-104", action: "Send a reply", target: "Ananya · sample inbox",
    draft: "Hi Ananya, thanks for getting in touch about 40 gift boxes. What delivery date and postcode should I check for you?",
    result: "The mock inbox recorded the reply and kept the enquiry open until the customer responds.",
  },
  {
    id: "ORD-218", kind: "order", label: "Order exception",
    title: "Follow up on order #218", summary: "The promised dispatch date has passed and there is no tracking update.",
    source: "Sample order book · ORD-218", action: "Create a dispatch handoff", target: "Store team · order #218",
    draft: "Confirm the packing status for order #218 and add a tracking reference or a revised dispatch estimate.",
    result: "The mock order book recorded a dispatch handoff. Fulfilment status was not changed.",
  },
  {
    id: "BKG-032", kind: "booking", label: "Booking exception",
    title: "Resolve a booking conflict", summary: "Two appointments overlap at 3:30 pm. A later slot is available.",
    source: "Sample calendar · BKG-032", action: "Ask about a new slot", target: "Meera · sample booking inbox",
    draft: "Hi Meera, could you make 4:30 pm instead of 3:30 pm? We’ll keep your existing slot until you confirm.",
    result: "The mock booking inbox recorded the request. The existing booking was not moved.",
  },
  {
    id: "PAY-087", kind: "payment", label: "Payment exception",
    title: "Check an unmatched ₹2,450 payment", summary: "A payment reference is present, but it does not match an order yet.",
    source: "Sample settlements · PAY-087", action: "Flag for reconciliation", target: "Business owner · payment review",
    draft: "Review reference PAY-087 and match the ₹2,450 amount to an order using the settlement record.",
    result: "The mock review queue recorded the exception. No order was marked paid and no money moved.",
  },
];

type EventBase = { id: string; at: string; taskId: string; revision: number };
type Operation =
  | { type: "assign"; owner: WorkOwner }
  | { type: "review" }
  | { type: "approve" }
  | { type: "decline" }
  | { type: "start" }
  | { type: "finish"; receipt: string };
export type WorkEvent = EventBase & Operation;

export type WorkTask = Sample & {
  owner: WorkOwner; status: WorkStatus; revision: number;
  events: WorkEvent[]; receipt?: string;
};

export const demoWorkKey = "hawlai:employee-demo:work:v1";
const owners: WorkOwner[] = ["Hawlai", "Store team", "Business owner"];

export function createEmployeeWork(): WorkTask[] {
  return employeeSamples.map((sample) => ({
    ...sample, owner: "Hawlai", status: "open", revision: 0, events: [],
  }));
}

export function demoReceipt(task: WorkTask) {
  return `DEMO-${task.id}-${task.revision}`;
}

export function applyWorkEvent(task: WorkTask, event: WorkEvent): WorkTask {
  if (event.taskId !== task.id || event.revision !== task.revision ||
      task.events.some(({ id }) => id === event.id)) return task;
  const change = (patch: Partial<WorkTask>) => ({
    ...task, ...patch, revision: task.revision + 1, events: [...task.events, event],
  });
  if (event.type === "assign" && task.status === "open" &&
      owners.includes(event.owner) && task.owner !== event.owner) return change({ owner: event.owner });
  if (event.type === "review" && task.status === "open") return change({ status: "review" });
  if (event.type === "approve" && task.status === "review") return change({ status: "approved" });
  if (event.type === "decline" && task.status === "review") return change({ status: "declined" });
  if (event.type === "start" && task.status === "approved") return change({ status: "running" });
  if (event.type === "finish" && task.status === "running" && event.receipt === demoReceipt(task)) {
    return change({ status: "complete", receipt: event.receipt });
  }
  return task;
}

export function createWorkEvent(task: WorkTask, operation: Operation, now = new Date()): WorkEvent {
  return { ...operation, taskId: task.id, revision: task.revision,
    id: `${task.id}:${task.revision}:${operation.type}`, at: now.toISOString() };
}

export function restoreEmployeeWork(saved: string | null): WorkTask[] {
  const tasks = createEmployeeWork();
  if (!saved) return tasks;
  try {
    const parsed: unknown = JSON.parse(saved);
    if (!Array.isArray(parsed)) return tasks;
    for (const event of parsed) {
      if (!event || typeof event !== "object" || typeof event.id !== "string" ||
          typeof event.at !== "string" || !Number.isFinite(Date.parse(event.at))) continue;
      const index = tasks.findIndex(({ id }) => id === event.taskId);
      if (index >= 0) tasks[index] = applyWorkEvent(tasks[index], event);
    }
  } catch {
    return tasks;
  }
  return tasks;
}

export function matchEmployeeWork(message: string): WorkKind | "briefing" | null {
  if (/\b(?:briefing|morning|priority|priorities|attention|urgent)\b|सुबह|ज़रूरी/iu.test(message)) return "briefing";
  if (/\b(?:payment|payments|upi|reconcile|settlement|paid|paisa)\b|भुगतान|पैसे/iu.test(message)) return "payment";
  if (/\b(?:booking|bookings|appointment|appointments|calendar|reschedule)\b|बुकिंग/iu.test(message)) return "booking";
  if (/\b(?:order|orders|dispatch|shipping|delivery|fulfilment)\b|ऑर्डर/iu.test(message)) return "order";
  if (/\b(?:enquiry|enquiries|inquiry|inquiries|reply|customer|customers|follow.up)\b|ग्राहक/iu.test(message)) return "enquiry";
  return null;
}
