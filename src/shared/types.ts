export type BuyingRole = "decides" | "influences" | "uses" | "can block";
export type StatementStatus = "stated" | "reported" | "inferred";
export type MatchStatus = "proposed" | "accepted" | "rejected";
export type Channel = "email" | "linkedin_invite" | "linkedin" | "linkedin_post" | "phone" | "other";
/** "sending" is normally very short. If it stays, the program stopped before the mail server answered. */
export type MessageStatus = "draft" | "approved" | "sending" | "sent" | "cancelled";
export type Relationship = "none" | "shared connection" | "prior contact" | "past client";
export type OutcomeKind =
  | "interested"
  | "later"
  | "wrong person"
  | "not interested"
  | "opt-out"
  | "bounce"
  | "meeting"
  | "opportunity";
export type Writer = "claude" | "template" | "you";

export interface Industry {
  id: string;
  name: string;
  /** The wider industry that this one is part of, or null at the top level. */
  parentId: string | null;
  /** The day when a person changed this record in the app. A pack file no longer replaces it. */
  editedOn: string | null;
  summary: string;
  pressures: string[];
  departments: string[];
  vocabulary: { term: string; meaning: string }[];
  /** Subjects to look for in a company's documents. */
  topics: { name: string; words: string[] }[];
  /** Kinds of event that can be a reason to write, and how long each one stays current. */
  events: { name: string; words: string[]; personaIds: string[]; departments: string[]; lastsDays: number }[];
}

/** Who wrote a persona first: a starter set, the common roles, Claude, an answer that you pasted from a chat, or you. */
export type Origin = "starter" | "common" | "claude" | "chat" | "you";

export interface Persona {
  id: string;
  industryId: string;
  name: string;
  /** The same words in every industry, so that roles can be compared between industries. */
  kind: string;
  buyingRole: BuyingRole;
  responsibilities: string;
  measures: string[];
  /** What goes wrong for this persona, and what they feel first. */
  problems: string[];
  /** Why the problems are hard to fix. */
  challenges: string[];
  /** Where somebody from outside can help. */
  opportunities: string[];
  titles: string[];
  /** What you know that is not in the other fields. */
  notes: string;
  origin: Origin;
  /** The day when a person last said that this persona is right, or changed it. Null means that nobody checked it. */
  reviewedOn: string | null;
  editedOn: string | null;
  /** An archived persona stays in old results, but nothing new uses it. */
  archived: boolean;
}

/** A group of offerings that one team delivers. */
export interface Practice {
  id: string;
  /** The wider practice area that contains this one. There are at most two levels. */
  parentId: string | null;
  name: string;
  summary: string;
}

/** A company that sells together with you, such as a software maker. It is not a practice area. */
export interface Partner {
  id: string;
  name: string;
  summary: string;
  /** Who to speak with at the partner, and how. */
  contact: string;
}

export type JointStage = "idea" | "agreed" | "selling";
/** An offering that you and a partner sell together. */
export interface Joint {
  id: string;
  partnerId: string;
  offeringId: string;
  stage: JointStage;
  /** What each side does. */
  ours: string;
  theirs: string;
}

export interface Offering {
  id: string;
  /** Null until a person puts the offering in a practice area. */
  practiceId: string | null;
  name: string;
  problem: string;
  /** The industries that this offering is for. A wider industry includes the ones below it. Empty means every industry. */
  industryIds: string[];
  /** Kinds of role that have this problem in each of those industries. */
  kinds: string[];
  /** Single personas that have this problem, in addition to the kinds. */
  personaIds: string[];
  signs: string[];
  keywords: string[];
  proof: string[];
  useful: string;
  question: string;
  size: string;
  poorFit: string[];
  archived: boolean;
}

/** A first draft of an offering, made from one sentence. */
export interface Proposal {
  name: string;
  problem: string;
  practiceId: string | null;
  partnerId: string | null;
  buyers: { personaId: string; why: string }[];
  signs: string[];
  keywords: string[];
  poorFit: string[];
  useful: string;
  question: string;
  /** What saved research says about companies with this need. */
  needs: { companyId: string; company: string; text: string }[];
}

/** Personas that an industry does not have yet. Nothing is saved until the person keeps one. */
export type Candidate = PersonaDraft & { origin: Origin };
export interface Missing {
  personas: Candidate[];
}

