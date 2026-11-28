// THE canonical answer to "what does this business actually sell, charge
// and say about itself" — for every AI-facing path, text and image alike.
//
// WHY THIS EXISTS: CRO told candle_by_qaaf to publish "Loved by 500+
// homes across India" (one order on record) and "free shipping" (flat
// ₹60). Content Marketing said the same. Generated images showed the
// wrong product category entirely. All three trace to the same root: a
// dozen code paths each fetched "the business" their own way — some
// with products, most with only a category word, images with nothing at
// all — so fixing one surface never fixed the others.
//
// Everything is gathered here, once, from the tables that hold the real
// thing: the live site, the products table (with photos and stock), live
// discount codes (using checkout's own liveness rule), the shipping
// settings checkout charges from, real order and lead counts, the
// owner's Business Knowledge and their brand identity.
//
// getBusinessContext (chat, calls, DMs) is built on top of this;
// claimCheck.ts checks generated copy against it; imageBrief.ts anchors
// generated pictures to it.

import { formatBrandVoiceSection, type BrandVoiceProfile } from "@/lib/agents/brandVoice";
import { businessDisplayName } from "@/lib/business/displayName";
import { discountUsable } from "@/lib/discounts";
import { hawlaiProductUrl } from "@/lib/ads/productSource";
import { effectiveBusinessModels, describeBusinessModels, type BusinessModel } from "@/lib/business/businessModel";
import { bookingPageUrl, formatDuration, isService } from "@/lib/catalog/catalogItem";
import { readSalesChannel, soldOn, type SalesChannel } from "@/lib/catalog/salesChannel";
export { factsSoldOn } from "@/lib/catalog/salesChannel";
import { isFactCategory } from "@/lib/business/businessStory";
import { splitStories, withheldNote } from "./personalStories";
// Which recorded rows a prompt may use: the founder's rule that story
// text stays out of customer copy, applied to the INPUT.
import { rowsForPrompt } from "@/lib/content/storyRows";
import { seasonFor, formatSeason, outOfSeasonFestival, indiaToday, SEASON_TRUTH_RULE, type Season, type SeasonalEventRow } from "@/lib/expertise/seasonalCalendar";
import { TEXT_PROPS, machineWroteProp } from "@/lib/pages/provenance";
import { countsAsLead } from "@/lib/analytics/orderLinkage";
import { KNOWLEDGE_NOTE_CHARS, KNOWLEDGE_NOTES_SHOWN } from "@/lib/knowledge/noteShape";
import { EMPTY_PROGRESS, readProgress, unansweredNote, weakNoteWarning, type InterviewProgress } from "@/lib/onboarding/interviewProgress";

type Row = Record<string, any>;

export type SitePage = {
  slug: string;
  title: string;
  pageType: string | null;
  headings: string[];
  paragraphs: string[];
  buttons: string[];
  metaDescription: string | null;
  hasShareImage: boolean;
};

/**
 * A catalogue item as every path should see it — one shape, one set of
 * rules. Products and services both (migration 188); `kind` says which.
 */
export type CatalogProduct = {
  id: string | null;
  name: string;
  /** "service" is booked, not bought or shipped. Missing means product. */
  kind?: "product" | "service";
  /** A service's length, when the owner gave one. */
  durationMinutes?: number | null;
  /** A service's own booking link, when the owner gave one. */
  bookingUrl?: string | null;
  price: number;
  description: string | null;
  /** Real uploaded photo URLs. The first one is what an image model is shown. */
  images: string[];
  /** null = untracked / unlimited stock. 0 = genuinely out of stock. */
  inventory: number | null;
  category: string | null;
  active: boolean;
  /** Where it is sold (migration 249). Missing reads as "both". */
  salesChannel?: SalesChannel;
};

export type KnowledgeFact = {
  category: string;
  title: string;
  content: string;
  /**
   * The owner has confirmed she has the third party's permission to use
   * this in public marketing copy (business_knowledge.public_use_consent).
   *
   * Only ever set by her answering that question. Default false, and a
   * row that needs it and has not got it is withheld from generation
   * (src/lib/claims/personalStories.ts).
   */
  consented?: boolean;
  /**
   * The owner marked this note internal (migration 229) — never shown
   * to a customer, never used in generated copy. Set by her alone on
   * the Business Knowledge page; nothing infers it.
   */
  internalOnly?: boolean;
  /**
   * The interview asked for something checkable, the owner answered
   * twice without one, and the answer was stored anyway — the founder's
   * decision of 7 November 2026: store and flag, never block
   * (business_knowledge.is_weak, migration 222).
   *
   * These notes are still shown, because they are still the owner's own
   * words. What changes is that the prompt is told they are thin, so
   * they are not repeated as facts or turned into claims.
   */
  weak?: boolean;
};

/** How the business sounds and looks — the owner's own brand decisions. */
export type BrandIdentity = {
  tone: string | null;
  voice: BrandVoiceProfile | null;
  persona: Row | null;
  language: string | null;
  pillars: string[];
  description: string | null;
  colors: { name: string; hex: string; role: string }[];
  logoUrl: string | null;
};

export type BusinessFacts = {
  businessName: string;
  /** "business" when the owner hasn't set one — never a guessed industry. */
  category: string;
  categoryKnown: boolean;
  /** How the business makes money (lib/business/businessModel.ts) — declared by the owner, or guessed from the catalogue. */
  businessModels: { models: BusinessModel[]; inferred: boolean };
  city: string | null;
  site: { url: string; published: boolean; pages: SitePage[] } | null;
  home: SitePage | null;
  products: CatalogProduct[];
  offers: { code: string; label: string; percent: number | null; flat: number | null }[];
  shipping: { mode: string; rate: number | null; freeThreshold: number | null } | null;
  last30: {
    views: number;
    chatOpens: number;
    leads: number;
    orders: number;
    abandonedCarts: number;
    /** orders / views — null when there's too little traffic for it to mean anything */
    conversionRate: number | null;
    cartAbandonmentRate: number | null;
  };
  allTime: { paidOrders: number; leads: number };
  /** Owner-entered Business Knowledge — things the owner states about their own business. */
  ownerFacts: KnowledgeFact[];
  /**
   * Which interview questions this business has answered (I5).
   *
   * Carried on the facts rather than fetched by each caller, because
   * the one thing every caller needs to know is how much of what it is
   * reading is the whole story.
   */
  interview?: InterviewProgress;
  brand: BrandIdentity;
  /** Brand messaging pillars, kept at the top level because copy checks read them constantly. */
  pillars: string[];
  /**
   * The real, working addresses of the storefront and its products — the
   * ONLY links copy may contain. Null / empty while the site isn't
   * published, because a link to it would lead nowhere.
   *
   * Why this exists: with no store URL in the facts, the AI wrote a promo
   * email whose button pointed to "candlebyqaaf.com/products/lavender-candle"
   * — a domain that does not exist — while the real store was
   * hawlai.online/site/candle-by-qaaf.
   */
  links: {
    store: string | null;
    products: { name: string; url: string }[];
    /** The business's own booking page (/book/[slug]), when it has one. */
    booking?: string | null;
  };
  /**
   * Where today sits in India's festival calendar, and anything on the
   * live site still selling a festival that's over. See
   * lib/expertise/seasonalCalendar.ts.
   */
  season: Season;
  /** Facts that couldn't be read — stated as unknown to the model, never guessed. */
  unreadable: string[];
};

