import { Refused } from "../db.ts";
import { getText } from "./http.ts";

const MAX_SECTION = 60_000;

interface Submissions {
  name: string;
  addresses?: { business?: { city?: string | null; stateOrCountry?: string | null } };
  filings: { recent: { form: string[]; accessionNumber: string[]; primaryDocument: string[]; filingDate: string[] } };
}

/** Gets the newest annual report of a public company. `company` is a ticker or a CIK number. */
export async function readAnnualReport(company: string) {
  const agent = process.env.SEC_USER_AGENT?.trim();
  if (!agent) {
    throw new Refused("The SEC asks automated clients to identify themselves. Set SEC_USER_AGENT in the .env file, or paste the text.");
  }
  const headers = { "User-Agent": agent };
  const cik = await cikFor(company.trim(), headers);
  const body = JSON.parse(await getText("SEC EDGAR", `https://data.sec.gov/submissions/CIK${cik}.json`, headers)) as Submissions;
  const filing = newestAnnualReport(body);
  if (!filing) throw new Refused(`${body.name} has no recent 10-K filing.`);
  const office = body.addresses?.business;
  const url = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${filing.accession.replace(/-/g, "")}/${filing.document}`;
  const text = annualReportSections(htmlToText(await getText("SEC EDGAR", url, headers)));
  return { title: `${body.name} 10-K, filed ${filing.date}`, url, kind: "filing" as const, publishedOn: filing.date, text, location: [office?.city, office?.stateOrCountry].filter(Boolean).join(", ") };
}

async function cikFor(company: string, headers: Record<string, string>): Promise<string> {
  if (/^\d{1,10}$/.test(company)) return company.padStart(10, "0");
  const list = JSON.parse(await getText("SEC EDGAR", "https://www.sec.gov/files/company_tickers.json", headers)) as Record<
    string,
    { cik_str: number; ticker: string }
  >;
  const hit = Object.values(list).find((c) => c.ticker === company.toUpperCase());
  if (!hit) throw new Refused(`The SEC list has no company with the ticker "${company}". Try the CIK number.`);
  return String(hit.cik_str).padStart(10, "0");
}

export function newestAnnualReport({ filings: { recent } }: Submissions) {
  const i = recent.form.indexOf("10-K");
  if (i < 0) return null;
  return { accession: recent.accessionNumber[i]!, document: recent.primaryDocument[i]!, date: recent.filingDate[i]! };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", bull: "•" };

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head|ix:header)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/?(p|div|tr|h[1-6]|li|table|br)\b[^>]*>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&([a-z]+);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole)
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Keeps the parts that describe the business and its results. A full 10-K has too much text. */
export function annualReportSections(text: string): string {
  const parts = [
    section(text, /item\s*1\.?\s*[-–—:]?\s*business/gi, /item\s*1a\.?/gi),
    section(text, /item\s*7\.?\s*[-–—:]?\s*management/gi, /item\s*7a\.?/gi),
  ].filter(Boolean);
  if (parts.length === 0) throw new Refused("The planner could not find the business section in this 10-K. Paste the sections you need.");
  return parts
    .map((part) =>
      part
        .slice(0, MAX_SECTION)
        .split("\n\n")
        // Short lines are page numbers and table cells.
        .filter((line) => line.trim().length > 60)
        .join("\n\n"),
    )
    .join("\n\n");
}

/** The heading also appears in the table of contents, so the longest result is the real section. */
function section(text: string, start: RegExp, end: RegExp): string {
  const ends = [...text.matchAll(end)].map((m) => m.index);
  let longest = "";
  for (const { index } of text.matchAll(start)) {
    const stop = ends.find((e) => e > index) ?? text.length;
    if (stop - index > longest.length) longest = text.slice(index, stop);
  }
  return longest;
}
