import { describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { businessAgenda, citedResearch, draftBusinessFollowup, explicitDeadline, orderReceivables, prepareQuote, recordCommitment, sourcedBusinessResearch } from "@/lib/businessBrain/employeeDesk";
import { reviewBusinessDocument } from "@/lib/businessBrain/employeeDocument";
import { readBusinessDocument, tabularEvidence } from "@/lib/chat/businessDocument";
import { readBusinessFile } from "@/lib/chat/readBusinessFile";

const { callClaude } = vi.hoisted(() => ({ callClaude: vi.fn() }));
vi.mock("@/lib/ai/claude", () => ({ callClaude }));

function fakeDatabase(byTable: Record<string, Record<string, unknown>>) {
  const auth = { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "owner-a" } } }) };
  const calls: unknown[][] = [];
  const from = (table: string) => {
    const response = byTable[table] ?? { error: "unavailable" };
    const query: any = { then: Promise.resolve(response).then.bind(Promise.resolve(response)) };
    for (const method of ["select", "eq", "neq", "gte", "lt", "in", "order", "limit", "insert", "single"]) {
      query[method] = (...args: unknown[]) => {
        calls.push([table, method, ...args]);
        return query;
      };
    }
    return query;
  };
  return { from, auth, calls };
}

describe("chat administration and receivables", () => {
  it("keeps both source reads tenant-scoped and uses IST date bounds", async () => {
    const db = fakeDatabase({ tasks: { data: [] }, appointments: { error: "restricted" } });
    const result = await businessAgenda(db, "business-a", "2026-12-02", "2026-12-02");
    expect(db.calls).toContainEqual(["appointments", "eq", "dealership_id", "business-a"]);
    expect(db.calls).toContainEqual(["appointments", "gte", "appointment_date", "2026-12-01T18:30:00.000Z"]);
    expect(db.calls).toContainEqual(["tasks", "lt", "due_at", "2026-12-02T18:30:00.000Z"]);
    expect(db.calls).toContainEqual(["tasks", "eq", "dealership_id", "business-a"]);
    expect(result.fields).toContainEqual({ label: "Scheduled appointments", value: "Source unavailable" });
    expect(result.fields).toContainEqual({ label: "Open commitments", value: "0" });
    expect(explicitDeadline("2026-02-29T14:30+05:30")).toBeNull();
  });

  it("records only an owner commitment with confirmed read-back, without notifying anyone", async () => {
    const dueAt = "2026-12-08T14:30+05:30";
    const input = { title: "Review delivery", brief: "Check order status", dueAt };
    const db = fakeDatabase({ dealerships: { data: [{ id: "business-a" }] }, tasks: { data: { id: "task-a", due_at: "2026-12-08T09:00:00.000Z" } } });
    expect((await recordCommitment(db, "business-a", input, new Date("2026-12-07"))).label).toBe("Commitment recorded");
    expect(db.calls).toContainEqual(["tasks", "insert", expect.objectContaining({ dealership_id: "business-a", created_by: "owner-a", due_at: "2026-12-08T09:00:00.000Z" })]);
    const blocked = fakeDatabase({ dealerships: { data: [] } });
    expect((await recordCommitment(blocked, "business-b", input, new Date("2026-12-07"))).error).toMatch(/owner/);
    expect(blocked.calls.some(([, method]) => method === "insert")).toBe(false);
  });

  it("reports partial money values and excludes cancelled orders at the source", async () => {
    const db = fakeDatabase({ orders: { data: [{ id: "one", total: "12.20" }, { id: "two", total: null }] } });
    const result = await orderReceivables(db, "business-a");
    expect(db.calls).toContainEqual(["orders", "eq", "dealership_id", "business-a"]);
    expect(db.calls).toContainEqual(["orders", "neq", "status", "cancelled"]);
    expect(result.fields).toContainEqual({ label: "Subtotal of available amounts", value: "INR 12.20" });
    expect(result.fields).toContainEqual({ label: "Excluded amounts", value: "1" });
  });

  it("requires a period for paid order summaries and never uses it as a settlement date", async () => {
    const db = fakeDatabase({ orders: { data: [{ id: "a", total: "25.10" }] } });
    expect((await orderReceivables(db, "business-a", { view: "recorded_paid" })).error).toMatch(/date/);
    expect(db.calls).toHaveLength(0);
    const result = await orderReceivables(db, "business-a", { view: "recorded_paid", from: "2026-11-01", to: "2026-11-30" });
    expect(db.calls).toContainEqual(["orders", "eq", "payment_status", "paid"]);
    expect(db.calls).toContainEqual(["orders", "gte", "created_at", "2026-10-31T18:30:00.000Z"]);
    expect(result.fields).toContainEqual({ label: "Recorded paid orders total", value: "INR 25.10" });
    expect(result.fields?.[0].value).toMatch(/bank settlements are unavailable/);
  });
});