/** Orders that represent real, paid business — the same statuses campaign attribution counts. */
export const PAID_ORDER_STATUSES = new Set(["confirmed", "shipped", "delivered"]);

/** What a business is called when the owner hasn't said. Never "car dealership". */
export const UNKNOWN_CATEGORY = "business";

/** One column list, so every path sees the same product fields. */
export const CATALOG_COLUMNS = "id, name, kind, duration_minutes, booking_url, price, description, images, inventory_count, category, is_active, order_index, sales_channel";

function imageList(images: unknown): string[] {
  return Array.isArray(images) ? images.filter((i): i is string => typeof i === "string" && i.trim().length > 0).map((i) => i.trim()) : [];
}

export function toCatalogProduct(row: Row): CatalogProduct {
  return {
    id: row.id ?? null,
    name: String(row.name ?? "").trim(),
    kind: row.kind === "service" ? "service" : "product",
    durationMinutes: row.duration_minutes == null ? null : Number(row.duration_minutes),
    bookingUrl: row.booking_url ?? null,
    price: Number(row.price ?? 0),
    description: row.description ?? null,
    images: imageList(row.images),
    inventory: row.inventory_count == null ? null : Number(row.inventory_count),
    category: row.category ?? null,
    active: row.is_active !== false,
    salesChannel: readSalesChannel(row.sales_channel),
  };
}

/**
 * The product catalogue, for paths that need only that (a DM auto-reply,
 * a product ad, a pitch deck) rather than the whole fact set. Same
 * columns, same shape, same active rule as gatherBusinessFacts.
 */
export async function fetchCatalog(
  supabase: any,
  dealershipId: string,
  opts: { limit?: number; includeInactive?: boolean } = {}
): Promise<CatalogProduct[]> {
  let query = supabase.from("products").select(CATALOG_COLUMNS).eq("dealership_id", dealershipId);
  if (!opts.includeInactive) query = query.eq("is_active", true);
  const { data, error } = await query.order("order_index", { ascending: true }).limit(opts.limit ?? 40);
  if (error) {
    console.error("[business-facts] catalog unreadable:", error.message);
    return [];
  }
  return (data ?? []).map(toCatalogProduct);
}

/** Products whose name contains `term` — how a person names a product in chat. */
export function matchProducts(products: CatalogProduct[], term: string): CatalogProduct[] {
  const needle = String(term ?? "").trim().toLowerCase();
  if (!needle) return [];
  return products.filter((p) => p.name.toLowerCase().includes(needle));
}

/** The owner's own stated facts (Business Knowledge). */
export async function fetchKnowledgeFacts(supabase: any, dealershipId: string): Promise<KnowledgeFact[]> {
  const { data } = await supabase.from("business_knowledge").select("category, title, content, public_use_consent, is_weak, internal_only").eq("dealership_id", dealershipId).eq("is_active", true);
  return (data ?? []).filter((k: Row) => k?.title || k?.content).map(toKnowledgeFact);
}

/**
 * One row, one shape.
 *
 * This existed inline in two places and they drifted the moment the
 * consent column arrived: one mapped it to `consented`, the other
 * returned the raw row, and tests/canonicalFacts caught the two readers
 * of one table disagreeing. Which is what that test is for.
 */
function toKnowledgeFact(k: Row): KnowledgeFact {
  return {
    category: String(k.category ?? ""),
    title: String(k.title ?? ""),
    content: String(k.content ?? ""),
    consented: k.public_use_consent === true,
    // STRICTLY true, like every other flag of this kind in this
    // codebase: a missing column on an older row must read as "not
    // known to be thin", never as thin.
    weak: k.is_weak === true,
    // Migration 229. Strictly true as well — but note the direction is
    // the opposite of the others: a row whose flag cannot be read stays
    // customer-facing, which is how it behaved yesterday. Making an
    // unreadable column mean "internal" would silently empty the
    // agent's answers the day the read failed.
    internalOnly: k.internal_only === true,
  };
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

const LEGACY_HEADING_KEYS = ["headline", "heading", "title"];
const LEGACY_TEXT_KEYS = ["subheadline", "body", "text", "description", "subtitle"];
const LEGACY_BUTTON_KEYS = ["ctaText", "buttonText", "cta"];

/**
 * The words on a page, from its block tree.
 *
 * Block-builder pages keep a Heading's words in props.text, a Text
 * block's in props.html, a Button's in props.label, and forms / product
 * grids in props.heading. Pages from before the block builder store
 * flat fields (headline, subheadline, ctaText…), so both are read.
 */
export function blocksText(blocks: unknown): { headings: string[]; paragraphs: string[]; buttons: string[] } {
  const out = { headings: [] as string[], paragraphs: [] as string[], buttons: [] as string[] };
  const add = (list: string[], value: unknown, html = false) => {
    if (typeof value !== "string") return;
    const t = html ? stripHtml(value) : value.replace(/\s+/g, " ").trim();
    if (t) list.push(t);
  };
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!node || typeof node !== "object") return;
    const b = node as Row;
    if (b.props && typeof b.props === "object") {
      add(out.headings, b.props.text);
      add(out.headings, b.props.heading);
      add(out.paragraphs, b.props.html, true);
      add(out.buttons, b.props.label);
    } else {
      for (const k of LEGACY_HEADING_KEYS) add(out.headings, b[k]);
      for (const k of LEGACY_TEXT_KEYS) add(out.paragraphs, b[k], true);
      for (const k of LEGACY_BUTTON_KEYS) add(out.buttons, b[k]);
    }
    walk(b.children);
  };
  walk(blocks);
  return out;
}

