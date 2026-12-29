import { type Context, Hono } from "hono";
import { z } from "zod";
import { pathTo, within } from "../shared/catalog.ts";
import { tidyPlace } from "../shared/places.ts";
import { STARTERS, isUnwritten } from "../shared/touches.ts";
import type * as T from "../shared/types.ts";
import { attempts, tally } from "./analysis.ts";
import { MODEL, estimateUsd, spentThisMonth } from "./claude.ts";
import { addBatches, addTouch, candidates, changeBatch, createCampaign, editBatch, editTouch, hasStarted, moveToBatch, planned, removeTouch, writeDrafts } from "./campaigns.ts";
import { matchTitles, previewImport, saveImport } from "./csv.ts";
import { addDays, isDay, today } from "../shared/dates.ts";
import { NotFound, Refused } from "./db.ts";
import { decide, talk, talksAbout } from "./develop.ts";
import { addPersona, chatPrompt, discover, missing, quickPersona, readChat, startersLeft } from "./discover.ts";
import { mentions } from "./engine-local.ts";
import { sentences } from "./evidence.ts";
import { calendarItems, toCalendarFile } from "./ics.ts";
import { propose } from "./propose.ts";
import { buildReport, nextActions } from "./report.ts";
import { readNonprofit, searchNonprofits } from "./sources/propublica.ts";
import { readAnnualReport } from "./sources/sec.ts";
import type { Mailbox } from "./mail.ts";
import { Watch } from "./watch.ts";
import type { Workflow } from "./workflow.ts";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const text = (max = 400) => z.string().trim().max(max);
const day = z.string().refine(isDay, "Use a date in the form YYYY-MM-DD.");
const webAddress = text(500).refine((v) => v === "" || /^https?:\/\//i.test(v), "A link starts with https://");

const place = text(120).transform(tidyPlace);

const NewCompany = z.object({ name: text(120).min(1, "Enter a company name."), domain: text(120).default(""), about: text(400).default(""), location: place.default(""), cik: z.string().trim().regex(/^\d{0,10}$/, "A CIK number has up to 10 digits.").default(""), industryId: text() });
// A default would clear a field that the request leaves out, so the patch has its own form.
const CompanyPatch = z.object({ name: text(120).min(1, "Enter a company name."), about: text(400), location: place, cik: NewCompany.shape.cik.removeDefault(), industryId: text() }).partial();
const NewSource = z.object({
  title: text(200).min(1, "Enter a title."), url: webAddress.default(""), kind: z.enum(["filing", "plan", "news", "website", "pasted"]),
  publishedOn: day.nullable(), text: z.string().min(40, "Paste at least a few sentences.").max(400_000),
});
const NewContact = z.object({
  companyId: text(), name: text(120).min(1, "Enter a name."), title: text(160).min(1, "Enter a title."),
  email: z.union([z.literal(""), z.email("Enter a valid email address.")]).default(""), linkedin: webAddress.default(""), location: place.default(""),
});
const ContactPatch = z.object({
  personaId: text().nullable(), email: z.union([z.literal(""), z.email()]), emailVerified: z.boolean(), linkedin: webAddress, location: place,
  relationship: z.enum(["none", "shared connection", "prior contact", "past client"]), notes: text(2000), optedOut: z.boolean(),
}).partial();
const weight = z.number().min(0).max(100);
const SettingsPatch = z.object({
  sells: z.enum(["services", "products"]), senderName: text(), senderFirm: text(), senderEmail: text(), postalAddress: text(), writingNotes: text(4000), writingSamples: text(20_000),
  weights: z.object({ fit: weight, reason: weight, influence: weight, relationship: weight, reachability: weight })
    .refine((w) => Object.values(w).reduce((a, b) => a + b, 0) === 100, "The five weights must add up to 100."),
  emailsPerDay: z.number().int().min(1).max(200), peoplePerCompany: z.number().int().min(1).max(20),
  quietDays: z.number().int().min(0).max(365), monthlyLimitUsd: z.number().min(0).max(10_000), watchDaily: z.boolean(),
}).partial();
const list = z.array(text(500).min(1)).max(40);
const id = text(80);
const ids = z.array(id).max(200);
const Named = z.object({ name: text(120).min(1, "Enter a name."), summary: text(1000) });
const PracticeInput = Named.extend({ parentId: id.nullable().default(null) });
const PartnerInput = Named.extend({ contact: text(1000) });
const JointInput = z.object({ partnerId: id, offeringId: id, stage: z.enum(["idea", "agreed", "selling"]), ours: text(1000), theirs: text(1000) });
const IndustryInput = Named.extend({ parentId: id.nullable(), pressures: list, departments: list });
const PersonaInput = z.object({
  industryId: id, name: text(120).min(1, "Enter a name."), kind: text(60), buyingRole: z.enum(["decides", "influences", "uses", "can block"]), responsibilities: text(1000),
  measures: list, problems: list, challenges: list, opportunities: list, titles: list, notes: text(4000), archived: z.boolean(),
});
const MissingInput = z.object({ industryId: id, examples: text(2000).default(""), offer: text(2000).default("") });
const ImportInput = z.object({
  rows: z.array(z.object({
    row: z.number().int(), name: text(120).min(1), title: text(160).min(1), company: text(120).min(1), companyId: id.nullable(), email: z.union([z.literal(""), z.email("One of the email addresses is not valid.")]),
    linkedin: webAddress, location: place, optedOut: z.boolean(), personaId: id.nullable(), how: z.enum(["title", "close", "claude", "you", "none"]),
  })).min(1, "Choose at least one person.").max(5000),
  newCompanies: z.array(z.object({ name: text(120).min(1), industryId: id })).max(2000), remember: z.boolean(),
});
const SubjectInput = z.object({ subject: z.enum(["industry", "persona", "offering"]), subjectId: id });
const OfferingInput = z.object({
  practiceId: id.nullable(), industryIds: ids, kinds: list, archived: z.boolean(),
  name: text(120).min(1, "Enter a name."), problem: text(1000).min(1, "Describe the problem."), personaIds: ids, signs: list, keywords: list, proof: list,
  useful: text(500), question: text(500), size: text(200), poorFit: list,
});
const MessagePatch = z.object({
  subject: text(300), body: z.string().max(10_000), scheduledOn: day,
  claims: z.array(z.object({
    text: text(500),
    support: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("passage"), passageId: text(), quote: text(2000) }),
      z.object({ kind: z.literal("proof"), offeringId: text(), quote: text(2000) }),
    ]),
  })).max(40),
}).partial();
const NewOutcome = z.object({
  kind: z.enum(["interested", "later", "wrong person", "not interested", "opt-out", "bounce", "meeting", "opportunity"]), note: text(2000).default(""),
});

