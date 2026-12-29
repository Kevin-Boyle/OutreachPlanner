import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type * as T from "../shared/types.ts";

const SCHEMA = `
create table if not exists settings (key text primary key, value text not null);
create table if not exists industries (
  id text primary key, name text not null, summary text not null, pressures text not null,
  departments text not null, vocabulary text not null, topics text not null, events text not null,
  parentId text references industries(id), editedOn text);
create table if not exists personas (
  id text primary key, industryId text not null references industries(id), name text not null,
  kind text not null default '', buyingRole text not null, responsibilities text not null, measures text not null,
  problems text not null, titles text not null, challenges text not null default '[]', opportunities text not null default '[]',
  notes text not null default '', origin text not null default 'starter', reviewedOn text, editedOn text, archived integer not null default 0);
create table if not exists practices (
  id text primary key, name text not null, summary text not null, parentId text references practices(id));
create table if not exists offerings (
  id text primary key, name text not null, problem text not null, personaIds text not null,
  signs text not null, keywords text not null, proof text not null, useful text not null,
  question text not null, size text not null, poorFit text not null, practiceId text references practices(id),
  industryIds text not null default '[]', kinds text not null default '[]', archived integer not null default 0);
create table if not exists partners (
  id text primary key, name text not null, summary text not null, contact text not null);
create table if not exists joints (
  id text primary key, partnerId text not null references partners(id) on delete cascade,
  offeringId text not null references offerings(id) on delete cascade, stage text not null,
  ours text not null, theirs text not null, unique (partnerId, offeringId));
create table if not exists talks (
  id text primary key, subject text not null, subjectId text not null, author text not null, text text not null,
  asks text, suggestions text not null, createdAt text not null);
create table if not exists companies (
  id text primary key, name text not null, industryId text not null references industries(id),
  domain text not null, about text not null, location text not null default '', cik text not null default '', isSample integer not null);
create table if not exists sources (
  id text primary key, companyId text not null references companies(id) on delete cascade,
  title text not null, url text not null, kind text not null, publishedOn text, retrievedOn text not null);
create table if not exists passages (
  id text primary key, sourceId text not null references sources(id) on delete cascade,
  n integer not null, text text not null);
create table if not exists statements (
  id text primary key, companyId text not null references companies(id) on delete cascade,
  topic text not null, text text not null, status text not null, evidence text not null);
create table if not exists signals (
  id text primary key, companyId text not null references companies(id) on delete cascade,
  title text not null, summary text not null, happenedOn text not null, expiresOn text not null,
  departments text not null, personaIds text not null, evidence text not null);
create table if not exists matches (
  id text primary key, companyId text not null references companies(id) on delete cascade,
  personaId text not null references personas(id), offeringId text references offerings(id),
  problem text not null, reason text not null, counter text not null, fit integer not null,
  evidence text not null, signalId text references signals(id) on delete set null,
  status text not null, madeBy text not null);
create table if not exists contacts (
  id text primary key, companyId text not null references companies(id) on delete cascade,
  name text not null, title text not null, personaId text references personas(id),
  email text not null, emailVerified integer not null, linkedin text not null, location text not null default '',
  relationship text not null, origin text not null, optedOut integer not null,
  lastContactedOn text, notes text not null);
create table if not exists campaigns (
  id text primary key, name text not null, offeringId text not null references offerings(id),
  createdOn text not null, touches text);
create table if not exists batches (
  id text primary key, campaignId text not null references campaigns(id) on delete cascade,
  name text not null, startsOn text not null);
create table if not exists sequences (
  id text primary key, campaignId text not null references campaigns(id) on delete cascade,
  contactId text not null references contacts(id) on delete cascade,
  matchId text not null references matches(id) on delete cascade,
  plan text not null, status text not null, statusReason text not null,
  batchId text references batches(id), startsOn text);
create table if not exists messages (
  id text primary key, campaignId text not null references campaigns(id) on delete cascade,
  sequenceId text references sequences(id) on delete cascade, step integer not null,
  channel text not null, purpose text not null, subject text not null, body text not null,
  claims text not null, checks text not null, scheduledOn text not null, status text not null,
  approvedHash text, sentOn text, writer text not null, originalBody text not null default '', mailId text,
  touchId text, fixedDate integer not null default 0);
create table if not exists outcomes (
  id text primary key, messageId text not null references messages(id) on delete cascade,
  contactId text not null references contacts(id) on delete cascade, kind text not null,
  happenedOn text not null, note text not null);
create table if not exists findings (
  id text primary key, companyId text not null references companies(id) on delete cascade,
  title text not null, url text not null, publisher text not null, publishedOn text not null,
  kind text not null, event text not null, status text not null, unique (companyId, url));
create table if not exists replies (
  id text primary key, messageId text not null references messages(id) on delete cascade,
  contactId text not null references contacts(id) on delete cascade, receivedOn text not null,
  kind text not null, subject text not null, text text not null, handled integer not null);
create table if not exists conferences (
  id text primary key, name text not null, startsOn text not null, endsOn text not null,
  place text not null, url text not null, personaIds text not null);
create table if not exists usage (
  id text primary key, step text not null, model text not null, inputTokens integer not null,
  outputTokens integer not null, costUsd real not null, createdAt text not null);
create index if not exists passages_source on passages(sourceId);
create index if not exists messages_day on messages(scheduledOn);
`;