/**
 * Whether a page shows anything at all.
 *
 * Beside blocksText because it is the same problem: a block keeps its
 * picture in props.url, and code that reads a block's own keys sees only
 * `id` and `type`. The SEO health check did exactly that and told every
 * block-built page it had no visual.
 */
/**
 * Only the blocks the owner wrote or edited.
 *
 * props._source is "generated" on everything websiteBuilderAgent
 * produced and is cleared when the owner rewrites that block's words
 * (migration 206). A page from before either existed has no mark at all,
 * which counts as the owner's: their site predates this and guessing
 * against them would strip copy they have lived with.
 */
export function ownerWritten(sections: unknown, pageSource?: string | null): unknown {
  const keep = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(keep).filter((n) => n !== null);
    if (!node || typeof node !== "object") return null;
    const b = node as Row;
    const children = b.children ? keep(b.children) : undefined;
    const hasKeptChildren = Array.isArray(children) && children.length > 0;

    if (!b.props || typeof b.props !== "object") {
      // A BLOCK FROM BEFORE THE BLOCK BUILDER — no props object, so no
      // per-prop mark can exist on it.
      //
      // It used to be returned WHOLE, which made this whole function a
      // no-op for any page the bulk block migration never converted:
      // blocksText reads a legacy block's `headline` and `subheadline`
      // directly (see its else branch), so that text went back into
      // knownText as the business's own words however the page was
      // marked. Found 22 November 2026 while closing the evidence gate.
      //
      // The page's own `content_source` is the only authority there is
      // for these lines, which is exactly the fallback machineWroteProp
      // applies per prop. Unmarked page: left alone, their own site,
      // which they have lived with.
      if (pageSource !== "generated") return { ...b, ...(children ? { children } : {}) };
      // The block is KEPT and only its words are dropped, rather than
      // returned as null: every other reader of this function cares
      // about structure, and blocksText is the one that reads text.
      const flat: Row = { ...b };
      for (const key of [...LEGACY_HEADING_KEYS, ...LEGACY_TEXT_KEYS, ...LEGACY_BUTTON_KEYS]) delete flat[key];
      return { ...flat, ...(children ? { children } : {}) };
    }

    // PER PROP, NOT PER BLOCK. This used to keep a whole block whose
    // `_source` was anything but "generated" — so a block the owner had
    // edited in Website Builder contributed ALL its text as evidence,
    // including the paragraph Hawlai wrote beside the heading they
    // changed. A machine-written line then vouched for itself, which is
    // the loop Stage 1 broke (src/lib/pages/provenance.ts).
    const props = b.props as Row;
    const kept: Row = { ...props };
    let anyKept = false;
    for (const prop of TEXT_PROPS) {
      if (typeof props[prop] !== "string") continue;
      // Dropped only when HAWLAI wrote it. A block with no mark at all
      // predates the marking entirely: that is the owner's own site,
      // which they have lived with, and guessing against them would
      // strip copy they never asked anyone to check.
      if (machineWroteProp(props, prop, pageSource)) delete kept[prop];
      else anyKept = true;
    }
    if (!anyKept && !hasKeptChildren) return null;
    return { ...b, props: kept, ...(children ? { children } : {}) };
  };
  const out = keep(sections);
  return Array.isArray(out) ? out : [];
}

export function blocksHaveImage(blocks: unknown): boolean {
  let found = false;
  const looksLikeImageKey = (key: string) => /^(url|src|image|imageurl|backgroundimage|heroimageurl|logourl|photo)$/i.test(key.replace(/[_-]/g, ""));
  const walk = (node: unknown): void => {
    if (found || !node) return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (typeof node !== "object") return;
    const b = node as Row;
    const hasProps = b.props && typeof b.props === "object";
    const props = (hasProps ? b.props : b) as Row;
    for (const [key, value] of Object.entries(props)) {
      if (typeof value !== "string" || !value.trim()) continue;
      // A block declares its type, so "url" on an image or video block
      // is a picture while "url" anywhere else might be a link.
      const typed = hasProps && (b.type === "image" || b.type === "video") && (key === "url" || key === "src");
      if (typed || (!hasProps && looksLikeImageKey(key))) {
        found = true;
        return;
      }
      if (hasProps && looksLikeImageKey(key) && key !== "url") found = true;
    }
    walk(b.children);
  };
  walk(blocks);
  return found;
}

function brandIdentity(profile: Row | null, kit: Row | null): BrandIdentity {
  const colors = Array.isArray(kit?.kit?.colors)
    ? kit!.kit.colors
        .filter((c: any) => c && typeof c.hex === "string")
        .map((c: any) => ({ name: String(c.name ?? ""), hex: String(c.hex), role: String(c.role ?? "") }))
    : [];
  return {
    tone: profile?.tone_of_voice ?? null,
    voice: (profile?.brand_voice as BrandVoiceProfile) ?? null,
    persona: profile?.target_persona && typeof profile.target_persona === "object" ? profile.target_persona : null,
    language: profile?.preferred_language ?? null,
    pillars: Array.isArray(profile?.messaging_pillars) ? profile!.messaging_pillars.filter((p: unknown) => typeof p === "string") : [],
    description: profile?.business_description ?? null,
    colors,
    logoUrl: kit?.logo_url ?? null,
  };
}

