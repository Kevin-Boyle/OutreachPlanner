import { type Context, Hono } from "hono";
import { z } from "zod";
import { tidyPlace } from "../shared/places.ts";
import type * as T from "../shared/types.ts";
import { attempts, tally } from "./analysis.ts";
import { MODEL, estimateUsd, spentThisMonth } from "./claude.ts";
import { importContacts } from "./csv.ts";
import { addDays, isDay, today } from "./dates.ts";
import { NotFound, Refused } from "./db.ts";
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
  senderName: text(), senderFirm: text(), senderEmail: text(), postalAddress: text(), writingNotes: text(4000), writingSamples: text(20_000),
  weights: z.object({ fit: weight, reason: weight, influence: weight, relationship: weight, reachability: weight })
    .refine((w) => Object.values(w).reduce((a, b) => a + b, 0) === 100, "The five weights must add up to 100."),
  emailsPerDay: z.number().int().min(1).max(200), peoplePerCompany: z.number().int().min(1).max(20),
  quietDays: z.number().int().min(0).max(365), monthlyLimitUsd: z.number().min(0).max(10_000), watchDaily: z.boolean(),
}).partial();
const list = z.array(text(500).min(1)).max(40);
const OfferingInput = z.object({
  name: text(120).min(1, "Enter a name."), problem: text(1000).min(1, "Describe the problem."), personaIds: list, signs: list, keywords: list, proof: list,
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

  /** Each list can show one industry. Without the parameter, it shows all of them. */
  const industryFilter = (c: Context) => {
    const industryId = c.req.query("industry");
    if (industryId) store.get("industries", industryId);
    const ids = new Set(store.all("companies").filter((x) => !industryId || x.industryId === industryId).map((x) => x.id));
    return { industryId, has: (companyId: string) => ids.has(companyId) };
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
      sequenceStatus: sequence?.status ?? null,
      outcomes: store.all("outcomes", { messageId: message.id }),
    };
  };

  app.get("/reference", (c) =>
    c.json({
      industries: store.all("industries"),
      personas: store.all("personas"),
      offerings: store.all("offerings"),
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
    const { has, industryId } = industryFilter(c);
    const isHere = (contactId: string) => has(store.get("contacts", contactId).companyId);
    // A LinkedIn post has no person, so its campaign decides.
    const shows = (m: ReturnType<typeof present>) => (m.contact ? has(m.contact.companyId) : !industryId || workflow.industriesOf(store.get("campaigns", m.campaignId)).includes(industryId));
    const waiting = store.all("messages").filter((m) => m.status === "draft" || m.status === "approved").map(present).filter(shows);
    const active = waiting.filter((m) => m.sequenceStatus !== "paused");
    return c.json({
      due: active.filter((m) => m.status === "approved" && m.scheduledOn <= today()),
      upcoming: active.filter((m) => m.status === "approved" && m.scheduledOn > today() && m.scheduledOn <= addDays(today(), 7)).length,
      drafts: active.filter((m) => m.status === "draft").sort((a, b) => a.scheduledOn.localeCompare(b.scheduledOn)),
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
    store.get("industries", input.industryId);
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
      people: workflow.rank().filter((r) => r.company.id === companyId),
      // Research and matching each read all passages. The output is usually less than 6,000 tokens for each.
      estimateUsd: engine.name === "claude" ? estimateUsd(characters + 6000, 6000) : null,
    });
  });
  app.patch("/companies/:id", async (c) => {
    const patch = NewCompany.pick({ name: true, about: true, location: true, cik: true }).partial().parse(await c.req.json());
    return c.json(store.update("companies", store.get("companies", c.req.param("id")).id, patch));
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
  app.post("/people/import", async (c) => {
    const { csv, companyId } = z.object({ csv: z.string().min(1, "The file is empty.").max(5_000_000), companyId: text().optional() }).parse(await c.req.json());
    return c.json(importContacts(workflow, csv, companyId));
  });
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
    const { industryId } = industryFilter(c);
    return c.json(
      store.all("campaigns").filter((x) => !industryId || workflow.industriesOf(x).includes(industryId)).map((campaign) => {
        const messages = store.all("messages", { campaignId: campaign.id });
        const count = (status: T.MessageStatus) => messages.filter((m) => m.status === status).length;
        return {
          ...campaign,
          offering: store.get("offerings", campaign.offeringId).name,
          people: store.all("sequences", { campaignId: campaign.id }).length,
          drafts: count("draft"), approved: count("approved"), sent: count("sent"),
        };
      }),
    );
  });
  app.post("/campaigns", async (c) => {
    const { name, offeringId } = z.object({ name: text(120).min(1, "Enter a name."), offeringId: text() }).parse(await c.req.json());
    store.get("offerings", offeringId);
    return c.json(store.insert("campaigns", { name, offeringId, createdOn: today() }), 201);
  });
  app.get("/campaigns/:id", (c) => {
    const campaign = store.get("campaigns", c.req.param("id"));
    const matched = new Set(
      store.all("matches", { offeringId: campaign.offeringId, status: "accepted" }).map((m) => `${m.companyId}/${m.personaId}`),
    );
    const messages = store.all("messages", { campaignId: campaign.id }).map(present);
    return c.json({
      campaign,
      offering: store.get("offerings", campaign.offeringId),
      sequences: store.all("sequences", { campaignId: campaign.id }).map((s) => ({
        ...s,
        contact: store.get("contacts", s.contactId),
        company: store.get("companies", store.get("contacts", s.contactId).companyId).name,
        match: store.get("matches", s.matchId),
        messages: messages.filter((m) => m.sequenceId === s.id),
      })),
      posts: messages.filter((m) => m.sequenceId === null),
      candidates: workflow.rank().filter((r) => !r.hold && matched.has(`${r.company.id}/${r.contact.personaId}`)),
    });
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
    const { has, industryId } = industryFilter(c);
    const roles = new Set(store.all("personas").filter((p) => !industryId || p.industryId === industryId).map((p) => p.id));
    return c.json({
      messages: store.all("messages").filter((m) => m.scheduledOn >= from && m.scheduledOn <= to && m.status !== "cancelled").map(present)
        .filter((m) => (m.contact ? has(m.contact.companyId) : !industryId || workflow.industriesOf(store.get("campaigns", m.campaignId)).includes(industryId))),
      conferences: store.all("conferences").filter((e) => e.startsOn <= to && e.endsOn >= from && (e.personaIds.length === 0 || e.personaIds.some((p) => roles.has(p)))),
    });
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
