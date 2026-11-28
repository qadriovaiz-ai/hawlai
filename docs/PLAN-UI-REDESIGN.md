# Plan: visual redesign

29 November 2026. **Proposal only. No code has been written.** Reference: the
"Hawlai Business OS" canvas (one artboard). It gives the look, not the page
structure.

---

## 1. Where the brief and the app differ

**The nav isn't five frozen items.** `navGroups.tsx` says it *was* frozen at
five and was deliberately reopened. Today there are two navs:

| Where | Top-level items |
|---|---|
| Desktop sidebar (`navTree.ts`) | 9: Overview, AI Employee, Work, Approvals, Store, Marketing, Insights, Departments, Settings. Agency and Calling appear for some accounts |
| Mobile bar and chat menu (`navGroups.tsx`) | 6: Overview, AI Employee, Work, Approvals, Business, Tools. Calling is added in the chat menu's mode-aware list |

Going back to five would remove destinations, which the brief rules out.
**Proposal: both navs keep their labels, routes, grouping and order.** Only
their styling changes, so there is no IA change to map.

**There is no "Sales & Store" page.** The mockup invented that name. Its
content is here today, and it stays here:

| Brief | Real screen |
|---|---|
| Products | Store → Website & Products → **Products** (`/dashboard/website-builder?tab=products`) |
| Products (Instagram) | Store → Instagram Store → **Products** (`/dashboard/instagram-store?tab=products`). Same `ProductManager` component |
| Orders | Store → Website & Products → **Orders** (`/dashboard/website-builder?tab=orders`) |

---

## 2. Risks to handle first

**R1. White text on the brief's orange is hard to read.** The minimum contrast
for normal text is 4.5. The mockup's Approve button fails it.

