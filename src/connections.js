// Connections to outside tools (Notion, Canva, ...) over MCP, with OAuth sign-in.
// Sign-in happens on each service's own page; Forge only stores the resulting
// tokens, in a file only this user can read. Nothing secret is sent to the page.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import { fileURLToPath } from "node:url";
import nodePath from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { auth, UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";

// Services with their own official MCP server. Each address is on the service's own domain and
// was checked on December 6, 2026: "self-registering" ones connect with one sign-in; needsClient
// ones only accept apps their owner created there, so the owner makes an OAuth app and enters
// its client ID (and secret) in Forge; `key` ones take an API key, sent in that header; `how`
// says where to get either. `localhost` ones refuse http://127.0.0.1 as a return address but
// accept http://localhost (both reach this Mac). Figma's web server is left out: it only lets
// apps on Figma's own approved list sign in.
const P = (id, name, url, group, about, extra = {}) => ({ id, name, url, group, about, ...extra });
export const PRESETS = [
  // Email, calendar and files
  P("gmail", "Gmail", "https://gmailmcp.googleapis.com/mcp/v1", "Email, calendar and files", "email (needs your own Google OAuth app)", { needsClient: true }),
  P("google-calendar", "Google Calendar", "https://calendarmcp.googleapis.com/mcp/v1", "Email, calendar and files", "calendar (needs your own Google OAuth app)", { needsClient: true }),
  P("google-drive", "Google Drive", "https://drivemcp.googleapis.com/mcp/v1", "Email, calendar and files", "files (needs your own Google OAuth app)", { needsClient: true }),
  P("dropbox", "Dropbox", "https://mcp.dropbox.com/mcp", "Email, calendar and files", "files"),
  P("box", "Box", "https://mcp.box.com/mcp", "Email, calendar and files", "files (needs your own Box app)", { needsClient: true }),
  P("calendly", "Calendly", "https://mcp.calendly.com", "Email, calendar and files", "bookings", { localhost: true }),
  P("docusign", "DocuSign", "https://mcp.docusign.com/mcp", "Email, calendar and files", "signatures (needs your own DocuSign app)", { needsClient: true }),
  // Chat and customers
  P("slack", "Slack", "https://mcp.slack.com/mcp", "Chat and customers", "team chat (needs your own Slack app)", { needsClient: true }),
  P("intercom", "Intercom", "https://mcp.intercom.com/mcp", "Chat and customers", "customer conversations"),
  P("hubspot", "HubSpot", "https://mcp.hubspot.com", "Chat and customers", "CRM (needs your own HubSpot app)", { needsClient: true }),
  P("close", "Close", "https://mcp.close.com/mcp", "Chat and customers", "sales CRM"),
  P("attio", "Attio", "https://mcp.attio.com/mcp", "Chat and customers", "CRM"),
  // Payments and accounting
  P("stripe", "Stripe", "https://mcp.stripe.com", "Payments and accounting", "payments"),
  P("paypal", "PayPal", "https://mcp.paypal.com/mcp", "Payments and accounting", "payments"),
  P("square", "Square", "https://mcp.squareup.com/mcp", "Payments and accounting", "shop payments"),
  P("paddle", "Paddle", "https://mcp.paddle.com/mcp", "Payments and accounting", "subscriptions"),
  P("xero", "Xero", "https://api.xero.com/mcp/v1", "Payments and accounting", "accounting (needs your own Xero app)", { needsClient: true, localhost: true, how: "At developer.xero.com, create an app of the \"mobile or desktop\" (PKCE) type, add the address below as its redirect URI, then copy its client ID. No secret is needed." }),
  P("freee", "freee", "https://mcp.freee.co.jp/mcp", "Payments and accounting", "会計 (accounting)"),
  // Marketing and social
  P("mailchimp", "Mailchimp", "https://mcp.mailchimp.com/mcp", "Marketing and social", "email marketing"),
  P("klaviyo", "Klaviyo", "https://mcp.klaviyo.com/mcp", "Marketing and social", "email and SMS marketing"),
  P("resend", "Resend", "https://mcp.resend.com/mcp", "Marketing and social", "sending email"),
  P("buffer", "Buffer", "https://mcp.buffer.com/mcp", "Marketing and social", "social posts"),
  P("bitly", "Bitly", "https://api-ssl.bitly.com/v4/mcp", "Marketing and social", "short links and QR codes"),
  P("ahrefs", "Ahrefs", "https://api.ahrefs.com/mcp/mcp", "Marketing and social", "SEO"),
  P("semrush", "Semrush", "https://mcp.semrush.com/v1/mcp", "Marketing and social", "SEO"),
  P("similarweb", "Similarweb", "https://mcp.similarweb.com/", "Marketing and social", "web traffic (needs a Similarweb API key)", { key: "api-key", how: "In Similarweb, open User Settings → API Access and copy your API key. It needs a Business, Enterprise or API plan." }),
  // Projects and notes
  P("notion", "Notion", "https://mcp.notion.com/mcp", "Projects and notes", "docs and databases"),
  P("atlassian", "Jira and Confluence", "https://mcp.atlassian.com/v2/mcp", "Projects and notes", "Atlassian"),
  P("linear", "Linear", "https://mcp.linear.app/mcp", "Projects and notes", "projects and issues"),
  P("asana", "Asana", "https://mcp.asana.com/v2/mcp", "Projects and notes", "tasks (needs your own Asana app)", { needsClient: true }),
  P("monday", "monday.com", "https://mcp.monday.com/mcp", "Projects and notes", "work boards"),
  P("clickup", "ClickUp", "https://mcp.clickup.com/mcp", "Projects and notes", "tasks"),
  P("airtable", "Airtable", "https://mcp.airtable.com/mcp", "Projects and notes", "databases"),
  P("todoist", "Todoist", "https://ai.todoist.net/mcp", "Projects and notes", "to-do lists"),
  // Design, websites and forms
  // Canva's MCP server for apps made in its Developer Portal (mcp.canva.com is only for the AI apps Canva lists).
  P("canva", "Canva", "https://api.canva.com/connect/v1/mcp", "Design, websites and forms", "designs (needs your own Canva app)", { needsClient: true, how: "In Canva's Developer Portal (canva.com/developers/apps), create an app, open Outside Canva → Start integrating, turn on Canva MCP, add the address below as a redirect URL, then copy its client ID and secret." }),
  P("figma-desktop", "Figma", "http://127.0.0.1:3845/mcp", "Design, websites and forms", "designs (turn on the MCP server in Figma's desktop app first)"),
  P("miro", "Miro", "https://mcp.miro.com/", "Design, websites and forms", "whiteboards"),
  P("higgsfield", "Higgsfield", "https://mcp.higgsfield.ai/mcp", "Design, websites and forms", "AI images and video"),
  P("webflow", "Webflow", "https://mcp.webflow.com/mcp", "Design, websites and forms", "websites"),
  P("wix", "Wix", "https://mcp.wix.com/mcp", "Design, websites and forms", "websites"),
  P("typeform", "Typeform", "https://api.typeform.com/mcp", "Design, websites and forms", "forms"),
  P("jotform", "Jotform", "https://mcp.jotform.com/", "Design, websites and forms", "forms"),
  // Automation, data and code
  P("zapier", "Zapier", "https://mcp.zapier.com/api/v1/connect", "Automation, data and code", "thousands of other apps"),
  P("make", "Make", "https://mcp.make.com/v2", "Automation, data and code", "automations"),
  P("posthog", "PostHog", "https://mcp.posthog.com/mcp", "Automation, data and code", "product analytics"),
  P("amplitude", "Amplitude", "https://mcp.amplitude.com/mcp", "Automation, data and code", "product analytics"),
  P("github", "GitHub", "https://api.githubcopilot.com/mcp/", "Automation, data and code", "code (needs your own GitHub app)", { needsClient: true }),
  P("vercel", "Vercel", "https://mcp.vercel.com", "Automation, data and code", "website hosting"),
  P("supabase", "Supabase", "https://mcp.supabase.com/mcp", "Automation, data and code", "databases"),
  P("sentry", "Sentry", "https://mcp.sentry.dev/mcp", "Automation, data and code", "app errors"),
  P("huggingface", "Hugging Face", "https://huggingface.co/mcp?login", "Automation, data and code", "AI models"),
  P("exa", "Exa", "https://mcp.exa.ai/mcp", "Automation, data and code", "web research"),
];

// Forge's own OAuth apps (forge-apps.json), registered once by Forge's publisher at services that
// don't let apps register themselves. A service listed there with a client ID connects in one click.
function loadForgeApps() {
  const apps = {};
  try {
    const raw = JSON.parse(fsSync.readFileSync(process.env.FORGE_APPS_FILE || fileURLToPath(new URL("./forge-apps.json", import.meta.url)), "utf8"));
    for (const [id, a] of Object.entries(raw)) {
      const clientId = String(a?.clientId || "").trim();
      if (id.startsWith("_") || !clientId) continue;
      let redirect = String(a.redirect || "").trim();
      if (redirect.startsWith("https://")) {
        try { redirect = checkUrl(redirect).href; } catch { continue; } // a broken entry is skipped, not the whole file
      } else if (redirect !== "localhost") redirect = "127.0.0.1";
      // A helper that adds Forge's secret to the sign-in exchange (site/helper), for services whose
      // secret must not ship inside the app.
      let tokenHelper = String(a.tokenHelper || "").trim();
      if (tokenHelper) {
        try { tokenHelper = checkUrl(tokenHelper).href; } catch { continue; }
      }
      apps[id] = { clientId, clientSecret: String(a.clientSecret || "").trim(), redirect, scope: String(a.scope || "").trim(), tokenHelper };
    }
  } catch {}
  return apps;
}
let FORGE_APPS = null;
export function forgeApp(id) {
  FORGE_APPS ||= loadForgeApps();
  return FORGE_APPS[id] || null;
}

const MAX_TEXT = 30_000;
const CALL_TIMEOUT = 180_000; // a service's own time to answer a tool call
const CALL_LIMIT = 6 * 3600_000; // the outer limit, including time spent answering its questions
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const isLoopback = (u) => u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname);