/** One person from a CSV file, before anything is saved. */
export interface ImportRow {
  row: number;
  name: string;
  title: string;
  company: string;
  companyId: string | null;
  email: string;
  linkedin: string;
  location: string;
  optedOut: boolean;
  personaId: string | null;
  /** How the persona was found. "title" means that the persona lists this title. */
  how: "title" | "close" | "claude" | "you" | "none";
  /** If no persona has the title, a persona that the industry could add for it. */
  suggested?: Candidate | null;
}
export interface ImportPreview {
  rows: ImportRow[];
  newCompanies: { name: string; people: number; industryId: string | null }[];
  skipped: { row: number; reason: string }[];
  matches: (Pick<Match, "companyId" | "personaId" | "problem" | "fit" | "status"> & { offeringId: string })[];
  /** The companies that have research. */
  researched: string[];
}
export interface ImportInput {
  rows: ImportRow[];
  newCompanies: { name: string; industryId: string }[];
  /** Adds each corrected title to its persona. */
  remember: boolean;
}

export type Subject = "industry" | "persona" | "offering";
/** Where a suggestion comes from. A person must check general knowledge before they use it. */
export type Basis = "you" | "research" | "general";

export type PersonaDraft = Pick<Persona, "name" | "kind" | "buyingRole" | "responsibilities" | "measures" | "problems" | "challenges" | "opportunities" | "titles">;
export type OfferingDraft = Pick<Offering, "name" | "problem" | "kinds" | "signs" | "keywords" | "useful" | "question" | "size" | "poorFit">;
export type IndustryDraft = Pick<Industry, "name" | "summary" | "pressures" | "departments" | "topics">;

/** One change that the person can accept or leave out. */
export type Change =
  | { kind: "edit"; field: string; action: "add" | "replace" | "remove"; before: string; after: string }
  | { kind: "persona"; draft: PersonaDraft }
  | { kind: "offering"; draft: OfferingDraft }
  | { kind: "industry"; draft: IndustryDraft };

export interface Suggestion {
  id: string;
  basis: Basis;
  why: string;
  change: Change;
  status: "open" | "accepted" | "dismissed";
}

/** One turn in a conversation about an industry, a persona or an offering. */
export interface Talk {
  id: string;
  subject: Subject;
  subjectId: string;
  author: "you" | "claude" | "questions";
  text: string;
  /** The field that a fixed question asks about. */
  asks: string | null;
  suggestions: Suggestion[];
  createdAt: string;
}

export interface Company {
  id: string;
  name: string;
  industryId: string;
  domain: string;
  about: string;
  /** The head office, for example "Madison, WI". Empty if it is not known. */
  location: string;
  /** The SEC number of a public company, or empty. */
  cik: string;
  isSample: boolean;
}

export interface Source {
  id: string;
  companyId: string;
  title: string;
  url: string;
  kind: "filing" | "plan" | "news" | "website" | "pasted";
  publishedOn: string | null;
  retrievedOn: string;
}

export interface Passage {
  id: string;
  sourceId: string;
  n: number;
  text: string;
}

/** An exact quote from a saved passage. Code verifies it before it is stored. */
export interface Evidence {
  passageId: string;
  quote: string;
}

export interface Statement {
  id: string;
  companyId: string;
  topic: string;
  text: string;
  status: StatementStatus;
  evidence: Evidence;
}

export interface Signal {
  id: string;
  companyId: string;
  title: string;
  summary: string;
  happenedOn: string;
  expiresOn: string;
  departments: string[];
  personaIds: string[];
  evidence: Evidence;
}

export interface Match {
  id: string;
  companyId: string;
  personaId: string;
  /** Null means that no offering is a good match for this role. */
  offeringId: string | null;
  problem: string;
  reason: string;
  counter: string;
  fit: number;
  evidence: Evidence[];
  signalId: string | null;
  status: MatchStatus;
  /** "you" means that a person chose the offering for a campaign before there was research. */
  madeBy: "claude" | "keywords" | "sample" | "you";
}

export interface Contact {
  id: string;
  companyId: string;
  name: string;
  title: string;
  personaId: string | null;
  email: string;
  emailVerified: boolean;
  linkedin: string;
  /** Where this person works. Empty if it is not known. */
  location: string;
  relationship: Relationship;
  origin: string;
  optedOut: boolean;
  lastContactedOn: string | null;
  notes: string;
}