/** Columns that a database from an earlier version does not have. */
const ADDED_COLUMNS: [table: string, column: string, definition: string][] = [
  ["personas", "kind", "text not null default ''"],
  ["companies", "location", "text not null default ''"],
  ["contacts", "location", "text not null default ''"],
  ["companies", "cik", "text not null default ''"],
  ["messages", "originalBody", "text not null default ''"],
  ["messages", "mailId", "text"],
  // These stay empty until `upgradeCampaigns` fills them.
  ["campaigns", "touches", "text"],
  ["sequences", "batchId", "text references batches(id)"],
  ["sequences", "startsOn", "text"],
  ["messages", "touchId", "text"],
  ["messages", "fixedDate", "integer not null default 0"],
  ["industries", "parentId", "text references industries(id)"],
  ["industries", "editedOn", "text"],
  ["personas", "challenges", "text not null default '[]'"],
  ["personas", "opportunities", "text not null default '[]'"],
  ["personas", "notes", "text not null default ''"],
  ["personas", "editedOn", "text"],
  ["personas", "archived", "integer not null default 0"],
  ["personas", "origin", "text not null default 'starter'"],
  ["personas", "reviewedOn", "text"],
  ["practices", "parentId", "text references practices(id)"],
  ["offerings", "practiceId", "text references practices(id)"],
  ["offerings", "industryIds", "text not null default '[]'"],
  ["offerings", "kinds", "text not null default '[]'"],
  ["offerings", "archived", "integer not null default 0"],
];

export interface Usage {
  id: string;
  step: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  createdAt: string;
}

interface Tables {
  industries: T.Industry;
  personas: T.Persona;
  practices: T.Practice;
  partners: T.Partner;
  joints: T.Joint;
  talks: T.Talk;
  offerings: T.Offering;
  companies: T.Company;
  sources: T.Source;
  passages: T.Passage;
  statements: T.Statement;
  signals: T.Signal;
  matches: T.Match;
  contacts: T.Contact;
  campaigns: T.Campaign;
  batches: T.Batch;
  sequences: T.Sequence;
  messages: T.Message;
  outcomes: T.Outcome;
  findings: T.Finding;
  replies: T.Reply;
  conferences: T.Conference;
  usage: Usage;
}
type TableName = keyof Tables;

const JSON_COLUMNS = new Set([
  "pressures", "departments", "vocabulary", "measures", "problems", "titles", "signs", "keywords",
  "proof", "poorFit", "evidence", "personaIds", "plan", "claims", "checks", "topics", "events",
  "challenges", "opportunities", "industryIds", "kinds", "suggestions", "touches",
]);
const BOOLEAN_COLUMNS = new Set(["isSample", "emailVerified", "optedOut", "handled", "archived", "fixedDate"]);

type Cell = string | number | null;

function encode(value: unknown): Cell {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "object") return JSON.stringify(value);
  return value as Cell;
}

function decode<R>(row: Record<string, unknown>): R {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (JSON_COLUMNS.has(key)) out[key] = JSON.parse(value as string);
    else if (BOOLEAN_COLUMNS.has(key)) out[key] = value === 1;
    else out[key] = value;
  }
  return out as R;
}

export const newId = () => randomUUID().slice(0, 13);