export async function gatherBusinessFacts(supabase: any, dealershipId: string): Promise<BusinessFacts> {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const unreadable: string[] = [];

  // Every read checked. A failed read becomes "unknown" in the prompt —
  // never an empty list the model would read as "this business has no
  // products / no orders".
  async function read<T>(label: string, query: PromiseLike<{ data: any; error: any }>, empty: T): Promise<T> {
    const { data, error } = await query;
    if (error) {
      unreadable.push(label);
      console.error(`[business-facts] ${label} unreadable:`, error.message);
      return empty;
    }
    return (data ?? empty) as T;
  }

  const today = indiaToday();
  const [dealership, website, products, offers, events, orders, leads, carts, knowledge, brandProfile, brandKit, interviewRows, festivals] = await Promise.all([
    read<Row | null>("business details", supabase.from("dealerships").select("*").eq("id", dealershipId).maybeSingle(), null),
    read<Row | null>(
      "website",
      supabase.from("websites").select("id, slug, published, shipping_mode, shipping_rate, shipping_free_threshold").eq("dealership_id", dealershipId).maybeSingle(),
      null
    ),
    read<Row[]>("products", supabase.from("products").select(CATALOG_COLUMNS).eq("dealership_id", dealershipId).eq("is_active", true).order("order_index", { ascending: true }).limit(25), []),
    read<Row[]>("offers", supabase.from("discount_codes").select("code, discount_type, value, min_order_value, max_uses, used_count, expires_at, is_active").eq("dealership_id", dealershipId).eq("is_active", true), []),
    read<Row[]>("visitor data", supabase.from("page_events").select("event_type").eq("dealership_id", dealershipId).eq("is_internal", false).gte("created_at", since), []),
    read<Row[]>("orders", supabase.from("orders").select("status, created_at").eq("dealership_id", dealershipId), []),
    read<Row[]>("leads", supabase.from("leads").select("id, merged_into_lead_id, is_test").eq("dealership_id", dealershipId), []),
    read<Row[]>("abandoned carts", supabase.from("abandoned_carts").select("id").eq("dealership_id", dealershipId).gte("created_at", since), []),
    read<Row[]>("business knowledge", supabase.from("business_knowledge").select("category, title, content, public_use_consent, is_weak, internal_only").eq("dealership_id", dealershipId).eq("is_active", true), []),
    read<Row | null>("brand profile", supabase.from("brand_profiles").select("*").eq("dealership_id", dealershipId).maybeSingle(), null),
    read<Row | null>("brand kit", supabase.from("brand_kits").select("*").eq("dealership_id", dealershipId).maybeSingle(), null),
    // HOW MUCH OF THE INTERVIEW IS ANSWERED (I5, migration 222).
    //
    // Read here rather than computed anywhere else, because this is the
    // only place that knows what a generator is about to be shown. A
    // half-filled record looks complete from in here — knownText reads
    // what is present and cannot know what the owner never reached —
    // and the gaps are exactly where a model invents.
    read<Row[]>("interview progress", supabase.from("interview_answers").select("question_key, status, attempts, weak").eq("dealership_id", dealershipId), []),
    // Platform-wide, not per business. A window around today is enough
    // for "just ended" through "plan ahead", plus the last loaded date.
    read<SeasonalEventRow[]>(
      "festival dates",
      supabase.from("seasonal_events").select("name, event_date, lead_time_days").gte("event_date", addDaysYmd(today, -120)).order("event_date", { ascending: true }).limit(200),
      []
    ),
  ]);

  let pages: SitePage[] = [];
  if (website?.id) {
    const rows = await read<Row[]>(
      "website pages",
      supabase.from("website_pages").select("slug, title, page_type, meta_description, og_image_url, sections, order_index, content_source").eq("website_id", website.id).order("order_index", { ascending: true }),
      []
    );
    // THE MACHINE'S OWN WRITING IS NEVER EVIDENCE — not before the
    // review, not after it.
    //
    // The loop this closes: the claims guard checks copy against what
    // the business says about itself, and that included its website —
    // which websiteBuilderAgent wrote. So an invented line became the
    // proof that approved the same line everywhere else.
    //
    // UNTIL 22 NOVEMBER 2026 this exclusion was GATED on
    // dealerships.claims_reviewed_at, and the reasoning written here was
    // that excluding it earlier "would silently strip copy they have
    // never been shown and cannot put back". That trade was the wrong
    // way round. The cost of waiting is that an unreviewed site keeps
    // vouching for its own invented claims, which is the failure this
    // whole directory exists for; the cost of not waiting is a draft
    // sentence the owner can ask for again. Confirmed live the same day:
    // this business has never completed the review, so the gate had
    // never once closed, and "No synthetic shortcuts." has sat on its
    // home page since 20 September backing itself.
    //
    // THE PAGE'S OWN MARK IS PASSED, and without it this change is a
    // no-op for exactly the site that prompted it. These blocks predate
    // per-block marking: they carry no `_source` at all, so reading the
    // block alone makes the copy the owner's. website_pages
    // .content_source is the authority Hawlai actually has for those
    // rows — the same argument machineWroteProp records for 3 October,
    // and siteClaimsReview has passed it all along while this reader
    // did not.
    pages = rows.map((p) => ({
      slug: p.slug,
      title: p.title,
      pageType: p.page_type ?? null,
      ...blocksText(ownerWritten(p.sections, p.content_source ?? null)),
      metaDescription: p.meta_description ?? null,
      hasShareImage: Boolean(p.og_image_url),
    }));
  }
  const home = pages.find((p) => p.slug === "home" || p.pageType === "home") ?? pages[0] ?? null;

  // Checkout's own rule for whether a code is live (discounts.ts), not a
  // second copy of it — so copy can't advertise a code checkout refuses.
  const liveOffers = offers
    .filter((o) => discountUsable(o).ok)
    .map((o) => {
      const value = Number(o.value);
      const percent = o.discount_type === "percentage" ? value : null;
      const flat = o.discount_type === "percentage" ? null : value;
      const label = `${percent !== null ? `${value}% off` : `₹${value} off`}${o.min_order_value ? ` on orders above ₹${Number(o.min_order_value)}` : ""}`;
      return { code: String(o.code), label, percent, flat };
    });

  const views = events.filter((e) => e.event_type === "view").length;
  const orders30 = orders.filter((o) => o.status !== "cancelled" && o.created_at >= since).length;
  const cartCount = carts.length;
  const category = String(dealership?.business_category ?? "").trim();
  const brand = brandIdentity(brandProfile, brandKit);

  const season = seasonFor(festivals, today);
  // Only the published site: a draft page reaches no customer.
  if (website?.published) {
    for (const page of pages) {
      for (const text of [...page.headings, ...page.buttons, ...page.paragraphs]) {
        const hit = outOfSeasonFestival(text, festivals, today);
        if (hit && !season.outOfSeason.some((o) => o.where === `the ${page.title || page.slug} page` && o.festival === hit.festival)) {
          season.outOfSeason.push({ ...hit, where: `the ${page.title || page.slug} page`, text });
        }
      }
    }
  }

  return {
    // As a person reads it — "Candle by Qaaf", never the "candle_by_qaaf"
    // handle the account was created with.
    businessName: businessDisplayName(dealership?.dealership_name),
    category: category || UNKNOWN_CATEGORY,
    categoryKnown: Boolean(category),
    businessModels: effectiveBusinessModels(dealership?.business_models, {
      productCount: products.filter((p) => p.kind !== "service").length,
      serviceCount: products.filter((p) => p.kind === "service").length,
    }),
    city: dealership?.city ?? null,
    site: website ? { url: `/site/${website.slug}`, published: Boolean(website.published), pages } : null,
    home,
    products: products.map(toCatalogProduct),
    offers: liveOffers,
    shipping: website
      ? { mode: website.shipping_mode ?? "free", rate: website.shipping_rate != null ? Number(website.shipping_rate) : null, freeThreshold: website.shipping_free_threshold != null ? Number(website.shipping_free_threshold) : null }
      : null,
    last30: {
      views,
      chatOpens: events.filter((e) => e.event_type === "chat_open").length,
      leads: events.filter((e) => e.event_type === "form_submit").length,
      orders: orders30,
      abandonedCarts: cartCount,
      conversionRate: views >= 10 ? Math.round((orders30 / views) * 1000) / 10 : null,
      cartAbandonmentRate: orders30 + cartCount >= 5 ? Math.round((cartCount / (orders30 + cartCount)) * 1000) / 10 : null,
    },
    // COUNTED LEADS ONLY. A merged duplicate is not a second person and
    // the owner's own test is not a customer — and this number is the
    // ceiling findUnsupportedClaims judges "hundreds of happy
    // customers" against, so a double count made an unbacked claim
    // easier to pass (src/lib/analytics/orderLinkage.ts).
    allTime: { paidOrders: orders.filter((o) => PAID_ORDER_STATUSES.has(o.status)).length, leads: leads.filter(countsAsLead).length },
    ownerFacts: knowledge.filter((k) => k?.title || k?.content).map(toKnowledgeFact),
    interview: readProgress(interviewRows as any),
    // Always the Hawlai address, never websites.custom_domain: nothing in
    // the app routes a custom domain to the site yet, so a link to one
    // would be a link to nothing.
    links: {
      ...(website?.slug && website.published
        ? {
            store: storefrontUrl(website.slug),
            // NOT an Instagram-only product (migration 249): it has no website
            // page, and its link was sent in a DM on 28 Nov 2026 — to a 404.
            products: products.filter((p) => p.id && soldOn(p.sales_channel, "website")).map((p) => ({ name: String(p.name), url: hawlaiProductUrl(website.slug, String(p.id)) })),
          }
        : { store: null, products: [] }),
      // Works whether or not the website is published.
      booking: bookingPageUrl(dealership?.booking_slug, siteBase()),
    },
    season,
    brand,
    pillars: brand.pillars,
    unreadable,
  };
}