export function checkUrl(value) {
  let u;
  try {
    u = new URL(value);
  } catch {
    throw new Error("That isn't a valid address.");
  }
  if (u.protocol !== "https:" && !isLoopback(u)) throw new Error("The address must start with https://");
  if (u.username || u.password) throw new Error("Don't put a password in the address.");
  return u;
}

export class ConnectionManager {
  /** openUrl(url) shows a sign-in page; onChange() fires when anything visible changes;
   *  onElicit({ service, message, fields, signal }) asks the user a service's question and
   *  resolves to { action: "accept", content } | { action: "decline" } | { action: "cancel" }. */
  constructor({ file, openUrl, onChange = () => {}, onElicit = null }) {
    this.file = file;
    this.openUrl = openUrl;
    this.onChange = onChange;
    this.onElicit = onElicit;
    this.redirectUrl = null; // set once the local server knows its port
    this.saved = {}; // id -> { name, url, custom?, client?, tokens? }
    this.live = new Map(); // id -> { status, error, client, transport, tools }
    this.signins = new Map(); // OAuth state -> { id, transport, provider, expires }
    this.calls = new Map(); // id -> Set of tool calls in progress (their timers pause while the user answers)
    this.asking = new Map(); // id -> how many of that service's questions are waiting for the user
    this.writing = Promise.resolve();
  }

