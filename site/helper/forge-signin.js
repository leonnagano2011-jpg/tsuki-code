// Forge's sign-in helper: a small web function Forge's publisher hosts once (Cloudflare Workers,
// Supabase Edge Functions or any host that runs standard fetch handlers).
//
// It does two things, and stores nothing:
//   GET  …/back                 Services that only return to an https address send the browser
//                               here; it goes straight on to Forge on the same computer
//                               (http://127.0.0.1:<port>/oauth/callback), answer unchanged.
//   POST …/token/<service>      Forge's sign-in pass exchange and refresh for services that require
//                               an app secret. The helper adds Forge's secret and sends the request
//                               only to that service's own token address (listed below), then
//                               returns the service's answer. Tokens pass through; none are kept.
//
// Secrets live in the host's secret settings, never in Forge: FORGE_<SERVICE>_CLIENT_ID and
// FORGE_<SERVICE>_CLIENT_SECRET, e.g. FORGE_CANVA_CLIENT_ID. A service without both is refused.

// Token addresses from each service's published sign-in metadata (checked December 6, 2026).
export const SERVICES = {
  canva: { token: "https://api.canva.com/auth/v1/oauth/token", auth: "basic" },
  box: { token: "https://api.box.com/oauth2/token", auth: "basic" },
  docusign: { token: "https://account.docusign.com/oauth/token", auth: "basic" },
  hubspot: { token: "https://mcp.hubspot.com/oauth/v3/token", auth: "post" },
  asana: { token: "https://app.asana.com/-/oauth_token", auth: "post" },
  github: { token: "https://github.com/login/oauth/access_token", auth: "post" },
};

const NO_STORE = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
const oauthError = (status, error, description) =>
  new Response(JSON.stringify({ error, error_description: description }), { status, headers: { "content-type": "application/json", ...NO_STORE } });

export async function handle(request, env = {}, services = SERVICES) {
  const url = new URL(request.url);

  // The way back to Forge. Forge puts its port at the start of the state: "p4242.<random>".
  if ((request.method === "GET" || request.method === "HEAD") && url.pathname.endsWith("/back")) {
    const port = Number(/^p(\d{2,5})\./.exec(url.searchParams.get("state") || "")?.[1] || 0);
    if (port < 1024 || port > 65535) return new Response("This sign-in link is incomplete. Start again from Tsuki Code.", { status: 400, headers: { "content-type": "text/plain; charset=utf-8", ...NO_STORE } });
    return new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${port}/oauth/callback${url.search}`, ...NO_STORE } });
  }

  const match = /\/token\/([a-z-]{2,30})$/.exec(url.pathname);
  if (!match) return new Response("Not found", { status: 404, headers: NO_STORE });
  if (request.method !== "POST") return new Response("Use POST", { status: 405, headers: { allow: "POST", ...NO_STORE } });

  const id = match[1];
  const service = Object.hasOwn(services, id) ? services[id] : null;
  const key = id.toUpperCase().replace(/-/g, "_");
  const clientId = env[`FORGE_${key}_CLIENT_ID`];
  const secret = env[`FORGE_${key}_CLIENT_SECRET`];
  if (!service || !clientId || !secret) return oauthError(404, "invalid_client", "Tsuki Code's helper isn't set up for this service.");

  const text = await request.text();
  if (text.length > 8192) return oauthError(413, "invalid_request", "Request too large.");
  const params = new URLSearchParams(text);
  const grant = params.get("grant_type");
  if (grant !== "authorization_code" && grant !== "refresh_token") return oauthError(400, "unsupported_grant_type", "Only sign-in and refresh are supported.");
  // Only Forge's own app may use Forge's secret.
  if (params.has("client_id") && params.get("client_id") !== clientId) return oauthError(401, "invalid_client", "Unknown app.");

  const headers = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };
  if (service.auth === "basic") {
    params.delete("client_id");
    params.delete("client_secret");
    headers.authorization = "Basic " + btoa(`${encodeURIComponent(clientId)}:${encodeURIComponent(secret)}`);
  } else {
    params.set("client_id", clientId);
    params.set("client_secret", secret);
  }

  let res;
  try {
    res = await fetch(service.token, { method: "POST", headers, body: params.toString(), redirect: "manual" });
  } catch {
    return oauthError(502, "temporarily_unavailable", "Couldn't reach the service.");
  }
  return new Response(await res.text(), { status: res.status, headers: { "content-type": res.headers.get("content-type") || "application/json", ...NO_STORE } });
}

// Cloudflare Workers entry point. (Supabase: see supabase-entry.ts next to this file.)
export default { fetch: (request, env) => handle(request, env) };
