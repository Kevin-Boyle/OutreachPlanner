import { type ReactNode, createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type * as T from "../shared/types.ts";
import type { Reference } from "./api.ts";

export const ReferenceContext = createContext<{ reference: Reference; reloadReference: () => Promise<void>; industryId: string; setIndustry: (id: string) => void } | null>(null);
export function useReference() {
  const value = useContext(ReferenceContext);
  if (!value) throw new Error("No reference data");
  return value;
}

/** Adds the industry in the menu to a path, so that each list shows only that industry. */
export function useIndustryPath(path: string): string {
  const { industryId } = useReference();
  return industryId ? `${path}${path.includes("?") ? "&" : "?"}industry=${encodeURIComponent(industryId)}` : path;
}

const NoticeContext = createContext<(text: string, tone?: "ok" | "error") => void>(() => {});
export const useNotice = () => useContext(NoticeContext);

export function Notices({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const timer = useRef<number>(undefined);
  const area = useRef<HTMLDivElement>(null);
  // A popover opens above a dialog. Without it, a dialog hides the notice.
  useEffect(() => {
    if (notice) area.current?.showPopover();
    else area.current?.hidePopover();
  }, [notice]);
  const show = useCallback((text: string, tone: "ok" | "error" = "ok") => {
    clearTimeout(timer.current);
    setNotice({ text, tone });
    timer.current = window.setTimeout(() => setNotice(null), tone === "error" ? 9000 : 4500);
  }, []);
  return (
    <NoticeContext value={show}>
      {children}
      <div className="notice-area" ref={area} popover="manual" role="status" aria-live="polite">
        {notice && (
          <div className={`notice ${notice.tone}`}>
            <span>{notice.text}</span>
            <button type="button" className="quiet" onClick={() => setNotice(null)}>Close</button>
          </div>
        )}
      </div>
    </NoticeContext>
  );
}

/** Runs one request at a time, shows any error, and tells the screen which button is busy. */
export function useAction() {
  const show = useNotice();
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(
    async (key: string, work: () => Promise<string | void>) => {
      setBusy(key);
      try {
        const done = await work();
        if (done) show(done);
      } catch (error) {
        show((error as Error).message, "error");
      } finally {
        setBusy(null);
      }
    },
    [show],
  );
  return { busy, run };
}

export function Page({ title, lead, actions, children }: { title: ReactNode; lead?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <>
      <header className="page-head">
        <div>
          <h1>{title}</h1>
          {lead && <p className="lead">{lead}</p>}
        </div>
        {actions && <div className="row">{actions}</div>}
      </header>
      {children}
    </>
  );
}

export function Loading({ error }: { error: string | undefined }) {
  return error ? <p className="problem" role="alert">{error}</p> : <p className="muted">Loading</p>;
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title}>
      <div className="row between">
        <h2>{title}</h2>
        <button type="button" className="quiet" onClick={() => ref.current?.close()}>Close</button>
      </div>
      {children}
    </dialog>
  );
}

export const Quote = ({ children, onClick }: { children: string; onClick?: () => void }) =>
  onClick ? (
    <button type="button" className="quote" onClick={onClick} title="Show this in the source">
      <mark>{children}</mark>
    </button>
  ) : (
    <span className="quote"><mark>{children}</mark></span>
  );

export function Fit({ value }: { value: number }) {
  return (
    <span className="fit" role="img" aria-label={`Fit ${value} of 5`}>
      {[1, 2, 3, 4, 5].map((n) => <i key={n} className={n <= value ? "on" : ""} />)}
    </span>
  );
}

export function Factors({ factors }: { factors: T.Factor[] }) {
  return (
    <ul className="factors">
      {factors.map((f) => (
        <li key={f.key}>
          <span>{f.label}</span>
          <span className="bar" aria-hidden="true"><i style={{ width: `${f.max ? (f.points / f.max) * 100 : 0}%` }} /></span>
          <span className="number">{f.points} of {f.max}</span>
          <small>{f.why}</small>
        </li>
      ))}
    </ul>
  );
}

/** Checkboxes for roles, in a group for each industry. */
export function RolePicker({ label, value, onChange }: { label: string; value: string[]; onChange: (ids: string[]) => void }) {
  const { reference } = useReference();
  return (
    <fieldset className="roles">
      <legend>{label}</legend>
      {reference.industries.map((i) => (
        <div key={i.id}>
          {reference.industries.length > 1 && <h4>{i.name}</h4>}
          {reference.personas.filter((p) => p.industryId === i.id).map((p) => (
            <label key={p.id} className="check"><input type="checkbox" checked={value.includes(p.id)} onChange={(e) => onChange(e.target.checked ? [...value, p.id] : value.filter((x) => x !== p.id))} />{p.name}</label>
          ))}
        </div>
      ))}
    </fieldset>
  );
}

export const CHANNEL: Record<T.Channel, string> = { email: "Email", linkedin: "LinkedIn message", linkedin_post: "LinkedIn post", phone: "Phone call" };
export const OUTCOME: Record<T.OutcomeKind, string> = {
  interested: "Interested", later: "Later", "wrong person": "Wrong person", "not interested": "Not interested",
  "opt-out": "Asked to stop", bounce: "Address did not work", meeting: "Meeting booked", opportunity: "Opportunity opened",
};

const parse = (day: string) => new Date(`${day}T00:00:00Z`);
const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options });
  return (day: string) => formatter.format(parse(day));
};
export const shortDay = format({ month: "short", day: "numeric" });
export const longDay = format({ weekday: "long", month: "long", day: "numeric" });
export const fullDay = format({ month: "short", day: "numeric", year: "numeric" });
export const addDays = (day: string, n: number) => new Date(parse(day).getTime() + n * 86_400_000).toISOString().slice(0, 10);
export const weekday = (day: string) => parse(day).getUTCDay();
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const dollars = (n: number) => (n > 0 && n < 0.01 ? "under $0.01" : `$${n.toFixed(2)}`);
