// Phone alerts for away mode, using standard Web Push (RFC 8291 encryption and
// RFC 8292 VAPID), built on Node's own crypto, so nothing extra is installed.
//
// Alerts go through the phone maker's push service (Apple's for an iPhone). They're
// encrypted so that service can't read them, and they never include what you asked
// or Marc's work: only "Marc is done", "Marc needs your OK" or "Marc stopped".
import fs from "node:fs";
import nodePath from "node:path";
import os from "node:os";
import crypto from "node:crypto";

const folder = () => process.env.FORGE_PUSH_DIR || (process.env.FORGE_ENV_PATH ? nodePath.dirname(process.env.FORGE_ENV_PATH) : nodePath.join(os.homedir(), ".forge"));
const KEYS = () => nodePath.join(folder(), "push-keys.json");
const SUBS = () => nodePath.join(folder(), "push-devices.json");
export const MAX_DEVICES = 5;
// Only the real push services, so a made-up "device" can't make Forge contact other addresses.
const PUSH_HOSTS = /^(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/i;

export class PushError extends Error {}

function save(file, data) {
  fs.mkdirSync(nodePath.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// Forge's own signing key for push services, made once and kept private.
function keys() {
  try {
    const k = JSON.parse(fs.readFileSync(KEYS(), "utf8"));
    if (k.jwk?.d && k.jwk?.x && k.jwk?.y) return k;
  } catch {}
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const k = { jwk: privateKey.export({ format: "jwk" }) };
  save(KEYS(), k);
  return k;
}
export function publicKey() {
  const { jwk } = keys();
  return Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]).toString("base64url");
}

export function devices() {
  try {
    const list = JSON.parse(fs.readFileSync(SUBS(), "utf8"));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
export function checkSubscription(sub) {
  let url;
  try { url = new URL(sub?.endpoint); } catch { throw new PushError("That device can't get alerts."); }
  if (url.protocol !== "https:" || !PUSH_HOSTS.test(url.hostname)) throw new PushError("That device's alert service isn't one Tsuki Code knows.");
  const p256dh = Buffer.from(String(sub?.keys?.p256dh || ""), "base64url");
  const auth = Buffer.from(String(sub?.keys?.auth || ""), "base64url");
  if (p256dh.length !== 65 || p256dh[0] !== 4 || auth.length !== 16) throw new PushError("That device's alert keys are damaged.");
  return { endpoint: url.href, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
}
export function addDevice(sub, name = "phone") {
  const clean = checkSubscription(sub);
  const list = devices().filter((d) => d.endpoint !== clean.endpoint);
  list.push({ ...clean, name: String(name).slice(0, 40), at: Date.now() });
  save(SUBS(), list.slice(-MAX_DEVICES));
  return list.length;
}
export function removeDevice(endpoint) {
  const list = devices();
  const next = list.filter((d) => d.endpoint !== endpoint);
  save(SUBS(), next);
  return list.length - next.length;
}
export function removeAllDevices() {
  save(SUBS(), []);
}

function vapid(endpoint) {
  const { jwk } = keys();
  const aud = new URL(endpoint).origin;
  const head = Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })).toString("base64url");
  const body = Buffer.from(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "mailto:owner@forge.invalid" })).toString("base64url");
  const key = crypto.createPrivateKey({ key: jwk, format: "jwk" });
  const sig = crypto.sign("sha256", Buffer.from(`${head}.${body}`), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `vapid t=${head}.${body}.${sig}, k=${publicKey()}`;
}

// RFC 8291: encrypt one message for one device.
export function encrypt(sub, text) {
  const uaPublic = Buffer.from(sub.keys.p256dh, "base64url");
  const auth = Buffer.from(sub.keys.auth, "base64url");
  const ecdh = crypto.createECDH("prime256v1");
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", shared, auth, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32));
  const salt = crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const sealed = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const head = Buffer.alloc(21);
  salt.copy(head, 0);
  head.writeUInt32BE(4096, 16);
  head[20] = asPublic.length;
  return Buffer.concat([head, asPublic, sealed]);
}

/** Sends a short alert to every device that asked for them. Returns how many got it. */
export async function alert(title, body, tag = "forge") {
  const list = devices();
  if (!list.length) return 0;
  const text = JSON.stringify({ title: String(title).slice(0, 60), body: String(body).slice(0, 120), tag });
  let sent = 0;
  await Promise.all(list.map(async (d) => {
    try {
      const res = await fetch(d.endpoint, {
        method: "POST",
        headers: { TTL: "3600", Urgency: "high", "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", Authorization: vapid(d.endpoint) },
        body: encrypt(d, text),
        signal: AbortSignal.timeout(15_000),
        redirect: "error",
      });
      if (res.status === 404 || res.status === 410) removeDevice(d.endpoint); // the device turned alerts off
      else if (res.ok) sent++;
    } catch {}
  }));
  return sent;
}
