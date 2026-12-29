import { useCallback, useEffect, useState } from "react";
import type { Tally } from "../shared/compare.ts";
import type * as T from "../shared/types.ts";

export interface Reference {
  industries: T.Industry[];
  personas: T.Persona[];
  practices: T.Practice[];
  offerings: T.Offering[];
  partners: T.Partner[];
  joints: T.Joint[];
  settings: T.Settings;
  engine: "claude" | "local";
  model: string | null;
  spentThisMonth: number;
  today: string;
  mailAddress: string | null;
  lastInboxCheck: string | null;
  lastNewsCheck: string | null;
}
export interface Account extends T.Company {
  sources: number;
  statements: number;
  signals: number;
  accepted: number;
  toReview: number;
  people: number;
}
export interface CompanyRow extends Account, Tally {
  lastContactOn: string | null;
}
export interface MessageView extends T.Message {
  finalText: string;
  campaign: string;
  contact: T.Contact | null;
  company: string | null;
  batch: T.Batch | null;
  sequenceStatus: T.Sequence["status"] | null;
  outcomes: T.Outcome[];
}
export type PassageView = T.Passage & { sourceTitle: string };
export interface CompanyView {
  company: T.Company;
  sources: T.Source[];
  passages: PassageView[];
  statements: T.Statement[];
  signals: T.Signal[];
  findings: T.Finding[];
  unmet: string[];
  matches: T.Match[];
  /** Partners that the saved sources name. */
  partners: { partnerId: string; evidence: T.Evidence }[];
  people: T.Ranked[];
  estimateUsd: number | null;
}
/** Counts by the id of an industry, a persona or an offering. A missing id means zero. */
export interface Library {
  companies: Record<string, number>;
  people: Record<string, number>;
  matches: Record<string, number>;
  byPersona: Record<string, Tally>;
  byOffering: Record<string, Tally>;
  byIndustry: Record<string, Tally>;
}
export interface CampaignRow extends T.Campaign {
  offering: string;
  people: number;
  batches: number;
  /** The first start date from today. */
  nextStart: string | null;
  touchCount: number;
  drafts: number;
  approved: number;
  sent: number;
}
export interface SequenceView extends T.Sequence {
  contact: T.Contact;
  company: string;
  match: T.Match;
  messages: MessageView[];
}
export interface BatchView extends T.Batch {
  people: number;
  hasStarted: boolean;
  /** Planned touches with no text. */
  toWrite: number;
  toReview: number;
  nextOn: string | null;
}
export type NamedBatch = BatchView & { campaign: string };
export type Candidate = T.Ranked & { basis: "research" | "role" | "other" };
export interface CalendarView {
  messages: MessageView[];
  batches: NamedBatch[];
  conferences: T.Conference[];
}
export interface CampaignView {
  campaign: T.Campaign;
  offering: T.Offering;
  sequences: SequenceView[];
  posts: MessageView[];
  batches: BatchView[];
}
export interface TodayView {
  due: MessageView[];
  upcoming: number;
  replies: (T.Reply & { contact: T.Contact; campaignId: string })[];
  sending: MessageView[];
  news: (T.Finding & { company: string })[];
  drafts: MessageView[];
  batches: NamedBatch[];
  actions: { contactId: string; person: string; company: string; action: string; why: string; dueOn: string }[];
  paused: (T.Sequence & { contact: T.Contact })[];
  best: T.Ranked[];
  toReview: Account[];
  unmet: (T.Signal & { company: string })[];
}

export async function call<R = unknown>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<R> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      ...(method === "GET" ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }),
    });
  } catch {
    throw new Error("The planner's server is not running. Start it again with `npm start`.");
  }
  const result = (await response.json().catch(() => ({ error: "The server did not answer correctly." }))) as R & { error?: string };
  if (!response.ok) throw new Error(result.error ?? "Something went wrong.");
  return result;
}

/** Loads data for a screen. `reload` gets it again and keeps the old data visible until the new data arrives. */
export function useData<R>(path: string) {
  const [state, setState] = useState<{ path: string; data?: R; error?: string }>({ path });
  const reload = useCallback(async () => {
    try {
      const data = await call<R>("GET", path);
      setState({ path, data });
    } catch (error) {
      setState((old) => ({ ...old, path, error: (error as Error).message }));
    }
  }, [path]);
  useEffect(() => {
    let current = true;
    call<R>("GET", path).then(
      (data) => current && setState({ path, data }),
      (error: Error) => current && setState({ path, error: error.message }),
    );
    return () => {
      current = false;
    };
  }, [path]);
  const fresh = state.path === path;
  return { data: fresh ? state.data : undefined, error: fresh ? state.error : undefined, reload };
}
