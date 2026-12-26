import { Refused } from "../db.ts";

const TIMEOUT_MS = 30_000;

/** Reads from one of the fixed public data services. It never uses an address that a document or a person supplies. */
export async function getText(service: string, url: string, headers: Record<string, string> = {}): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new Refused(`${service} did not answer. Check the network connection, or paste the text.`);
  }
  if (response.status === 404) throw new Refused(`${service} has no record with that number or name.`);
  if (response.status === 403 && service === "SEC EDGAR") {
    throw new Refused("The SEC refused the request. It asks for a name and an email address in SEC_USER_AGENT. Check the .env file.");
  }
  if (!response.ok) throw new Refused(`${service} returned status ${response.status}. Try again later, or paste the text.`);
  return response.text();
}
