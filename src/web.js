// Web search, page reading and free photos. Only public web addresses can be
// reached: never this Mac, the home network or other private addresses.
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";

const AGENT = "ForgeLocalApp/0.5";
const TIMEOUT_MS = 20_000;
const MAX_PAGE = 3_000_000;
const MAX_PHOTO = 30_000_000;
const ollamaUrl = () => process.env.FORGE_OLLAMA_URL || "http://127.0.0.1:11434";

export class WebError extends Error {}

const blocked4 = new net.BlockList();
for (const [a, n] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
]) blocked4.addSubnet(a, n, "ipv4");
// Public IPv6 is 2000::/3; these parts of it are special or can wrap an IPv4 address.
const global6 = new net.BlockList();
global6.addSubnet("2000::", 3, "ipv6");
const blocked6 = new net.BlockList();
for (const [a, n] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]]) blocked6.addSubnet(a, n, "ipv6");

export function isPublicAddress(ip) {
  const kind = net.isIP(ip);
  if (kind === 4) return !blocked4.check(ip, "ipv4");
  if (kind === 6) return !ip.includes("%") && global6.check(ip, "ipv6") && !blocked6.check(ip, "ipv6");
  return false;
}

export function checkWebUrl(text) {
  let url;
  try { url = new URL(text); } catch { throw new WebError("That isn't a valid web address."); }
  if (!["http:", "https:"].includes(url.protocol)) throw new WebError("Only http and https addresses can be opened.");
  if (url.username || url.password) throw new WebError("Addresses with a user name or password aren't allowed.");
  if (url.port) throw new WebError("Only normal web ports are allowed.");
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (net.isIP(host) ? !isPublicAddress(host) : !host.includes(".") || /\.(local|localhost|internal|lan|home|arpa|test|invalid)$/.test(host)) {
    throw new WebError("That address isn't on the public web.");
  }
  if (url.href.length > 2000) throw new WebError("That address is too long.");
  url.hash = "";
  return url;
}

// The connection uses exactly the address checked here, so a site can't
// switch to a private one in between.
function publicLookup(host, options, cb) {
  dns.lookup(host, { ...options, all: true }, (err, found) => {
    if (err) return cb(err);
    if (!found.length || found.some((a) => !isPublicAddress(a.address))) return cb(new WebError("That address isn't on the public web."));
    if (options.all) cb(null, found);
    else cb(null, found[0].address, found[0].family);
  });
}

function once(url, { accept, max, signal, form }) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === "https:" ? https : http;
    const body = form ? Buffer.from(new URLSearchParams(form).toString()) : null;
    const headers = { "user-agent": AGENT, accept, "accept-encoding": "gzip, br, identity", ...(body ? { "content-type": "application/x-www-form-urlencoded", "content-length": body.length } : {}) };
    const req = lib.request(url, { method: body ? "POST" : "GET", lookup: publicLookup, signal, agent: false, headers }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.destroy();
        return resolve({ redirect: res.headers.location });
      }
      const enc = (res.headers["content-encoding"] || "identity").toLowerCase();
      const body = enc === "gzip" ? res.pipe(zlib.createGunzip()) : enc === "br" ? res.pipe(zlib.createBrotliDecompress()) : enc === "identity" ? res : null;
      if (!body) { res.destroy(); return reject(new WebError("The site used an unsupported format.")); }
      const chunks = [];
      let size = 0;
      res.on("error", reject);
      body.on("error", reject);
      body.on("data", (d) => {
        size += d.length; // counted after unpacking, so a tiny download can't become a huge one
        if (size > max) { res.destroy(); body.destroy(); return reject(new WebError(`That's larger than Tsuki Code's ${Math.round(max / 1e6)} MB limit.`)); }
        chunks.push(d);
      });
      body.on("end", () => resolve({ status: res.statusCode, type: (res.headers["content-type"] || "").toLowerCase(), body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end(body || undefined);
  });
}