  // A service may ask the user something in the middle of a task (MCP "elicitation", form mode
  // only), for example Google's servers asking to confirm before they send or change anything.
  // Forge shows it as a card from that service and sends back only what the user answers there.
  newClient(id) {
    const client = new Client({ name: "Tsuki Code", version: "0.3.0" }, { capabilities: { elicitation: { form: {} } } });
    client.setRequestHandler(ElicitRequestSchema, (request, extra) => this.elicit(id, request.params, extra.signal));
    return client;
  }

  async elicit(id, params, signal) {
    const entry = this.saved[id];
    // Forge only offers forms; the SDK already refuses anything else, this is a second lock.
    if ((params.mode || "form") !== "form" || !entry || !this.onElicit) return { action: "cancel" };
    const fields = formFields(params.requestedSchema);
    if (!fields) return { action: "cancel" }; // a form Tsuki Code can't show in full is never half-answered
    this.asking.set(id, (this.asking.get(id) || 0) + 1);
    for (const c of this.calls.get(id) || []) c.pause();
    try {
      const answer = await this.onElicit({ id, service: entry.name, message: String(params.message || "").slice(0, 4000), fields, signal });
      if (answer?.action === "accept") return { action: "accept", content: checkElicitAnswer(fields, answer.content) };
      return { action: answer?.action === "decline" ? "decline" : "cancel" };
    } catch {
      return { action: "cancel" };
    } finally {
      const left = (this.asking.get(id) || 1) - 1;
      if (left) this.asking.set(id, left);
      else {
        this.asking.delete(id);
        for (const c of this.calls.get(id) || []) c.resume();
      }
    }
  }

  async load(redirectUrl) {
    this.redirectUrl = redirectUrl;
    try {
      this.saved = JSON.parse(await fs.readFile(this.file, "utf8"));
    } catch (err) {
      if (err.code !== "ENOENT") throw new Error(`Couldn't read saved connections: ${err.message}`);
    }
    // Reconnect quietly: never opens a sign-in page by itself.
    for (const id of Object.keys(this.saved)) this.connect(id, { interactive: false }).catch(() => {});
  }

  save() {
    const data = JSON.stringify(this.saved, null, 2);
    this.writing = this.writing.catch(() => {}).then(async () => {
      await fs.mkdir(nodePath.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, data, { mode: 0o600 });
      await fs.rename(tmp, this.file);
    });
    return this.writing;
  }

  // Where the service sends the browser back after sign-in. Some services refuse
  // http://127.0.0.1 but accept http://localhost; both reach Forge on this Mac.
  redirectFor(entry) {
    const app = entry?.client?.builtIn ? forgeApp(entry.client.builtIn) : null;
    if (app?.redirect.startsWith("https://")) return app.redirect; // a page of Tsuki Code's that forwards here
    return (app ? app.redirect === "localhost" : entry?.localhost) ? this.redirectUrl.replace("://127.0.0.1:", "://localhost:") : this.redirectUrl;
  }

  // What the page may see: no tokens, no client secrets.
  list() {
    return Object.entries(this.saved).map(([id, s]) => {
      const l = this.live.get(id) || {};
      return { id, name: s.name, url: s.url, status: l.status || "off", error: l.error || null, tools: l.tools?.length || 0, key: !!s.headers };
    });
  }