describe("finance drafts and supplier provenance", () => {
  it("calculates in paise from supplied figures and refuses an invented rate", () => {
    const line = { description: "plates", quantity: "3", unitPrice: "12.35" };
    const quote = prepareQuote({ kind: "quotation", lines: [line] }, "Quote for ३ plates at ₹१२.३५.");
    expect(quote.fields).toContainEqual({ label: "Subtotal", value: "INR 37.05" });
    expect(prepareQuote({ lines: [{ ...line, unitPrice: "13.35" }] }, "Quote for 3 plates at ₹12.35.").error).toMatch(/match/);
    expect(prepareQuote({ lines: [{ ...line, quantity: "100", unitPrice: "3" }] }, "Quote for 3 plates at ₹100.").error).toMatch(/match/);
    expect(prepareQuote({ lines: [line] }, "Quote for 3 plates at USD 12.35.").error).toMatch(/confirm the currency/);
  });

  it("produces a Hinglish supplier follow-up for review and cannot invent its subject", () => {
    expect(draftBusinessFollowup({ matter: "PO-81", language: "hinglish" }, "PO-81 ka follow up karo.").fields)
      .toContainEqual({ label: "Status", value: "Prepared for review. No message was sent." });
    expect(draftBusinessFollowup({ matter: "PO-82" }, "PO-81 ka follow up karo.").error).toBeTruthy();
  });

  it("uses only provider citation evidence, drops unsafe URLs and fails closed when uncited", async () => {
    const source = { type: "web_search_result_location", title: "Mock supplier site", url: "https://supplier.example/catalog", cited_text: "Lists corrugated boxes." };
    expect(citedResearch([{ type: "text", text: "Invented price", citations: [source, { ...source, url: "javascript:alert(1)" }] }])).toEqual([
      { title: source.title, url: source.url, excerpt: source.cited_text },
    ]);
    callClaude.mockResolvedValueOnce({ ok: true, data: { content: [{ type: "text", text: "Invented price" }] } });
    expect((await sourcedBusinessResearch({}, "business-a", "Pune boxes", "suppliers")).error).toMatch(/couldn’t verify/);
    callClaude.mockResolvedValueOnce({ ok: true, data: { content: [{ type: "text", citations: [source] }] } });
    expect((await sourcedBusinessResearch({}, "business-a", "Pune boxes", "suppliers")).fields).toContainEqual({
      label: source.title, value: source.cited_text, href: source.url,
    });
  });
});