| Button | Contrast | |
|---|---|---|
| White on `#e2793f` (mockup) | **2.98** | fails |
| White on the hover `#f0956a` | **2.28** | fails |
| White on `#b8511f` (the darker orange in the mockup's logo gradient) | **4.96** | passes |
| Near-black on `#e2793f` | **6.62** | passes |
| `#e2793f` as text on a card | **5.97** | passes |

**Proposal:** buttons use `#b8511f` with white text and darken to `#a3481a`
(6.00) on hover. `#e2793f` is for links, active nav, icons, focus rings and
badges. Today's "brighten on hover" effect goes: on this orange it falls to
4.23. The alternative is bright orange with near-black text. It also passes,
but needs changes in roughly 90 places that put white text on a brand or
purple fill, plus the shared button styles.

**R2. Some customer-facing files use the dashboard's colours.** Changing the
shared colours would change pages Hawlai's customers show *their* customers:

| File | Seen by |
|---|---|
| `components/website/ConsentBanner.tsx` (store, landing and booking pages) | shoppers |
| `app/book/[slug]` | people booking |
| `app/report/[token]` | agency clients |
| `components/marketing/MarketingHome.tsx` | visitors to Hawlai's landing page |

These were found by searching the files. Phase 1 starts by tracing what the
public pages import, in case a shared component was missed. `globals.css` also
loads everywhere: its `body` colours and scrollbar would change on public pages
too, so they must be covered.

**Proposal:** copy today's `brand`, `slate` and `purple` values into a fixed
`classic` palette for those files, and keep today's page background and
scrollbar outside the dashboard. A new test fails if a customer-facing file uses
the dashboard colours. Login, signup, invite and onboarding are Hawlai's own
screens and get the new look.

**R3. Orange sits close to "warning" and "danger".** The orange and today's
`red-400` have almost the same brightness (contrast 1.08 between them). Status
must never depend on colour alone: every pill gets a dot **and** a word, and
Reject is never orange.

**R4. The slate scale is inverted, and a test protects that.**
`invertedSlateScale.test.ts` reads the hex values from `tailwind.config.ts` and
requires `.card` to stay `bg-slate-100`. So the values change **in place**.
Switching to CSS variables would break that test. It stays as it is (Rule 7).

---

## 3. Colours: how they map onto today's theme

Changing values in place restyles most of the app without editing every page:
**3,895 uses of slate in 268 files** and **559 uses of brand in 124 files**.

| Tailwind token | Today | New | Used for |
|---|---|---|---|
| `slate-50` | `#0b0b0f` | `#0b0a0c` | page background |
| `surface` (new) | – | `#141216` | sidebar, top bar, drawer (today `slate-100`) |
| `slate-100` | `#151519` | `#19171b` | cards |
| `raised` (new) | – | `#201e22` | row hover, inner cards |
| `slate-200` | `#232329` | `#2a272d` | borders, quiet fills |
| `slate-300` | `#33333c` | `#3a363c` | strong borders |
| `slate-400` | `#6b6b76` | `#918a85` | captions: **5.24** on cards, today **3.46 (fails)** |
| `slate-500` | `#8c8c98` | `#a39d97` | secondary text: 6.63 |
| `slate-600` | `#a7a7b3` | `#b9b3ad` | 8.57 |
| `slate-700` | `#c2c2cb` | `#cfcac4` | 10.93 |
| `slate-800` | `#dcdce1` | `#e2ded8` | 13.29 |
| `slate-900` | `#f2f2f4` | `#f4f1ec` | headings: 15.80 |
| `brand-400` | `#818cf8` | `#f0956a` | accent text on dark, link hover |
| `brand-500` | `#6366f1` | `#e2793f` | **the accent** |
| `brand-600` | `#4f46e5` | `#b8511f` | button fill |
| `brand-700` | `#4338ca` | `#a3481a` | button hover |
| other `brand` shades | indigo | matching oranges | tints and borders, contrast-checked in Phase 1 |
| `purple-*` | Tailwind purple | same values as `brand-*` | see below |

- **Captions are lighter than the mockup's.** Its muted grey (`#716b67`) fails
  at 3.39, and captions use this colour **932 times**. On a `slate-200` fill the
  new grey is 4.33, so captions there use `slate-500` (5.49).
- **Purple:** 381 uses in 103 files act as a second accent. Pointing `purple` at
  the brand values changes them together. Some need fixing by hand: 14 places
  with white text on purple, 7 with white text on a light brand fill, about 55
  with dark brand or purple text (today's `text-brand-600` fails on cards too),
  and the purple "shipped" order status, which must not turn orange.
- **Status colours:** success `#74c4a1` (8.61), warning `#e0ab45` (8.54), danger
  `#e67a71` (6.26), as text on a dim tint. `Badge` already uses tints. Light
  pills such as `bg-green-100` move to it. Solid fills are checked one by one,
  because some are meaningful (a progress bar, a destructive button).
- **Charts:** colours are hardcoded in 4 chart files, so they're changed by
  hand. Series must still be easy to tell apart.
- **Not changed:** colours owners choose themselves, such as agency branding
  (`#7c3aed` by default), brand setup, storefront themes and the design editor's
  own palette.

### Type and shape
- **Fonts:** keep Inter and add Space Grotesk (500, 600, 700) for headings, big
  numbers and codes. **Use the repo's existing method:** a runtime Google Fonts
  link through `buildGoogleFontsUrl`. The build-time option (`next/font`) was
  removed because a Google outage broke the whole build. Space Grotesk is added
  in the dashboard and chat layouts, not the root layout, so customers' stores
  don't download it.
- It becomes a new `font-display` class. `font-heading` already belongs to the
  landing page and stays as it is. Hindi text uses the device's font, as it
  would today; Phase 1 checks how Hindi and ₹ look.
- **Shape:** cards 10px, buttons and inputs 7–8px, code badges 5px. Flat
  surfaces with thin borders instead of shadows and button gradients.
- **Motion:** 180ms fade, switched off for people who prefer reduced motion.
  Keyboard focus is always visible.

---

## 4. Shared components

| Part | Today | Change |
|---|---|---|
| Buttons | `buttonClasses.ts`, plus `.btn-*` classes in a few files | Restyle both so they match. `buttonClasses` stays out of client files: moving it there once caused a production error |
| Cards | `.card` (about 155 files) and `Card` | Restyle both together |
| Pills | `Badge` (1 file), `.badge` and many hand-made ones | Add the dot; move hand-made pills page by page |
| Stat tile | `KPICards` (Overview) only | New shared `StatTile`: label, number and change. **The change shows only when there's real data to compare** |
| Table rows | 9 files | Shared row and hover style; wide tables scroll on phones |
| Inputs | `.input`, `Input`, `Select`, `Textarea` | Restyle and check text on the white inputs (`bg-white text-slate-50`) |
| Nav | `Sidebar`, `NavTree`, `TopBar`, `MobileTabBar`, `MainMenuPanel` | Styling only; `navTree.ts` and `navGroups.tsx` are **not touched** |
| Approval cards | Approvals page and chat cards | New style. **The Approvals page shows no codes today**, so adding the CODE badge is a small content change (decision C). It would reuse the existing `approvalCode`, so it always matches WhatsApp |
| Chat drawer | `MasterBrainWidget`, already on every dashboard page | Restyle it. **No second chat** |

Not copied from the mockup: its page names, menu, sample numbers and "Suggested
next steps" list. Those would be new content.

---

## 5. Website or Instagram filter

**No migration needed.** The data exists, but in **two different columns**. The
brief names only the first:

| List | Column | Meaning |
|---|---|---|
| Products | `products.sales_channel` (migration 249, checked live) | where it's **sold**: `both`, `website`, `instagram` |
| Orders | `orders.channel` (already used by live Instagram orders) | where it **came from**: `website`, `instagram`; `facebook` is allowed, but nothing creates it today |

**Products: All · Website · Instagram**
- Website and Instagram each include "both" products, using the existing
  `soldOn()` rule. A filter that hid "both" products would look as if they had
  been taken off sale.
- Every row already has a "Sold on" dropdown, so that is its channel label.
- **Drag to reorder is off while a filter is on.** It works by position in the
  full list, so dragging in a filtered list would move the **wrong products** and
  save that order. A short note explains why.
- Changing a product's channel can make it leave the current filter. A note says
  where it went, so it doesn't look deleted.
- Instagram Store opens on Instagram; Website & Products opens on All.

**Orders: All · Website · Instagram**
- **Filtered on the server.** The page loads only the latest 200 orders, so
  filtering in the browser could hide older Instagram orders and look complete.
- Every order gets a label. Today only Instagram orders have one. A Facebook
  order, if one ever appears, shows under All with its own label.
- The 30-day summary keeps showing both channels side by side.
- If the list can't load, it says so. Today that can look like "no orders yet".

---

## 6. Phases

Your three phases are right, with two changes: protecting the customer pages
comes first, and the filter ships separately. A behaviour change shouldn't be
hidden inside a restyle, and either can then be undone without the other.

| Phase | Work | Hours |
|---|---|---|
| **0** | Trace public pages, add the `classic` palette and its test, and save "before" screenshots. **Nothing should look different** | 2–3 |
| **1** | Colours, fonts, shared components, nav styling, purple, charts and the contrast fixes above | 10–13 |
| **2a** | Website/Instagram filter | 2–3 |
| **2b** | Layout polish: Overview, Products, Orders, Instagram Store, Approvals, chat | 8–10 |
| **3** | Remaining pages, in batches | 14–20 |

**About 36–49 hours in total.** Each phase is its own commit or commits. Phases
0 and 1 stay on a branch until you approve the look, because Phase 1 changes
almost every screen. Phase 1 can be released on its own.

### Checks for every phase
- `tsc --noEmit`, `vitest run` and `next build`, with exit codes pasted.
- Existing tests stay as strict as they are. A failure comes to you first.
- **New tests, each with a mutation check:**
  - the contrast of the colour pairs above, calculated from the real config
  - customer-facing files can't use dashboard colours
  - for the filter: "both" products appear under each channel, reordering is off
    while filtered, and orders are filtered on the server
- These tests can't see a broken layout. That needs the screen check below.

---

## 7. Screens to check by hand after Phase 1

Each is checked on desktop and at phone width (375px), with loading, empty and
error states where they can be reached. **Anything not opened is listed as not
checked.** Checking needs you to sign in; nothing is sent, approved or saved.

1. **Daily:** overview, chat (new, existing and with approval cards), chat
   drawer, tasks, approvals, business, tools, and the sidebar and mobile bar
   (open, closed and active)
2. **Store:** all 7 Website & Products tabs, all 4 Instagram Store tabs,
   complaints, refunds, affiliate marketing, audience
3. **Customers:** all 6 Leads & CRM tabs, a lead's page, crm-marketing,
   appointments, pipeline, queue, calls, retention
4. **Marketing:** all 7 Marketing tabs, calendar, autopilot,
   marketing-automation, campaign-groups, ads (main, campaigns, creative, full
   launch), paid ads, retargeting, optimization
5. **Content and creative:** content, social, email, WhatsApp, SEO, graphic
   design, design-edit, the design editor, video, 3D studio, creative studio,
   brand, influencer
6. **Insights:** all 6 Insights tabs, analytics, reports, research, research
   agent, competitor intel, strategy, growth advisor, CRO, business memory, AI
   quality, master brain
7. **Account:** settings (automation, brand, Facebook connection, integrations,
   knowledge base, security), assets, team, billing and plans, audit log, all 5
   agency pages and one client's page, calling (main, setup, test), and admin
   (invoices, spend)
8. **Hawlai's own screens:** login, signup, invite, every onboarding step,
   team-tasks
9. **Must look the same as before:** landing page, a store (home, inner page,
   product, cart, checkout), a landing page (`/p`), booking, report, `/seo`,
   affiliates, collabs, privacy policy, unsubscribe, and the cookie banner

---

## 8. Decisions needed

- **A. Navigation:** keep both real navs as they are (recommended)? Reducing
  them to five items would be a separate navigation project, with a mapping
  first.
- **B. Buttons:** deep orange `#b8511f` with white text (recommended), or bright
  `#e2793f` with near-black text? White on the bright orange isn't an option.
- **C. Codes on the Approvals page:** add them (recommended)?
- **D. Hawlai's landing page:** keep its current look (recommended) and redesign
  it separately, or change its accent to orange now?
- **E. Phases:** 0 → 1 → your approval → 2a → 2b → 3 (recommended)?