const TouchInput = z.object({
  channel: z.enum(["email", "linkedin_invite", "linkedin", "phone", "other"]), day: z.number("Enter a number of weekdays.").int().min(0, "The first day is 0.").max(250, "A sequence has at most 250 weekdays."),
  purpose: text(300), subject: text(300), body: z.string().trim().max(10_000),
});
const NewCampaign = z.object({ name: text(120).min(1, "Enter a name."), offeringId: text(), starter: z.enum(STARTERS.map((s) => s.id) as [string, ...string[]]).default(STARTERS[0]!.id) });
const BatchesInput = z.object({
  contactIds: z.array(id).min(1, "Choose at least one person.").max(1000), startsOn: day,
  size: z.number("Enter the number of people in a batch.").int().min(1, "A batch has at least one person.").max(1000), gap: z.number("Enter a number of weekdays.").int().min(0).max(250),
});

const ConferenceInput = z.object({
  name: text(160).min(1, "Enter a name."), startsOn: day, endsOn: day, place: text(160).default(""), url: webAddress.default(""), personaIds: list.default([]),
}).refine((c) => c.endsOn >= c.startsOn, "The last day is before the first day.");

export interface Services {
  mailbox?: Mailbox | null;
  watch?: Watch;
}

export function createApi(workflow: Workflow, { mailbox = null, watch = new Watch(workflow.store) }: Services = {}): Hono {
  const { store, engine } = workflow;
  const app = new Hono().basePath("/api");

  // The app has no sign-in, so it answers only this computer. The checks stop other websites that are open in the browser.
  app.use(async (c, next) => {
    const host = (c.req.header("host") ?? new URL(c.req.url).host).replace(/:\d+$/, "");
    const origin = c.req.header("origin");
    if (!LOCAL_HOSTS.has(host) || (origin && !LOCAL_HOSTS.has(new URL(origin).hostname))) {
      return c.json({ error: "This address is not allowed." }, 403);
    }
    const isJson = c.req.header("content-type")?.startsWith("application/json");
    if (c.req.method !== "GET" && !isJson) return c.json({ error: "Send JSON." }, 415);
    await next();
  });

  app.onError((error, c) => {
    if (error instanceof z.ZodError) return c.json({ error: error.issues[0]?.message ?? "The input is not valid." }, 400);
    if (error instanceof SyntaxError) return c.json({ error: "The request is not valid JSON." }, 400);
    if (error instanceof NotFound) return c.json({ error: error.message }, 404);
    if (error instanceof Refused) return c.json({ error: error.message }, 409);
    console.error(error);
    return c.json({ error: "Something went wrong. The server window has the details." }, 500);
  });

  /** Each list can show one industry with all the industries inside it. Without the parameter, it shows everything. */
  const industryFilter = (c: Context) => {
    const industryId = c.req.query("industry");
    if (industryId) store.get("industries", industryId);
    const scope = industryId ? within(store.all("industries"), industryId) : null;
    const covers = (industry: string) => !scope || scope.has(industry);
    const companies = new Set(store.all("companies").filter((x) => covers(x.industryId)).map((x) => x.id));
    return { industryId, covers, has: (companyId: string) => companies.has(companyId) };
  };

  /** Public records also give the head office. It fills an empty location, but does not replace one. */
  const addPublicSource = (companyId: string, { location, ...source }: Parameters<Workflow["addSource"]>[1] & { location: string }) => {
    const saved = workflow.addSource(companyId, source);
    if (location && !store.get("companies", companyId).location) store.update("companies", companyId, { location: tidyPlace(capitals(location)) });
    return saved;
  };

  const accountCounts = (company: T.Company) => ({
    ...company,
    sources: store.all("sources", { companyId: company.id }).length,
    statements: store.all("statements", { companyId: company.id }).length,
    signals: store.all("signals", { companyId: company.id }).filter((s) => s.expiresOn > today()).length,
    accepted: store.all("matches", { companyId: company.id, status: "accepted" }).filter((m) => m.offeringId).length,
    toReview: store.all("matches", { companyId: company.id, status: "proposed" }).filter((m) => m.offeringId).length,
    people: store.all("contacts", { companyId: company.id }).length,
  });

  /** Adds the names and the final text, so each screen can show a message without more requests. */
  const present = (message: T.Message) => {
    const sequence = message.sequenceId ? store.get("sequences", message.sequenceId) : null;
    const contact = sequence ? store.get("contacts", sequence.contactId) : null;
    return {
      ...message,
      finalText: workflow.textToSend(message),
      campaign: store.get("campaigns", message.campaignId).name,
      contact,
      company: contact ? store.get("companies", contact.companyId).name : null,
      batch: sequence ? store.get("batches", sequence.batchId) : null,
      sequenceStatus: sequence?.status ?? null,
      outcomes: store.all("outcomes", { messageId: message.id }),
    };
  };

  /** A batch with its size and the work that is left in it. */
  const describeBatch = (batch: T.Batch) => {
    const sequences = store.all("sequences", { batchId: batch.id });
    const messages = sequences.filter((s) => s.status === "active" || s.status === "paused").flatMap((s) => store.all("messages", { sequenceId: s.id }));
    return {
      ...batch,
      people: sequences.length,
      hasStarted: hasStarted(store, batch.id),
      toWrite: messages.filter(isUnwritten).length,
      toReview: messages.filter((m) => m.status === "draft" && !isUnwritten(m)).length,
      nextOn: messages.filter((m) => m.status === "draft" || m.status === "approved").map((m) => m.scheduledOn).sort()[0] ?? null,
    };
  };

  app.get("/reference", (c) =>
    c.json({
      industries: store.all("industries"),
      personas: store.all("personas"),
      practices: store.all("practices"),
      offerings: store.all("offerings"),
      partners: store.all("partners"),
      joints: store.all("joints"),
      settings: store.settings(),
      engine: engine.name,
      model: engine.name === "claude" ? MODEL : null,
      spentThisMonth: spentThisMonth(store),
      today: today(),
      mailAddress: mailbox?.address ?? null,
      lastInboxCheck: store.note("inbox"),
      lastNewsCheck: store.note("watch"),
    }),
  );

  app.get("/today", (c) => {
    const { has, covers } = industryFilter(c);
    const isHere = (contactId: string) => has(store.get("contacts", contactId).companyId);
    // A LinkedIn post has no person, so its campaign decides.
    const shows = (m: ReturnType<typeof present>) => (m.contact ? has(m.contact.companyId) : workflow.industriesOf(store.get("campaigns", m.campaignId)).some(covers));
    const waiting = store.all("messages").filter((m) => m.status === "draft" || m.status === "approved").map(present).filter(shows);
    const active = waiting.filter((m) => m.sequenceStatus !== "paused");
    return c.json({
      due: active.filter((m) => m.status === "approved" && m.scheduledOn <= today()),
      upcoming: active.filter((m) => m.status === "approved" && m.scheduledOn > today() && m.scheduledOn <= addDays(today(), 7)).length,
      batches: store.all("batches").filter((b) => workflow.industriesOf(store.get("campaigns", b.campaignId)).some(covers)).map((b) => ({ ...describeBatch(b), campaign: store.get("campaigns", b.campaignId).name }))
        .filter((b) => b.people > 0 && b.nextOn !== null && (b.startsOn >= today() || b.toWrite > 0)).sort((a, b) => a.nextOn!.localeCompare(b.nextOn!)).slice(0, 8),
      drafts: active.filter((m) => m.status === "draft" && !isUnwritten(m)).sort((a, b) => a.scheduledOn.localeCompare(b.scheduledOn)),
      actions: nextActions(workflow).filter((a) => isHere(a.contactId)),
      replies: store.all("replies", { handled: false }).filter((r) => isHere(r.contactId)).map((r) => ({ ...r, contact: store.get("contacts", r.contactId), campaignId: store.get("messages", r.messageId).campaignId })),
      sending: store.all("messages", { status: "sending" }).map(present).filter(shows),
      news: store.all("findings", { status: "new" }).filter((f) => has(f.companyId)).sort((a, b) => b.publishedOn.localeCompare(a.publishedOn)).slice(0, 8).map((f) => ({ ...f, company: store.get("companies", f.companyId).name })),
      paused: store.all("sequences", { status: "paused" }).filter((s) => isHere(s.contactId)).map((s) => ({ ...s, contact: store.get("contacts", s.contactId) })),
      best: workflow.rank().filter((r) => !r.hold && has(r.company.id)).slice(0, 5),
      toReview: store.all("companies").filter((x) => has(x.id)).map(accountCounts).filter((a) => a.toReview > 0 || (a.sources > 0 && a.statements === 0)),
      unmet: workflow.unmetSignals().filter((s) => has(s.companyId)).map((s) => ({ ...s, company: store.get("companies", s.companyId).name })),
    });
  });

  // Companies
  app.get("/companies", (c) => {
    const { has } = industryFilter(c);
    const results = Map.groupBy(attempts(store), (a) => a.company.id);
    return c.json(store.all("companies").filter((x) => has(x.id)).map((x) => {
      const here = results.get(x.id) ?? [];
      return {
        ...accountCounts(x), ...tally(here),
        lastContactOn: store.all("contacts", { companyId: x.id }).map((p) => p.lastContactedOn ?? "").sort().at(-1) || null,
      };
    }));
  });
  app.post("/companies", async (c) => {
    const input = NewCompany.parse(await c.req.json());
    workflow.checkForCompany(input.industryId);
    if (store.all("companies").some((x) => x.name.toLowerCase() === input.name.toLowerCase())) throw new Refused(`${input.name} is already in your companies.`);
    return c.json(store.insert("companies", { ...input, isSample: false }), 201);
  });
  app.get("/companies/:id", (c) => {
    const companyId = c.req.param("id");
    const passages = store.passagesOf(companyId);
    const characters = passages.reduce((sum, p) => sum + p.text.length, 0);
    return c.json({
      company: store.get("companies", companyId),
      sources: store.all("sources", { companyId }),
      passages,
      statements: store.all("statements", { companyId }),
      signals: store.all("signals", { companyId }).sort((a, b) => b.happenedOn.localeCompare(a.happenedOn)),
      findings: store.all("findings", { companyId }).filter((f) => f.status !== "used").sort((a, b) => b.publishedOn.localeCompare(a.publishedOn)),
      unmet: workflow.unmetSignals(companyId).map((s) => s.id),
      matches: store.all("matches", { companyId }),
      partners: store.all("partners").flatMap((partner) => {
        const quotes = passages.flatMap((p) => sentences(p.text).filter((s) => mentions(s, partner.name)).map((quote) => ({ passageId: p.id, quote })));
        return quotes[0] ? [{ partnerId: partner.id, evidence: quotes[0] }] : [];
      }),
      people: workflow.rank().filter((r) => r.company.id === companyId),
      // Research and matching each read all passages. The output is usually less than 6,000 tokens for each.
      estimateUsd: engine.name === "claude" ? estimateUsd(characters + 6000, 6000) : null,
    });
  });
  app.patch("/companies/:id", async (c) => {
    const { industryId, ...patch } = CompanyPatch.parse(await c.req.json());
    const company = store.get("companies", c.req.param("id"));
    if (industryId && industryId !== company.industryId) workflow.moveCompany(company.id, industryId);
    return c.json(store.update("companies", company.id, patch));
  });
  app.delete("/companies/:id", (c) => {
    store.get("companies", c.req.param("id"));
    store.remove("companies", c.req.param("id"));
    return c.json({ ok: true });
  });
  app.post("/companies/:id/sources", async (c) => c.json(workflow.addSource(c.req.param("id"), NewSource.parse(await c.req.json())), 201));
  app.post("/companies/:id/sources/sec", async (c) => {
    const { company } = z.object({ company: text(20).min(1, "Enter a ticker or a CIK number.") }).parse(await c.req.json());
    return c.json(addPublicSource(c.req.param("id"), await readAnnualReport(company)), 201);
  });
  app.post("/companies/:id/sources/nonprofit", async (c) => {
    const { ein } = z.object({ ein: text(12) }).parse(await c.req.json());
    return c.json(addPublicSource(c.req.param("id"), await readNonprofit(ein.replace(/\D/g, ""))), 201);
  });
  app.get("/nonprofits", async (c) => c.json(await searchNonprofits(text(120).min(2, "Enter a name.").parse(c.req.query("q") ?? ""))));
  app.delete("/sources/:id", (c) => {
    const source = store.get("sources", c.req.param("id"));
    const ids = new Set(store.all("passages", { sourceId: source.id }).map((p) => p.id));
    const inUse = store.all("matches", { companyId: source.companyId }).some((m) => m.status === "accepted" && m.evidence.some((e) => ids.has(e.passageId)));
    if (inUse) throw new Refused("An accepted match quotes this source. Reject the match first.");
    store.transaction(() => {
      for (const table of ["statements", "signals"] as const) {
        for (const row of store.all(table, { companyId: source.companyId })) if (ids.has(row.evidence.passageId)) store.remove(table, row.id);
      }
      for (const m of store.all("matches", { companyId: source.companyId })) if (m.evidence.some((e) => ids.has(e.passageId))) store.remove("matches", m.id);
      store.remove("sources", source.id);
    });
    return c.json({ ok: true });
  });
  app.post("/companies/:id/research", async (c) => c.json(await workflow.research(c.req.param("id"))));
  app.post("/companies/:id/match", async (c) => c.json(await workflow.match(c.req.param("id"))));
  app.patch("/matches/:id", async (c) => {
    const { status } = z.object({ status: z.enum(["proposed", "accepted", "rejected"]) }).parse(await c.req.json());
    return c.json(store.update("matches", store.get("matches", c.req.param("id")).id, { status }));
  });

  // News
  app.post("/news", async (c) => c.json(await watch.check()));
  app.post("/companies/:id/news", async (c) => c.json(await watch.check(c.req.param("id"))));
  app.post("/findings/:id/use", async (c) => {
    const { matchIds } = z.object({ matchIds: list }).parse(await c.req.json());
    return c.json(workflow.useFinding(c.req.param("id"), matchIds), 201);
  });
  app.post("/findings/:id/dismiss", (c) => c.json(store.update("findings", store.get("findings", c.req.param("id")).id, { status: "dismissed" })));

  // People
  app.get("/people", (c) => {
    const { has } = industryFilter(c);
    return c.json(workflow.rank().filter((r) => has(r.company.id)));
  });
  app.post("/people", async (c) => c.json(workflow.addContact(NewContact.parse(await c.req.json())), 201));
  app.post("/people/preview", async (c) => {
    const { csv, ...where } = z.object({ csv: z.string().min(1, "The file is empty.").max(5_000_000), companyId: id.optional(), industryId: id.optional() }).parse(await c.req.json());
    return c.json(await previewImport(store, engine, csv, where));
  });
  app.post("/people/titles", async (c) => {
    const { titles, industryId } = z.object({ titles: z.array(text(160)).max(5000), industryId: id }).parse(await c.req.json());
    return c.json(await matchTitles(store, engine, titles, store.get("industries", industryId).id));
  });
  app.post("/people/import", async (c) => c.json(saveImport(workflow, ImportInput.parse(await c.req.json())), 201));
  app.patch("/people/:id", async (c) => {
    const { optedOut, ...patch } = ContactPatch.parse(await c.req.json());
    const contact = store.get("contacts", c.req.param("id"));
    if (optedOut === false && contact.optedOut) throw new Refused("An opt-out cannot be removed here.");
    if (patch.personaId) store.get("personas", patch.personaId);
    if (optedOut) workflow.optOut(contact.id);
    return c.json(store.update("contacts", contact.id, patch));
  });

  // Campaigns
  app.get("/campaigns", (c) => {
    const { industryId, covers } = industryFilter(c);
    return c.json(
      store.all("campaigns").filter((x) => !industryId || workflow.industriesOf(x).some(covers)).map((campaign) => {
        const messages = store.all("messages", { campaignId: campaign.id });
        const count = (status: T.MessageStatus) => messages.filter((m) => m.status === status).length;
        const starts = store.all("batches", { campaignId: campaign.id }).map((b) => b.startsOn).sort();
        return {
          ...campaign,
          offering: store.get("offerings", campaign.offeringId).name,
          people: store.all("sequences", { campaignId: campaign.id }).length,
          batches: starts.length, nextStart: starts.find((d) => d >= today()) ?? null, touchCount: planned(campaign).length,
          drafts: count("draft"), approved: count("approved"), sent: count("sent"),
        };
      }),
    );
  });
  app.post("/campaigns", async (c) => c.json(createCampaign(store, NewCampaign.parse(await c.req.json())), 201));
  app.patch("/campaigns/:id", async (c) => c.json(store.update("campaigns", store.get("campaigns", c.req.param("id")).id, NewCampaign.pick({ name: true }).parse(await c.req.json()))));
  app.get("/campaigns/:id", (c) => {
    const campaign = store.get("campaigns", c.req.param("id"));
    const messages = store.all("messages", { campaignId: campaign.id }).sort((a, b) => a.step - b.step).map(present);
    const bySequence = Map.groupBy(messages, (m) => m.sequenceId);
    return c.json({
      campaign,
      offering: store.get("offerings", campaign.offeringId),
      batches: store.all("batches", { campaignId: campaign.id }).sort((a, b) => a.startsOn.localeCompare(b.startsOn)).map(describeBatch),
      sequences: store.all("sequences", { campaignId: campaign.id }).map((s) => ({
        ...s,
        contact: store.get("contacts", s.contactId),
        company: store.get("companies", store.get("contacts", s.contactId).companyId).name,
        match: store.get("matches", s.matchId),
        messages: bySequence.get(s.id) ?? [],
      })),
      posts: bySequence.get(null) ?? [],
    });
  });
  app.get("/campaigns/:id/candidates", (c) => c.json(candidates(workflow, c.req.param("id"))));
  app.post("/campaigns/:id/touches", async (c) => c.json(addTouch(workflow, c.req.param("id"), TouchInput.parse(await c.req.json())), 201));
  app.patch("/campaigns/:id/touches/:touch", async (c) => c.json(editTouch(workflow, c.req.param("id"), c.req.param("touch"), TouchInput.omit({ channel: true }).partial().parse(await c.req.json()))));
  app.delete("/campaigns/:id/touches/:touch", (c) => c.json(removeTouch(workflow, c.req.param("id"), c.req.param("touch"))));
  app.post("/campaigns/:id/batches", async (c) => c.json(addBatches(workflow, c.req.param("id"), BatchesInput.parse(await c.req.json())), 201));
  app.patch("/batches/:id", async (c) => c.json(editBatch(workflow, c.req.param("id"), z.object({ name: text(80).min(1, "Enter a name."), startsOn: day }).partial().parse(await c.req.json()))));
  app.post("/batches/:id", async (c) => {
    const { action } = z.object({ action: z.enum(["pause", "resume", "stop", "remove"]) }).parse(await c.req.json());
    changeBatch(workflow, c.req.param("id"), action);
    return c.json({ ok: true });
  });
  app.post("/campaigns/:id/people", async (c) => {
    const { contactId, startOn } = z.object({ contactId: text(), startOn: day.optional() }).parse(await c.req.json());
    return c.json(await workflow.addPerson(c.req.param("id"), contactId, startOn), 201);
  });
  app.post("/campaigns/:id/post", async (c) => c.json(await workflow.addPost(c.req.param("id")), 201));
  app.post("/sequences/:id", async (c) => {
    const { action } = z.object({ action: z.enum(["resume", "pause", "stop"]) }).parse(await c.req.json());
    return c.json(workflow.setSequence(c.req.param("id"), action));
  });

  app.post("/sequences/:id/write", async (c) => c.json({ written: await writeDrafts(workflow, c.req.param("id")) }));
  app.post("/sequences/:id/move", async (c) => c.json(moveToBatch(workflow, c.req.param("id"), z.object({ batchId: id }).parse(await c.req.json()).batchId)));

  // Messages
  app.patch("/messages/:id", async (c) => c.json(present(workflow.editMessage(c.req.param("id"), MessagePatch.parse(await c.req.json())))));
  app.post("/messages/:id/approve", (c) => c.json(present(workflow.approve(c.req.param("id")))));
  app.post("/messages/:id/sent", (c) => c.json(present(workflow.markSent(c.req.param("id")))));
  app.post("/messages/:id/send", async (c) => {
    if (!mailbox) throw new Refused("No mail account is connected. Add MAIL_USER and MAIL_PASSWORD to the .env file.");
    return c.json(present(await workflow.send(c.req.param("id"), mailbox)));
  });
  app.post("/messages/:id/settle", async (c) => {
    const { wasSent } = z.object({ wasSent: z.boolean() }).parse(await c.req.json());
    return c.json(present(workflow.settleSending(c.req.param("id"), wasSent)));
  });
  app.post("/inbox", async (c) => {
    if (!mailbox) throw new Refused("No mail account is connected. Add MAIL_USER and MAIL_PASSWORD to the .env file.");
    return c.json({ found: await checkInbox(workflow, mailbox) });
  });
  app.post("/messages/:id/outcome", async (c) => {
    const { kind, note } = NewOutcome.parse(await c.req.json());
    return c.json(workflow.recordOutcome(c.req.param("id"), kind, note), 201);
  });
  app.get("/calendar", (c) => {
    const from = day.parse(c.req.query("from"));
    const to = day.parse(c.req.query("to"));
    const { has, covers } = industryFilter(c);
    const roles = new Set(store.all("personas").filter((p) => covers(p.industryId)).map((p) => p.id));
    return c.json({
      batches: store.all("batches").filter((b) => b.startsOn >= from && b.startsOn <= to && workflow.industriesOf(store.get("campaigns", b.campaignId)).some(covers))
        .map((b) => ({ ...describeBatch(b), campaign: store.get("campaigns", b.campaignId).name })).filter((b) => b.people > 0),
      messages: store.all("messages").filter((m) => m.scheduledOn >= from && m.scheduledOn <= to && m.status !== "cancelled").map(present)
        .filter((m) => (m.contact ? has(m.contact.companyId) : workflow.industriesOf(store.get("campaigns", m.campaignId)).some(covers))),
      conferences: store.all("conferences").filter((e) => e.startsOn <= to && e.endsOn >= from && (e.personaIds.length === 0 || e.personaIds.some((p) => roles.has(p)))),
    });
  });

  /** What is planned from today, for a calendar program. */
  app.get("/calendar.ics", (c) => {
    const waiting = store.all("messages").filter((m) => (m.status === "draft" || m.status === "approved") && m.scheduledOn >= today()).map(present).filter((m) => m.sequenceStatus !== "paused");
    c.header("content-type", "text/calendar; charset=utf-8");
    c.header("content-disposition", 'attachment; filename="outreach.ics"');
    return c.body(toCalendarFile(calendarItems(waiting)));
  });

  app.get("/conferences", (c) => c.json(store.all("conferences").sort((a, b) => a.startsOn.localeCompare(b.startsOn))));
  app.post("/conferences", async (c) => c.json(store.insert("conferences", ConferenceInput.parse(await c.req.json())), 201));
  app.delete("/conferences/:id", (c) => {
    store.remove("conferences", store.get("conferences", c.req.param("id")).id);
    return c.json({ ok: true });
  });

  app.get("/report", (c) => c.json(buildReport(workflow, industryFilter(c).industryId)));

  // Setup
  app.patch("/settings", async (c) => c.json(store.saveSettings(SettingsPatch.parse(await c.req.json()))));

  // Offerings, industries and personas
  /** Results for each record, so that the lists can show what was tried and what worked. */
  app.get("/library", (c) => {
    const all = attempts(store);
    const campaigns = new Map(store.all("campaigns").map((x) => [x.id, x.offeringId]));
    const results = (keyOf: (a: (typeof all)[number]) => string | null | undefined) =>
      Object.fromEntries([...Map.groupBy(all, keyOf)].filter(([key]) => key).map(([key, rows]) => [key, tally(rows)]));
    const count = (keys: (string | null)[]) => Object.fromEntries([...Map.groupBy(keys.filter((k) => k !== null), (k) => k)].map(([key, rows]) => [key, rows.length]));
    return c.json({
      companies: count(store.all("companies").map((x) => x.industryId)),
      people: count(store.all("contacts").map((x) => x.personaId)),
      matches: count(store.all("matches", { status: "accepted" }).map((x) => x.offeringId)),
      byPersona: results((a) => a.contact.personaId),
      byOffering: results((a) => campaigns.get(a.campaignId)),
      byIndustry: results((a) => a.company.industryId),
    });
  });

  const checkGroup = (parentId: string | null, practiceId?: string) => {
    if (!parentId) return;
    if (store.get("practices", parentId).parentId || parentId === practiceId || (practiceId && store.all("practices", { parentId: practiceId }).length > 0)) throw new Refused("Groups can have two levels, and not more.");
  };
  app.post("/practices", async (c) => {
    const input = PracticeInput.parse(await c.req.json());
    checkGroup(input.parentId);
    return c.json(store.insert("practices", input), 201);
  });
  app.patch("/practices/:id", async (c) => {
    const { id: practiceId } = store.get("practices", c.req.param("id"));
    const input = PracticeInput.parse(await c.req.json());
    checkGroup(input.parentId, practiceId);
    return c.json(store.update("practices", practiceId, input));
  });
  app.delete("/practices/:id", (c) => {
    const { id } = store.get("practices", c.req.param("id"));
    if (store.all("offerings", { practiceId: id }).length > 0) throw new Refused("Move everything out of this group first. Archived records count too.");
    if (store.all("practices", { parentId: id }).length > 0) throw new Refused("Remove or move the groups inside this one first.");
    store.remove("practices", id);
    return c.json({ ok: true });
  });
  /** Moves many offerings to one group in one step. */
  app.post("/offerings/move", async (c) => {
    const input = z.object({ offeringIds: ids, practiceId: id.nullable() }).parse(await c.req.json());
    if (input.practiceId) store.get("practices", input.practiceId);
    store.transaction(() => input.offeringIds.forEach((o) => store.update("offerings", o, { practiceId: input.practiceId })));
    return c.json({ ok: true });
  });

  app.post("/partners", async (c) => c.json(store.insert("partners", PartnerInput.parse(await c.req.json())), 201));
  app.patch("/partners/:id", async (c) => c.json(store.update("partners", store.get("partners", c.req.param("id")).id, PartnerInput.parse(await c.req.json()))));
  app.delete("/partners/:id", (c) => {
    store.remove("partners", store.get("partners", c.req.param("id")).id);
    return c.json({ ok: true });
  });
  app.post("/joints", async (c) => {
    const input = JointInput.parse(await c.req.json());
    const [partner, offering] = [store.get("partners", input.partnerId), store.get("offerings", input.offeringId)];
    if (store.all("joints", { partnerId: partner.id, offeringId: offering.id }).length > 0) throw new Refused(`${offering.name} is already in the list for ${partner.name}.`);
    return c.json(store.insert("joints", input), 201);
  });
  app.patch("/joints/:id", async (c) => {
    const patch = JointInput.pick({ stage: true, ours: true, theirs: true }).partial().parse(await c.req.json());
    return c.json(store.update("joints", store.get("joints", c.req.param("id")).id, patch));
  });
  app.delete("/joints/:id", (c) => {
    store.remove("joints", store.get("joints", c.req.param("id")).id);
    return c.json({ ok: true });
  });

  const checkParent = (parentId: string | null, industryId?: string) => {
    if (!parentId) return;
    store.get("industries", parentId);
    if (industryId && pathTo(store.all("industries"), parentId).some((i) => i.id === industryId)) throw new Refused("An industry cannot be inside itself.");
  };
  app.post("/industries", async (c) => {
    const input = IndustryInput.parse(await c.req.json());
    checkParent(input.parentId);
    return c.json(store.insert("industries", { ...input, vocabulary: [], topics: [], events: [], editedOn: today() }), 201);
  });
  app.patch("/industries/:id", async (c) => {
    const industry = store.get("industries", c.req.param("id"));
    const patch = IndustryInput.partial().parse(await c.req.json());
    if (patch.parentId !== industry.parentId) checkParent(patch.parentId ?? null, industry.id);
    return c.json(store.update("industries", industry.id, { ...patch, editedOn: today() }));
  });
  app.delete("/industries/:id", (c) => {
    const { id: industryId, name } = store.get("industries", c.req.param("id"));
    const inUse = store.all("companies", { industryId }).length > 0 || store.all("personas", { industryId }).length > 0 || store.all("industries", { parentId: industryId }).length > 0
      || store.all("offerings").some((o) => o.industryIds.includes(industryId));
    if (inUse) throw new Refused(`${name} is in use. It can be removed only when it has no companies, personas, offerings or narrower industries.`);
    store.remove("industries", industryId);
    return c.json({ ok: true });
  });

  /** A first persona from a name alone. */
  app.post("/personas/quick", async (c) => {
    const { industryId, name } = z.object({ industryId: id, name: text(120).min(1, "Enter a job title.") }).parse(await c.req.json());
    return c.json(await quickPersona(store, engine, industryId, name), 201);
  });
  /** Who is not in the list yet. Nothing is saved until the person keeps a persona. */
  app.post("/personas/missing", async (c) => c.json(await missing(store, engine, MissingInput.parse(await c.req.json()))));
  app.post("/personas/prompt", async (c) => c.json({ prompt: chatPrompt(store, MissingInput.parse(await c.req.json())) }));
  app.post("/personas/paste", async (c) => {
    const { industryId, answer } = z.object({ industryId: id, answer: text(200_000).min(1, "Paste the answer.") }).parse(await c.req.json());
    return c.json(readChat(store, store.get("industries", industryId).id, answer));
  });
  app.post("/personas/keep", async (c) => {
    const { industryId, origin, persona } = z.object({ industryId: id, origin: z.enum(["starter", "common", "claude", "chat"]), persona: PersonaInput.omit({ industryId: true, notes: true, archived: true }) }).parse(await c.req.json());
    return c.json(addPersona(store, store.get("industries", industryId).id, persona, origin), 201);
  });
  /** Where research found this role's problems. */
  app.get("/personas/:id/seen", (c) => {
    const { id: personaId } = store.get("personas", c.req.param("id"));
    return c.json(store.all("matches", { personaId }).filter((m) => m.offeringId && m.status !== "rejected" && m.evidence[0]).sort((a, b) => b.fit - a.fit).slice(0, 6)
      .map((m) => ({ id: m.id, companyId: m.companyId, company: store.get("companies", m.companyId).name, problem: m.problem, quote: m.evidence[0]!.quote, offeringId: m.offeringId })));
  });
  app.get("/starters", (c) => c.json(startersLeft(store)));
  app.post("/discover", async (c) => {
    const { text: words, useCommonRoles } = z.object({ text: text(300).min(1, "Write the name of an industry."), useCommonRoles: z.boolean().default(false) }).parse(await c.req.json());
    return c.json(await discover(store, engine, words, useCommonRoles));
  });
  app.patch("/personas/:id", async (c) => {
    const patch = PersonaInput.omit({ industryId: true }).partial().parse(await c.req.json());
    return c.json(store.update("personas", store.get("personas", c.req.param("id")).id, { ...patch, reviewedOn: today(), editedOn: today() }));
  });

  app.get("/talks", (c) => {
    const { subject, subjectId } = SubjectInput.parse(c.req.query());
    return c.json(talksAbout(store, subject, subjectId));
  });
  app.post("/talks", async (c) => {
    const { subject, subjectId, text: words } = SubjectInput.extend({ text: text(8000) }).parse(await c.req.json());
    return c.json(await talk(store, engine, subject, subjectId, words), 201);
  });
  app.post("/talks/:id/suggestions/:suggestion", async (c) => {
    const { accept, after } = z.object({ accept: z.boolean(), after: text(2000).optional() }).parse(await c.req.json());
    return c.json(decide(store, c.req.param("id"), c.req.param("suggestion"), accept, after));
  });
  app.post("/talks/clear", async (c) => {
    const { subject, subjectId } = SubjectInput.parse(await c.req.json());
    for (const t of talksAbout(store, subject, subjectId)) store.remove("talks", t.id);
    return c.json({ ok: true });
  });

  app.post("/offerings/propose", async (c) => {
    const { text: words, industryId } = z.object({ text: text(2000).min(3, "Write one sentence about what you do."), industryId: id.optional() }).parse(await c.req.json());
    return c.json(await propose(store, engine, words, industryId));
  });
  app.post("/offerings", async (c) => c.json(store.insert("offerings", OfferingInput.parse(await c.req.json())), 201));
  app.patch("/offerings/:id", async (c) => c.json(store.update("offerings", store.get("offerings", c.req.param("id")).id, OfferingInput.partial().parse(await c.req.json()))));

  app.all("*", (c) => c.json({ error: "Not found." }, 404));
  return app;
}

/** The SEC writes a city in capitals. */
const capitals = (text: string) => text.replace(/[A-Z]{3,}/g, (word) => word[0] + word.slice(1).toLowerCase());

/** Reads again from one day before the last check. The planner knows which mail it has already recorded. */
export async function checkInbox(workflow: Workflow, mailbox: Mailbox): Promise<number> {
  const { store } = workflow;
  const last = store.note("inbox");
  const started = new Date().toISOString();
  const found = workflow.receive(await mailbox.since(addDays(last?.slice(0, 10) ?? today(), last ? -1 : -14)));
  store.saveNote("inbox", started);
  return found;
}