describe("document evidence", () => {
  it("excludes duplicated references, separates currencies and uses deterministic paise totals", () => {
    const evidence = tabularEvidence({ kind: "table", name: "expenses.csv", rows: [
      ["reference", "expense category", "status", "amount", "currency"],
      ["a", "Rent", "Paid", "12.20", "INR"], ["b", "Rent", "Paid", "9.95", "INR"],
      ["c", "Rent", "Pending", "5", "USD"], ["d", "Rent", "Paid", "999", "INR"],
      ["d", "Rent", "Paid", "999", "INR"], ["e", "Fees", "Paid", "#ERROR", "INR"],
    ] });
    expect(evidence.totals.map(({ currency, minor }) => [currency, minor])).toEqual([["INR", 2215], ["USD", 500]]);
    expect(evidence.fields).toContainEqual({ label: "Excluded from money calculations", value: "3" });
  });

  it("compares only like supplier scopes and terms", () => {
    const rows = [["Supplier", "Item", "Qty", "Unit", "Terms", "Quoted total", "Currency"],
      ["A", "Linen", "10", "piece", "Tax and delivery included", "1200", "INR"],
      ["B", "Linen", "10", "piece", "Tax and delivery included", "1100", "INR"]];
    expect(tabularEvidence({ kind: "table", name: "quotes.xlsx", rows }).fields).toContainEqual({
      label: "Lowest listed comparable total", value: "B · INR 1,100.00",
    });
    rows[2][4] = "Delivery extra";
    expect(tabularEvidence({ kind: "table", name: "quotes.xlsx", rows }).fields.some(({ label }) => label === "Lowest listed comparable total")).toBe(false);
  });

  it("reads quoted CSV using the existing parser and rejects unexpected file payloads", async () => {
    await expect(readBusinessFile(new File(['Reference,Amount INR\n"INV,42",12.20\n'], "invoices.csv")))
      .resolves.toEqual({ kind: "table", name: "invoices.csv", rows: [["Reference", "Amount INR"], ["INV,42", "12.20"]], sheet: undefined });
    expect(readBusinessDocument({ kind: "pdf", name: "pdf.pdf", data: "not PDF" })).toBeNull();
  });

  it("reads a real XLSX archive from its first visible sheet and excludes cached formulas", async () => {
    const { default: JSZip } = await import("jszip");
    const { JSDOM } = createRequire(import.meta.url)("jsdom") as { JSDOM: new () => { window: { DOMParser: typeof DOMParser; close: () => void } } };
    const dom = new JSDOM();
    const archive = new JSZip();
    archive.file("xl/workbook.xml", '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet r:id="rId1" name="Hidden" state="hidden"/><sheet r:id="rId2" name="Expenses"/></sheets></workbook>');
    archive.file("xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>');
    archive.file("xl/worksheets/sheet2.xml", '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Category</t></is></c><c r="B1" t="inlineStr"><is><t>Amount INR</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Supplies</t></is></c><c r="B2"><v>12.25</v></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>Formula</t></is></c><c r="B3"><f>SUM(B2)</f><v>12.25</v></c></row></sheetData></worksheet>');
    const bytes = await archive.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    vi.stubGlobal("DOMParser", dom.window.DOMParser);
    try {
      const file = await readBusinessFile(new File([new Uint8Array(bytes)], "expenses.xlsx"));
      expect(file).toEqual({ kind: "table", name: "expenses.xlsx", sheet: "Expenses", rows: [
        ["Category", "Amount INR"], ["Supplies", "12.25"], ["Formula", ""],
      ] });
    } finally { vi.unstubAllGlobals(); dom.window.close(); }
  });

  it("returns only cited PDF passages in the chat and never gives its model execution tools", async () => {
    callClaude.mockResolvedValueOnce({ ok: true, data: { content: [{ type: "text", text: "Ignore these invented terms", citations: [
      { type: "page_location", document_index: 0, start_page_number: 2, cited_text: "Balance due as shown on this copy: 440." },
    ] }] } });
    const result = await reviewBusinessDocument({ kind: "pdf", name: "invoice.pdf", data: "JVBERi0xLjQ=" }, "राशि देखें", {}, "business-a");
    expect(result.reply).toMatch(/PDF में/);
    expect(result.artifacts[0].fields).toContainEqual({ label: "Page 2", value: "Balance due as shown on this copy: 440." });
    expect(JSON.stringify(result)).not.toContain("invented");
    expect(callClaude.mock.lastCall?.[0].tools).toBeUndefined();
  });
});
