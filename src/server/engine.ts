import type * as T from "../shared/types.ts";

export type NumberedPassage = T.Passage & { sourceTitle: string };

export interface CompanyContext {
  company: T.Company;
  industry: T.Industry;
  personas: T.Persona[];
  sources: T.Source[];
  passages: NumberedPassage[];
}

export type NewStatement = Omit<T.Statement, "id" | "companyId">;
export type NewSignal = Omit<T.Signal, "id" | "companyId">;
export type NewMatch = Omit<T.Match, "id" | "companyId" | "status">;

export interface MatchContext extends CompanyContext {
  offerings: T.Offering[];
  statements: T.Statement[];
  signals: T.Signal[];
}

export interface DraftContext {
  contact: T.Contact;
  persona: T.Persona;
  company: T.Company;
  offering: T.Offering;
  match: T.Match;
  signal: T.Signal | null;
  /** The passages that the match and the signal quote. A draft can use no other text about the company. */
  passages: NumberedPassage[];
  settings: T.Settings;
  /** Drafts that the sender changed before sending, newest first. */
  edits: { before: string; after: string }[];
  /** Messages that got a positive reply, from the same industry first. */
  worked: { industry: string; body: string }[];
  /** Differences in earlier results that are probably not chance. */
  patterns: string[];
}

export interface NewStep {
  channel: T.Channel;
  purpose: string;
  subject: string;
  body: string;
  claims: T.Claim[];
}

export interface PostContext {
  offering: T.Offering;
  industry: T.Industry;
  personas: T.Persona[];
  settings: T.Settings;
}

export interface DevelopContext {
  subject: T.Subject;
  record: T.Industry | T.Persona | T.Offering;
  /** The industry with the wider ones that contain it. An offering can have more than one. */
  path: string[];
  /** The personas that an offering is for. */
  chosen: T.Persona[];
  personas: T.Persona[];
  industryNames: Map<string, string>;
  /** Each one has the ids of all its personas, also those that it gets through a kind of role. */
  offerings: T.Offering[];
  /** What saved documents say about companies in the industry. */
  statements: { company: string; text: string }[];
  talks: T.Talk[];
  settings: T.Settings;
}

export type NewSuggestion = Omit<T.Suggestion, "id" | "status">;

/**
 * The steps that need judgment. The app can use Claude or a simple local version.
 * The workflow checks every quote that an engine returns, so an engine is never trusted.
 */
export interface Engine {
  readonly name: "claude" | "local";
  research(context: CompanyContext): Promise<{ statements: NewStatement[]; signals: NewSignal[] }>;
  match(context: MatchContext): Promise<NewMatch[]>;
  draft(context: DraftContext): Promise<{ plan: T.Plan; steps: NewStep[] }>;
  post(context: PostContext): Promise<NewStep>;
  /** One answer in a conversation about an industry, a persona or an offering. */
  develop(context: DevelopContext): Promise<{ text: string; asks: string | null; suggestions: NewSuggestion[] }>;
}

/** Days after the start of a sequence, counted in weekdays. */
export const STEP_DAYS = [0, 3, 7, 12];

export const MAX_OFFERINGS_PER_PERSONA = 3;