  async add({ preset, name, url, clientId, clientSecret, apiKey, keyHeader, sse }) {
    const p = PRESETS.find((x) => x.id === preset);
    if (preset && !p) throw new Error("Unknown service.");
    const address = checkUrl(p ? p.url : String(url || "").trim()).href;
    const label = (p ? p.name : String(name || "").trim()).slice(0, 40);
    if (!label) throw new Error("Give the connection a name.");
    clientId = String(clientId || "").trim();
    clientSecret = String(clientSecret || "").trim();
    const builtIn = p && !clientId && forgeApp(p.id) ? p.id : "";
    if (p?.needsClient && !clientId && !builtIn) throw new Error(`${label} needs a client ID from your own app there.`);
    if (p?.key && !String(apiKey || "").trim()) throw new Error(`${label} needs your API key.`);
    const id = p ? p.id : (label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 16) || "tool") + "-" + crypto.randomBytes(2).toString("hex");
    if (this.saved[id]) await this.remove(id);
    this.saved[id] = { name: label, url: address, ...(sse === true ? { sse: true } : {}), ...(p?.localhost ? { localhost: true } : {}) };
    if (clientId) this.saved[id].client = { manual: true, info: { client_id: clientId, ...(clientSecret ? { client_secret: clientSecret } : {}) } };
    else if (builtIn) this.saved[id].client = { manual: true, builtIn }; // details come from forge-apps.json each time
    // A service that uses an API key instead of a sign-in: kept here, sent only to that service.
    apiKey = String(apiKey || "").trim();
    if (apiKey) {
      if (/[\r\n]/.test(apiKey) || apiKey.length > 4000) throw new Error("That key doesn't look right.");
      const header = String((p?.key || keyHeader) || "").trim();
      if (header && !/^[A-Za-z0-9-]{1,60}$/.test(header)) throw new Error("The header name can only have letters, numbers and dashes.");
      this.saved[id].headers = header && header.toLowerCase() !== "authorization" ? { [header]: apiKey } : { Authorization: /^(bearer|basic|token)\s/i.test(apiKey) ? apiKey : `Bearer ${apiKey}` };
    }
    await this.save();
    this.onChange();
    return id;
  }

  async remove(id) {
    for (const [state, s] of this.signins) if (s.id === id) this.signins.delete(state);
    await this.live.get(id)?.client?.close().catch(() => {});
    this.live.delete(id);
    delete this.saved[id];
    await this.save();
    this.onChange();
  }

  provider(id, interactive) {
    const mgr = this;
    const entry = this.saved[id];
    let verifier = "";
    let state = "";
    let discovery;
    // A self-registered client is tied to its callback address; re-register if that moved.
    if (interactive && entry.client && !entry.client.manual && entry.client.redirect !== this.redirectFor(entry)) delete entry.client;
    const provider = {
      opened: false,
      get redirectUrl() {
        return mgr.redirectFor(entry);
      },
      get clientMetadata() {
        return {
          client_name: "Tsuki Code",
          redirect_uris: [mgr.redirectFor(entry)],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        };
      },
      // A forwarding page learns Forge's port from the state (it's not secret; the random part is).
      state: () => (state = (mgr.redirectFor(entry).startsWith("https://") ? `p${new URL(mgr.redirectUrl).port}.` : "") + crypto.randomBytes(24).toString("hex")),
      clientInformation: () => {
        if (!entry.client?.builtIn) return entry.client?.info;
        const app = forgeApp(entry.client.builtIn);
        return app ? { client_id: app.clientId, ...(app.clientSecret ? { client_secret: app.clientSecret } : {}) } : undefined;
      },
      tokens: () => entry.tokens,
      async saveTokens(tokens) {
        // Some services only send the refresh token the first time.
        entry.tokens = { ...(entry.tokens?.refresh_token ? { refresh_token: entry.tokens.refresh_token } : {}), ...tokens };
        if (mgr.saved[id] === entry) await mgr.save();
      },
      saveCodeVerifier: (v) => void (verifier = v),
      codeVerifier: () => verifier,
      saveDiscoveryState: (d) => void (discovery = d),
      discoveryState: () => discovery,
      async invalidateCredentials(scope) {
        if (scope === "all" || scope === "tokens") delete entry.tokens;
        if ((scope === "all" || scope === "client") && !entry.client?.manual) delete entry.client;
        if (scope === "all" || scope === "verifier") verifier = "";
        if (scope === "all" || scope === "discovery") discovery = undefined;
        if (mgr.saved[id] === entry) await mgr.save();
      },
      async redirectToAuthorization(url) {
        if (!provider.interactive) return;
        checkUrl(url.href); // the address comes from the service: never open file:// and the like
        if (url.hostname === "accounts.google.com") {
          url.searchParams.set("access_type", "offline");
          url.searchParams.set("prompt", "consent");
        }
        mgr.signins.set(state, { id, provider, transport: provider.transport, expires: Date.now() + 10 * 60_000 });
        provider.opened = true;
        await mgr.openUrl(url.href);
      },
      interactive,
    };
    // Registering a new client only makes sense while the user is signing in.
    if (interactive) {
      provider.saveClientInformation = async (info) => {
        entry.client = { info, redirect: mgr.redirectFor(entry) };
        if (mgr.saved[id] === entry) await mgr.save();
      };
    }
    return provider;
  }

  set(id, patch) {
    if (!this.saved[id]) return;
    this.live.set(id, { ...(this.live.get(id) || {}), ...patch });
    this.onChange();
  }

  async connect(id, { interactive = true, provider, retried = false } = {}) {
    const entry = this.saved[id];
    if (!entry) throw new Error("No such connection.");
    await this.live.get(id)?.client?.close().catch(() => {});
    this.set(id, { status: "connecting", error: null, client: null, tools: [], failure: null });

    provider ||= this.provider(id, interactive);
    // Notes what a failed request said, so a failure can be explained in plain words.
    const seen = (provider.seen = { last: null, refused: null });
    const app = entry.client?.builtIn ? forgeApp(entry.client.builtIn) : null;
    const fetchFn = async (url, init) => {
      // Forge's own app with a helper: the sign-in exchange and refresh go through it.
      if (app?.tokenHelper && init?.method === "POST" && /(^|&)grant_type=/.test(String(init.body || ""))) url = app.tokenHelper;
      const res = await fetch(url, init);
      if (!res.ok && (init?.method === "POST" || res.status === 401 || res.status === 403)) {
        seen.last = await describeFailure(init, res);
        // The service's own answer to a pass it was shown (kept even if a refresh fails after it).
        if (seen.last.stage === "service" && init?.headers && new Headers(init.headers).has("authorization")) seen.refused ||= seen.last;
      }
      return res;
    };
    // With an API key there's no sign-in: the key goes in a header. Older servers only speak SSE.
    const opts = entry.headers ? { requestInit: { headers: entry.headers }, fetch: fetchFn } : { authProvider: provider, fetch: fetchFn };
    const sse = entry.sse || /\/sse\/?$/.test(new URL(entry.url).pathname);
    let transport = sse ? new SSEClientTransport(new URL(entry.url), { ...opts, ...(entry.headers ? { eventSourceInit: { fetch: (u, init) => fetch(u, { ...init, headers: { ...(init?.headers || {}), ...entry.headers } }) } } : {}) }) : new StreamableHTTPClientTransport(new URL(entry.url), opts);
    provider.transport = transport;
    let client = this.newClient(id);
    try {
      // Services like Gmail greet anyone and only ask for sign-in later, so sign in up front.
      if (entry.client?.builtIn && !forgeApp(entry.client.builtIn)) throw new Error("This version of Tsuki Code has no app of its own for this service any more. Remove it and add it again.");
      if (entry.client?.manual && !entry.tokens) {
        const scope = entry.client.builtIn ? forgeApp(entry.client.builtIn).scope : "";
        const result = await auth(provider, { serverUrl: entry.url, fetchFn, ...(scope ? { scope } : {}) });
        if (result !== "AUTHORIZED") throw new UnauthorizedError();
      }
      try {
        await client.connect(transport, { timeout: 30_000 });
      } catch (err) {
        // A server that only speaks the older SSE way: try that once, and remember it.
        if (sse || err instanceof UnauthorizedError || !/\b(404|405)\b/.test(String(err?.message || err))) throw err;
        await client.close().catch(() => {});
        const sseUrl = new URL(entry.url);
        transport = new SSEClientTransport(sseUrl, opts);
        provider.transport = transport;
        client = this.newClient(id);
        await client.connect(transport, { timeout: 30_000 });
        entry.sse = true;
        await this.save();
      }
      const tools = [];
      let cursor;
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined, { timeout: 30_000 });
        tools.push(...page.tools);
        cursor = page.nextCursor;
      } while (cursor && tools.length < 500);
      if (this.saved[id] !== entry) {
        await client.close().catch(() => {});
        return "removed";
      }
      this.set(id, { status: "on", error: null, client, tools });
      provider.interactive = false; // later expiry shows "sign in again" instead of a surprise page
      return "on";
    } catch (err) {
      await client.close().catch(() => {});
      // Refused our return address (Calendly wants https unless it says "localhost"): try that once.
      const last = seen.last;
      if (!retried && !entry.localhost && !entry.client?.manual && last?.stage === "register" && /redirect/i.test(last.detail) && this.saved[id] === entry) {
        entry.localhost = true;
        await this.save();
        return this.connect(id, { interactive, retried: true });
      }
      if (err instanceof UnauthorizedError) {
        this.set(id, { status: provider.opened ? "waiting" : "signin", error: null, failure: last, refused: seen.refused });
        return provider.opened ? "waiting" : "signin";
      }
      this.set(id, { status: "error", error: explain(err, last, entry, seen.refused), failure: last, refused: seen.refused });
      return "error";
    }
  }

  // The service sent the user back to /oauth/callback. `state` proves it's our sign-in.
  async finishSignin({ state, code, error }) {
    const s = this.signins.get(state || "");
    this.signins.delete(state || "");
    if (!s || s.expires < Date.now() || !this.saved[s.id]) throw new Error("This sign-in link has expired. Start again from Tsuki Code.");
    const { name } = this.saved[s.id];
    if (error || !code) {
      this.set(s.id, { status: "signin", error: "Sign-in was cancelled or refused." });
      throw new Error("Sign-in was cancelled or refused.");
    }
    try {
      await s.transport.finishAuth(code);
    } catch (err) {
      const why = explain(err, s.provider.seen?.last);
      this.set(s.id, { status: "error", error: why });
      throw new Error(`${name}: ${why}`);
    }
    const status = await this.connect(s.id, { interactive: false });
    if (status === "on") return name;
    const l = this.live.get(s.id) || {};
    // A brand-new sign-in that the service refuses on first use: it gave Forge a pass it won't honour.
    const why = status === "error" ? l.error : refusedText(this.saved[s.id], l.refused);
    if (status !== "error") this.set(s.id, { status: "error", error: why });
    throw new Error(why.startsWith("This service let you sign in") ? `${name}: ${why}` : `Signed in, but ${name} didn't connect: ${why}`);
  }

  // A snapshot of every connected tool, in the Claude API's format.
  toolDefs() {
    const defs = [];
    const routes = new Map();
    for (const [id, l] of this.live) {
      if (l.status !== "on") continue;
      for (const t of l.tools) {
        let name = `${id}__${t.name}`.replace(/[^a-zA-Z0-9_-]/g, "_");
        if (name.length > 64 || routes.has(name)) name = name.slice(0, 55) + "_" + crypto.createHash("sha256").update(`${id}/${t.name}`).digest("hex").slice(0, 8);
        routes.set(name, { id, tool: t.name, service: this.saved[id].name, readOnly: t.annotations?.readOnlyHint === true });
        // The API doesn't accept these keywords at the top level of a schema.
        const { oneOf, anyOf, allOf, $schema, ...schema } = t.inputSchema || {};
        defs.push({ name, description: `[${this.saved[id].name}] ${t.description || t.name}`.slice(0, 4000), input_schema: { ...schema, type: "object" } });
      }
    }
    return { defs, routes };
  }

  async call(route, args, signal) {
    const l = this.live.get(route.id);
    if (l?.status !== "on") return { isError: true, content: `${route.service} isn't connected right now. Ask the user to reconnect it in Connections.` };
    // Three minutes for the service to answer, not counting time the user spends on its
    // questions: the clock stops while one waits and starts again once it's answered.
    const late = new AbortController();
    let timer;
    const resume = () => { clearTimeout(timer); timer = setTimeout(() => late.abort("Tsuki Code stopped waiting for an answer"), CALL_TIMEOUT); };
    const mine = { pause: () => clearTimeout(timer), resume };
    if (!this.calls.has(route.id)) this.calls.set(route.id, new Set());
    const calls = this.calls.get(route.id);
    calls.add(mine);
    if (!this.asking.get(route.id)) resume();
    try {
      const res = await l.client.callTool({ name: route.tool, arguments: args }, undefined, { signal: signal ? AbortSignal.any([signal, late.signal]) : late.signal, timeout: CALL_LIMIT });
      return { isError: !!res.isError, content: toBlocks(res) };
    } catch (err) {
      if (signal?.aborted) throw err;
      if (err instanceof UnauthorizedError) {
        this.set(route.id, { status: "signin", error: "Sign-in expired." });
        return { isError: true, content: `${route.service} needs the user to sign in again in Connections.` };
      }
      // It may have gone through before failing, so don't invite a blind retry.
      const why = late.signal.aborted ? `${route.service} didn't answer within 3 minutes.` : friendly(err);
      return { isError: true, content: `${why} The action may or may not have happened: check before trying it again.` };
    } finally {
      clearTimeout(timer);
      calls.delete(mine);
      if (!calls.size && this.calls.get(route.id) === calls) this.calls.delete(route.id);
    }
  }

  async close() {
    this.signins.clear();
    this.onChange = () => {};
    await Promise.all([...this.live.values()].map((l) => l.client?.close().catch(() => {})));
    await this.writing.catch(() => {});
  }
}