export interface Campaign {
  id: string;
  name: string;
  offeringId: string;
  createdOn: string;
  /** In the order of their days. */
  touches: Touch[];
}

/** One planned contact in a campaign. Each person in the campaign gets a message for it. */
export interface Touch {
  id: string;
  channel: Exclude<Channel, "linkedin_post">;
  /** Weekdays after the person's start date. The first day is 0. */
  day: number;
  purpose: string;
  /** The person's own text for everybody. If the body is empty, the planner writes a text for each person. */
  subject: string;
  body: string;
  /** Not in the plan now, but somebody already received it. */
  removed: boolean;
}

/** People in one campaign who start together. */
export interface Batch {
  id: string;
  campaignId: string;
  name: string;
  startsOn: string;
}

export interface Plan {
  reason: string;
  problem: string;
  offering: string;
  proof: string;
  ask: string;
}

export interface Sequence {
  id: string;
  campaignId: string;
  contactId: string;
  matchId: string;
  plan: Plan;
  status: "active" | "paused" | "stopped" | "finished";
  statusReason: string;
  batchId: string;
  /** The day of the first touch. Colleagues in one batch start on different days. */
  startsOn: string;
}

export type Support =
  | { kind: "passage"; passageId: string; quote: string }
  | { kind: "proof"; offeringId: string; quote: string };

export interface Claim {
  text: string;
  support: Support;
}

export interface Check {
  level: "block" | "warn";
  rule: string;
  detail: string;
}

export interface Message {
  id: string;
  campaignId: string;
  /** Null for a LinkedIn post, which belongs to the campaign and not to a person. */
  sequenceId: string | null;
  /** Null for a LinkedIn post. */
  touchId: string | null;
  /** The position of the touch in the campaign, from 1. */
  step: number;
  channel: Channel;
  purpose: string;
  subject: string;
  body: string;
  claims: Claim[];
  checks: Check[];
  scheduledOn: string;
  /** A person set this date for this message, so a change to the campaign does not move it. */
  fixedDate: boolean;
  status: MessageStatus;
  approvedHash: string | null;
  sentOn: string | null;
  writer: Writer;
  /** The first text, before a person changed it. */
  originalBody: string;
  /** The Message-ID header of a sent email. A reply refers to it. */
  mailId: string | null;
}

/** News or a filing that the watch found. A person decides if it is a reason to write. */
export interface Finding {
  id: string;
  companyId: string;
  title: string;
  url: string;
  publisher: string;
  publishedOn: string;
  kind: "news" | "filing";
  /** The kind of event from the industry pack, or empty. */
  event: string;
  status: "new" | "used" | "dismissed";
}

export interface Reply {
  id: string;
  messageId: string;
  contactId: string;
  receivedOn: string;
  kind: "reply" | "automatic" | "bounce" | "opt-out";
  subject: string;
  text: string;
  handled: boolean;
}

export interface Conference {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  place: string;
  url: string;
  personaIds: string[];
}

export interface Outcome {
  id: string;
  messageId: string;
  contactId: string;
  kind: OutcomeKind;
  happenedOn: string;
  note: string;
}

export interface Weights {
  fit: number;
  reason: number;
  influence: number;
  relationship: number;
  reachability: number;
}

export interface Settings {
  /** Changes the words in the app. The data has the same form for both. */
  sells: "services" | "products";
  senderName: string;
  senderFirm: string;
  senderEmail: string;
  postalAddress: string;
  writingNotes: string;
  writingSamples: string;
  weights: Weights;
  emailsPerDay: number;
  peoplePerCompany: number;
  quietDays: number;
  monthlyLimitUsd: number;
  /** Checks for news once a day while the program is open. */
  watchDaily: boolean;
}

export interface Factor {
  key: keyof Weights;
  label: string;
  points: number;
  max: number;
  why: string;
}

export interface Ranked {
  contact: Contact;
  company: Company;
  persona: Persona | null;
  match: Match | null;
  offering: Offering | null;
  signal: Signal | null;
  score: number;
  factors: Factor[];
  /** A reason to hold this person back. The score does not override it. */
  hold: string | null;
}
