// Today's primary button, frozen for the customer-facing pages — Phase 0 of
// docs/PLAN-UI-REDESIGN.md, 29 November 2026.
//
// The booking page and the public SEO page used the dashboard's own Button
// (components/ui/buttonClasses), which reads `brand-*`. The redesign
// changes `brand-*`, so those two buttons would have turned orange on pages
// Hawlai's customers show their customers. This is the same composition, on
// the frozen `classic-*` palette, so they look exactly as they do today.
//
// tests/classicPalette.test.ts checks it renders the same classes as
// today's primary button, and that no public page reaches components/ui.
//
// IN src/components, NOT src/lib, ON PURPOSE. Tailwind only generates a
// class it finds in its `content` paths (tailwind.config.ts), and src/lib
// is not one. Here first in src/lib, this button's gradient was never
// generated — the built CSS check found it before it shipped.

import { cn } from "@/lib/utils";

const BASE =
  "inline-flex items-center justify-center font-medium rounded-lg transition-all duration-150 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100";
const PRIMARY =
  "bg-gradient-to-b from-classic-brand-600 to-classic-brand-700 text-white shadow-sm shadow-classic-brand-600/20 hover:shadow-md hover:shadow-classic-brand-600/30 hover:brightness-110 active:brightness-95 disabled:hover:brightness-100";
const MEDIUM = "px-4 py-2 text-sm gap-2";

/** The primary, medium button as it looks today, with `className` merged last. */
export function classicPrimaryButton(className?: string): string {
  return cn(BASE, PRIMARY, MEDIUM, className);
}
