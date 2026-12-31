# Step 2: cut one ETS test into one clip per sentence. Needs ffmpeg.
#   .venv/bin/python tools/toeic_build.py 1 ../voice toeic_data/words1.json
#   .venv/bin/python tools/toeic_build.py 1 ../voice toeic_data/2026/words1.json 2026   # another book: writes toeic_data/2026/test1/
# Writes toeic_data/test1/index.json, clips, whole recordings and pictures.
import array, concurrent.futures as cf, difflib, json, math, os, re, subprocess, sys, unicodedata, wave

test, voice, words_file = sys.argv[1:4]
year = (sys.argv[4:] or ["2027"])[0]
# Sentence ids are the keys of people's progress: ETS 2027 came first and has no year in them
prefix = "" if year == "2027" else f"y{year[2:]}"
out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "toeic_data", "" if year == "2027" else year, f"test{test}")
os.makedirs(out, exist_ok=True)
W = json.load(open(words_file))
STEP = 0.02
PARTS = {1: "Photographs", 2: "Question & response", 3: "Conversations", 4: "Talks"}
jobs, problems, times = [], [], {}
# fixes.json next to the test folders (kept out of git with the rest of the transcripts):
#   "spoken": {sentence id: text}, where the transcript differs from what the recording says
#   "cut": {sentence id: [start, end]} in seconds, null keeps the automatic one
#   "vi": {"t3p4q98:1" = set and turn: [2, 1] sentences to join, or the translations themselves}
FIXES = json.load(open(os.path.join(os.path.dirname(out), "fixes.json")))

clean = lambda s: re.sub(r"\{\d+(?:,\d+)*:|\}", "", s).strip()
split = lambda s: re.split(r"(?<!\bMr\.)(?<!\bMs\.)(?<!\bDr\.)(?<!\bMrs\.)(?<=[.!?])\s+(?![a-z])", clean(s))  # "2:00 P.M. today" is one sentence
fold = lambda s: "".join(c for c in unicodedata.normalize("NFD", s.lower()) if not unicodedata.combining(c))
norm = lambda s: ["ok" if w == "okay" else w for w in re.findall(r"[a-z0-9]+", re.sub("['’]", "", fold(s)))]


def loudness(path):
    w = wave.open(path); sr = w.getframerate(); x = array.array("h", w.readframes(w.getnframes()))[::w.getnchannels()]; n = int(sr * STEP)
    return [math.sqrt(sum(v * v for v in x[i:i + n:4]) / (n / 4)) for i in range(0, len(x) - n, n)]


def silence(rms, a, b, floor, pick=None, near=None):
    # Longest quiet stretch between a and b seconds; the quietest moment if there is none.
    # pick: 0 = the first real pause, -1 = the last one (Parts 1 and 2 say "A", "B", "C" between the sentences)
    i0, i1 = max(0, int(a / STEP)), min(len(rms), max(int(a / STEP) + 1, int(b / STEP)))
    # A border inside a pause: take the whole pause
    while i1 < len(rms) and rms[i1 - 1] < floor and rms[i1] < floor: i1 += 1
    while i0 > 0 and rms[i0] < floor and rms[i0 - 1] < floor: i0 -= 1
    best, start, pauses = (0, 0), None, []
    for i in range(i0, i1 + 1):
        quiet = i < i1 and rms[i] < floor
        if quiet and start is None: start = i
        if not quiet and start is not None:
            if (i - start) * STEP >= .16: pauses.append((start, i))
            if i - start > best[1] - best[0]: best = (start, i)
            start = None
    if pick is not None and pauses: best = pauses[pick]
    if near is not None and best[1] - best[0] < 5:  # spoken without a pause: cut at the quietest moment by the word's edge
        i0, i1 = max(i0, int((near - .12) / STEP)), min(i1, int((near + .12) / STEP))
        if i1 <= i0: return near, near
        best = (0, 0)
    if best[1] - best[0] >= 2: return best[0] * STEP, best[1] * STEP
    q = min(range(i0, i1), key=lambda i: rms[i]) * STEP
    return q, q


