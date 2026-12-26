export type BuyingRole = "decides" | "influences" | "uses" | "can block";
export type StatementStatus = "stated" | "reported" | "inferred";
export type MatchStatus = "proposed" | "accepted" | "rejected";
export type Channel = "email" | "linkedin" | "linkedin_post" | "phone";
export type MessageStatus = "draft" | "approved" | "sent" | "cancelled";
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
  summary: string;
  pressures: string[];
  departments: string[];
  vocabulary: { term: string; meaning: string }[];
  /** Subjects to look for in a company's documents. */
  topics: { name: string; words: string[] }[];
  /** Kinds of event that can be a reason to write, and how long each one stays current. */
  events: { name: string; words: string[]; personaIds: string[]; departments: string[]; lastsDays: number }[];
}

export interface Persona {
  id: string;
  industryId: string;
  name: string;
  buyingRole: BuyingRole;
  responsibilities: string;
  measures: string[];
  problems: string[];
  titles: string[];
}

export interface Offering {
  id: string;
  name: string;
  problem: string;
  /** The roles that have this problem. */
  personaIds: string[];
  signs: string[];
  keywords: string[];
  proof: string[];
  useful: string;
  question: string;
  size: string;
  poorFit: string[];
}

export interface Company {
  id: string;
  name: string;
  industryId: string;
  domain: string;
  about: string;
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
  madeBy: "claude" | "keywords" | "sample";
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
  step: number;
  channel: Channel;
  purpose: string;
  subject: string;
  body: string;
  claims: Claim[];
  checks: Check[];
  scheduledOn: string;
  status: MessageStatus;
  approvedHash: string | null;
  sentOn: string | null;
  writer: Writer;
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
