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
import { Industries } from "./pages/Industries.tsx";
import { ImportPeople } from "./pages/Import.tsx";
import { NewOffering } from "./pages/NewOffering.tsx";
import { Personas } from "./pages/Discover.tsx";
import { Offering } from "./pages/Offering.tsx";
import { Offerings } from "./pages/Offerings.tsx";
import { People } from "./pages/People.tsx";
import { CompareIndustries, ComparePersonas, Persona } from "./pages/Personas.tsx";
import { ReportPage } from "./pages/Report.tsx";
import { Setup } from "./pages/Setup.tsx";
import { Today } from "./pages/Today.tsx";
import { IndustryOptions, Loading, Notices, Page, ReferenceContext, dollars } from "./ui.tsx";

/** The order is the order of the work: who buys, what you sell, where, and then who to write to. */
const links = (offerings: string) => [
  ["/", "Today"], ["/personas", "Personas"], ["/offerings", offerings], ["/companies", "Companies"], ["/people", "People"], ["/campaigns", "Campaigns"],
  ["/calendar", "Calendar"], ["/report", "Report"],
] as const;
const LIBRARY = [["/industries", "Industries"], ["/setup", "Setup"]] as const;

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
            <IndustryOptions />
          </select>
        </label>
        <nav aria-label="Main">
          {links(reference.settings.sells === "products" ? "Products" : "Offerings").map(([to, label]) => <NavLink key={to} to={to} end={to === "/"}>{label}</NavLink>)}
          <hr />
          {LIBRARY.map(([to, label]) => <NavLink key={to} to={to}>{label}</NavLink>)}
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
          <Route path="/people/import" element={<ImportPeople />} />
          <Route path="/people" element={<People />} />
          <Route path="/campaigns" element={<Campaigns />} />
          <Route path="/campaigns/:id" element={<Campaign />} />
          <Route path="/calendar" element={<Calendar />} />
          <Route path="/report" element={<ReportPage />} />
          <Route path="/offerings" element={<Offerings />} />
          <Route path="/offerings/new" element={<NewOffering />} />
          <Route path="/offerings/:id" element={<Offering />} />
          <Route path="/industries" element={<Industries />} />
          <Route path="/industries/:id" element={<Industries />} />
          <Route path="/personas" element={<Personas />} />
          <Route path="/personas/compare" element={<CompareIndustries />} />
          <Route path="/personas/compare/:kind" element={<ComparePersonas />} />
          <Route path="/personas/:id" element={<Persona />} />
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
