import Papa from "papaparse";
import type * as T from "../shared/types.ts";
import { Refused } from "./db.ts";
import type { Workflow } from "./workflow.ts";

const COLUMNS: Record<string, string[]> = {
  name: ["name", "full name", "contact name"],
  first: ["first name", "first", "firstname"],
  last: ["last name", "last", "lastname", "surname"],
  title: ["title", "job title", "position"],
  company: ["company", "company name", "account", "account name", "organization"],
  email: ["email", "email address", "work email", "e-mail"],
  linkedin: ["linkedin", "linkedin url", "url", "profile url", "person linkedin url"],
  location: ["location", "person location", "contact location"],
  city: ["city", "person city", "contact city"],
  state: ["state", "state/region", "person state", "contact state"],
  optedOut: ["opted out", "opt out", "do not contact", "unsubscribed"],
};
const YES = new Set(["yes", "y", "true", "1", "x"]);

export interface ImportResult {
  added: number;
  skipped: { row: number; reason: string }[];
}

/** Adds the rows that are complete, and gives a reason for each row that it leaves out. */
export function importContacts(workflow: Workflow, csv: string, companyId?: string): ImportResult {
  const { data, meta } = Papa.parse<Record<string, string>>(csv.replace(/^\uFEFF/, "").trim(), { header: true, skipEmptyLines: true });
  const headers = new Map((meta.fields ?? []).map((f) => [f.trim().toLowerCase(), f]));
  const column = (key: string) => COLUMNS[key]?.map((n) => headers.get(n)).find(Boolean);
  if (!column("title") || !(column("name") || column("first"))) throw new Refused("The file needs a name column and a title column.");
  if (!companyId && !column("company")) throw new Refused("The file needs a company column.");

  const companies = new Map(workflow.store.all("companies").map((c) => [c.name.toLowerCase(), c.id]));
  const result: ImportResult = { added: 0, skipped: [] };
  data.forEach((row, i) => {
    const cell = (key: string) => (row[column(key) ?? ""] ?? "").trim();
    const skip = (reason: string) => result.skipped.push({ row: i + 2, reason });
    const name = cell("name") || [cell("first"), cell("last")].filter(Boolean).join(" ");
    if (!name || !cell("title")) return skip("No name or no title");
    const company = companyId ?? companies.get(cell("company").toLowerCase());
    if (!company) return skip(`"${cell("company")}" is not in your companies`);
    const email = cell("email");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return skip(`"${email}" is not an email address`);
    const linkedin = /^https:\/\//i.test(cell("linkedin")) ? cell("linkedin") : "";
    try {
      const contact: Pick<T.Contact, "companyId" | "name" | "title"> & Partial<T.Contact> = {
        companyId: company, name, title: cell("title"), email, linkedin, location: cell("location") || [cell("city"), cell("state")].filter(Boolean).join(", "), optedOut: YES.has(cell("optedOut").toLowerCase()), origin: "CSV file",
      };
      workflow.addContact(contact);
      result.added++;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      skip(error.message);
    }
  });
  return result;
}
