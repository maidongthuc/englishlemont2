# Upload vocabulary files quickly: each file becomes a notebook in the Library, without opening the website.
# Runs on this computer only. Needs in .env (never on Vercel or in git):
#   SUPABASE_URL=https://....supabase.co
#   SUPABASE_SECRET_KEY=sb_secret_...
#
#   .venv/bin/python tools/vocab_api.py                      # start; leave it running in the background
#   curl -F file=@bai_01.csv localhost:5055/upload           # the notebook is named after the file
#   curl -F file=@bai_01.csv -F "name=B2 - Lesson 1" localhost:5055/upload
#   curl -F file=@bai_01.csv -F file=@bai_02.xlsx localhost:5055/upload
#   curl -F file=@bai_01.csv -F check=1 localhost:5055/upload    # only show what would be added
#
# Files: .csv or .xlsx (first sheet) with the same columns as on the website (static/js/csv.js).
# If the Library already has a notebook with that name, only what is new is added to it.
#
# Close the website, or reload it after uploading: a page that was open before the upload does not know the new
# notebooks, and when an admin saves anything there (even learning progress), it deletes them.
import csv, io, json, os, posixpath, re, secrets, time, unicodedata, urllib.error, urllib.parse, urllib.request, zipfile
import xml.etree.ElementTree as ET
from dotenv import load_dotenv
from flask import Flask, jsonify, request

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
load_dotenv(os.path.join(root, ".env"))
URL, KEY = (os.environ.get("SUPABASE_URL") or "").rstrip("/"), os.environ.get("SUPABASE_SECRET_KEY") or ""
PORT = int(os.environ.get("VOCAB_API_PORT") or 5055)
KINDS = ("word", "sentence", "passage")
COLORS = ["#ffd84d", "#9cc9f5", "#f5b0b0", "#a8dcc1", "#c9b6f2", "#ffb877"]

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 50 * 1024 * 1024
app.json.ensure_ascii = False
app.json.sort_keys = False


class UploadError(Exception):
    pass


# ---------- Reading the file ----------
# The same column names as WORD_COLUMNS and PASSAGE_POS in static/js/csv.js
COLUMNS = {
    "term": ["từ vựng", "từ", "word", "term", "english", "tiếng anh"],
    "ipa": ["phiên âm", "ipa", "pronunciation"],
    "pos": ["từ loại", "part of speech", "type"],
    "meaning": ["nghĩa", "meaning", "nghĩa tiếng việt", "word meaning"],
    "sentence": ["sentence", "example", "example sentence", "câu", "câu ví dụ (en)", "câu ví dụ", "ví dụ"],
    "sentenceMeaning": ["sentence meaning", "meaning of sentence", "example meaning", "nghĩa của câu", "nghĩa câu", "dịch câu ví dụ", "dịch ví dụ"],
}
PASSAGE_POS = ["đoạn văn", "bài đọc", "passage", "paragraph"]


def clean(text):
    return re.sub(r"[\s_]+", " ", unicodedata.normalize("NFC", text).strip().lower())


def read_xlsx(data):
    book = zipfile.ZipFile(io.BytesIO(data))
    xml = lambda name: ET.fromstring(book.read(name))
    text = lambda node: re.sub(r"\r\n?", "\n", "".join(
        t.text or "" for part in node if not part.tag.endswith("}rPh") for t in part.iter() if t.tag.endswith("}t")).replace("_x000D_", ""))
    sheet = next(e for e in xml("xl/workbook.xml").iter() if e.tag.endswith("}sheet"))
    sheet_id = next(v for k, v in sheet.attrib.items() if k.endswith("}id"))
    target = next(r.get("Target") for r in xml("xl/_rels/workbook.xml.rels") if r.get("Id") == sheet_id)
    path = target[1:] if target.startswith("/") else posixpath.normpath("xl/" + target)
    shared = [text(si) for si in xml("xl/sharedStrings.xml") if si.tag.endswith("}si")] if "xl/sharedStrings.xml" in book.namelist() else []
    rows = []
    for row in (e for e in xml(path).iter() if e.tag.endswith("}row")):
        cells = {}
        for c in (e for e in row if e.tag.endswith("}c")):
            column = 0
            for ch in re.match(r"[A-Z]*", c.get("r") or "")[0]:
                column = column * 26 + ord(ch) - 64
            column = column - 1 if column else len(cells)
            value = next((e.text or "" for e in c if e.tag.endswith("}v")), "")
            inline = next((e for e in c if e.tag.endswith("}is")), None)
            cells[column] = shared[int(value)] if c.get("t") == "s" and value else text(inline) if inline is not None else value
        rows.append([cells.get(i, "") for i in range(max(cells, default=-1) + 1)])
    return rows


