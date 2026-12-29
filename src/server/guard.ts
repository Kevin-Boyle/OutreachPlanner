import type { MiddlewareHandler } from "hono";
import { secureHeaders } from "hono/secure-headers";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The app has no sign-in, so it answers only this computer. The checks stop other websites that are open in the browser. */
export const onlyThisComputer: MiddlewareHandler = async (c, next) => {
  const host = c.req.header("host") ?? new URL(c.req.url).host;
  const origin = c.req.header("origin");
  const site = c.req.header("sec-fetch-site");
  const isLocal = LOCAL_HOSTS.has(host.replace(/:\d+$/, ""));
  // Another program on this computer has a different port, so its pages are refused too.
  const isOwnPage = (!origin || origin === `http://${host}`) && (!site || site === "same-origin" || site === "none");
  if (!isLocal || !isOwnPage) return c.json({ error: "This address is not allowed." }, 403);
  const isJson = c.req.header("content-type")?.startsWith("application/json");
  if (c.req.method !== "GET" && !isJson) return c.json({ error: "Send JSON." }, 415);
  await next();
  // The answers contain names and email addresses, so the browser must not keep a copy on the disk.
  c.header("cache-control", "no-store");
};

/** The page loads only its own files, and no other website can show it in a frame. */
export const pageHeaders = secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'self'"], imgSrc: ["'self'", "data:"], fontSrc: ["'self'", "data:"], objectSrc: ["'none'"],
    baseUri: ["'none'"], formAction: ["'none'"], frameAncestors: ["'none'"],
  },
  xFrameOptions: "DENY",
  referrerPolicy: "no-referrer",
  strictTransportSecurity: false,
});
