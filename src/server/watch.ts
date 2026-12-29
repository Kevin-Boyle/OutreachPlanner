import type * as T from "../shared/types.ts";
import { addDays, today } from "../shared/dates.ts";
import { Refused, type Store } from "./db.ts";
import { mentions } from "./engine-local.ts";
import { getText } from "./sources/http.ts";

export type NewFinding = Pick<T.Finding, "title" | "url" | "publisher" | "publishedOn" | "kind">;

export interface WatchSources {
  news(company: string): Promise<NewFinding[]>;
  filings(cik: string): Promise<NewFinding[]>;
}

const NEWS_DAYS = 60;
const FILING_DAYS = 120;
/** GDELT asks for no more than one request in five seconds. */
const NEWS_PAUSE_MS = 5500;

export const publicSources: WatchSources = {
  async news(company) {
    const query = new URLSearchParams({
      query: `"${company.replace(/"/g, "")}" sourcelang:english`, mode: "artlist", format: "json", maxrecords: "50", sort: "datedesc", timespan: `${NEWS_DAYS}d`,
    });
    return readGdelt(await getText("GDELT", `https://api.gdeltproject.org/api/v2/doc/doc?${query}`));
  },
  async filings(cik) {
    const agent = process.env.SEC_USER_AGENT?.trim();
    if (!agent) return [];
    return readFilings(await getText("SEC EDGAR", `https://data.sec.gov/submissions/CIK${cik.padStart(10, "0")}.json`, { "User-Agent": agent }));
  },
};