export class Store {
  readonly sql: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.sql = new DatabaseSync(path);
    // The database has names, email addresses and notes, so other users of the computer must not read it.
    for (const file of [path, `${path}-wal`, `${path}-shm`]) if (existsSync(file)) chmodSync(file, 0o600);
    this.sql.exec("pragma foreign_keys = on; pragma journal_mode = wal;");
    this.sql.exec(SCHEMA);
    for (const [table, column, definition] of ADDED_COLUMNS) {
      const exists = this.sql.prepare(`select 1 from pragma_table_info(?) where name = ?`).get(table, column);
      if (!exists) this.sql.exec(`alter table ${table} add column ${column} ${definition}`);
    }
  }

  all<N extends TableName>(table: N, where: Partial<Tables[N]> = {}): Tables[N][] {
    const keys = Object.keys(where);
    const filter = keys.length ? ` where ${keys.map((k) => `${k} is ?`).join(" and ")}` : "";
    const values = Object.values(where).map(encode);
    const rows = this.sql.prepare(`select * from ${table}${filter} order by rowid`).all(...values);
    return rows.map((row) => decode<Tables[N]>(row));
  }

  find<N extends TableName>(table: N, id: string): Tables[N] | null {
    const row = this.sql.prepare(`select * from ${table} where id = ?`).get(id);
    return row ? decode<Tables[N]>(row) : null;
  }

  get<N extends TableName>(table: N, id: string): Tables[N] {
    const row = this.find(table, id);
    if (!row) throw new NotFound(`No ${table} record has the id "${id}".`);
    return row;
  }

  insert<N extends TableName>(table: N, row: Omit<Tables[N], "id"> & { id?: string }): Tables[N] {
    const full = { ...row, id: row.id ?? newId() } as unknown as Tables[N];
    const keys = Object.keys(full);
    this.sql
      .prepare(`insert into ${table} (${keys.join(",")}) values (${keys.map(() => "?").join(",")})`)
      .run(...Object.values(full).map(encode));
    return full;
  }

  update<N extends TableName>(table: N, id: string, patch: Partial<Tables[N]>): Tables[N] {
    const keys = Object.keys(patch);
    if (keys.length) {
      this.sql
        .prepare(`update ${table} set ${keys.map((k) => `${k} = ?`).join(",")} where id = ?`)
        .run(...Object.values(patch).map(encode), id);
    }
    return this.get(table, id);
  }

  remove(table: TableName, id: string): void {
    this.sql.prepare(`delete from ${table} where id = ?`).run(id);
  }

  /** Runs all writes in `work`, or none of them if it throws. */
  transaction<R>(work: () => R): R {
    this.sql.exec("begin");
    try {
      const result = work();
      this.sql.exec("commit");
      return result;
    } catch (error) {
      this.sql.exec("rollback");
      throw error;
    }
  }

  /** Small facts about the program itself, such as the time of the last inbox check. */
  note(key: string): string | null {
    const row = this.sql.prepare("select value from settings where key = ?").get(`note:${key}`);
    return row ? (row.value as string) : null;
  }

  saveNote(key: string, value: string): void {
    this.sql
      .prepare("insert into settings values (?, ?) on conflict(key) do update set value = excluded.value")
      .run(`note:${key}`, value);
  }

  settings(): T.Settings {
    const row = this.sql.prepare("select value from settings where key = 'settings'").get();
    return { ...DEFAULT_SETTINGS, ...(row ? JSON.parse(row.value as string) : {}) };
  }

  saveSettings(patch: Partial<T.Settings>): T.Settings {
    const next = { ...this.settings(), ...patch };
    this.sql
      .prepare("insert into settings values ('settings', ?) on conflict(key) do update set value = excluded.value")
      .run(JSON.stringify(next));
    return next;
  }

  passagesOf(companyId: string): (T.Passage & { sourceTitle: string })[] {
    return this.sql
      .prepare(
        `select p.*, s.title as sourceTitle from passages p join sources s on s.id = p.sourceId
         where s.companyId = ? order by s.rowid, p.n`,
      )
      .all(companyId) as unknown as (T.Passage & { sourceTitle: string })[];
  }
}

export class NotFound extends Error {}
/** The request is not allowed in the current state. The message tells the person why. */
export class Refused extends Error {}

export const DEFAULT_SETTINGS: T.Settings = {
  sells: "services",
  senderName: "",
  senderFirm: "",
  senderEmail: "",
  postalAddress: "",
  writingNotes: "",
  writingSamples: "",
  weights: { fit: 35, reason: 25, influence: 20, relationship: 10, reachability: 10 },
  emailsPerDay: 20,
  peoplePerCompany: 3,
  quietDays: 30,
  monthlyLimitUsd: 20,
  watchDaily: false,
};