// form: send these fields as a form (POST) to the first address; redirects are plain GETs.
export async function webGet(text, { accept = "*/*", max = MAX_PAGE, signal, form, timeout = TIMEOUT_MS } = {}) {
  let url = checkWebUrl(text);
  const limit = AbortSignal.any([AbortSignal.timeout(timeout), ...(signal ? [signal] : [])]);
  try {
    for (let hop = 0; hop < 5; hop++) {
      const res = await once(url, { accept, max, signal: limit, form: hop ? null : form });
      if (!res.redirect) return { ...res, url: url.href };
      const next = checkWebUrl(new URL(res.redirect, url).href);
      if (url.protocol === "https:" && next.protocol === "http:") throw new WebError("The site tried to switch to an unsafe connection.");
      url = next;
    }
  } catch (err) {
    if (signal?.aborted || err instanceof WebError) throw err;
    if (limit.aborted) throw new WebError("The site took too long to answer.");
    throw new WebError(`Couldn't reach that site (${err.code || "connection failed"}).`);
  }
  throw new WebError("The site redirected too many times.");
}

// ── Reading pages ───────────────────────────────────────────────────────

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", hellip: "…", copy: "©" };
export const decodeEntities = (s) =>
  String(s).replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, e) => {
    if (e[0] !== "#") return NAMED[e.toLowerCase()] ?? all;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
  });