// ── Finding more services: the official MCP Registry ──────────────────────
// registry.modelcontextprotocol.io lists tens of thousands of servers with their addresses. A
// server named after a web domain (com.stripe/...) whose address is on that same domain is
// published by whoever owns that domain: Forge shows that domain, so the owner can tell a server
// from notion.com apart from someone else's bridge to Notion. Sites that host servers for other
// people are labelled as such. Whoever runs a server sees what passes through it.
const REGISTRY = "https://registry.modelcontextprotocol.io/v0/servers";
const HOSTING = /^(smithery\.ai|waystation\.ai|mintmcp\.com|mcparmory\.com|pulsemcp\.com|glama\.ai|pipedream\.net|composio\.dev|klavis\.ai|mcp\.so|vercel\.app|netlify\.app|workers\.dev|onrender\.com|herokuapp\.com|fly\.dev)$/;
export async function searchRegistry(query) {
  const q = String(query || "").trim().slice(0, 80);
  if (q.length < 2) return [];
  const res = await fetch(`${REGISTRY}?${new URLSearchParams({ search: q, limit: "60", version: "latest" })}`, { headers: { accept: "application/json", "user-agent": "ForgeLocalApp/0.5" }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`The registry didn't answer (HTTP ${res.status}).`);
  const found = [];
  const seen = new Set();
  for (const { server: v } of (await res.json()).servers || []) {
    const remotes = (v.remotes || []).filter((r) => /^https:\/\//.test(r.url || "") && !/[{}]/.test(r.url));
    const r = remotes.find((x) => x.type === "streamable-http") || remotes[0];
    if (!r || seen.has(r.url)) continue;
    seen.add(r.url);
    const ns = String(v.name || "").split("/")[0];
    const parts = ns.split(".");
    const github = /^io\.github\./.test(ns);
    const domain = github ? "" : parts.slice(0, 2).reverse().join(".");
    let host = "";
    try { host = new URL(r.url).hostname; } catch { continue; }
    const hosting = HOSTING.test(domain);
    const ownSite = !!domain && !hosting && (host === domain || host.endsWith("." + domain));
    found.push({
      name: String(v.title || v.name).slice(0, 60), about: String(v.description || "").replace(/\s+/g, " ").slice(0, 140), url: r.url, sse: r.type === "sse",
      by: github ? `GitHub user ${parts[2] || "?"}` : hosting ? `someone, hosted on ${domain}` : ownSite ? domain : `${domain}, on ${host}`, ownSite,
      key: (r.headers || []).some((h) => /authorization|key|token/i.test(h.name || "")),
    });
  }
  return found.sort((a, b) => Number(b.ownSite) - Number(a.ownSite)).slice(0, 25);
}

// ── A service's questions (elicitation forms) ──────────────────────────────
// The form, reduced to the plain fields Forge shows: text (maybe an email, web address, date
// or date and time), a number, a whole number, yes/no, one choice from a list, or several.
// Every word in it is the service's own: the page shows it as text, never as HTML. A form
// Forge can't show in full gives null, and the question is cancelled rather than half-shown.
const MAX_FIELDS = 30;
const MAX_OPTIONS = 200;
const FORMATS = new Set(["email", "uri", "date", "date-time"]);
const clip = (s, n) => (typeof s === "string" ? s.slice(0, n) : "");
const finite = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const option = (value, label) => ({ value: String(value), label: clip(label, 200) || String(value).slice(0, 200) });

export function formFields(schema) {
  const props = schema?.properties;
  if (!props || typeof props !== "object" || Array.isArray(props)) return null;
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  const entries = Object.entries(props);
  if (entries.length > MAX_FIELDS) return null;
  const fields = [];
  for (const [key, p] of entries) {
    if (!p || typeof p !== "object" || key.length > 200) return null;
    const f = { key, title: clip(p.title, 200) || key, about: clip(p.description, 1000), required: required.has(key) };
    if (p.type === "string" && (Array.isArray(p.enum) || Array.isArray(p.oneOf))) {
      f.kind = "choice";
      f.options = Array.isArray(p.oneOf) ? p.oneOf.map((o) => option(o?.const, o?.title)) : p.enum.map((v, i) => option(v, p.enumNames?.[i]));
      if (f.options.some((o) => o.value === p.default)) f.default = p.default;
    } else if (p.type === "array") {
      const items = p.items || {};
      f.kind = "choices";
      f.options = Array.isArray(items.anyOf) ? items.anyOf.map((o) => option(o?.const, o?.title)) : Array.isArray(items.enum) ? items.enum.map((v) => option(v)) : null;
      if (!f.options) return null;
      f.min = finite(p.minItems);
      f.max = finite(p.maxItems);
      if (Array.isArray(p.default)) f.default = p.default.filter((v) => f.options.some((o) => o.value === v));
    } else if (p.type === "string") {
      f.kind = "text";
      if (FORMATS.has(p.format)) f.format = p.format;
      f.minLength = finite(p.minLength);
      f.maxLength = finite(p.maxLength);
      if (typeof p.default === "string") f.default = p.default.slice(0, 10_000);
    } else if (p.type === "number" || p.type === "integer") {
      f.kind = p.type;
      f.min = finite(p.minimum);
      f.max = finite(p.maximum);
      if (finite(p.default) !== undefined) f.default = p.default;
    } else if (p.type === "boolean") {
      f.kind = "boolean";
      if (typeof p.default === "boolean") f.default = p.default;
    } else return null;
    if (f.options && (!f.options.length || f.options.length > MAX_OPTIONS)) return null;
    fields.push(f);
  }
  return fields;
}

export class AnswerError extends Error {}

// The user's answer, checked against the form before it goes to the service. Empty optional
// fields are left out. Throws AnswerError with a plain explanation.
export function checkElicitAnswer(fields, values) {
  values ??= {};
  if (typeof values !== "object" || Array.isArray(values)) throw new AnswerError("That answer isn't in the right shape.");
  const out = [];
  for (const f of fields) {
    const v = Object.hasOwn(values, f.key) ? values[f.key] : undefined;
    const name = `“${f.title}”`;
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)) {
      if (f.required) throw new AnswerError(`${name} needs an answer.`);
      continue;
    }
    if (f.kind === "text") {
      if (typeof v !== "string") throw new AnswerError(`${name} needs text.`);
      const n = [...v].length;
      if (f.minLength !== undefined && n < f.minLength) throw new AnswerError(`${name} needs at least ${f.minLength} characters.`);
      if (f.maxLength !== undefined && n > f.maxLength) throw new AnswerError(`${name} can have at most ${f.maxLength} characters.`);
      if (f.format === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new AnswerError(`${name} needs an email address.`);
      if (f.format === "uri" && !/^[a-z][a-z0-9+.-]*:\S+$/i.test(v)) throw new AnswerError(`${name} needs a full address, like https://example.com`);
      if (f.format === "date" && !(/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)))) throw new AnswerError(`${name} needs a date.`);
      if (f.format === "date-time" && !(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i.test(v) && !Number.isNaN(Date.parse(v)))) throw new AnswerError(`${name} needs a date and time.`);
    } else if (f.kind === "number" || f.kind === "integer") {
      if (typeof v !== "number" || !Number.isFinite(v)) throw new AnswerError(`${name} needs a number.`);
      if (f.kind === "integer" && !Number.isInteger(v)) throw new AnswerError(`${name} needs a whole number.`);
      if (f.min !== undefined && v < f.min) throw new AnswerError(`${name} can't be less than ${f.min}.`);
      if (f.max !== undefined && v > f.max) throw new AnswerError(`${name} can't be more than ${f.max}.`);
    } else if (f.kind === "boolean") {
      if (typeof v !== "boolean") throw new AnswerError(`${name} needs yes or no.`);
    } else if (f.kind === "choice") {
      if (typeof v !== "string" || !f.options.some((o) => o.value === v)) throw new AnswerError(`Choose one of the options for ${name}.`);
    } else if (f.kind === "choices") {
      if (!Array.isArray(v) || v.some((x) => typeof x !== "string" || !f.options.some((o) => o.value === x)) || new Set(v).size !== v.length) throw new AnswerError(`Choose from the options for ${name}.`);
      if (f.min !== undefined && v.length < f.min) throw new AnswerError(`Choose at least ${f.min} for ${name}.`);
      if (f.max !== undefined && v.length > f.max) throw new AnswerError(`Choose at most ${f.max} for ${name}.`);
    }
    out.push([f.key, v]);
  }
  return Object.fromEntries(out); // also safe for a field named "__proto__"
}

