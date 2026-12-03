"use client";

import { useEffect, useState } from "react";
import { ArrowRight, BadgeCheck, CalendarClock, Check, ChevronDown, CircleDot, Clock3, IndianRupee, MessageCircle, Package, ShieldCheck } from "lucide-react";
import { applyWorkEvent, createEmployeeWork, createWorkEvent, demoReceipt, demoWorkKey, restoreEmployeeWork, type WorkEvent, type WorkKind, type WorkOwner, type WorkStatus } from "@/lib/chat/employeeWork";
import styles from "./employee.module.css";

const kinds = { enquiry: MessageCircle, order: Package, booking: CalendarClock, payment: IndianRupee };
const labels: Record<WorkStatus, string> = {
  open: "Needs attention", review: "Awaiting approval", approved: "Approved",
  running: "In progress", complete: "Verified in demo", declined: "Declined",
};
const activity = {
  assign: "Owner assigned", review: "Approval requested", approve: "Approved by demo owner",
  decline: "Declined by demo owner", start: "Simulation started", finish: "Mock receipt verified",
};

export function EmployeeWork({ focus, focusVersion, storageScope }: {
  focus: WorkKind | "briefing" | null;
  focusVersion: number;
  storageScope?: string;
}) {
  const storageKey = storageScope ? `${demoWorkKey}:${storageScope}` : demoWorkKey;
  const [tasks, setTasks] = useState(createEmployeeWork);
  const [selected, setSelected] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState(false);

  useEffect(() => {
    try {
      setTasks(restoreEmployeeWork(localStorage.getItem(storageKey)));
    } catch {
      setStorageError(true);
    }
    setReady(true);
  }, [storageKey]);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(tasks.flatMap(({ events }) => events)));
    } catch {
      setStorageError(true);
    }
  }, [ready, tasks, storageKey]);

  useEffect(() => {
    if (focus === "briefing") setSelected(null);
    else if (focus) setSelected(createEmployeeWork().find(({ kind }) => kind === focus)?.id ?? null);
  }, [focus, focusVersion]);

  useEffect(() => {
    if (!ready) return;
    const running = tasks.filter(({ status }) => status === "running");
    if (!running.length) return;
    const timer = window.setTimeout(() => {
      const receipts = running.map((task) => createWorkEvent(task, { type: "finish", receipt: demoReceipt(task) }));
      setTasks((previous) => previous.map((task) => {
        const receipt = receipts.find(({ taskId }) => taskId === task.id);
        return receipt ? applyWorkEvent(task, receipt) : task;
      }));
    }, 650);
    return () => window.clearTimeout(timer);
  }, [ready, tasks]);

  function record(event: WorkEvent) {
    setTasks((previous) => previous.map((task) => applyWorkEvent(task, event)));
  }

  const attention = tasks.filter(({ status }) => status === "open").length;
  const pending = tasks.filter(({ status }) => status === "review").length;
  const completed = tasks.filter(({ status }) => status === "complete").length;

  return (
    <section className={styles.briefing} aria-labelledby="employee-briefing">
      <header className={styles.briefHeader}>
        <div className={styles.briefTitle}>
          <span className={styles.briefIcon}><CircleDot size={19} /></span>
          <div>
            <h2 id="employee-briefing">Morning briefing</h2>
            <p aria-live="polite">{attention} need attention · {pending} awaiting approval · {completed} verified</p>
          </div>
        </div>
        <span className={styles.sampleLabel}>Sample workspace</span>
      </header>
      {storageError && <p className={styles.storageError} role="status">This browser can’t save demo progress between visits.</p>}
      <div className={styles.workList}>
        {tasks.map((task) => {
          const Icon = kinds[task.kind];
          const isOpen = selected === task.id;
          return (
            <article key={task.id} className={styles.workItem} id={`employee-work-${task.kind}`}>
              <button type="button" className={styles.workRow} aria-expanded={isOpen}
                aria-controls={`work-details-${task.id}`}
                onClick={() => setSelected(isOpen ? null : task.id)}>
                <span className={styles.kindIcon} data-kind={task.kind}><Icon size={18} /></span>
                <span className={styles.workTitle}>
                  <strong>{task.title}</strong>
                  <span>{task.label} <span aria-hidden>·</span> {task.summary}</span>
                </span>
                {task.status !== "open" && <span className={styles.status} data-status={task.status}>{labels[task.status]}</span>}
                {isOpen ? <ChevronDown size={16} className={styles.rowArrow} /> : <ArrowRight size={16} className={styles.rowArrow} />}
              </button>
              <div id={`work-details-${task.id}`} hidden={!isOpen}>
                {isOpen && <div className={styles.workDetails}>
                  <div className={styles.detailMeta}>
                    <span>{task.source}</span>
                    <label>Owner
                      <select aria-label={`Owner for ${task.title}`} value={task.owner}
                        disabled={!ready || task.status !== "open"}
                        onChange={(event) => record(createWorkEvent(task, { type: "assign", owner: event.target.value as WorkOwner }))}>
                        <option>Hawlai</option><option>Store team</option><option>Business owner</option>
                      </select>
                    </label>
                  </div>
                  <div className={styles.actionPreview}>
                    <strong>{task.action}</strong>
                    <span>{task.target}</span>
                    <p>{task.draft}</p>
                  </div>
                  <div className={styles.actionRow} aria-live="polite">
                    {task.status === "open" && <button disabled={!ready} type="button" className={styles.primary}
                      onClick={() => record(createWorkEvent(task, { type: "review" }))}>Request approval <ArrowRight size={14} /></button>}
                    {task.status === "review" && <>
                      <button type="button" className={styles.primary} onClick={() => record(createWorkEvent(task, { type: "approve" }))}><Check size={14} /> Approve demo action</button>
                      <button type="button" className={styles.secondary} onClick={() => record(createWorkEvent(task, { type: "decline" }))}>Decline</button>
                    </>}
                    {task.status === "approved" && <button type="button" className={styles.primary}
                      onClick={() => record(createWorkEvent(task, { type: "start" }))}>Run simulation <ArrowRight size={14} /></button>}
                    {task.status === "running" && <span className={styles.progress}><Clock3 size={15} /> Verifying the simulated result…</span>}
                    {task.status === "declined" && <span className={styles.progress}><ShieldCheck size={15} /> Declined. The action was not run.</span>}
                  </div>
                  {task.receipt && <div className={styles.receipt} data-testid="demo-receipt">
                    <BadgeCheck size={19} />
                    <div><strong>{task.receipt}</strong><p>{task.result}</p></div>
                  </div>}
                  {task.events.length > 0 && <ol className={styles.timeline} aria-label="Task progress">
                    {task.events.map((event) => <li key={event.id}>
                      <span>{activity[event.type]}{event.type === "assign" ? ` to ${event.owner}` : ""}</span>
                      <time dateTime={event.at}>{new Date(event.at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</time>
                    </li>)}
                  </ol>}
                </div>}
              </div>
            </article>
          );
        })}
      </div>
      <p className={styles.demoNote}><ShieldCheck size={14} /> Sample data only. Actions and receipts are simulated.</p>
    </section>
  );
}
