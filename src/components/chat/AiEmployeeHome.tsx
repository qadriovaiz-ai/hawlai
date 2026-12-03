import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { Palette, ShieldCheck, PenLine, Megaphone, Users2, BarChart3, ArrowRight, Lightbulb, CircleDot, CheckCircle2 } from "lucide-react";
import { getOpenOpportunities } from "@/lib/agents/opportunityAgent";
import { getEmployeeBriefing } from "@/lib/businessBrain/employeeBriefing";
import ActivityFeed from "@/components/activity/ActivityFeed";
import styles from "./employee.module.css";

// The AI Employee work surface.
//
// Rendered INTO MasterChatPage's existing empty state rather than
// beside it as a third column. /chat already has two columns
// (ConversationSidebar + chat), so a persistent side panel would have
// cost the chat roughly half its width on the app's primary work
// surface. This is a launchpad: it's what you see before you've asked
// anything, and it steps aside once you have.
//
// Server component, passed down as a prop — so none of these queries
// reach the browser and the client bundle doesn't grow.
//
// Deliberately NOT here: a standing approval notice. MasterChatPage's
// header already carries one ("Anything that spends money or sends
// something live still needs your approval"), and a second copy on the
// same screen would dilute rather than reinforce it.

const CAPABILITIES = [
  { label: "Create content", href: "/dashboard/content-marketing", icon: PenLine },
  { label: "Run ads", href: "/dashboard/ads", icon: Megaphone },
  { label: "Reach customers", href: "/dashboard/leads-hub", icon: Users2 },
  { label: "Analyse results", href: "/dashboard/analytics", icon: BarChart3 },
];