def read_rows(data):
    if data[:2] == b"PK":
        try:
            return read_xlsx(data)
        except (zipfile.BadZipFile, KeyError, StopIteration, ValueError, IndexError, ET.ParseError):
            raise UploadError("Could not read this Excel file.")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise UploadError("Not a UTF-8 file. In Excel choose Save As > CSV UTF-8, or upload the .xlsx file.")
    first = text.split("\n", 1)[0]
    return list(csv.reader(io.StringIO(text, newline=""), delimiter=";" if first.count(";") > first.count(",") else ","))


def read_items(rows):
    # [(kind, term, meaning, word)] in the order of the file: a word, then its sentence
    head = [clean(x) for x in rows[0]] if rows else []
    at = {key: i for key, names in COLUMNS.items() for i in [next((i for i, h in enumerate(head) if h in names), None)] if i is not None}
    if "sentence" in at and "sentenceMeaning" not in at:
        # "word, meaning, sentence, meaning": the meaning after the sentence belongs to the sentence
        i = next((i for i, h in enumerate(head) if i > at["sentence"] and i != at.get("meaning") and h in COLUMNS["meaning"]), None)
        if i is not None:
            at["sentenceMeaning"] = i
    words = "term" in at and "meaning" in at
    if not words and not ("sentence" in at and "meaning" in at):
        raise UploadError('The first row must have the column names: "word, pronunciation, part of speech, meaning, sentence, sentence meaning" or "sentence, meaning".')
    found = []
    for r in rows[1:]:
        cell = lambda key: r[at[key]].strip() if key in at and at[key] < len(r) else ""
        if not words:
            found.append(("sentence", cell("sentence"), cell("meaning") or cell("sentenceMeaning"), None))
        elif clean(cell("pos")) in PASSAGE_POS:
            lines = lambda s: re.sub(r"<br\s*/?>", "\n", s, flags=re.I)
            word = {"text": lines(cell("sentence")), "translation": lines(cell("sentenceMeaning"))}
            found.append(("passage", cell("term"), cell("meaning"), {k: v for k, v in word.items() if v}))
        else:
            found.append(("word", cell("term"), cell("meaning"), {k: cell(k) for k in ("ipa", "pos") if cell(k)}))
            if "sentence" in at and "sentenceMeaning" in at:
                found.append(("sentence", cell("sentence"), cell("sentenceMeaning"), None))
    return [x for x in found if x[1] or x[2]]


def same_key(kind, term):
    # Sentences: ignore capitals, punctuation and extra spaces; words: only capitals
    plain = " ".join(re.sub(r"[^\w\s]|_", "", term.lower()).split()) if kind == "sentence" else ""
    return plain or term.strip().lower()


def name_from_file(filename):
    # "oxford_b2_bai_01.csv" -> "Oxford B2 - Bài 1", so the website groups it under "Oxford B2"
    name = " ".join(re.sub(r"[_\s]+", " ", unicodedata.normalize("NFC", os.path.splitext(os.path.basename(filename))[0])).split())
    name = re.sub(r"\b([abc][12])\b", lambda m: m[1].upper(), name, flags=re.I)
    m = re.fullmatch(r"(.*?)[\s\-–—]*\b(bai|bài|lesson|unit|day|chapter)[\s\-]*0*(\d+)(.*)", name, flags=re.I)
    if m:
        part = "Bài" if m[2].lower() in ("bai", "bài") else m[2].capitalize()
        name = (f"{m[1]} - " if m[1] else "") + f"{part} {m[3]}{m[4]}"
    return (name[:1].upper() + name[1:])[:60].strip()