function toBlocks(res) {
  const blocks = [];
  let left = MAX_TEXT;
  const addText = (s) => {
    s = String(s);
    if (!s.trim() || left <= 0) return;
    blocks.push({ type: "text", text: s.length > left ? s.slice(0, left) + "\n…[truncated]" : s });
    left -= s.length;
  };
  for (const b of res.content || []) {
    if (b.type === "text") addText(b.text);
    else if (b.type === "image" && IMAGE_TYPES.has(b.mimeType) && b.data.length < 5_000_000) blocks.push({ type: "image", source: { type: "base64", media_type: b.mimeType, data: b.data } });
    else if (b.type === "resource" && b.resource?.text) addText(b.resource.text);
    else if (b.type === "resource_link") addText(`${b.name || "link"}: ${b.uri}`);
    else addText(`[${b.type} content not shown]`);
  }
  if (!blocks.length && res.structuredContent) addText(JSON.stringify(res.structuredContent));
  return blocks.length ? blocks : "(no output)";
}

// A failed request in a few words: which step (registering Forge, getting the pass, or the
// service itself), its status, and what the service said, never any token.
async function describeFailure(init, res) {
  const body = String(init?.body || "");
  const stage = body.includes("redirect_uris") ? "register" : /grant_type=/.test(body) ? "token" : "service";
  let detail = /error_description="([^"]*)"/.exec(res.headers.get("www-authenticate") || "")?.[1] || "";
  if (!detail) {
    try {
      const j = JSON.parse(await res.clone().text());
      const listed = j.errors && typeof j.errors === "object" ? Object.entries(j.errors).map(([k, v]) => `${k} ${[].concat(v).join(", ")}`).join("; ") : "";
      detail = j.error_description || listed || (typeof j.error === "string" ? j.error : j.error?.message) || j.message || "";
    } catch {}
  }
  return { stage, status: res.status, detail: String(detail).replace(/\s+/g, " ").slice(0, 160) };
}

