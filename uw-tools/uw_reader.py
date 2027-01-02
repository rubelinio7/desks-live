#!/usr/bin/env python3
"""uw_reader.py - read the encrypted Unusual Whales datasets published on the dashboard (no Unusual Whales login or API key needed).
Only needs the READ KEY (env UW_READ_KEY) and  pip install cryptography.  Contains no secrets.
  export UW_READ_KEY=...                       # the read key (never put it in a file you commit)
  export UW_BASE_URL=https://rubelinio7.github.io/desks-live     # default
  python3 uw_reader.py list [--filter text]    # datasets: id, updated, items, size, title
  python3 uw_reader.py get <dataset> [--item LABEL] [--data-only]   # prints decrypted JSON (all items, or one item such as NVDA)
  python3 uw_reader.py index                   # prints the decrypted index (plan, endpoint status 200/403/other, cadences)
  python3 uw_reader.py endpoints               # endpoint status table
  python3 uw_reader.py dump <dir>              # writes every dataset to <dir>/<dataset>.json
LICENCE: Unusual Whales data is personal use only. Do not pass the key or the decrypted data to third parties."""
import os, sys, json, gzip, base64, hashlib, urllib.request, urllib.error
BASE = os.environ.get("UW_BASE_URL", "https://rubelinio7.github.io/desks-live").rstrip("/")
def _key():
    k = os.environ.get("UW_READ_KEY", "").strip()
    if not k: sys.exit("UW_READ_KEY is not set")
    return k
def fetch_env(name):
    req = urllib.request.Request(f"{BASE}/locked/uw/{name}.json", headers={"User-Agent": "uw-reader/1.0", "Cache-Control": "no-cache"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r: return json.loads(r.read())
    except urllib.error.HTTPError as e: sys.exit(f"HTTP {e.code} for {name}")
def decrypt(env, key):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.exceptions import InvalidTag
    k = hashlib.pbkdf2_hmac("sha256", key.encode(), base64.b64decode(env["salt"]), env["iter"], 32)
    try: raw = AESGCM(k).decrypt(base64.b64decode(env["iv"]), base64.b64decode(env["ct"]), None)
    except InvalidTag: sys.exit("wrong read key (or data re-encrypted mid-read, retry)")
    if env.get("comp") == "gzip": raw = gzip.decompress(raw)
    return json.loads(raw)
def get(name, key=None): return decrypt(fetch_env(name), key or _key())
def main(a):
    if not a or a[0] in ("-h", "--help", "help"): print(__doc__); return
    c = a[0]
    if c == "index": print(json.dumps(get("index"), indent=1)); return
    if c == "endpoints":
        for e in get("index")["endpoints"]: print(f"{e['status']:>4}  {e['endpoint']:<62} {e['note']}")
        return
    if c == "list":
        flt = a[a.index("--filter") + 1].lower() if "--filter" in a else ""
        for d in get("index")["datasets"]:
            if d["published"] and flt in (d["id"] + d["title"] + d["endpoint"]).lower(): print(f"{d['id']:<58} {str(d['newest_at'])[:19]}Z {d['items_ok']:>3}/{d['items']:<3} {str(d.get('bytes') or ''):>7}B  {d['title']}")
        return
    if c == "get":
        if len(a) < 2: sys.exit("usage: get <dataset> [--item LABEL] [--data-only]")
        d = get(a[1]); item = a[a.index("--item") + 1] if "--item" in a else None
        out = d["items_data"] if item is None else d["items_data"].get(item) or sys.exit(f"no item {item}; items: {list(d['items_data'])[:30]}")
        if "--data-only" in a and item: out = out.get("data")
        print(json.dumps(out if item or "--full" in a else d, indent=1)); return
    if c == "dump":
        if len(a) < 2: sys.exit("usage: dump <dir>")
        os.makedirs(a[1], exist_ok=True); key = _key(); n = 0
        for d in get("index", key)["datasets"]:
            if d["published"]: json.dump(get(d["id"], key), open(os.path.join(a[1], d["id"] + ".json"), "w"), indent=1); n += 1
        print(f"wrote {n} datasets to {a[1]}"); return
    sys.exit(__doc__)
if __name__ == "__main__": main(sys.argv[1:])