/**
 * The facts, or null if they couldn't be gathered at all. Callers that
 * publish with no human in between treat null as "don't publish".
 */
export async function gatherBusinessFactsSafely(supabase: any, dealershipId: string): Promise<BusinessFacts | null> {
  try {
    return await gatherBusinessFacts(supabase, dealershipId);
  } catch (err: any) {
    console.error("[business-facts] couldn't gather facts:", err?.message);
    return null;
  }
}

/** The storefront's public address — the same base the product links use. */
export function storefrontUrl(slug: string): string {
  return `${siteBase()}/site/${slug}`;
}

export function siteBase(): string {
  return process.env.NEXT_PUBLIC_SITE_URL ?? "https://hawlai.online";
}

/** Items customers buy (and may have shipped). */
export function physicalProducts(f: Pick<BusinessFacts, "products">): CatalogProduct[] {
  return f.products.filter((p) => !isService(p));
}

/** Items customers book. */
export function serviceItems(f: Pick<BusinessFacts, "products">): CatalogProduct[] {
  return f.products.filter((p) => isService(p));
}

/** Where a customer books a service: its own link, else the business's booking page. Null when there's nowhere. */
export function bookingLinkFor(p: CatalogProduct, f: Pick<BusinessFacts, "links">): string | null {
  return p.bookingUrl || f.links?.booking || null;
}

