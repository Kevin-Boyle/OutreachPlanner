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
  /** The touches that need a text, in order. */
  touches: T.Touch[];
  /** All touches of the campaign, so that a text knows what comes before and after it. */
  campaign: T.Touch[];
  /** What this person already gets in other touches. */
  written: { step: number; channel: T.Channel; body: string }[];
}

export interface NewStep {
  channel: T.Channel;
  purpose: string;
  subject: string;
  body: string;
  claims: T.Claim[];
}

/** The text for one touch. The touch already has the channel and the purpose. */
export type NewText = Pick<NewStep, "subject" | "body" | "claims">;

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

export interface DiscoverContext {
  /** The person's own words. */
  text: string;
  name: string;
  /** The full set for a new industry, the personas that the list does not have, or one persona with this name. */
  want: "all" | "missing" | { only: string };
  /** Companies of the kind that the seller means, in the seller's words. */
  examples: string;
  /** What the seller offers. A persona must be a possible buyer of it. */
  offer: string;
  industries: T.Industry[];
  personas: T.Persona[];
  settings: T.Settings;
}

export interface ProposeContext {
  text: string;
  industries: T.Industry[];
  personas: T.Persona[];
  practices: T.Practice[];
  partners: T.Partner[];
  offerings: T.Offering[];
  /** What saved documents say, with the closest to the text first. */
  statements: { company: string; text: string }[];
  settings: T.Settings;
}

export interface TitlesContext {
  titles: string[];
  personas: T.Persona[];
  industry: T.Industry;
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
  /** Returns one text for each item in `touches`, in the same order. */
  draft(context: DraftContext): Promise<{ plan: T.Plan; steps: NewText[] }>;
  post(context: PostContext): Promise<NewStep>;
  /** One answer in a conversation about an industry, a persona or an offering. */
  develop(context: DevelopContext): Promise<{ text: string; asks: string | null; suggestions: NewSuggestion[] }>;
  /** Describes an industry and the people who buy in it. Only Claude can do this. */
  discover(context: DiscoverContext): Promise<{ industry: T.IndustryDraft & { parentId: string | null }; personas: T.PersonaDraft[] }>;
  /** Drafts an offering from one sentence, with the personas that probably have the problem. */
  propose(context: ProposeContext): Promise<Omit<T.Proposal, "needs">>;
  /** Links job titles to personas, for the titles that no persona lists. */
  titles(context: TitlesContext): Promise<{ title: string; personaId: string | null }[]>;
}

export const MAX_OFFERINGS_PER_PERSONA = 3;
/** A longer list of buyers says that nobody in particular has the problem. */
export const MAX_NEW_BUYERS = 6;