export function readGdelt(body: string): NewFinding[] {
  let articles: { url: string; title: string; seendate: string; domain: string }[];
  try {
    articles = (JSON.parse(body.trim() || "{}") as { articles?: typeof articles }).articles ?? [];
  } catch {
    // GDELT sends its errors as a plain sentence.
    throw new Refused(`GDELT did not accept the search: ${body.trim().slice(0, 160)}`);
  }
  return articles
    .filter((a) => /^https?:\/\//.test(a.url) && /^\d{8}/.test(a.seendate))
    .map((a) => ({
      title: a.title.replace(/\s*['’]\s+(s|t|re|ll)\b/g, "'$1").replace(/\s+([.,:;?!%'’])/g, "$1").replace(/\s+/g, " ").trim(),
      url: a.url,
      publisher: a.domain,
      publishedOn: `${a.seendate.slice(0, 4)}-${a.seendate.slice(4, 6)}-${a.seendate.slice(6, 8)}`,
      kind: "news" as const,
    }));
}

/** The items of Form 8-K that can be a reason to write. Other items are routine. */
const ITEMS: Record<string, string> = {
  "1.01": "signed a material agreement",
  "1.03": "entered bankruptcy or receivership",
  "2.01": "completed an acquisition or a sale",
  "2.02": "reported financial results",
  "2.05": "announced costs for closing or cutting operations",
  "5.02": "changed a director or a senior officer",
};

export function readFilings(body: string): NewFinding[] {
  const { cik, name, filings } = JSON.parse(body) as {
    cik: string; name: string; filings: { recent: Record<"form" | "filingDate" | "items" | "accessionNumber" | "primaryDocument", string[]> };
  };
  const { form, filingDate, items, accessionNumber, primaryDocument } = filings.recent;
  const oldest = addDays(today(), -FILING_DAYS);
  return form.flatMap((kind, i) => {
    const date = filingDate[i]!;
    if (date < oldest) return [];
    const what = kind === "10-K" ? ["filed its annual report"] : kind === "8-K" ? items[i]!.split(",").flatMap((n) => ITEMS[n.trim()] ?? []) : [];
    if (what.length === 0) return [];
    return [{
      title: `${name} ${what.join(" and ")}`,
      url: `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accessionNumber[i]!.replace(/-/g, "")}/${primaryDocument[i]}`,
      publisher: `SEC Form ${kind}`,
      publishedOn: date,
      kind: "filing" as const,
    }];
  });
}

const GENERIC = /\b(health ?care|health|systems?|medical|group|hospitals?|clinics?|center|network|inc|corp|corporation|llc|the)\b\.?/gi;

/** An article can mention a company once. Only a headline with its name is likely to be about it. */
export function isAbout(title: string, company: string): boolean {
  if (mentions(title, company)) return true;
  const short = company.replace(GENERIC, " ").replace(/[,.]/g, " ").replace(/\s+/g, " ").trim();
  // One ordinary word, such as "Mercy", is not enough.
  return (short.includes(" ") || /^[A-Z]{3,}$/.test(short)) && mentions(title, short);
}

const FILING_EVENTS: Record<string, string> = {
  "changed a director or a senior officer": "New leader",
  "completed an acquisition or a sale": "Merger or affiliation",
  "reported financial results": "Financial result",
};

export function eventFor(title: string, industry: T.Industry): string {
  const known = Object.entries(FILING_EVENTS).find(([words]) => title.includes(words))?.[1];
  return industry.events.find((e) => e.name === known)?.name ?? industry.events.find((e) => e.words.some((w) => mentions(title, w)))?.name ?? "";
}

export interface WatchResult {
  added: number;
  problems: string[];
}

export class Watch {
  private readonly store: Store;
  private readonly sources: WatchSources;
  private readonly pauseMs: number;
  private running: Promise<WatchResult> | null = null;

  constructor(store: Store, sources: WatchSources = publicSources, pauseMs = NEWS_PAUSE_MS) {
    this.store = store;
    this.sources = sources;
    this.pauseMs = pauseMs;
  }

  /** Looks for news about one company, or about all of them. Two checks never run at the same time. */
  async check(companyId?: string): Promise<WatchResult> {
    while (this.running) await this.running.catch(() => {});
    this.running = this.run(companyId ? [this.store.get("companies", companyId)] : this.store.all("companies").filter((c) => !c.isSample));
    try {
      return await this.running;
    } finally {
      this.running = null;
    }
  }

  private async run(companies: T.Company[]): Promise<WatchResult> {
    const result: WatchResult = { added: 0, problems: [] };
    for (const [i, company] of companies.entries()) {
      if (i > 0) await new Promise((done) => setTimeout(done, this.pauseMs));
      const parts = [this.sources.news(company.name).then((all) => all.filter((f) => isAbout(f.title, company.name)))];
      if (company.cik) parts.push(this.sources.filings(company.cik));
      for (const part of await Promise.allSettled(parts)) {
        if (part.status === "fulfilled") result.added += this.save(company, part.value);
        else result.problems.push(`${company.name}: ${(part.reason as Error).message}`);
      }
    }
    if (companies.length > 0 && result.problems.length < companies.length) this.store.saveNote("watch", new Date().toISOString());
    return result;
  }

  /** Skips links that are already saved, and copies of one headline on several websites. */
  private save(company: T.Company, found: NewFinding[]): number {
    const industry = this.store.get("industries", company.industryId);
    const saved = this.store.all("findings", { companyId: company.id });
    const urls = new Set(saved.map((f) => f.url));
    const titles = new Set(saved.map((f) => `${plain(f.title)} ${f.kind === "filing" ? f.publishedOn : ""}`));
    let added = 0;
    for (const f of found) {
      const title = `${plain(f.title)} ${f.kind === "filing" ? f.publishedOn : ""}`;
      if (urls.has(f.url) || titles.has(title)) continue;
      urls.add(f.url);
      titles.add(title);
      this.store.insert("findings", { ...f, companyId: company.id, event: eventFor(f.title, industry), status: "new" });
      added++;
    }
    return added;
  }
}

/** Removes the publisher's name from the end of a headline, then punctuation. */
const plain = (title: string) => title.toLowerCase().replace(/\s[-|–—]\s[^-|–—]{2,40}$/, "").replace(/[^a-z0-9]+/g, " ").trim();