export default async function AiEmployeeHome() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase.from("profiles").select("dealership_id").eq("id", user.id).single();
  const dealershipId = profile?.dealership_id;
  if (!dealershipId) return null;

  // Independent reads: one failing should cost
  // its own row rather than the whole surface — same reasoning Home
  // already applies.
  const [brandRes, approvalsRes, opportunitiesRes, briefingRes] = await Promise.allSettled([
    supabase.from("brand_profiles").select("brand_voice").eq("dealership_id", dealershipId).maybeSingle(),
    supabase
      .from("pending_approvals")
      .select("id", { count: "exact", head: true })
      .eq("dealership_id", dealershipId)
      .eq("status", "pending"),
    getOpenOpportunities(supabase, dealershipId),
    getEmployeeBriefing(supabase, dealershipId),
  ]);

  // Brand voice counts as set only when the structured profile exists.
  // Onboarding's "Skip for now" marks onboarding_completed while
  // writing no profile at all, so the completion flag is not a
  // reliable signal here — the row is.
  const brandVoiceSet =
    brandRes.status === "fulfilled" && Boolean((brandRes.value.data as any)?.brand_voice);
  const pendingApprovals = approvalsRes.status === "fulfilled" && !approvalsRes.value.error
    ? approvalsRes.value.count ?? null : null;
  const opportunities = opportunitiesRes.status === "fulfilled" ? opportunitiesRes.value : [];

  // One recommendation, not a list — the highest-priority open
  // opportunity. Read from opportunityAgent rather than generated
  // again here: a second recommendation engine on the same data would
  // be free to disagree with the one on Home, and the customer would
  // have no way to tell which to believe.
  const priority = opportunities[0] ?? null;
  const briefing = briefingRes.status === "fulfilled" ? briefingRes.value : null;
  const attention = briefing?.signals.filter(({ count }) => count !== null && count > 0) ?? [];
  const unavailable = briefing?.signals.filter(({ count }) => count === null) ?? [];

  return (
    <section className={styles.briefing} aria-labelledby="live-employee-briefing">
      <header className={styles.briefHeader}>
        <div className={styles.briefTitle}>
          <span className={styles.briefIcon}><CircleDot size={19} aria-hidden /></span>
          <div>
            <h2 id="live-employee-briefing">Morning briefing</h2>
            <p>{attention.length ? `${attention.length} areas need attention · ` : ""}
              {pendingApprovals === null ? "Approval status unavailable" : pendingApprovals
                ? `${pendingApprovals} awaiting approval` : "No pending approvals"}</p>
          </div>
        </div>
      </header>
      <div className={styles.liveBriefing}>
      {attention.length > 0 && <ul className="grid gap-2" aria-label="What needs attention">
        {attention.map((signal) => <li key={signal.key}>
          <details data-summary>
            <summary className="cursor-pointer font-semibold">{signal.count} · {signal.title}</summary>
            <p className="mt-1">{signal.why}</p>
            <p className="mt-1">{signal.next}</p>
            <Link href={signal.href} className="mt-2 inline-block font-semibold">Review the records <span aria-hidden>→</span></Link>
          </details>
        </li>)}
      </ul>}
      {(!briefing || unavailable.length > 0) && <p data-summary>
        {briefing ? `Couldn’t check: ${unavailable.map(({ title }) => title).join(", ")}.` : "The attention queue couldn’t be checked."}
      </p>}
      {briefing && !attention.length && !unavailable.length && <p data-summary>No exceptions found in the records available to you.</p>}
      {/* ---- Status strip ---- */}
      <div className="flex flex-wrap items-center gap-2">
        {brandVoiceSet ? (
          <span className="inline-flex items-center gap-1.5 text-[11px] text-[#43584b] bg-[#eef3eb] border border-[#dde5da] rounded-full px-2.5 py-1">
            <CheckCircle2 className="w-3 h-3 text-green-500" /> Brand voice set
          </span>
        ) : (
          <Link
            href="/dashboard/settings/brand"
            className="inline-flex items-center gap-1.5 text-[11px] text-brand-600 bg-brand-500/10 border border-brand-300/50 rounded-full px-2.5 py-1 hover:bg-brand-500/15 transition-colors"
          >
            <Palette className="w-3 h-3" /> Set your brand voice
          </Link>
        )}

        {pendingApprovals !== null && pendingApprovals > 0 && (
          <Link
            href="/dashboard/approvals"
            className="inline-flex items-center gap-1.5 text-[11px] text-amber-700 bg-amber-500/10 border border-amber-300/50 rounded-full px-2.5 py-1 hover:bg-amber-500/15 transition-colors"
          >
            <ShieldCheck className="w-3 h-3" />
            {pendingApprovals} waiting for you
          </Link>
        )}
      </div>

      {/* ---- Today's priority ---- */}
      {priority ? (
        <div data-summary className="space-y-1">
          <p className="text-[10.5px] font-semibold text-brand-600 uppercase tracking-wide flex items-center gap-1.5">
            <Lightbulb className="w-3.5 h-3.5" /> Today&apos;s priority
          </p>
          <strong className="block text-sm">{priority.title}</strong>
          {priority.description && <p>{priority.description}</p>}
          {priority.action_href && (
            <Link
              href={priority.action_href}
              className="inline-flex items-center gap-1 text-xs text-brand-600 font-medium hover:underline"
            >
              Do this <ArrowRight className="w-3 h-3" />
            </Link>
          )}
        </div>
      ) : (
        // §5.3: an empty state, never a generic filler suggestion. A
        // fabricated "try posting more!" would be worse than silence —
        // it reads as advice and carries no information.
        <div data-summary>
          <strong className="block mb-1">Today&apos;s priority</strong>
          <p>
            {opportunitiesRes.status === "rejected" ? "Priority data is unavailable." : "No priority is available in this briefing yet."}
          </p>
        </div>
      )}

      {/* ---- Capability entry points ---- */}
      <details className="text-sm text-slate-600">
        <summary className="cursor-pointer py-1 font-medium">Business tools</summary>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
          {CAPABILITIES.map(({ label, href, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className="flex items-center gap-2.5 rounded-lg border border-[#dde5da] bg-[#f6f8f3] px-3 py-2.5 hover:bg-[#eef3eb] transition-colors"
            >
              <Icon className="w-4 h-4 text-brand-500 shrink-0" />
              <span className="text-sm">{label}</span>
            </Link>
          ))}
        </div>
      </details>
      <Link href="/dashboard/business-memory" className="text-sm font-medium hover:underline">Review or correct business memory</Link>

      <div className={styles.activity}>
        <ActivityFeed limit={5} title="Recent work" historyOnly hideWhenEmpty />
      </div>
      </div>
    </section>
  );
}