function addDaysYmd(ymd: string, days: number): string {
  return new Date(new Date(`${ymd}T00:00:00Z`).getTime() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function describeShipping(s: BusinessFacts["shipping"]): string {
  if (!s) return "not set up";
  if (s.mode === "free") return "free on every order";
  if (s.mode === "free_above") return `free on orders above ₹${s.freeThreshold ?? "?"}, otherwise ₹${s.rate ?? "?"}`;
  return `₹${s.rate ?? "?"} flat on every order (NOT free)`;
}

export const PRODUCT_DESCRIPTION_CHARS = 100;
export const SERVICE_DESCRIPTION_CHARS = 500;

function describeProduct(p: CatalogProduct): string {
  const bits = [`${p.name} — ₹${p.price}`];
  if (isService(p)) {
    const d = formatDuration(p.durationMinutes);
    if (d) bits.push(`(${d})`);
  }
  // A product's description is flavour and 100 characters is plenty. A
  // service's carries the terms copy must get right — what attendees take
  // home and when, what's included — so it gets room (2026-09-18: a
  // workshop caption promised a candle to take home from a 90-minute
  // session whose candles set for 24 hours).
  if (p.description) bits.push(`(${p.description.slice(0, isService(p) ? SERVICE_DESCRIPTION_CHARS : PRODUCT_DESCRIPTION_CHARS)})`);
  if (!isService(p) && p.inventory === 0) bits.push("(out of stock)");
  return bits.join(" ");
}

/** The catalogue lines: products and services listed separately, so copy never offers to ship a haircut. */
function catalogueLines(f: BusinessFacts, describe: (p: CatalogProduct) => string): string[] {
  const goods = physicalProducts(f);
  const services = serviceItems(f);
  if (!goods.length && !services.length) return ["What it offers: nothing listed in the catalogue yet."];
  const lines: string[] = [];
  if (goods.length) lines.push(`Products (${goods.length}): ${goods.map(describe).join("; ")}`);
  if (services.length) lines.push(`Services (${services.length}, booked — not bought or shipped): ${services.map(describe).join("; ")}`);
  return lines;
}

/** How the business describes itself — used wherever "what do they sell" must be stated plainly. */
export function describeBusiness(f: BusinessFacts): string {
  if (!f.categoryKnown) {
    if (!f.products.length) return `"${f.businessName}"`;
    const verb = physicalProducts(f).length ? "sells" : "offers";
    return `"${f.businessName}", which ${verb} ${f.products.slice(0, 3).map((p) => p.name).join(", ")}`;
  }
  return `"${f.businessName}", a ${f.category} business${f.city ? ` in ${f.city}` : ""}`;
}

/** The VERIFIED FACTS block for CRO — site structure first, since CRO is about the page. */
export function formatFactsForPrompt(f: BusinessFacts): string {
  const lines: string[] = [`VERIFIED FACTS about "${f.businessName}" (${f.category}):`];
  if (f.site) {
    lines.push(`Live website: ${f.site.url} — ${f.site.published ? "published" : "not published yet"}, ${f.site.pages.length} page(s).`);
    if (f.home) {
      lines.push(`Home page headline: ${f.home.headings[0] ? `"${f.home.headings[0]}"` : "(none)"}`);
      if (f.home.paragraphs[0]) lines.push(`Home page copy: "${f.home.paragraphs.slice(0, 2).join(" ").slice(0, 400)}"`);
      if (f.home.buttons.length) lines.push(`Home page buttons: ${f.home.buttons.map((b) => `"${b}"`).join(", ")}`);
      if (f.home.headings.length > 1) lines.push(`Other home page headings: ${f.home.headings.slice(1, 6).map((h) => `"${h}"`).join(", ")}`);
    }
  } else {
    lines.push("Live website: none built yet.");
  }
  lines.push(...catalogueLines(f, (p) => `${p.name} — ₹${p.price}`));
  lines.push(f.offers.length ? `Active discount codes: ${f.offers.map((o) => `${o.code} (${o.label})`).join("; ")}` : "Active discount codes: none.");
  if (physicalProducts(f).length) lines.push(`Shipping: ${describeShipping(f.shipping)}.`);
  const l = f.last30;
  lines.push(
    `Last 30 days: ${l.views} page views, ${l.chatOpens} chat opens, ${l.leads} leads captured, ${l.orders} orders, ${l.abandonedCarts} abandoned carts.` +
      (l.conversionRate !== null ? ` View-to-order conversion: ${l.conversionRate}%.` : " Too little traffic for a reliable conversion rate.") +
      (l.cartAbandonmentRate !== null ? ` Cart abandonment: ${l.cartAbandonmentRate}%.` : "")
  );
  lines.push(`All time: ${f.allTime.paidOrders} paid order(s), ${f.allTime.leads} lead(s).`);
  for (const o of f.season?.outOfSeason ?? []) lines.push(`Out of season: ${o.where} still says "${o.text.slice(0, 80)}" — ${o.festival} was ${o.endedDaysAgo} days ago.`);
  if (f.unreadable.length) lines.push(`Couldn't be read right now (treat as unknown, do not guess): ${f.unreadable.join(", ")}.`);
  return lines.join("\n");
}

/** The VERIFIED FACTS block for marketing copy — what a post, email, message or plan may claim. */
/**
 * WHO IS GOING TO READ THE THING THIS PROMPT PRODUCES.
 *
 * "owner" (the default, and every existing caller) is a draft the owner
 * reviews, so the block carries the track record — how many orders and
 * leads are on file — because the guard needs it to judge a social-proof
 * claim and the owner is entitled to see her own numbers.
 *
 * "customer" is the website chat widget (F-15), where the reader is a
 * visitor. Order and lead counts are the business's internal position
 * and are left out: nothing in a reply to a visitor should depend on
 * knowing them, and the claims guard runs on that reply afterwards
 * anyway. The private-story gate applies in both cases.
 */
export type FactsAudience = "owner" | "customer";

export function formatFactsForCopy(f: BusinessFacts, audience: FactsAudience = "owner"): string {
  const lines: string[] = [`VERIFIED FACTS about ${describeBusiness(f)} — the only things you may state as true:`];
  lines.push(
    f.categoryKnown
      ? `Business category: ${f.category}${f.city ? ` — based in ${f.city}` : ""}`
      : "Business category: NOT SET by the owner — don't assume an industry; write only about the products listed below, and suggest they set their category in Settings."
  );
  const bm = f.businessModels;
  lines.push(
    bm && bm.models.length
      ? `How the business makes money: ${describeBusinessModels(bm.models)}${bm.inferred ? " (guessed from its catalogue — not confirmed by the owner)" : ""}.`
      : "How the business makes money: not set — don't assume it sells products, services or subscriptions beyond what's listed here."
  );
  lines.push(...catalogueLines(f, describeProduct));
  lines.push(f.offers.length ? `Active offers: ${f.offers.map((o) => `code ${o.code} — ${o.label}`).join("; ")}` : "Active offers: none — do not write any discount, sale or offer.");
  // Shipping only means something when something physical is sold.
  if (physicalProducts(f).length) lines.push(`Shipping: ${describeShipping(f.shipping)}.`);
  else if (serviceItems(f).length) lines.push("Shipping: not applicable — nothing physical is sold. Never mention shipping or delivery charges.");
  const booked = serviceItems(f).filter((p) => bookingLinkFor(p, f));
  if (booked.length) lines.push(`Booking links (the ONLY addresses for booking): ${booked.map((p) => `${p.name} — ${bookingLinkFor(p, f)}`).join("; ")}`);
  if (f.links?.store) {
    lines.push(`Store link (the ONLY website address you may use): ${f.links.store}`);
    if (f.links.products.length) lines.push(`Product links: ${f.links.products.map((p) => `${p.name} — ${p.url}`).join("; ")}`);
  } else {
    lines.push("Store link: none — the website isn't published, so do not include any website link at all.");
  }
  if (audience === "owner") {
    lines.push(`Track record: ${f.allTime.paidOrders} paid order(s) and ${f.allTime.leads} lead(s) on record. No ratings or reviews on record.`);
  } else {
    // The visitor must not be told the numbers, and must still be told
    // there is nothing to quote.
    lines.push("No ratings, reviews or customer counts are on record — never state or imply any.");
  }
  // The owner's own story, in full — the specifics that make copy about
  // THIS business impossible to write about any other one. Never truncated
  // to 200 characters the way the other notes are: the detail IS the point.
  // EVERY RECORDED ROW, WHATEVER CATEGORY IT SITS IN (2026-10-15).
  //
  // This used to be `filter(k => k.category === STORY_CATEGORY)`, with a
  // second `!==` branch below it, and the category therefore decided
  // which protections a row received. Three of them only existed on one
  // side:
  //
  //   splitStories      the personalStories consent check
  //   isStoryRow        the owner's story, held back by title
  //   factSentences     the owner's reason-and-feeling sentences, dropped
  //
  // The other branch had none of those, and cut content at
  // `slice(0, 200)` — mid-sentence, so "40 hours burn hota hai" could
  // reach the model as a number with no unit.
  //
  // The founder is about to move nine rows out of `business_story` and
  // into `general` (docs/PLAN-CORE-ARCHITECTURE.md §4.1, migration 209).
  // Under the old split that single UPDATE would have:
  //   - put the "Materials and suppliers" motive sentence back into
  //     every prompt, undoing the fix of 2026-10-11;
  //   - truncated nine fact rows to 200 characters;
  //   - and if the private row had ever been moved by mistake, removed
  //     its consent protection entirely.
  //
  // A row's PROTECTION must not depend on which bucket it happens to
  // sit in. So every row now goes through splitStories, isStoryRow and
  // factSentences, and the SQL becomes safe to run in either order.
  // chatbotAgent, socialManagementAgent and masterBrainV2 already pass
  // their whole knowledge list to splitStories; this was the one place
  // that did not.
  //
  // CATEGORY STILL DECIDES PRESENTATION, and deliberately so.
  // tests/contentQuality.test.ts:164 pins the decision that a recorded
  // FACT row prints uncapped while other knowledge notes are cut to 200
  // characters, and it is right: a returns policy is a note, not a
  // product fact, and it should not be able to crowd out the burn time.
  // So the split below is fact rows vs notes — which the founder's
  // migration 209 moves rows INTO rather than out of — and not
  // story-vs-everything-else.
  const factRows = f.ownerFacts.filter((k) => isFactCategory(k.category));
  const otherNotes = f.ownerFacts.filter((k) => !isFactCategory(k.category));
  // A CUSTOMER'S PRIVATE SITUATION IS NOT MARKETING MATERIAL.
  //
  // This block goes into the prompt IN FULL, never truncated, under
  // "use these specifics" — and it reaches every public-copy generator.
  // One of these rows is a real customer writing that her husband had
  // been in an accident and she lit a candle through the waiting at the
  // hospital. The owner wrote it down because it moved her; it is not
  // hers to publish, and an AEO recommendation had already pointed at it
  // as "genuine content" (src/lib/claims/personalStories.ts).
  // EVERY ROW, not just the fact rows. A customer's private situation
  // is protected wherever the owner happened to file it, and before
  // 2026-10-15 a row outside `business_story` got no consent check at
  // all.
  const { usable: usableAll, withheld: withheldStory } = splitStories(f.ownerFacts);
  const consented = new Set(usableAll);
  const usableStory = factRows.filter((k) => consented.has(k));
  const usableNotes = otherNotes.filter((k) => consented.has(k));
  // THE STORY COMES OUT; THE FACTS STAY (2026-10-11, founder's rule).
  //
  // This block used to read "The owner's own story — use these
  // specifics; they are what makes this business different", and the
  // model did as it was told: a 224-word founder story, then a
  // founder-story line in a welcome email.
  //
  // It is NOT deleted, because for the live business all 14 recorded
  // rows are filed under this category and nine of them hold the
  // product facts — the double-boiler step, the fragrance timing, the
  // 24-hour set, "paraffin-free, soy wax only". `otherFacts` below
  // filters this category out, so this is their only way in.
  //
  // So the STORY rows are held back by title, the owner's reason-and-
  // feeling sentences are dropped from the rows that stay, and what is
  // left is introduced as fact rather than as narrative
  // (src/lib/content/storyRows.ts).
  // 2,600 characters, which is comparable to what the two branches
  // spent before being merged: the old `otherFacts` cap was 12 rows at
  // 200 characters, plus an unbounded story block.
  const recorded = rowsForPrompt(usableStory, { maxChars: 2600 });
  // Computed here, printed further down with the other notes: the
  // held-back counts below report on BOTH passes, so both have to have
  // run before anything is said about what was held.
  const notes = rowsForPrompt(usableNotes, { maxChars: 2600 });
  if (recorded.rows.length) {
    lines.push(
      "What the owner has recorded about the product and how it is made — state these as facts where they fit. Do NOT retell them as a story, and do not write about the owner:"
    );
    for (const k of recorded.rows) lines.push(`- ${k.title}: ${k.content}`);
  }
  // Said rather than silently dropped, the same reasoning withheldNote
  // applies below: a model that cannot see something will sometimes
  // invent its own version to fill the gap.
  if (recorded.storyRowsHeld + notes.storyRowsHeld || recorded.motiveSentencesHeld + notes.motiveSentencesHeld) {
    lines.push(
      `The owner has also recorded their own story and reasons for starting. That is deliberately NOT shown here and must not appear in this copy — write about the product and the reader.`
    );
  }
  // Said rather than silently dropped, for the same reason as every
  // other held-back note here: a model that cannot see something will
  // sometimes invent its own version to fill the gap.
  const heldForSpace = recorded.rowsHeldForSpace + notes.rowsHeldForSpace;
  if (heldForSpace) {
    lines.push(`${heldForSpace} more recorded note(s) did not fit here. Do not guess what they say.`);
  }
  // Named rather than silently dropped: a model that cannot see a story
  // will sometimes invent one to fill the same gap, and an invented
  // customer anecdote is a fabricated testimonial.
  const withheldText = withheldNote(withheldStory);
  if (withheldText) lines.push(withheldText);
  // THE OTHER NOTES — hours, pricing notes, policies, FAQs.
  //
  // Still capped at 200 characters and still under their own heading,
  // which tests/contentQuality.test.ts:164 pins and which is right: a
  // returns policy is a note, not a product fact. What CHANGED on
  // 2026-10-15 is that these rows now go through the same three
  // protections as the fact rows — consent (`usableNotes` above), the
  // story hold-back and the motive filter (`rowsForPrompt`) — where
  // before they had none of them.
  if (notes.rows.length) {
    lines.push("What the owner says about the business:");
    // THE 200 AND THE 12 COME FROM lib/knowledge/noteShape.ts (I3,
    // 7 November 2026). They used to be literals here, and the
    // interview's validator splits an answer to fit them — a validator
    // splitting at 200 while this sliced at 180 would quietly
    // reintroduce the mid-sentence cut recorded above, and nothing
    // would fail.
    for (const k of notes.rows.slice(0, KNOWLEDGE_NOTES_SHOWN)) {
      // A THIN NOTE IS MARKED WHERE IT IS SHOWN, not in a footnote. A
      // warning three lines below a sentence is a warning about some
      // other sentence as far as a model is concerned.
      lines.push(`- ${k.title}${k.weak ? " (THIN — the owner's words, nothing checkable in them)" : ""}: ${k.content.slice(0, KNOWLEDGE_NOTE_CHARS)}`);
    }
    const thin = weakNoteWarning(notes.rows.slice(0, KNOWLEDGE_NOTES_SHOWN).filter((k) => k.weak).length);
    if (thin) lines.push(thin);
  }
  // WHAT NOBODY HAS ANSWERED, said in the same breath as what they have.
  //
  // The third of this file's three "you cannot see everything"
  // disclosures, and all three exist for one reason: a model that
  // cannot see something will invent its own version to fill the gap.
  // rowsForPrompt says how many notes did not fit; withheldNote says a
  // story exists and is off-limits; this says how many questions have
  // no answer yet and that the gaps are not to be filled.
  const gaps = unansweredNote(f.interview ?? EMPTY_PROGRESS, (f.businessModels?.models ?? []) as any);
  if (gaps) lines.push(gaps);
  if (f.brand.description) lines.push(`How the owner describes the business: ${f.brand.description.slice(0, 300)}`);
  if (f.brand.pillars.length) lines.push(`Brand messaging pillars (the owner's own words): ${f.brand.pillars.join("; ")}`);
  if (f.brand.tone) lines.push(`Brand tone: ${f.brand.tone}`);
  if (f.brand.language) lines.push(`Preferred language: ${f.brand.language}`);
  if (f.home) {
    const said = [f.home.headings[0], ...f.home.paragraphs.slice(0, 2)].filter(Boolean).join(" ").slice(0, 400);
    if (said) lines.push(`What the website says: "${said}"`);
  }
  // Festival angles for how THIS business makes money (seasonalCalendar.ts angleFor).
  if (f.season) lines.push(formatSeason(f.season, { models: f.businessModels?.models ?? [], giftable: physicalProducts(f).length > 0 }));
  // How this business sounds. It was gathered into the facts but only ever
  // reached chat, so every other generator wrote in a house voice.
  if (f.brand?.voice || f.brand?.tone) lines.push(formatBrandVoiceSection(f.brand.voice, f.brand.tone, f.brand.language).trim());
  if (f.unreadable.length) lines.push(`Couldn't be read right now (unknown — don't guess): ${f.unreadable.join(", ")}.`);
  return lines.join("\n");
}

/**
 * The rules every copy prompt carries. Low-friction by design: the
 * model can still write persuasively about the product — it just can't
 * invent facts, offers, rankings or health claims.
 */
export const COPY_TRUTH_RULES = `TRUTH RULES — a small business owner may publish this as-is, and a false advertising claim is their legal risk (Consumer Protection Act 2019, ASCI code):
- State as fact only what the VERIFIED FACTS say. Describing a product's look, feel or use in your own words is fine; inventing facts about it is not.
- NEVER invent numbers: customer, order or review counts ("500+ happy customers"), ratings or stars, years in business, sales figures, or results ("2x more", "30% better").
- NEVER write an offer, discount, sale price, free shipping, gift, guarantee, money-back promise or "selling fast / only 3 left" urgency unless it is in the facts. With no active offer, sell the product itself.
- NEVER call the business or a product the best, #1, top-rated, best-selling, cheapest, most trusted or better than competitors unless the facts say so. Say what makes it good instead.
- NEVER make health, medical, safety or efficacy claims (cures, heals, relieves stress or anxiety, clinically proven, doctor recommended, 100% safe) unless the facts state them.
- Hooks and calls to action follow the same rules: a bold hook is a bold idea, not an invented statistic.
- NEVER invent a website address, domain or link. Use only the store and product links in the facts, exactly as written. If there is none, write the call to action without a link.
- NEVER invent an email address, phone number, WhatsApp number, social handle or street address. A plausible-looking address on a domain the business doesn't own swallows every enquiry sent to it, silently. If a contact detail isn't in the facts, leave it out and say the owner should add it.
${SEASON_TRUTH_RULE}`;

/**
 * Said to the model when the records are unreadable.
 *
 * Not "there are no products" — that would be a claim about the
 * business. "Nothing could be read" is the truth, and the instruction
 * that follows from it is to write about the product without asserting
 * anything countable.
 *
 * Lives here rather than in factsGate because factsGate imports this
 * file, so the dependency can only run one way, and both of the two
 * prompt builders need it. ONE copy, for the reason ownerVoice.ts and
 * contentKeys.ts are each one copy.
 */
export const FACTS_UNAVAILABLE_BRIEF = `VERIFIED FACTS: NONE AVAILABLE RIGHT NOW. This business's own records (products, prices, offers, shipping, order counts) could not be read for this request. That does NOT mean the business has none — it means nothing here can be checked.
- Write about the product, the craft and the feeling in your own words. Those need no record.
- State NO number, price, offer, discount, shipping term, count, rating, years-in-business or ranking — not even a plausible one. There is nothing to check it against.
- Do not say or imply that anything has been verified, confirmed or checked.`;

/**
 * The facts block plus the rules — what a generation prompt appends.
 *
 * THE RULES ARE ALWAYS PRESENT. This function used to read:
 *
 *     return f ? `...${COPY_TRUTH_RULES}` : "";
 *
 * which is F-01 exactly: when a records read failed, the verified facts
 * left the prompt (correct — there were none) and the TRUTH RULES left
 * it too (wrong — they are a static string that depends on nothing). So
 * the one moment the model knew least about the business was the moment
 * it was told least about what it must not say.
 *
 * F-01 was fixed in factsGate's truthBlock on 8 October 2026 and this
 * copy was missed, which is why 18 call sites kept the old behaviour
 * for three days. Whether it ever fired in production is UNVERIFIED:
 * nothing logs a null facts read.
 */
export function factsPrompt(
  f: BusinessFacts | null | undefined,
  audience: FactsAudience = "owner"
): string {
  if (f) return `\n\n${formatFactsForCopy(f, audience)}\n\n${COPY_TRUTH_RULES}\n`;
  return `\n\n${FACTS_UNAVAILABLE_BRIEF}\n\n${COPY_TRUTH_RULES}\n`;
}

export function normalise(s: string): string {
  return s.toLowerCase().replace(/[‐‑–—-]/g, " ").replace(/['’]/g, "'").replace(/\s+/g, " ").trim();
}

/** Everything the business itself says — on its site, in its catalogue, in its own words. What a claim is checked against. */
export function knownText(f: BusinessFacts): string {
  const parts: string[] = [];
  for (const p of f.site?.pages ?? []) parts.push(...p.headings, ...p.paragraphs, ...p.buttons, p.metaDescription ?? "");
  for (const p of f.products) parts.push(p.name, p.description ?? "");
  for (const o of f.offers) parts.push(o.label);
  for (const k of f.ownerFacts ?? []) parts.push(k.title, k.content);
  parts.push(...(f.brand?.pillars ?? f.pillars ?? []));
  if (f.links?.store) parts.push(f.links.store);
  for (const p of f.links?.products ?? []) parts.push(p.url);
  if (f.links?.booking) parts.push(f.links.booking);
  for (const p of f.products) if (p.bookingUrl) parts.push(p.bookingUrl);
  if (f.brand?.description) parts.push(f.brand.description);
  return normalise(parts.join(" \n "));
}
