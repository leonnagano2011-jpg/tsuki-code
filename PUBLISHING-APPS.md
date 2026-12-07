# Making services one-click: registering Tsuki Code's own apps

For Tsuki Code users to sign in with one click (click, then Allow), Tsuki Code has to be an app the service knows. 39 services already allow that automatically. The ones below don't: Tsuki Code's publisher registers Tsuki Code there **once**, and every Tsuki Code user then just clicks.

Checked against each service's official developer docs on December 6, 2026. Marked *(unverified)* where the docs were unclear.

## How it fits together

1. **Register Tsuki Code at the service** using the steps below. You get a **client ID** (public) and usually a **client secret** (private).
2. **Put the client ID in [`src/forge-apps.json`](src/forge-apps.json)** under that service. Also set `redirect`, and `tokenHelper` if the service needs one. Then rebuild Tsuki Code. That service now connects in one click.
3. **Client secrets never go in that file**, because anything in it ships inside Tsuki Code and can be read. Google is the one exception: Google says desktop-app secrets aren't treated as secret. Every other secret goes into the **sign-in helper** (step 4).
4. **The sign-in helper** ([`site/helper/`](site/helper/)) is a small web function you host once, free, on Cloudflare Workers or Supabase. It adds Tsuki Code's secret when signing in and sends it only to that service's real token address. For services that only send people back to an https address, it also forwards the browser back to Tsuki Code. It stores nothing.
5. **Never paste a secret into a chat**, including with Claude. Secrets go only into the service's own page and the helper host's secret settings.

Sign-ins always stay on each user's Mac. Usage limits and costs, where a service has them, fall on Tsuki Code's app, shared by all users.

## Easiest first

