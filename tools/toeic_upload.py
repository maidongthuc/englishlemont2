# Step 3: upload toeic_data/ to the private "toeic" bucket in Supabase. Run supabase.sql first.
# Needs in .env (on this computer only, never on Vercel or in git):
#   SUPABASE_URL=https://....supabase.co
#   SUPABASE_SECRET_KEY=sb_secret_...
#   .venv/bin/python tools/toeic_upload.py          # every test<n> (TOEIC Listening) and exam<n> (Practice tests)
#   .venv/bin/python tools/toeic_upload.py 2026     # only this book
# ETS 2027 is directly in toeic_data/, every other book in a folder of its year (toeic_data/2026/); the bucket has the same folders.
# Safe to run again: only new and changed files are sent.
import concurrent.futures as cf, hashlib, json, mimetypes, os, re, sys, time, urllib.error, urllib.request
from dotenv import load_dotenv

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
load_dotenv(os.path.join(root, ".env"))
url, key = (os.environ.get("SUPABASE_URL") or "").rstrip("/"), os.environ.get("SUPABASE_SECRET_KEY") or ""
if not url or not key:
    raise SystemExit("Put SUPABASE_URL and SUPABASE_SECRET_KEY in the .env file first.")
data = os.path.join(root, "toeic_data")


def folders(book, kind, main):
    # Numbers of the finished test<n> or exam<n> folders of a book
    return sorted(int(m[1]) for d in os.listdir(os.path.join(data, book)) if (m := re.fullmatch(kind + r"(\d+)", d)) and os.path.isfile(os.path.join(data, book, d, main)))


def put(path, body):
    kind = mimetypes.guess_type(path)[0] or "application/octet-stream"
    age = 60 if path.endswith(".json") else 31536000
    req = urllib.request.Request(f"{url}/storage/v1/object/toeic/{path}", data=body, method="POST", headers={
        "apikey": key, "Authorization": f"Bearer {key}", "Content-Type": kind, "x-upsert": "true", "cache-control": f"max-age={age}"})
    for attempt in range(4):
        try:
            return urllib.request.urlopen(req, timeout=300).close()
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504) or attempt == 3:
                raise SystemExit(f"{path}: Supabase answered {e.code} {e.read().decode('utf-8', 'replace')[:300]}")
        except OSError as e:
            if attempt == 3: raise SystemExit(f"{path}: {e}")
        time.sleep(2 ** attempt)


def uploaded(folder):
    # {file name: MD5} of what Supabase already has
    found, size = {}, 1000
    while True:
        body = json.dumps({"prefix": folder, "limit": size, "offset": len(found), "sortBy": {"column": "name", "order": "asc"}}).encode()
        req = urllib.request.Request(f"{url}/storage/v1/object/list/toeic", data=body, headers={
            "apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=60) as r: page = json.load(r)
        found.update((f["name"], ((f.get("metadata") or {}).get("eTag") or "").strip('"')) for f in page)
        if len(page) < size: return found


def send(path, md5=None):
    with open(os.path.join(data, path), "rb") as f: body = f.read()
    if hashlib.md5(body).hexdigest() == md5: return 0
    put(path, body)
    return 1


# main is sent last in each folder, and the list of tests last of all: the page shows a test only when all its files are there
books = [""] + sorted(d for d in os.listdir(data) if re.fullmatch(r"20\d\d", d))
if sys.argv[1:]: books = [b for b in books if (b or "2027") in sys.argv[1:]]
for book, (kind, main, listing) in ((b, k) for b in books for k in (("test", "index.json", "tests.json"), ("exam", "exam.json", "exams.json"))):
    numbers = folders(book, kind, main)
    if not numbers: continue
    for n in numbers:
        folder = f"{book}/{kind}{n}".lstrip("/")
        have = uploaded(folder)
        files = sorted(f for f in os.listdir(os.path.join(data, folder)) if f != main)
        with cf.ThreadPoolExecutor(6) as ex:
            sent = sum(ex.map(lambda f: send(f"{folder}/{f}", have.get(f)), files))
        sent += send(f"{folder}/{main}", have.get(main))
        print(f"{folder}: {sent} of {len(files) + 1} files sent, the rest were already there", flush=True)
    put(f"{book}/{listing}".lstrip("/"), json.dumps(numbers).encode())
    print(f"Ready on the web: ETS {book or 2027} {kind}", *numbers, flush=True)
