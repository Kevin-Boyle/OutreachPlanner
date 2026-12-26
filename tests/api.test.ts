import { describe, expect, it } from "vitest";
import { createApi } from "../src/server/api.ts";
import { sample } from "./helpers.ts";

const setup = () => {
  const { workflow, store } = sample();
  const app = createApi(workflow);
  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    app.request(`http://localhost/api${path}`, {
      method,
      headers: { host: "localhost:4100", "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { call, store };
};

describe("access", () => {
  it("refuses other hosts and other websites", async () => {
    const { call } = setup();
    expect((await call("GET", "/report")).status).toBe(200);
    expect((await call("GET", "/report", undefined, { host: "evil.example" })).status).toBe(403);
    expect((await call("POST", "/campaigns", {}, { origin: "https://evil.example" })).status).toBe(403);
    expect((await call("POST", "/campaigns", {}, { "content-type": "text/plain" })).status).toBe(415);
  });
});

describe("every screen", () => {
  it.each(["/reference", "/today", "/companies", "/companies/harbor-valley", "/people", "/campaigns", "/campaigns/spring-contact-center", "/calendar?from=2026-01-01&to=2030-01-01", "/report"])(
    "%s answers",
    async (path) => expect((await setup().call("GET", path)).status).toBe(200),
  );
});

describe("input", () => {
  it("returns a sentence that a person can use", async () => {
    const { call } = setup();
    const error = async (r: Response | Promise<Response>) => ((await (await r).json()) as { error: string }).error;
    expect(await error(call("POST", "/companies", { name: "", industryId: "x" }))).toBe("Enter a company name.");
    expect(await error(call("PATCH", "/settings", { weights: { fit: 90, reason: 25, influence: 20, relationship: 10, reachability: 10 } }))).toMatch(/add up to 100/);
    expect(await error(call("GET", "/companies/none"))).toMatch(/No companies record/);
    expect(await error(call("PATCH", "/people/hv-c6", { optedOut: false }))).toMatch(/cannot be removed/);
  });
  it("does not remove a source that an accepted match quotes", async () => {
    const { call, store } = setup();
    const source = store.all("sources", { companyId: "harbor-valley" })[0]!;
    expect((await call("DELETE", `/sources/${source.id}`)).status).toBe(409);
  });
});