| Service | Secret | Return address | Before strangers can use it | Cost |
|---|---|---|---|---|
| Xero | none (PKCE app) | `localhost` | 5 connections free (demo company only); 50 on Core plan | Core plan AUD 35/month; certification above 50 |
| GitHub | helper | `127.0.0.1` | nothing | free |
| Box | helper | `127.0.0.1` | nothing (a company can block unpublished apps) | free |
| Asana | helper | `127.0.0.1` | possibly a review, about 1 week *(docs conflict)* | free |
| HubSpot | helper | `localhost` | none required; users may see an "unverified app" warning *(unverified)* | free |
| Canva | helper | helper's https `…/back` | Canva's review (test login, video demo, questionnaire) | free |
| DocuSign | helper | `localhost` *(unverified for production)* | Go-Live (24–48 h) plus the MCP approval form; Partner Program for wide use | needs a paid DocuSign account |
| Gmail, Calendar, Drive | in the app (Google's rule) | `127.0.0.1` | Google verification: 10 business days (Calendar); about 6 weeks plus a yearly paid security assessment (Gmail, Drive) | assessment paid to the assessor; usage billing from April 1, 2027 above the free 5,000 requests a day shared by all users |
| Slack | none (PKCE) | `localhost` | **Slack Marketplace listing** (needs 10 active workspaces first, review up to 10 weeks) | free, but see below |

**Stays as is:**
- **Similarweb:** each user's own API key. Similarweb has no app program; its data needs a paid plan per user anyway.
- **Figma:** the desktop app. Figma isn't accepting new apps for its web server.

## Each service

### Xero
- **Create:** at [developer.xero.com/app/manage](https://developer.xero.com/app/manage), a new app of type **"Auth code with PKCE"** (mobile or desktop). Set the redirect URI to exactly `http://localhost:4242/oauth/callback`.
- **forge-apps.json:** `"xero": { "clientId": "<id>", "redirect": "localhost" }`. No secret and no helper.
- **Limits:**
  - The free Starter plan allows 5 connections, and the MCP server only works with Xero's demo company.
  - Real companies need the Core plan (AUD 35/month, 50 connections).
  - More than 50 connections needs Xero certification.

### GitHub
- **Create:** an **OAuth App** at [github.com/settings/developers](https://github.com/settings/developers). Set the callback URL to `http://127.0.0.1/oauth/callback`; GitHub accepts any port for that address.
- **Secret:** generate one and put it in the helper as `FORGE_GITHUB_CLIENT_SECRET`. Also add `FORGE_GITHUB_CLIENT_ID`.
- **forge-apps.json:** `"github": { "clientId": "<id>", "redirect": "127.0.0.1", "tokenHelper": "<helper>/token/github" }`.
- **Before strangers:** nothing. Organizations that restrict apps approve Tsuki Code once.

### Box
- **Create:** at [app.box.com/developers/console](https://app.box.com/developers/console), a **Custom App → User Authentication (OAuth 2.0)**. Set the redirect URI to `http://127.0.0.1:4242/oauth/callback`, and tick read/write files and Box AI.
- **Secret:** goes in the helper (`FORGE_BOX_CLIENT_ID`, `FORGE_BOX_CLIENT_SECRET`).
- **forge-apps.json:** `"box": { "clientId": "<id>", "redirect": "127.0.0.1", "tokenHelper": "<helper>/token/box" }`.
- **Before strangers:** works for any Box user, unless their company blocks unpublished apps; then their admin enables Tsuki Code by client ID. Listing in Box Integrations is optional.

### Asana
- **Create:** at [app.asana.com/0/my-apps](https://app.asana.com/0/my-apps), **Create new app → "MCP app"**.
  - On the OAuth tab, set the redirect URL to exactly `http://127.0.0.1:4242/oauth/callback`.
  - Set **Manage distribution → Any workspace**.
- **Secret:** goes in the helper.
- **forge-apps.json:** `"asana": { "clientId": "<id>", "redirect": "127.0.0.1", "tokenHelper": "<helper>/token/asana" }`.
  - Leave `scope` empty: Asana rejects other scopes.
- **Before strangers:** Asana's docs disagree on whether "Any workspace" needs a review (about 1 week) *(unverified)*. Enterprise admins can block apps.

### HubSpot
- **Create:** under **Development → MCP Connectors** ([app.hubspot.com/l/mcp-auth-apps](https://app.hubspot.com/l/mcp-auth-apps/)). Set the redirect URL to `http://localhost:4242/oauth/callback`; HubSpot doesn't accept `127.0.0.1`.
- **Secret:** goes in the helper.
- **forge-apps.json:** `"hubspot": { "clientId": "<id>", "redirect": "localhost", "tokenHelper": "<helper>/token/hubspot" }`.
- **Before strangers:** none is documented. Users may see an "unverified app" warning *(unverified)*. Marketplace listing is optional: it needs 3 installs from other companies, and review takes up to 60 days.

### Canva
- **Create:** at [canva.com/developers/apps](https://www.canva.com/developers/apps), create an app with audience **"Anyone on Canva"**.
  - Go to **Outside Canva → Start integrating → Configuration** and turn on **Canva MCP**.
  - Generate the secret under **Credentials**.
- **Redirect URL:** `http://127.0.0.1:4242/oauth/callback` while testing. Canva doesn't allow local addresses in submitted apps, so before submitting, switch it to the helper's `https://…/back` address.
- **Secret:** goes in the helper.
- **forge-apps.json:** `"canva": { "clientId": "<id>", "redirect": "<helper>/back", "tokenHelper": "<helper>/token/canva" }`. Use `"redirect": "127.0.0.1"` while testing.
- **Before strangers:** Canva reviews the app. It asks for a test login, a video demo and a questionnaire. Until then only your own team can use it *(unverified)*.
- Tsuki Code uses Canva's developer MCP server, `api.canva.com/connect/v1/mcp`. `mcp.canva.com` only serves the AI apps Canva lists itself.

### DocuSign
- **Create:**
  1. In a free developer (demo) account, go to **Apps and Keys** and add an **Integration Key** (user application).
  2. Add the redirect URI `http://localhost:4242/oauth/callback` and a secret.
  3. Pass **Go-Live**: identity check, usually 24–48 h. This moves the key to a paid production account, where you add the secret and redirect again.
  4. Submit the production key on DocuSign's **MCP approval form**.
- **Secret:** goes in the helper.
- **forge-apps.json:** `"docusign": { "clientId": "<key>", "redirect": "localhost", "tokenHelper": "<helper>/token/docusign" }`.
  - If production refuses `localhost`, use the helper's `…/back` address.
- **Before strangers:** DocuSign's Partner Program covers integrations used by many companies. Each customer's admin can turn MCP off.

### Gmail, Google Calendar, Google Drive (one Google Cloud project for all three)
- **Create:**
  1. A Google Cloud project. Enable the MCP services (`gmailmcp`, `calendarmcp`, `drivemcp`) and the matching APIs (Gmail, Calendar, Drive).
  2. In Google Auth Platform, set up Branding, set Audience to **External**, and add the scopes under Data Access.
  3. Create a **Desktop app** client and tick **"Use this client for an AI-powered agent"**. Without that tick, Google answers "invalid token" *(the tick on a non-Personal Desktop client is unverified)*.
- **Secret:** Google says desktop-app secrets aren't secret, so this one goes in forge-apps.json as `clientSecret`.
- **forge-apps.json:** the same `clientId` and `clientSecret` under `gmail`, `google-calendar` and `google-drive`, with `"redirect": "127.0.0.1"`.
- **Before strangers:**
  - While in Testing, at most 100 test users, and their sign-ins expire every 7 days.
  - Calendar's scopes are "sensitive": verification takes about 10 business days.
  - Gmail and full Drive scopes are "restricted": verification takes about 6 weeks, plus a yearly security assessment paid to the assessor.
- **Costs:** the free tier is 5,000 requests a day per product, shared by every Tsuki Code user. Above that, billing starts April 1, 2027 at $0.10–$0.50 per 1,000.

### Slack
- **The blocker:** Slack only lets **Slack Marketplace** apps (or a company's own internal apps) use its MCP server. Listing needs 10 active workspaces first and a review of up to 10 weeks. Slack's rules may also refuse an app that is only an outside chat client *(my reading of the guidelines)*.
- **What works today:** each company makes its own internal Slack app; this is the **advanced** "I have my own Slack app" link under coming soon.
- **If you list Tsuki Code later:**
  - Create the app at [api.slack.com/apps](https://api.slack.com/apps) and turn on **Agents → Slack MCP Server**.
  - Turn on **PKCE**: no secret is needed, but this can't be undone, and refresh tokens last 30 days.
  - Set the redirect to `http://localhost:4242/oauth/callback`.
  - **forge-apps.json:** `"slack": { "clientId": "<id>", "redirect": "localhost" }`.

## Hosting the sign-in helper (once)

Pick one. Both are free at Tsuki Code's scale. Each command runs on your own account, and each secret is typed only into the host's own prompt or page.

**Cloudflare Workers**
```bash
cd site/helper && npx wrangler deploy
```
```bash
npx wrangler secret put FORGE_CANVA_CLIENT_SECRET
```
Repeat for each `FORGE_<SERVICE>_CLIENT_ID` and `FORGE_<SERVICE>_CLIENT_SECRET`. The helper's address is then `https://forge-signin.<your-subdomain>.workers.dev`.

**Supabase Edge Functions**
1. Deploy `site/helper/` as a function named `forge-signin`, entry point `supabase-entry.ts`, with **JWT verification off**: browsers and services call it without a Supabase login.
2. Add the secrets under **Edge Functions → Secrets**.
3. The address is `https://<project>.supabase.co/functions/v1/forge-signin`.

**In forge-apps.json:**
- `tokenHelper` is `<helper address>/token/<service>`.
- An https `redirect` is `<helper address>/back`.

Register that `…/back` address at the service as the redirect URL wherever it's used.

## Checking a service after registering

Rebuild Tsuki Code, then open **⋯ → connections**. The service should have moved out of **coming soon** into its normal group. Click it, then Allow. If something is wrong, Tsuki Code shows what the service answered in the connections list.