# ---------- Supabase ----------
def supabase(method, path, body=None):
    req = urllib.request.Request(f"{URL}/rest/v1/{path}", method=method, data=None if body is None else json.dumps(body).encode(), headers={
        "apikey": KEY, "Authorization": f"Bearer {KEY}", "Content-Type": "application/json", "Prefer": "return=minimal"})
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            text = res.read()
            return json.loads(text) if text else None
    except urllib.error.HTTPError as e:
        raise UploadError(f"Supabase answered {e.code}: {e.read().decode('utf-8', 'replace')[:300]}")
    except OSError as e:
        raise UploadError(f"Could not reach Supabase ({e}).")


def every_row(path):
    # Supabase sends at most 1000 rows at a time
    rows = []
    while True:
        page = supabase("GET", f"{path}&limit=1000&offset={len(rows)}")
        rows += page
        if len(page) < 1000:
            return rows


def kind_of(word):
    return "sentence" if word is None else "passage" if word.get("text") else "word"


def upload(filename, data, name, check):
    name = name or name_from_file(filename)
    if not name or len(name) > 60:
        raise UploadError("The notebook name must have 1 to 60 characters.")
    found = read_items(read_rows(data))
    library = every_row("notebooks?select=id,name,position&is_library=eq.true&order=position,id")
    book = next((b for b in library if b["name"].strip().lower() == name.lower()), None)
    old = every_row(f"items?select=id,term,word,position&notebook_id=eq.{urllib.parse.quote(book['id'])}&order=position,id") if book else []

    seen = {(kind_of(i["word"]), same_key(kind_of(i["word"]), i["term"])) for i in old}
    has_passage = any(kind == "passage" for kind, _ in seen)
    added, skipped = dict.fromkeys(KINDS, 0), {"already there": 0, "incomplete": 0}
    now, position = int(time.time() * 1000), max((i["position"] for i in old), default=0)
    book_id, new = book["id"] if book else secrets.token_hex(8), []
    for kind, term, meaning, word in found:
        key = (kind, same_key(kind, term))
        if not term or not (word.get("text") if kind == "passage" else meaning):
            skipped["incomplete"] += 1
        elif key in seen or (kind == "passage" and has_passage):  # one passage per notebook
            skipped["already there"] += 1
        else:
            seen.add(key)
            has_passage = has_passage or kind == "passage"
            added[kind] += 1
            position += 1
            new.append({"id": secrets.token_hex(8), "notebook_id": book_id, "term": term, "meaning": meaning, "word": word, "created_at": now, "position": position})
    if not new and not book:
        raise UploadError("Nothing to add was found in this file.")

    if new and not check:
        if not book:
            supabase("POST", "notebooks", {"id": book_id, "kind": "notebook", "name": name, "color": COLORS[len(library) % len(COLORS)], "created_at": now,
                                           "position": max((b["position"] for b in library), default=0) + 1, "is_library": True})
        try:
            supabase("POST", "items", new)  # one request: all of them are saved, or none
        except UploadError:
            if not book:
                supabase("DELETE", f"notebooks?id=eq.{book_id}")  # do not leave the empty notebook just made
            raise
    return {"file": filename, "ok": True, "notebook": book["name"] if book else name, "new notebook": not book, "added": added, "skipped": skipped,
            **({"check": "nothing was saved"} if check else {"path": f"/vocabulary/book/{book_id}"})}


# ---------- API ----------
@app.before_request
def only_this_computer():
    # The API has no password, so web pages open in the browser must not be able to call it
    if request.headers.get("Origin") or request.host.split(":")[0] not in ("localhost", "127.0.0.1"):
        return jsonify(error="Call this from a terminal or a script on this computer."), 403


@app.post("/upload")
def upload_files():
    files, name = request.files.getlist("file"), " ".join((request.form.get("name") or "").split())
    if not files:
        return jsonify(error="Send at least one file: curl -F file=@bai_01.csv localhost:%d/upload" % PORT), 400
    if name and len(files) > 1:
        return jsonify(error="With a name, send one file at a time."), 400
    check, results = request.form.get("check") in ("1", "true", "yes"), []
    for f in files:
        try:
            results.append(upload(f.filename or "", f.read(), name, check))
        except UploadError as e:
            results.append({"file": f.filename, "ok": False, "error": str(e)})
    return jsonify(results), 200 if all(r["ok"] for r in results) else 400


if __name__ == "__main__":
    if not URL or not KEY:
        raise SystemExit("Put SUPABASE_URL and SUPABASE_SECRET_KEY in the .env file first.")
    app.run(host="127.0.0.1", port=PORT)