const plain = (s) => decodeEntities(String(s || "").replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();

export function readable(html, base) {
  const title = plain(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]).slice(0, 200);
  let body = html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|noscript|template|svg|iframe|head)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const main = body.match(/<(main|article)\b[^>]*>([\s\S]*)<\/\1>/i)?.[2];
  if (main && main.length > 500) body = main;
  const links = [];
  for (const m of body.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    if (links.length >= 40) break;
    try {
      const url = checkWebUrl(new URL(decodeEntities(m[1]), base).href).href;
      const label = plain(m[2]).slice(0, 80);
      if (label && !links.some((l) => l.url === url)) links.push({ url, label });
    } catch {} // not a public web link
  }
  const text = decodeEntities(
    body
      .replace(/<(nav|footer|form|button|select)\b[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<h([1-6])\b[^>]*>/gi, (_, n) => `\n\n${"#".repeat(Number(n))} `)
      .replace(/<li\b[^>]*>/gi, "\n- ")
      .replace(/<(br|\/p|\/div|\/h[1-6]|\/tr|\/section|\/ul|\/ol)\b[^>]*>/gi, "\n")
      .replace(/<\/t[dh]>/gi, " | ")
      .replace(/<[^>]*>/g, ""),
  ).replace(/[ \t\r\f\v]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return { title, text, links };
}

export async function readPage(address, { signal, start = 0 } = {}) {
  const res = await webGet(address, { accept: "text/html,application/json,text/plain;q=0.9", signal });
  if (res.status >= 400) throw new WebError(`The site answered with an error (HTTP ${res.status}).`);
  if (!/^(text\/|application\/(json|xml|xhtml|rss|atom|ld\+json))/.test(res.type)) throw new WebError("That isn't a page or text file Tsuki Code can read.");
  const raw = new TextDecoder(/charset=["']?(shift_jis|euc-jp|iso-8859-1|windows-1252)/i.exec(res.type)?.[1] || "utf-8").decode(res.body);
  const page = /html/.test(res.type) ? readable(raw, res.url) : { title: "", text: raw, links: [] };
  const size = 12_000; // small enough for models on this Mac
  return { url: res.url, title: page.title, text: page.text.slice(start, start + size), more: page.text.length > start + size ? start + size : null, links: start ? [] : page.links };
}

// ── Search ──────────────────────────────────────────────────────────────

// DuckDuckGo's plain page for browsers without JavaScript: results from the whole web,
// with no account. If it asks for a "are you a robot" check, Forge never tries to pass it:
// it just uses the other sources.
async function duckSearch(query, { signal }) {
  const res = await webGet("https://html.duckduckgo.com/html/", { form: { q: query, kl: "wt-wt" }, accept: "text/html", signal, timeout: 12_000 });
  const html = res.body.toString("utf8");
  if (res.status !== 200 || (/anomaly|captcha/i.test(html.slice(0, 20_000)) && !/class="result__a"/.test(html))) throw new WebError("DuckDuckGo didn't answer this time.");
  const results = [];
  for (const block of html.split(/<div class="result results_links/).slice(1)) {
    if (/result--ad/.test(block.slice(0, 200))) continue; // adverts
    const a = block.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!a) continue;
    let href = decodeEntities(a[1]);
    const wrapped = href.match(/[?&]uddg=([^&]+)/); // older pages wrap links in a redirect
    if (wrapped) href = decodeURIComponent(wrapped[1]);
    if (href.startsWith("//")) href = `https:${href}`;
    let url;
    try { url = checkWebUrl(href).href; } catch { continue; }
    if (/^https?:\/\/([a-z0-9-]+\.)*duckduckgo\.com\//i.test(url) || results.some((r) => r.url === url)) continue;
    const snippet = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/)?.[1];
    results.push({ title: plain(a[2]).slice(0, 150), url, text: plain(snippet).slice(0, 500) });
    if (results.length >= 8) break;
  }
  return results;
}

// Japanese questions search Japanese Wikipedia.
async function wikiSearch(query, { signal, limit = 6 }) {
  const lang = /[぀-ヿ一-鿿]/.test(query) ? "ja" : "en";
  const api = `https://${lang}.wikipedia.org/w/api.php?${new URLSearchParams({ action: "query", format: "json", list: "search", srlimit: String(limit), srsearch: query })}`;
  const res = await webGet(api, { signal, timeout: 12_000 });
  if (res.status !== 200) throw new WebError(`Wikipedia search didn't work (HTTP ${res.status}).`);
  const found = JSON.parse(res.body.toString("utf8")).query?.search || [];
  return found.map((r) => ({ title: `${r.title} (Wikipedia)`, url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(r.title.replace(/ /g, "_"))}`, text: plain(r.snippet), page: r.title }));
}

// Is this Wikipedia page named after words in the question (such as "Mac Mini" for a
// question about the Mac mini), rather than a loose match like a film called "Tomorrow"?
function namedInQuestion(page, query) {
  const asked = query.toLowerCase();
  const words = new Set(asked.split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  const name = String(page).toLowerCase().replace(/\s*\([^)]*\)$/, "");
  const parts = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return asked.includes(name) || (parts.length > 0 && parts.every((w) => words.has(w)));
}

// Ollama's official web search once the user has signed in to Ollama; otherwise
// DuckDuckGo (the whole web) and Wikipedia together, so one being down doesn't stop it.
export async function webSearch(query, { signal } = {}) {
  const limit = AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(signal ? [signal] : [])]);
  try {
    const res = await fetch(`${ollamaUrl()}/api/experimental/web_search`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query, max_results: 6 }), signal: limit });
    if (res.ok) {
      const { results = [] } = await res.json();
      const good = [];
      for (const r of results.slice(0, 8)) {
        try { good.push({ title: plain(r.title).slice(0, 150), url: checkWebUrl(r.url).href, text: plain(r.content).slice(0, 700) }); } catch {}
      }
      return { source: "the web (Ollama)", results: good };
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }
  const [web, wiki] = await Promise.allSettled([duckSearch(query, { signal }), wikiSearch(query, { signal, limit: 4 })]);
  if (signal?.aborted) throw signal.reason;
  const fromWeb = web.status === "fulfilled" ? web.value : [];
  const fromWiki = wiki.status === "fulfilled" ? wiki.value : [];
  if (!fromWeb.length && !fromWiki.length && web.status === "rejected" && wiki.status === "rejected") throw web.reason instanceof WebError ? web.reason : new WebError("Search didn't work. Check the internet connection.");
  // Whole-web results first; with those, only Wikipedia pages named in the question, without repeats.
  const results = [...fromWeb];
  const extra = fromWeb.length ? fromWiki.filter((r) => namedInQuestion(r.page, query)).slice(0, 2) : fromWiki;
  for (const { page, ...r } of extra) if (!results.some((x) => x.url.toLowerCase() === r.url.toLowerCase())) results.push(r);
  const source = fromWeb.length ? `the web (DuckDuckGo)${fromWiki.length ? " and Wikipedia" : ""}` : "Wikipedia only (the web search didn't answer this time: try again, or search with different words)";
  return { source, results };
}

// ── Photos ──────────────────────────────────────────────────────────────

const LICENCES = { cc0: "CC0 (no credit needed)", pdm: "Public domain", by: "CC BY (credit required)" };

// Wikimedia Commons: bigger files, good for full-width photos. Only public
// domain, CC0 and CC BY, and nothing marked with extra restrictions.
async function commonsPhotos(query, { shape, signal }) {
  const params = new URLSearchParams({
    action: "query", format: "json", generator: "search", gsrnamespace: "6", gsrlimit: "40", gsrsearch: `filetype:bitmap ${query}`,
    prop: "imageinfo", iiprop: "url|size|mime|extmetadata", iiurlwidth: "1920", iiextmetadatafilter: "LicenseShortName|LicenseUrl|Artist|Restrictions",
  });
  const res = await webGet(`https://commons.wikimedia.org/w/api.php?${params}`, { signal });
  if (res.status !== 200) throw new WebError(`The photo search didn't work (HTTP ${res.status}).`);
  const pages = Object.values(JSON.parse(res.body.toString("utf8")).query?.pages || {}).sort((a, b) => a.index - b.index);
  const photos = [];
  for (const p of pages) {
    const i = p.imageinfo?.[0];
    const meta = (k) => plain(i?.extmetadata?.[k]?.value);
    const licence = meta("LicenseShortName");
    if (!i || i.mime !== "image/jpeg" || !(Math.max(i.width, i.height) >= 1600) || !/^(CC0|Public domain|CC BY \d)/i.test(licence) || meta("Restrictions")) continue;
    const ratio = i.width / i.height;
    if (shape && shape !== (ratio > 1.15 ? "wide" : ratio < 0.87 ? "tall" : "square")) continue;
    try {
      photos.push({
        id: `commons-${p.pageid}`, title: plain(p.title).replace(/^File:|\.[a-z]+$/gi, "").slice(0, 120), creator: meta("Artist").slice(0, 80) || "Unknown", width: i.width, height: i.height,
        licence: /^CC BY/i.test(licence) ? `${licence} (credit required)` : `${licence} (no credit needed)`,
        licenceUrl: /^https?:/.test(meta("LicenseUrl")) ? checkWebUrl(meta("LicenseUrl")).href : "",
        url: checkWebUrl(i.thumburl || i.url).href, page: checkWebUrl(i.descriptionurl).href, use: "large",
      });
    } catch {} // leave out anything without a proper source page
    if (photos.length >= 6) break;
  }
  return photos;
}

// Both libraries together, so one being down doesn't stop the other.
export async function findPhotos(query, { shape, signal } = {}) {
  const found = await Promise.allSettled([commonsPhotos(query, { shape, signal }), openversePhotos(query, { shape, signal })]);
  if (signal?.aborted) throw signal.reason;
  const photos = found.flatMap((f) => (f.status === "fulfilled" ? f.value : []));
  if (!photos.length && found.every((f) => f.status === "rejected")) throw found[0].reason;
  return photos;
}

// Openverse: openly licensed photos that can be used commercially and edited.
// Its real files are usually about 1000 pixels, whatever size it lists.
async function openversePhotos(query, { shape, signal }) {
  const params = new URLSearchParams({ q: query, license: Object.keys(LICENCES).join(","), category: "photograph", size: "large", mature: "false", page_size: "20" });
  if (shape) params.set("aspect_ratio", shape);
  const res = await webGet(`https://api.openverse.org/v1/images/?${params}`, { signal });
  if (res.status === 429) throw new WebError("The photo library is busy. Wait a minute and try again.");
  if (res.status !== 200) throw new WebError(`The photo search didn't work (HTTP ${res.status}).`);
  const photos = [];
  for (const r of JSON.parse(res.body.toString("utf8")).results || []) {
    if (!LICENCES[r.license] || !/^[0-9a-f-]{36}$/.test(r.id) || !(r.width >= 1200) || r.mature) continue;
    try {
      photos.push({
        id: r.id, title: plain(r.title).slice(0, 120) || "Untitled", creator: plain(r.creator).slice(0, 80) || "Unknown", width: r.width, height: r.height,
        licence: `${LICENCES[r.license]}${r.license_version ? ` ${r.license_version}` : ""}`, licenceUrl: r.license_url ? checkWebUrl(r.license_url).href : "",
        url: checkWebUrl(r.url).href, page: checkWebUrl(r.foreign_landing_url).href, use: "medium",
      });
    } catch {} // leave out anything without a proper source page
    if (photos.length >= 6) break;
  }
  return photos;
}

export function imageKind(b) {
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length > 12 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}

export async function downloadPhoto(photo, { signal } = {}) {
  let last;
  // Some sites refuse direct downloads; Openverse offers its own copy.
  for (const url of [photo.url, ...(photo.id.startsWith("commons-") ? [] : [`https://api.openverse.org/v1/images/${photo.id}/thumb/?full_size=true`])]) {
    try {
      const res = await webGet(url, { accept: "image/jpeg,image/png,image/webp", max: MAX_PHOTO, signal });
      const kind = res.status === 200 && imageKind(res.body);
      if (kind) return { body: res.body, kind };
      last = new WebError("That photo couldn't be downloaded. Choose another one.");
    } catch (err) {
      if (signal?.aborted) throw err;
      last = err;
    }
  }
  throw last;
}
