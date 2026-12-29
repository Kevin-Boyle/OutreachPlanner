import { useCallback, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { isUnwritten } from "../../shared/touches.ts";
import { type CampaignView, call, useData } from "../api.ts";
import { Loading, Page, plural, useAction, useNotice, useReference } from "../ui.tsx";
import { AddPeople } from "./CampaignAdd.tsx";
import { Batches } from "./CampaignBatches.tsx";
import { Messages } from "./CampaignMessages.tsx";
import { Touches } from "./CampaignTouches.tsx";

const TABS = ["touches", "batches", "messages"] as const;
type Tab = (typeof TABS)[number];

export function Campaign() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const { data, error, reload } = useData<CampaignView>(`/campaigns/${id}`);
  const { busy, run } = useAction();
  const writer = useWriter(reload);
  if (!data) return <Loading error={error} />;
  const { campaign, offering, sequences, batches } = data;
  const planned = campaign.touches.filter((t) => !t.removed);
  const wanted = params.get("tab");
  const isAdding = wanted === "add";
  const first: Tab = params.has("m") || params.has("s") ? "messages" : sequences.length > 0 ? "batches" : "touches";
  const tab = TABS.find((t) => t === wanted) ?? first;
  const show = (t: string) => setParams({ tab: t });

  // Each person is one request, so the drafts appear one after the other and a stop loses nothing.
  const waiting = sequences.filter((s) => (s.status === "active" || s.status === "paused") && s.messages.some(isUnwritten));
  const toWrite = waiting.reduce((sum, s) => sum + s.messages.filter(isUnwritten).length, 0);
  const rename = () => {
    const name = prompt("Name of the campaign", campaign.name)?.trim();
    if (name && name !== campaign.name) run("name", async () => { await call("PATCH", `/campaigns/${id}`, { name }); await reload(); });
  };

  return (
    <Page
      title={campaign.name}
      lead={<>{offering.name}. {plural(planned.length, "touch", "touches")}, {plural(sequences.length, "person", "people")} in {plural(batches.length, "batch", "batches")}.</>}
      actions={!isAdding && <><button type="button" className="quiet" disabled={busy !== null} onClick={rename}>Rename</button><button type="button" className="primary" disabled={planned.length === 0} onClick={() => show("add")}>Add people</button></>}
    >
      {isAdding ? (
        <AddPeople campaign={campaign} onCancel={() => show("batches")} onDone={async (ids) => { await reload(); show("batches"); writer.write(ids); }} />
      ) : (
        <>
          {(writer.progress || toWrite > 0) && (
            <div className="to-write" role="status">
              {writer.progress ? (
                <>
                  <span>Writing drafts for person {writer.progress.done + 1} of {writer.progress.of}. You can keep working on this page.</span>
                  <progress max={writer.progress.of} value={writer.progress.done} />
                  <button type="button" onClick={writer.stop}>Stop</button>
                </>
              ) : (
                <>
                  <span>{plural(toWrite, "planned touch has", "planned touches have")} no text yet.</span>
                  <button type="button" className="primary" onClick={() => writer.write(waiting.map((s) => s.id))}>Write {plural(toWrite, "draft")}</button>
                </>
              )}
            </div>
          )}
          <div className="tabs" role="tablist">
            {TABS.map((t) => (
              <button key={t} type="button" role="tab" aria-selected={t === tab} onClick={() => show(t)}>
                {t.charAt(0).toUpperCase() + t.slice(1)}
                <span className="count">{{ touches: planned.length, batches: batches.length, messages: sequences.reduce((sum, s) => sum + s.messages.filter((m) => m.status === "draft" && !isUnwritten(m)).length, 0) || "" }[t]}</span>
              </button>
            ))}
          </div>
          {tab === "touches" && <Touches data={data} reload={reload} />}
          {tab === "batches" && <Batches data={data} reload={reload} />}
          {tab === "messages" && <Messages data={data} reload={reload} write={(s) => writer.write([s])} isWriting={writer.progress !== null} />}
        </>
      )}
      {!isAdding && <p className="muted foot">See everything that is planned in the <Link to="/calendar">calendar</Link>.</p>}
    </Page>
  );
}

/** Asks for the missing drafts of each person, one person after the other. */
function useWriter(reload: () => Promise<void>) {
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null);
  const isStopped = useRef(false);
  const notice = useNotice();
  const { reloadReference } = useReference();
  const write = useCallback(async (sequenceIds: string[]) => {
    if (sequenceIds.length === 0) return;
    isStopped.current = false;
    let written = 0;
    try {
      for (const [done, id] of sequenceIds.entries()) {
        if (isStopped.current) break;
        setProgress({ done, of: sequenceIds.length });
        written += (await call<{ written: number }>("POST", `/sequences/${id}/write`)).written;
        // A reload for each person would be slow in a large campaign.
        if (done % 5 === 0) await reload();
      }
      notice(`${plural(written, "draft is", "drafts are")} ready to review.`);
    } catch (error) {
      notice((error as Error).message, "error");
    } finally {
      setProgress(null);
      await Promise.all([reload(), reloadReference()]);
    }
  }, [reload, reloadReference, notice]);
  return { progress, write, stop: () => { isStopped.current = true; } };
}
