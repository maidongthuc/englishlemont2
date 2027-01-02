from io import BytesIO
import functools
import hashlib
import importlib.util
import json
import os
import threading
import urllib.error
import urllib.request

from flask import Flask, abort, jsonify, redirect, render_template, request, send_file, send_from_directory, url_for
from werkzeug.utils import safe_join
from gtts import gTTS
from gtts.tts import gTTSError

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

app = Flask(__name__)

# Preview on this computer only: LOCAL_PREVIEW=1 python app.py
# Opens the TOEIC lessons in toeic_data/ (made by tools/, never pushed) and, when no database is connected,
# skips sign-in and shows the notebooks of data.json without saving changes. Never set this on Vercel.
LOCAL_PREVIEW = os.environ.get("LOCAL_PREVIEW") == "1" and not os.environ.get("VERCEL")
TOEIC_DIR = os.path.join(app.root_path, "toeic_data")


# ETS books: ETS 2027 is directly in toeic_data/, the others in a folder of their year (also in Supabase, see static/js/toeic-files.js)
ETS_FOLDERS = {2027: "", 2026: "2026"}


def ets_tests(kind, main):
    # {year: [numbers of the finished tests]}, served from here only in the preview; on the web they come from Supabase
    if not LOCAL_PREVIEW:
        return {}
    return {year: [n for n in range(1, 11) if os.path.isfile(os.path.join(TOEIC_DIR, folder, f"{kind}{n}", main))]
            for year, folder in ETS_FOLDERS.items()}


def toeic_tests():
    return ets_tests("test", "index.json")


def exam_tests():
    return ets_tests("exam", "exam.json")


# Accents for English come from different Google domains (tld)
ALLOWED_LANGS = {"en", "vi"}
ALLOWED_TLDS = {"com", "co.uk", "com.au", "co.in", "ca"}

# Speech to text runs locally with faster-whisper (same Whisper models, ~4x faster than openai-whisper, no ffmpeg needed).
# Pick a bigger model for better accuracy: tiny.en, base.en, small.en, medium.en
WHISPER_MODEL = os.environ.get("WHISPER_MODEL", "base.en")
MAX_AUDIO_BYTES = 10 * 1024 * 1024
_whisper = None
_whisper_lock = threading.Lock()


def get_whisper():
    # Load the model once, on the first recording (downloads it the first time)
    global _whisper
    with _whisper_lock:
        if _whisper is None:
            from faster_whisper import WhisperModel
            _whisper = WhisperModel(WHISPER_MODEL, device="cpu", compute_type="int8")
        return _whisper


# All notebooks and sentences live in Supabase (see supabase.sql). People sign in with Google through Supabase;
# each request carries the person's sign-in token, and Supabase's access rules decide what they may read and change.
# On Vercel set SUPABASE_URL and SUPABASE_KEY under Settings > Environment Variables; locally put them in .env
SUPABASE_URL = (os.environ.get("SUPABASE_URL") or "").rstrip("/")
# The publishable key: the sign-in page in the browser needs it, so it must never be the secret key
SUPABASE_KEY = os.environ.get("SUPABASE_KEY") or ""


