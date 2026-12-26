import "@fontsource-variable/instrument-sans";
import "@fontsource-variable/newsreader";
import "./styles.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, NavLink, Route, Routes } from "react-router";
import { type Reference, useData } from "./api.ts";
import { Calendar } from "./pages/Calendar.tsx";
import { Campaign } from "./pages/Campaign.tsx";
import { Campaigns } from "./pages/Campaigns.tsx";
import { Companies } from "./pages/Companies.tsx";
import { Company } from "./pages/Company.tsx";
import { People } from "./pages/People.tsx";
import { ReportPage } from "./pages/Report.tsx";
import { Setup } from "./pages/Setup.tsx";
import { Today } from "./pages/Today.tsx";
import { Loading, Notices, Page, ReferenceContext, dollars } from "./ui.tsx";

const LINKS = [
  ["/", "Today"], ["/companies", "Companies"], ["/people", "People"], ["/campaigns", "Campaigns"],
  ["/calendar", "Calendar"], ["/report", "Report"], ["/setup", "Setup"],
] as const;

const INDUSTRY_KEY = "industry";

function App() {
  const { data: reference, error, reload } = useData<Reference>("/reference");
  const [saved, setSaved] = useState(() => localStorage.getItem(INDUSTRY_KEY) ?? "");
  if (!reference) return <main><Loading error={error} /></main>;
  // A reset can remove the saved industry.
  const industryId = reference.industries.some((i) => i.id === saved) ? saved : "";
  const setIndustry = (id: string) => {
    localStorage.setItem(INDUSTRY_KEY, id);
    setSaved(id);
  };
  return (
    <ReferenceContext value={{ reference, reloadReference: reload, industryId, setIndustry }}>
      <a className="skip" href="#main">Skip to content</a>
      <aside className="side">
        <p className="brand"><img src="/icon.svg" alt="" width="26" height="26" />Outreach planner</p>
        <label className="industry">
          <span>Industry</span>
          <select value={industryId} onChange={(e) => setIndustry(e.target.value)}>
            <option value="">All industries</option>
            {reference.industries.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </label>
        <nav aria-label="Main">
          {LINKS.map(([to, label]) => <NavLink key={to} to={to} end={to === "/"}>{label}</NavLink>)}
        </nav>
        <p className="mode">
          {reference.engine === "claude" ? (
            <><b>Claude is on</b>{dollars(reference.spentThisMonth)} of ${reference.settings.monthlyLimitUsd} used this month</>
          ) : (
            <><b>No Claude key</b>Research uses keywords, and drafts use templates.</>
          )}
        </p>
      </aside>
      <main id="main">
        <Routes>
          <Route path="/" element={<Today />} />
          <Route path="/companies" element={<Companies />} />
          <Route path="/companies/:id" element={<Company />} />
          <Route path="/people" element={<People />} />
          <Route path="/campaigns" element={<Campaigns />} />
          <Route path="/campaigns/:id" element={<Campaign />} />
          <Route path="/calendar" element={<Calendar />} />
          <Route path="/report" element={<ReportPage />} />
          <Route path="/setup" element={<Setup />} />
          <Route path="*" element={<Page title="Page not found"><p>Use the menu to continue.</p></Page>} />
        </Routes>
      </main>
    </ReferenceContext>
  );
}

createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <Notices>
      <App />
    </Notices>
  </BrowserRouter>,
);
