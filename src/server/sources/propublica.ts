import { Refused } from "../db.ts";
import { getText } from "./http.ts";

const API = "https://projects.propublica.org/nonprofits/api/v2";

export interface NonprofitHit {
  ein: string;
  name: string;
  place: string;
}

interface Filing {
  tax_prd_yr?: number;
  totrevenue?: number;
  totfuncexpns?: number;
  totassetsend?: number;
  totliabend?: number;
  pdf_url?: string | null;
}

export interface OrganizationResponse {
  organization?: { name?: string; city?: string; state?: string };
  filings_with_data?: Filing[];
}

export async function searchNonprofits(name: string): Promise<NonprofitHit[]> {
  const body = JSON.parse(await getText("ProPublica", `${API}/search.json?q=${encodeURIComponent(name)}`)) as {
    organizations?: { ein: number; name: string; city?: string; state?: string }[];
  };
  return (body.organizations ?? []).slice(0, 8).map((o) => ({
    ein: String(o.ein).padStart(9, "0"),
    name: o.name,
    place: [o.city, o.state].filter(Boolean).join(", "),
  }));
}

export async function readNonprofit(ein: string) {
  if (!/^\d{9}$/.test(ein)) throw new Refused("An EIN has nine digits.");
  const body = JSON.parse(await getText("ProPublica", `${API}/organizations/${ein}.json`)) as OrganizationResponse;
  return nonprofitSource(ein, body);
}

/** Writes the numbers as sentences, so that a match can quote them. */
export function nonprofitSource(ein: string, body: OrganizationResponse) {
  const name = body.organization?.name ?? "The organization";
  const filings = [...(body.filings_with_data ?? [])].sort((a, b) => (b.tax_prd_yr ?? 0) - (a.tax_prd_yr ?? 0)).slice(0, 5);
  if (filings.length === 0) throw new Refused("ProPublica has no filing data for this organization.");
  const text = filings
    .map((f) => {
      const { totrevenue: revenue, totfuncexpns: expenses } = f;
      const parts = [
        revenue !== undefined && `In tax year ${f.tax_prd_yr}, ${name} reported revenue of ${dollars(revenue)}.`,
        expenses !== undefined && `Expenses were ${dollars(expenses)}.`,
        revenue !== undefined && expenses !== undefined && `The result was a ${revenue >= expenses ? "surplus" : "loss"} of ${dollars(Math.abs(revenue - expenses))}.`,
        f.totassetsend !== undefined && `Assets at the end of the year were ${dollars(f.totassetsend)}.`,
        f.totliabend !== undefined && `Liabilities were ${dollars(f.totliabend)}.`,
      ];
      return parts.filter(Boolean).join(" ");
    })
    .join("\n\n");
  return {
    title: `Form 990 figures, ${filings.at(-1)?.tax_prd_yr} to ${filings[0]?.tax_prd_yr}`,
    url: `https://projects.propublica.org/nonprofits/organizations/${ein}`,
    kind: "filing" as const,
    location: [body.organization?.city, body.organization?.state].filter(Boolean).join(", "),
    publishedOn: null,
    text,
  };
}

function dollars(amount: number): string {
  if (Math.abs(amount) >= 1_000_000_000) return `$${(amount / 1_000_000_000).toFixed(2)} billion`;
  if (Math.abs(amount) >= 1_000_000) return `$${(amount / 1_000_000).toFixed(1)} million`;
  return `$${amount.toLocaleString("en-US")}`;
}
