import Papa from "papaparse";
import type JSZipTypes from "jszip";
import { MAX_PDF_BYTES, MAX_TABLE_BYTES, MAX_TABLE_COLUMNS, MAX_TABLE_ROWS, readBusinessDocument, type BusinessDocument } from "./businessDocument";

const XML_LIMIT = 2_000_000;
const SHEET_PATH = /^xl\/worksheets\/[a-z0-9_-]+\.xml$/i;
const xml = (text: string) => {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error("Unsupported workbook XML.");
  const document = new DOMParser().parseFromString(text, "application/xml");
  if (document.getElementsByTagNameNS("*", "parsererror").length) throw new Error("The workbook could not be read.");
  return document;
};
const tags = (element: Document | Element, tag: string) => Array.from(element.getElementsByTagNameNS("*", tag));

async function readWorkbook(file: File) {
  const { default: JSZip } = await import("jszip");
  const archive = await JSZip.loadAsync(new Uint8Array(await file.arrayBuffer()));
  if (Object.keys(archive.files).length > 100) throw new Error("This workbook has too many parts. Export the needed sheet as CSV.");
  async function readEntry(path: string) {
    const entry = archive.file(path);
    if (!entry) throw new Error("The workbook is missing a required part.");
    return new Promise<Document>((resolve, reject) => {
      let text = "";
      // JSZip ships internalStream at runtime, but omits it on its ZIP entry type.
      const stream = (entry as typeof entry & { internalStream(type: "string"): JSZipTypes.JSZipStreamHelper<string> }).internalStream("string");
      stream.on("data", (chunk: string) => {
        if (text.length + chunk.length > XML_LIMIT) {
          stream.pause();
          reject(new Error("The worksheet is too large. Export a smaller CSV."));
          return;
        }
        text += chunk;
      });
      stream.on("error", reject);
      stream.on("end", () => {
        try { resolve(xml(text)); } catch (error) { reject(error); }
      });
      stream.resume();
    });
  }
  const workbook = await readEntry("xl/workbook.xml");
  const sheet = tags(workbook, "sheet").find((element) => !["hidden", "veryHidden"].includes(element.getAttribute("state") ?? ""));
  const rid = sheet?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
  if (!rid) throw new Error("No visible worksheet was found.");
  const relationships = await readEntry("xl/_rels/workbook.xml.rels");
  const link = tags(relationships, "Relationship").find((element) => element.getAttribute("Id") === rid);
  const target = link?.getAttribute("Target") ?? "";
  const path = target.startsWith("/") ? target.slice(1) : "xl/" + target;
  if (link?.getAttribute("TargetMode") === "External" || !SHEET_PATH.test(path)) throw new Error("Unsupported worksheet reference.");
  const shared = archive.file("xl/sharedStrings.xml") ? tags(await readEntry("xl/sharedStrings.xml"), "si")
    .map((item) => tags(item, "t").map((text) => text.textContent).join("")) : [];
  const body = await readEntry(path);
  const rowNodes = tags(body, "row");
  const rows: string[][] = [];
  for (const row of rowNodes) {
    const cells: string[] = [];
    const index = Number(row.getAttribute("r")) - 1;
    if (!Number.isInteger(index) || index < 0 || index >= MAX_TABLE_ROWS) throw new Error("Use a sheet with up to 500 data rows.");
    for (const cell of tags(row, "c")) {
      const reference = /^([A-Z]{1,3})([1-9]\d*)$/.exec(cell.getAttribute("r") ?? "");
      if (!reference || Number(reference[2]) !== index + 1) throw new Error("An Excel cell reference is invalid.");
      const column = [...reference[1]].reduce((value, char) => value * 26 + char.charCodeAt(0) - 64, 0) - 1;
      if (column >= MAX_TABLE_COLUMNS) throw new Error("Use a sheet with up to 24 columns.");
      const type = cell.getAttribute("t");
      // Formula caches are not evidence and formulas are never evaluated here.
      const value = tags(cell, "f").length || type === "e" ? "" : tags(cell, "v")[0]?.textContent ?? "";
      cells[column] = !value && type !== "inlineStr" ? "" : tags(cell, "f").length ? "" : type === "s" ? shared[Number(value)] ?? "" :
        type === "inlineStr" ? tags(cell, "t").map((item) => item.textContent).join("") : value;
    }
    rows[index] = Array.from(cells, (cell) => cell ?? "");
  }
  return { rows: Array.from(rows, (row) => row ?? []), sheet: sheet?.getAttribute("name") || undefined };
}

export async function readBusinessFile(file: File): Promise<BusinessDocument> {
  if (!file.size || !/\.(csv|xlsx|pdf)$/i.test(file.name)) throw new Error("Choose a CSV, Excel (.xlsx), or PDF file.");
  let input: unknown;
  if (/\.pdf$/i.test(file.name)) {
    if (file.size > MAX_PDF_BYTES) throw new Error("Use a PDF under 960 KB.");
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("The PDF could not be read."));
      reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
      reader.readAsDataURL(file);
    });
    input = { kind: "pdf", name: file.name, data };
  } else {
    if (file.size > MAX_TABLE_BYTES) throw new Error("Use a spreadsheet under 2 MB.");
    if (/\.xlsx$/i.test(file.name)) input = { kind: "table", name: file.name, ...await readWorkbook(file) };
    else {
      const result = Papa.parse<string[]>(await file.text(), { preview: MAX_TABLE_ROWS + 1, skipEmptyLines: false });
      if (result.errors.some(({ code }) => code !== "UndetectableDelimiter")) throw new Error("The CSV contains a formatting error.");
      while (result.data.at(-1)?.every((cell) => !cell.trim())) result.data.pop();
      if (result.meta.truncated) throw new Error("Use a CSV with up to 500 data rows.");
      input = { kind: "table", name: file.name, rows: result.data };
    }
  }
  const document = readBusinessDocument(input);
  if (!document) throw new Error("The file format or size is unsupported. Use up to 500 rows and 24 columns with short cells.");
  return document;
}
