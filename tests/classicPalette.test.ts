// THE CLASSIC PALETTE — Phase 0 of docs/PLAN-UI-REDESIGN.md, 29 Nov 2026.
//
// The redesign changes `brand-*`, `slate-*` and `purple-*` for the
// dashboard. Some files Hawlai's CUSTOMERS show THEIR customers used those
// same colours: the store's cookie banner, the booking page, client reports,
// the public SEO, affiliate and collab pages, and Hawlai's own landing page
// (founder's decision D). Unprotected, they would have turned orange with
// the dashboard.
//
// So they use `classic-*`: today's values, frozen. This test walks EVERY
// file a customer-facing page loads, through every import, and fails on a
// dashboard colour, a dashboard component, or a route nobody has said is
// public or Hawlai's own. It reads source through code(), so a comment
// naming a colour is never mistaken for one in use (Rule 8).

import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { code } from "./helpers/source";
import { classicPrimaryButton } from "@/components/classic/classicButton";

// ---- every route, classified ----------------------------------------------

/** Pages anyone on the internet can open — a customer's customers included. */
const PUBLIC = [
  /^src\/app\/layout\.tsx$/, // wraps EVERY page, public ones included
  /^src\/app\/page\.tsx$/, // Hawlai's landing page (decision D: keep its look)
  /^src\/app\/site\//, // customers' stores
  /^src\/app\/p\//, // landing pages
  /^src\/app\/book\//, // booking
  /^src\/app\/report\//, // client reports
  /^src\/app\/seo\//,
  /^src\/app\/affiliates\//,
  /^src\/app\/collabs\//,
  /^src\/app\/privacy-policy\//,
  /^src\/app\/unsubscribe\//,
];
/** Hawlai's own screens, for its users — these get the redesign. */
const HAWLAI_OWN = [
  /^src\/app\/dashboard\//,
  /^src\/app\/chat\//,
  /^src\/app\/auth\//,
  /^src\/app\/invite\//,
  /^src\/app\/team-tasks\//,
  /^src\/app\/design-editor\//,
  /^src\/app\/admin-seed-knowledge\//,
];

const ROUTE_FILE = /\/(page|layout|loading|error|not-found|template|global-error)\.tsx$/;

function routeFiles(dir = "src/app"): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (full !== "src/app/api") out.push(...routeFiles(full));
    } else if (ROUTE_FILE.test(`/${full}`)) out.push(full);
  }
  return out;
}

// ---- the import walk -------------------------------------------------------