def supabase_rpc(function, body, token):
    req = urllib.request.Request(
        f"{SUPABASE_URL}/rest/v1/rpc/{function}",
        data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
        headers={"apikey": SUPABASE_KEY, "Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as res:
        text = res.read().decode("utf-8")
        return json.loads(text) if text else None


def storage_error(action, e):
    if isinstance(e, urllib.error.HTTPError):
        detail = e.read().decode("utf-8", "replace")[:300]
        if e.code == 401 or "PGRST301" in detail or "PGRST303" in detail:
            return DataError("Your sign-in has expired. Reload the page and sign in again.", 401)
        if e.code == 404 or "PGRST202" in detail:
            return DataError("The database is not set up. Run supabase.sql in the Supabase SQL Editor.")
        if e.code == 403 or "42501" in detail:
            return DataError("You are not allowed to change this.", 403)
        if "23503" in detail:
            return DataError(f"Could not {action} the data: a sentence points to a notebook that doesn't exist.")
        return DataError(f"Could not {action} the data: Supabase error {e.code} {detail}")
    return DataError(f"Could not {action} the data ({type(e).__name__}).")


def config_error():
    if not (SUPABASE_URL and SUPABASE_KEY):
        return ("No database is connected. Set SUPABASE_URL and SUPABASE_KEY "
                "(Vercel: Settings > Environment Variables, then redeploy; locally: the .env file).")
    if SUPABASE_KEY.startswith("sb_secret_"):
        return "SUPABASE_KEY must be the publishable key (sb_publishable_...), not the secret key."
    return None


def load_data(token):
    try:
        data = supabase_rpc("load_app_data", {}, token)
    except Exception as e:
        # Raise instead of returning empty data: the page would then save the empty list over everything
        raise storage_error("load", e)
    if not isinstance(data, dict):
        data = {}
    items = data.get("items") if isinstance(data.get("items"), list) else []
    books = data.get("books") if isinstance(data.get("books"), list) else []
    return {"items": items, "books": books, "isAdmin": data.get("isAdmin") is True,
            "words": data.get("words") is True}


def save_data(data, token):
    books = data.get("books") if isinstance(data.get("books"), list) else []
    items = data.get("items") if isinstance(data.get("items"), list) else []
    try:
        supabase_rpc("save_app_data", {"p_books": books, "p_items": items}, token)
    except Exception as e:
        raise storage_error("save", e)


class DataError(Exception):
    def __init__(self, message, status=503):
        super().__init__(message)
        self.status = status


@app.route("/api/data", methods=["GET", "POST"])
def api_data():
    problem = config_error()
    if problem and LOCAL_PREVIEW:
        if request.method == "POST":
            return jsonify(error="This is a preview without a database: changes are not saved."), 503
        with open(os.path.join(app.root_path, "data.json"), encoding="utf-8") as f:
            data = json.load(f)
        return jsonify(items=[{k: v for k, v in it.items() if k != "progress"} for it in data["items"]],
                       books=[{**b, "library": True} for b in data["books"]], isAdmin=False, words=True)
    if problem:
        return jsonify(error=problem), 503
    auth = request.headers.get("Authorization", "")
    token = auth[7:].strip() if auth.startswith("Bearer ") else ""
    if not token:
        return jsonify(error="Sign in first."), 401
    try:
        if request.method == "GET":
            return jsonify(load_data(token))

        data = request.get_json(silent=True) or {}
        if not isinstance(data, dict):
            return jsonify(error="Invalid JSON payload."), 400

        save_data(data, token)
        return jsonify(success=True)
    except DataError as e:
        return jsonify(error=str(e)), e.status


@app.route("/files/toeic/<int:year>/<int:test>/<name>")
def toeic_file(year, test, name):
    if test not in toeic_tests().get(year, []):
        abort(404)
    return send_from_directory(os.path.join(TOEIC_DIR, ETS_FOLDERS[year], f"test{test}"), name)


@app.route("/files/exam/<int:year>/<int:test>/<name>")
def exam_file(year, test, name):
    if test not in exam_tests().get(year, []):
        abort(404)
    return send_from_directory(os.path.join(TOEIC_DIR, ETS_FOLDERS[year], f"exam{test}"), name)


@functools.lru_cache(maxsize=256)
def file_hash(path, changed):
    # changed (the file time) is only here so an edited file is read again while the app runs
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()[:12]


def asset_version(path):
    # From the content, not the file time: Vercel gives every file the same time
    full = safe_join(app.static_folder, path)
    try:
        return file_hash(full, os.stat(full).st_mtime_ns) if full else None
    except OSError:
        return None


@app.context_processor
def static_assets():
    # asset("js/learn.js") -> /static/js/learn.js?v=<content hash>: browsers fetch the new file after each change
    def asset(path):
        return url_for("static", filename=path, v=asset_version(path))
    return {"asset": asset}


@app.after_request
def cache_assets(response):
    # An address with the current ?v= never changes content: browsers and Vercel's CDN (s-maxage) keep it for a year.
    # Without it, or with an old one, browsers ask again each time (Flask's default).
    if request.endpoint == "static" and response.status_code in (200, 304):
        version = request.args.get("v")
        if version and version == asset_version(request.view_args["filename"]):
            response.headers["Cache-Control"] = "public, max-age=31536000, s-maxage=31536000, immutable"
    return response


# Each page loads only its own parts (templates/partials) and scripts (static/js, between core + auth and main)
PAGES = {
    "home": ("LemonT English", ["home"], ["data", "toeic-files", "home"]),
    "toeic": ("TOEIC Listening · LemonT English", ["toeic"], ["text", "toeic-files", "toeic"]),
    "tests": ("Practice tests · LemonT English", ["exam"], ["toeic-files", "exam"]),
    "vocabulary": ("My English Notebooks", ["dashboard", "notebook", "review", "learn"],
                   ["data", "text", "dashboard", "notebook", "xlsx", "csv", "learn", "flashcards", "review", "speech"]),
}


# The address of the practice tests before ETS books of other years were added
@app.route("/ets2027")
@app.route("/ets2027/<path:screen>")
def old_tests_page(screen=None):
    return redirect(f"/tests/2027/{screen}" if screen else "/tests")


@app.route("/", defaults={"page": "home"})
@app.route("/<any(toeic, tests, vocabulary):page>")
@app.route("/<any(toeic, tests, vocabulary):page>/<path:screen>")
def show_page(page, screen=None):
    # screen, e.g. 2027/1/part-3, is read by the page's own route() in the browser
    title, partials, scripts = PAGES[page]
    return render_template(
        "page.html",
        page=page, title=title, partials=partials, scripts=scripts,
        # Without faster-whisper (e.g. on Vercel) the page uses the browser's own speech recognition instead
        whisper_available=importlib.util.find_spec("faster_whisper") is not None,
        # Google sign-in runs in the browser with Supabase's library
        supabase_url=SUPABASE_URL,
        supabase_key="" if config_error() else SUPABASE_KEY,
        config_problem=config_error() or "",
        # No database: the preview opens without sign-in
        preview=LOCAL_PREVIEW and bool(config_error()),
        toeic_tests=toeic_tests(),
        exam_tests=exam_tests(),
    )


@app.route("/speak", methods=["POST"])
def speak():
    data = request.get_json(silent=True) or {}
    text = (data.get("text") or "").strip()
    lang = data.get("lang", "en")
    tld = data.get("tld", "com")
    slow = bool(data.get("slow", False))

    if not text:
        return jsonify(error="Type some text first."), 400
    if len(text) > 5000:
        return jsonify(error="Text is too long. Keep it under 5000 characters."), 400
    if lang not in ALLOWED_LANGS:
        lang = "en"
    if tld not in ALLOWED_TLDS:
        tld = "com"

    try:
        buffer = BytesIO()
        gTTS(text=text, lang=lang, tld=tld, slow=slow).write_to_fp(buffer)
        buffer.seek(0)
    except gTTSError as e:
        return jsonify(error=f"Google TTS failed: {e}. Check your internet connection."), 502

    return send_file(buffer, mimetype="audio/mpeg", download_name="speech.mp3")


@app.route("/transcribe", methods=["POST"])
def transcribe():
    audio = request.files.get("audio")
    if audio is None:
        return jsonify(error="No recording received."), 400
    data = audio.read(MAX_AUDIO_BYTES + 1)
    if not data:
        return jsonify(error="The recording is empty."), 400
    if len(data) > MAX_AUDIO_BYTES:
        return jsonify(error="The recording is too long."), 400

    try:
        model = get_whisper()
    except ImportError:
        return jsonify(error="Speech recognition is not installed. Run: pip install faster-whisper"), 503
    except OSError:
        # ctranslate2.dll needs the Microsoft Visual C++ Redistributable on Windows
        return jsonify(error="Speech recognition can't start. Install the Microsoft Visual C++ Redistributable: "
                             "https://aka.ms/vs/17/release/vc_redist.x64.exe"), 503

    try:
        # The whole model call is serialized: one CPU model, one recording at a time
        with _whisper_lock:
            segments, _ = model.transcribe(BytesIO(data), language="en", beam_size=5, vad_filter=True)
            text = " ".join(s.text.strip() for s in segments).strip()
    except Exception as e:
        return jsonify(error=f"Could not understand the recording: {e}"), 400

    return jsonify(text=text)


if __name__ == "__main__":
    # Listen on all network interfaces so other devices (phone, laptop) can open it.
    # Debug mode stays off here: its interactive debugger must not be reachable from the network.
    # Turn it on locally with: FLASK_DEBUG=1 python app.py
    # The preview has no sign-in, so only this computer can open it.
    app.run(host="127.0.0.1" if LOCAL_PREVIEW else "0.0.0.0", port=5000, debug=os.environ.get("FLASK_DEBUG") == "1")
