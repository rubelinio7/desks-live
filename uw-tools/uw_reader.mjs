// uw_reader.mjs - tiny Node 18+ reader for the encrypted Unusual Whales datasets (no dependencies, no secrets inside).
// UW_READ_KEY=... node uw_reader.mjs index | list | get <dataset>
import { webcrypto as c } from "node:crypto"; import { gunzipSync } from "node:zlib";
const BASE = (process.env.UW_BASE_URL || "https://rubelinio7.github.io/desks-live").replace(/\/$/, ""), KEY = process.env.UW_READ_KEY || "";
if (!KEY) { console.error("UW_READ_KEY is not set"); process.exit(1); }
const b = (s) => Uint8Array.from(Buffer.from(s, "base64"));
async function get(name) {
  const env = await (await fetch(BASE + "/locked/uw/" + name + ".json")).json();
  const base = await c.subtle.importKey("raw", new TextEncoder().encode(KEY), "PBKDF2", false, ["deriveKey"]);
  const k = await c.subtle.deriveKey({ name: "PBKDF2", salt: b(env.salt), iterations: env.iter, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  let pt = Buffer.from(await c.subtle.decrypt({ name: "AES-GCM", iv: b(env.iv) }, k, b(env.ct)));
  if (env.comp === "gzip") pt = gunzipSync(pt);
  return JSON.parse(pt.toString("utf8"));
}
const [cmd, arg] = process.argv.slice(2);
if (cmd === "index") console.log(JSON.stringify(await get("index"), null, 1));
else if (cmd === "list") for (const d of (await get("index")).datasets) if (d.published) console.log(d.id, d.newest_at, d.title);
else if (cmd === "get" && arg) console.log(JSON.stringify(await get(arg), null, 1));
else console.log("usage: UW_READ_KEY=... node uw_reader.mjs index | list | get <dataset>");