const EXTS = [".tsx", ".ts", ".jsx", ".js"];

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.posix.join("src", spec.slice(2));
  else if (spec.startsWith(".")) base = path.posix.join(path.posix.dirname(from), spec);
  else return null;
  for (const c of [base, ...EXTS.map((x) => base + x), ...EXTS.map((x) => `${base}/index${x}`)]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

/** Every source file reachable from the public routes, through every import. */
function reachedFromPublic(): string[] {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file) || !/\.(tsx?|jsx?)$/.test(file)) return;
    seen.add(file);
    const src = code(file);
    for (const m of src.matchAll(/(?:import|export)[^'"]*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|^import\s+["']([^"']+)["']/gm)) {
      const next = resolveImport(file, m[1] ?? m[2] ?? m[3]);
      if (next) visit(next);
    }
  };
  for (const f of routeFiles().filter((f) => PUBLIC.some((p) => p.test(f)))) visit(f);
  return [...seen];
}

/** A Tailwind class naming a dashboard colour, whatever the utility or variant. */
function dashboardColours(src: string): string[] {
  return [...src.matchAll(/([a-z0-9:[\]/.-]+)-(brand|slate|purple)-(\d{2,3})\b/g)]
    .filter((m) => !m[1].endsWith("classic"))
    .map((m) => m[0]);
}

/** The class lists a file writes: className attributes, and string literals inside cn(...). */
function classLists(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{"([^"]*)"\})/g)) out.push(m[1] ?? m[2] ?? m[3] ?? "");
  for (const m of src.matchAll(/\bcn\(([^)]*)\)/g)) for (const s of m[1].matchAll(/["'`]([^"'`]*)["'`]/g)) out.push(s[1]);
  return out;
}

/** The dashboard's own classes (globals.css), which the redesign restyles. */
const DASHBOARD_CLASSES = ["card", "card-hover", "btn-primary", "btn-secondary", "btn-danger", "input", "badge", "table-header", "table-cell", "sidebar-link", "sidebar-link-active", "sidebar-link-inactive"];

/** utils.ts holds colours only inside these, which only the dashboard calls. */
const UTILS_COLOUR_HELPERS = /\b(getStatusColor|getTemperatureColor|getCallStatusColor|getAppointmentStatusColor)\b/;

describe("1. EVERY ROUTE IS EITHER PUBLIC OR HAWLAI'S OWN", () => {
  it("A NEW ROUTE CAN'T BE FORGOTTEN — say which it is here", () => {
    const files = routeFiles();
    expect(files.length).toBeGreaterThan(60);
    const unclassified = files.filter((f) => !PUBLIC.some((p) => p.test(f)) && !HAWLAI_OWN.some((p) => p.test(f)));
    expect(unclassified, `Add each to PUBLIC or HAWLAI_OWN:\n${unclassified.join("\n")}`).toEqual([]);
    const both = files.filter((f) => PUBLIC.some((p) => p.test(f)) && HAWLAI_OWN.some((p) => p.test(f)));
    expect(both).toEqual([]);
  });
});

describe("2. NOTHING A CUSTOMER-FACING PAGE LOADS USES THE DASHBOARD'S LOOK", () => {
  const reached = reachedFromPublic();

  it("THE WALK REALLY RAN — it reached the store, the cookie banner and the landing page", () => {
    expect(reached.length).toBeGreaterThan(80);
    for (const f of ["src/components/website/ConsentBanner.tsx", "src/components/marketing/MarketingHome.tsx", "src/app/site/[slug]/layout.tsx", "src/app/book/[slug]/page.tsx"]) {
      expect(reached, f).toContain(f);
    }
  });

  it("NO DASHBOARD COLOUR — brand, slate or purple — only classic-*", () => {
    const offenders = reached
      .filter((f) => f !== "src/lib/utils.ts")
      .flatMap((f) => dashboardColours(code(f)).map((c) => `${f}: ${c}`));
    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  it("NO DASHBOARD COMPONENT — components/ui reads the colours the redesign changes", () => {
    expect(reached.filter((f) => f.startsWith("src/components/ui/"))).toEqual([]);
  });

  it("NO DASHBOARD CLASS from globals.css (.card, .btn-primary, .input…)", () => {
    const offenders: string[] = [];
    for (const f of reached) {
      for (const list of classLists(code(f))) {
        for (const word of list.split(/\s+/)) if (DASHBOARD_CLASSES.includes(word)) offenders.push(`${f}: ${word}`);
      }
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  it("utils.ts IS ALLOWED ONLY BECAUSE NO PUBLIC FILE CALLS ITS COLOUR HELPERS", () => {
    const offenders = reached.filter((f) => f !== "src/lib/utils.ts" && UTILS_COLOUR_HELPERS.test(code(f)));
    expect(offenders).toEqual([]);
    // And those helpers really are the only place utils.ts names a colour.
    const utils = code("src/lib/utils.ts");
    const outsideHelpers = utils.replace(/export function (getStatusColor|getTemperatureColor|getCallStatusColor|getAppointmentStatusColor)\([\s\S]*?\n\}/g, "");
    expect(dashboardColours(outsideHelpers)).toEqual([]);
  });
});

describe("3. THE CLASSIC PALETTE IS TODAY'S, FROZEN", () => {
  const FROZEN = {
    brand: { 50: "#eef2ff", 100: "#e0e7ff", 200: "#c7d2fe", 300: "#a5b4fc", 400: "#818cf8", 500: "#6366f1", 600: "#4f46e5", 700: "#4338ca", 800: "#3730a3", 900: "#312e81" },
    slate: { 50: "#0b0b0f", 100: "#151519", 200: "#232329", 300: "#33333c", 400: "#6b6b76", 500: "#8c8c98", 600: "#a7a7b3", 700: "#c2c2cb", 800: "#dcdce1", 900: "#f2f2f4" },
    purple: { 50: "#faf5ff", 100: "#f3e8ff", 200: "#e9d5ff", 300: "#d8b4fe", 400: "#c084fc", 500: "#a855f7", 600: "#9333ea", 700: "#7e22ce", 800: "#6b21a8", 900: "#581c87", 950: "#3b0764" },
  };

  it("EVERY SHADE, EXACTLY", async () => {
    const config: any = (await import("../tailwind.config")).default;
    const classic = config.theme.extend.colors.classic;
    for (const [family, shades] of Object.entries(FROZEN)) {
      expect(classic[family], family).toEqual(Object.fromEntries(Object.entries(shades).map(([k, v]) => [k, v])));
    }
  });

  it("EVERY FILE WRITING A classic-* CLASS IS ONE TAILWIND SCANS — or the class is never generated", async () => {
    // 29 Nov 2026: the classic button was first written in src/lib, which
    // tailwind.config.ts's `content` doesn't cover; its gradient classes
    // simply weren't in the built CSS. Read from the config itself (not its
    // text: "./src/app/**/*" holds a "/**/" that comment-stripping eats), so
    // a change to `content` is checked too.
    const config: any = (await import("../tailwind.config")).default;
    const roots = (config.content as string[]).map((g) => g.match(/^\.\/(src\/[a-z]+)\/\*\*/)?.[1]).filter(Boolean) as string[];
    expect(roots.length, "the content paths were not found in tailwind.config.ts").toBeGreaterThan(0);
    const all: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(full);
        else if (/\.(tsx?|jsx?|mdx)$/.test(e.name)) all.push(full);
      }
    };
    walk("src");
    const writers = all.filter((f) => /[a-z]-classic-(brand|slate|purple)-\d/.test(code(f)));
    expect(writers.length, "nothing writes a classic class — the walk is broken").toBeGreaterThan(5);
    const unscanned = writers.filter((f) => !roots.some((r) => f.startsWith(`${r}/`)));
    expect(unscanned, `Tailwind never reads these, so their classic classes aren't generated:\n${unscanned.join("\n")}`).toEqual([]);
  });

  it("THE PAGE BACKGROUND EVERY PAGE GETS IS CLASSIC — globals.css reaches the public pages too", () => {
    const css = code("src/app/globals.css");
    const body = css.slice(css.indexOf("body {"), css.indexOf("}", css.indexOf("body {")));
    expect(body).toMatch(/@apply bg-classic-slate-50 text-classic-slate-900;/);
  });

  it("THE CLASSIC BUTTON IS TODAY'S PRIMARY BUTTON — on classic colours only", () => {
    const today =
      "inline-flex items-center justify-center font-medium rounded-lg transition-all duration-150 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 bg-gradient-to-b from-classic-brand-600 to-classic-brand-700 text-white shadow-sm shadow-classic-brand-600/20 hover:shadow-md hover:shadow-classic-brand-600/30 hover:brightness-110 active:brightness-95 disabled:hover:brightness-100 px-4 py-2 text-sm gap-2";
    const sorted = (s: string) => s.split(/\s+/).sort();
    expect(sorted(classicPrimaryButton())).toEqual(sorted(today));
    expect(dashboardColours(classicPrimaryButton("w-full"))).toEqual([]);
  });
});