function refusedText(entry, refused) {
  const detail = refused?.detail ? ` ("${refused.detail}")` : "";
  const next = entry?.client?.builtIn ? "Tsuki Code's own app there may still be waiting for the service's approval." : entry?.client?.manual ? "Check that the app you made there has MCP access turned on and allows the permissions it asked for." : "It probably only works with your own app there: remove it and add it again with that app's client ID.";
  return `This service let you sign in, then refused Tsuki Code's access${detail}. ${next}`;
}

// Why a connection failed, using what the service answered when we know it.
function explain(err, last, entry, refused) {
  if (/\b(401|403) after successful authentication/i.test(String(err?.message || ""))) return refusedText(entry, refused || last);
  if (entry?.headers && (last?.status === 401 || last?.status === 403)) return `The service didn't accept this API key${last.detail ? ` ("${last.detail}")` : ""}. Remove it and add it again with a current key.`;
  if (last?.stage === "register") {
    if (last.status === 401 || last.status === 403) return "This service only lets apps it has approved sign in on their own, and Tsuki Code isn't one of them. If it lets you make your own OAuth app, remove it and add it again with that app's client ID.";
    return `This service refused to register Tsuki Code${last.detail ? `: ${last.detail}` : ` (error ${last.status})`}.`;
  }
  if (last?.stage === "token") return `The service didn't accept the sign-in${last.detail ? `: ${last.detail}` : ` (error ${last.status})`}.`;
  return friendly(err);
}

function friendly(err) {
  const msg = String(err?.message || err).replace(/\s+/g, " ").slice(0, 240);
  if (/dynamic client registration|registration/i.test(msg)) return "This service doesn't accept Tsuki Code automatically. It needs a client ID from your own app there, or it only allows approved apps.";
  if (/ECONNREFUSED|fetch failed/i.test(msg)) return "Couldn't reach this service.";
  return msg;
}