def spans(path, pieces, letters):
    # pieces: [(from, to, [sentences])] -> (start, end) per sentence
    rms = loudness(path); base = os.path.basename(path); dur = len(rms) * STEP
    ordered = sorted(rms); floor = max(ordered[len(ordered) // 10] * 2.5, ordered[int(len(ordered) * .95)] * .03)
    marks = []
    # Whisper heard the recording in pieces, but the pieces' borders can cut a sentence: match the whole recording at once
    words = sorted((w for a, b, _ in pieces for w in W[f"{base}|{a:.2f}|{b:.2f}"]), key=lambda w: (w[1], w[2]))
    # Pieces overlap a little: drop the second copy of a word heard twice, and stray words without a length
    words = [w for i, w in enumerate(words) if not any(norm(w[0]) == norm(o[0]) and o[1] <= w[2] and w[1] <= o[2] and (o[2] - o[1], -j) > (w[2] - w[1], -i)
             for j, o in enumerate(words[max(0, i - 3):i + 4], max(0, i - 3)) if j != i)]
    words = [w for i, w in enumerate(words) if w[2] > w[1] or (i + 1 < len(words) and words[i + 1][1] - w[2] < .05)]
    if letters:  # the spoken labels "A.", "B." stand alone after a pause: they are not part of a sentence
        words = [w for i, w in enumerate(words) if not (re.fullmatch(r"\W*[A-D]\W*", w[0]) and "." in w[0] and (i == 0 or w[1] - words[i - 1][2] >= .3))]
    heard = [(k, w) for w in words for k in norm(w[0])]
    for sents in [[s for *_, group in pieces for s in group]]:
        ref = [(k, i) for i, s in enumerate(sents) for k in norm(s)]
        m = {}
        ops = difflib.SequenceMatcher(None, [r[0] for r in ref], [h[0] for h in heard], autojunk=False).get_opcodes()
        for op, x0, x1, y0, y1 in ops:
            # Words Whisper spelled differently (names, numbers) take the time of the words heard in the same place
            if op in ("equal", "replace"):
                for x in range(x0, x1): m[x] = heard[y0 + (x - x0) * (y1 - y0) // (x1 - x0)][1]
                if op == "replace": m[x1 - 1] = heard[y1 - 1][1]
        for i, s in enumerate(sents):
            idx = [k for k, r in enumerate(ref) if r[1] == i]; got = [k for k in idx if k in m]
            if not got: problems.append((base, s)); marks.append(None); continue
            if got[0] != idx[0] or got[-1] != idx[-1]: problems.append((base, "edge word not matched: " + s))
            f, l = m[got[0]], m[got[-1]]
            # Whisper sometimes stretches a word over the silence before it (long numbers really are long)
            begin = lambda w: w[1] if re.search(r"\d", w[0]) else max(w[1], w[2] - 1)
            marks.append([begin(f), f[2], begin(l), l[2], got[-1] == idx[-1]])
    if None in marks: raise SystemExit(f"No timing: {problems}")
    res, last = [], 0
    for i, (fs, fe, ls, le, whole) in enumerate(marks):
        prev = marks[i - 1] if i else None; nxt = marks[i + 1] if i + 1 < len(marks) else None
        if not whole and nxt and not letters: ls, le = max(ls, nxt[0] - .7), max(le, nxt[0] - .1)  # its last word was not heard: it ends just before the next sentence
        a = fs - .5 if not prev else max((prev[2] + prev[3]) / 2, fs - .5, last)
        s0, s1 = silence(rms, a, max(a + STEP, (fs + fe) / 2), floor, -1 if letters or not i else None, prev and fs)
        limit = (nxt[0] + nxt[1]) / 2 if nxt else dur
        if s1 > (ls + le) / 2: ls = le = s1 + .15; limit = max(limit, s1 + .5)  # a short word that really comes later than Whisper said
        e0, e1 = silence(rms, (ls + le) / 2, min(limit, le + .6), floor, 0 if letters else None, le if nxt else None)
        last = e0
        res.append((max(0, s0, s1 - .15), min(dur, e1, e0 + .25)))
    return res


def mp3(src, name, a=None, b=None):
    cut = [] if a is None else ["-ss", f"{a:.3f}", "-to", f"{b:.3f}"]
    jobs.append(["ffmpeg", "-v", "error", "-y", *cut, "-i", src, "-ac", "1", "-b:a", "64k", os.path.join(out, name)])
    return name


parts = []
for p, title in PARTS.items():
    paper = f"{voice}/de/ets{year}_test{test}_part{p}_full.json"
    if not os.path.exists(paper): paper = paper.replace("_full", "")  # ETS 2026 Test 1, Parts 1 to 4
    d = json.load(open(paper)); sets = []
    for x in d["questions"] if p < 3 else d["groups"]:
        src = os.path.join(voice, x["audio"]); w = wave.open(src); dur = w.getnframes() / w.getframerate()
        first = x["number"] if p < 3 else x["first"]; sid = f"{prefix}t{test}p{p}q{first}"
        if p < 3:
            lines = [("Q", x["question"], x["question_vi"])] if p == 2 else []
            lines += [("ABCD"[i], e, v) for i, (e, v) in enumerate(zip(x["options"], x["options_vi"]))]
            pieces = [(0, dur, [l[1] for l in lines])]
        else:
            T = x["times"]["turns"]; lines, pieces = [], []
            for turn, (u, a, b) in enumerate(zip(x["turns"], T, T[1:] + [x["times"]["conv"][1]])):
                en, vi = split(u["en"]), split(u["vi"])
                fix = FIXES["vi"].get(f"{sid}:{turn}")
                if len(en) == 1: vi = [" ".join(vi)]
                elif fix and isinstance(fix[0], int): vi = [" ".join(vi[sum(fix[:i]):sum(fix[:i + 1])]) for i in range(len(fix))]
                elif fix: vi = fix
                if len(en) != len(vi): raise SystemExit(f"Translation does not line up: {sid} {en} {vi}")
                lines += [(u["who"], e, v) for e, v in zip(en, vi)]
                pieces.append((max(0, a - (1.5 if a == T[0] else .2)), min(dur, b + .2), en))
        for i, (who, en, vi) in enumerate(lines):
            if f"{sid}l{i}" in FIXES["spoken"]: lines[i] = (who, FIXES["spoken"][f"{sid}l{i}"], vi)
        cuts = spans(src, pieces, p < 3)
        for i, (a, b) in enumerate(cuts):
            c = FIXES["cut"].get(f"{sid}l{i}", [None, None])
            cuts[i] = (a if c[0] is None else c[0], b if c[1] is None else c[1])
        times.update({f"{sid}l{i}": [round(a, 2), round(b, 2)] for i, (a, b) in enumerate(cuts)})
        s = {"id": sid, "name": f"Question {first}" if p < 3 else f"Questions {first}–{first + len(x['questions']) - 1}",
             "context": x.get("context", ""), "audio": mp3(src, f"{sid}.mp3", cuts[0][0], cuts[-1][1]), "lines": []}
        if p == 1:
            s["image"] = f"{sid}.jpg"
            jobs.append(["ffmpeg", "-v", "error", "-y", "-i", os.path.join(voice, x["image"]), "-vf", "scale='min(1000,iw)':-2", "-q:v", "4", os.path.join(out, s["image"])])
        for i, ((who, en, vi), (a, b)) in enumerate(zip(lines, cuts)):
            s["lines"].append({"id": f"{sid}l{i}", "who": who, "en": en.strip(), "vi": vi.strip(), "audio": mp3(src, f"{sid}l{i}.mp3", a, b), "sec": round(b - a, 2)})
        sets.append(s)
    parts.append({"part": p, "title": title, "sets": sets})

with cf.ThreadPoolExecutor(6) as ex:
    for r in ex.map(lambda j: subprocess.run(j, capture_output=True, text=True), jobs):
        if r.returncode: raise SystemExit(r.stderr)
json.dump({"test": int(test), "parts": parts}, open(os.path.join(out, "index.json"), "w"), ensure_ascii=False)
json.dump(times, open(os.path.join(os.path.dirname(out), f"cuts{test}.json"), "w"))  # to check the cuts, and to write "cut" in fixes.json
print("sentences", sum(len(s["lines"]) for p in parts for s in p["sets"]), "problems", len(problems))
for x in problems: print("CHECK", *x)
