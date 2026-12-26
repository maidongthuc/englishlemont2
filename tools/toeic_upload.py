# Step 3: upload toeic_data/ to the private "toeic" bucket in Supabase. Run supabase.sql first.
# Needs in .env (on this computer only, never on Vercel or in git):
#   SUPABASE_URL=https://....supabase.co
#   SUPABASE_SECRET_KEY=sb_secret_...
#   .venv/bin/python tools/toeic_upload.py          # every test in toeic_data/
# Safe to run again: files are replaced.
import concurrent.futures as cf, json, mimetypes, os, re, time, urllib.error, urllib.request
from dotenv import load_dotenv

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
load_dotenv(os.path.join(root, ".env"))
url, key = (os.environ.get("SUPABASE_URL") or "").rstrip("/"), os.environ.get("SUPABASE_SECRET_KEY") or ""
if not url or not key:
    raise SystemExit("Put SUPABASE_URL and SUPABASE_SECRET_KEY in the .env file first.")
data = os.path.join(root, "toeic_data")
tests = sorted(int(m[1]) for d in os.listdir(data) if (m := re.fullmatch(r"test(\d+)", d)) and os.path.isfile(os.path.join(data, d, "index.json")))


def put(path, body):
    kind = mimetypes.guess_type(path)[0] or "application/octet-stream"
    age = 60 if path.endswith(".json") else 31536000
    req = urllib.request.Request(f"{url}/storage/v1/object/toeic/{path}", data=body, method="POST", headers={
        "apikey": key, "Authorization": f"Bearer {key}", "Content-Type": kind, "x-upsert": "true", "cache-control": f"max-age={age}"})
    for attempt in range(4):
        try:
            return urllib.request.urlopen(req, timeout=60).close()
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504) or attempt == 3:
                raise SystemExit(f"{path}: Supabase answered {e.code} {e.read().decode('utf-8', 'replace')[:300]}")
        except OSError as e:
            if attempt == 3: raise SystemExit(f"{path}: {e}")
        time.sleep(2 ** attempt)


def send(path):
    with open(os.path.join(data, path), "rb") as f: put(path, f.read())


for t in tests:
    files = sorted(f"test{t}/{f}" for f in os.listdir(os.path.join(data, f"test{t}")) if f != "index.json")
    with cf.ThreadPoolExecutor(6) as ex:
        for i, _ in enumerate(ex.map(send, files), 1):
            if i % 100 == 0 or i == len(files): print(f"Test {t}: {i} of {len(files)} files", flush=True)
    send(f"test{t}/index.json")
put("tests.json", json.dumps(tests).encode())  # last: the page shows a test only when all its files are there
print("Ready on the web: tests", *tests)
