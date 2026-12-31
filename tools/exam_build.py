# Builds the timed ETS practice tests from the files in ../voice. Needs ffmpeg, numpy and scipy, so run it with that project's Python:
#   ../voice/.venv/bin/python tools/exam_build.py 1 ../voice        # ETS 2027; one test, several can run at the same time
#   ../voice/.venv/bin/python tools/exam_build.py 1 ../voice 2026   # another book: writes toeic_data/2026/exam1/
# Writes toeic_data/exam1/: exam.json (the paper), answers.json (key and explanations, opened only after submitting),
# listening.mp3 and the Part 1 pictures. toeic_data/ is not in git; toeic_upload.py sends it to the private bucket in Supabase.
import json, os, re, subprocess, sys
import numpy as np
from scipy.signal import fftconvolve

test, voice, year = int(sys.argv[1]), os.path.abspath(sys.argv[2]), (sys.argv[3:] or ["2027"])[0]
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out = os.path.join(root, "toeic_data", "" if year == "2027" else year, f"exam{test}")
os.makedirs(out, exist_ok=True)
sys.path.insert(0, os.path.join(voice, "src"))
from voice.part3 import graphic  # the tables and maps of Parts 3 and 4, as that project draws them

SR = 2000
if year == "2027":
    folder = next(d for d in os.listdir(f"{voice}/download/ets2027") if "FILE AUDIO" in d)
    source = f"{voice}/download/ets2027/{folder}/Test_{test:02d}_Full_(2026).mp3"  # the file name says 2026, the book is ETS 2027
else:
    source = f"{voice}/documents/drive/Test {test}.mp3"
clean = lambda s: re.sub(r"\{\d+(?:,\d+)*:|\}", "", s).strip()


def load(path):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(np.float64)


full, pos = load(source), 0


def match(area, key):
    # Best place for key in area, and how alike they are (1 = the same sound)
    n = len(key); total = np.concatenate([[0], np.cumsum(area ** 2)])
    energy = np.maximum(total[n:] - total[:-n], 1e-3 * n * np.mean(full ** 2))  # complete silence must not look like a match
    r = fftconvolve(area, key[::-1], "valid") / np.sqrt(energy * np.sum(key ** 2))
    i = int(r.argmax())
    return i, r[i]


def locate(path):
    # Where this question's own recording sits in the whole one: questions come in order, never far apart
    global pos
    clip = load(os.path.join(voice, path)); area = full[pos:pos + SR * 200]
    i, alike = match(area, clip[:SR * 10])
    if alike < .95:
        # Cut from another copy of the recording (ETS 2026 Test 1, Part 2): then its middle must be found at the same moment
        half = len(clip) // 2; j, middle = match(area, clip[half:])
        if min(alike, middle) < .6 or abs(j - half - i) > SR * .02:
            raise SystemExit(f"Test {test}: {path} not found in the whole recording ({alike:.2f})")
    start = pos + i
    if ends and start / SR - ends[-1][1] > 60: raise SystemExit(f"Test {test}: {path} is too far from the question before it")
    pos = start + len(clip) - SR
    return round(start / SR, 2), round((start + len(clip)) / SR, 2)


def next_speech(after):
    # The directions of the next part start here; the answering pause before them belongs to the part that ends
    step = SR // 20; i = int(after * SR); level = .1 * np.sqrt(np.mean(full ** 2))
    loud = [np.sqrt(np.mean(full[k:k + step] ** 2)) > level for k in range(i, i + 30 * SR, step)]
    k = next(k for k in range(len(loud) - 4) if all(loud[k:k + 3]))
    return round(after + max(0, k * .05 - .4), 2)


parts, answers, ends = [], {}, []
for p in range(1, 8):
    paper = f"{voice}/de/ets{year}_test{test}_part{p}_full.json"
    if not os.path.exists(paper): paper = paper.replace("_full", "")  # ETS 2026 Test 1, Parts 1 to 4
    d = json.load(open(paper)); groups = []
    if p < 5:
        for x in d["questions"] if p < 3 else d["groups"]:
            at, end = locate(x["audio"]); ends.append((p, end))
            qs = [x] if p < 3 else x["questions"]
            g = {"at": at, "end": end, "questions": []}
            if p == 1:
                g["image"] = f"q{x['number']}.jpg"
                subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", os.path.join(voice, x["image"]), "-vf", "scale='min(1000,iw)':-2", "-q:v", "4", os.path.join(out, g["image"])], check=True)
            if x.get("graphic"): g["graphic"] = graphic(x, 17)
            for q in qs:
                # Parts 1 and 2: the test book prints only the letters
                g["questions"].append({"n": q["number"], "options": len(q["options"])} if p < 3 else {"n": q["number"], "text": q["question"], "options": q["options"]})
            script = [[t["who"], clean(t["en"]), clean(t["vi"])] for t in x["turns"]] if p > 2 else \
                ([["", x["question"], x["question_vi"]]] if p == 2 else []) + [["ABCD"[i], a, b] for i, (a, b) in enumerate(zip(x["options"], x["options_vi"]))]
            answers[qs[-1]["number"]] = {"script": script}
            groups.append(g)
    elif p == 5:
        groups = [{"questions": [{"n": q["number"], "text": q["sentence"], "options": q["options"]} for q in d["questions"]]}]
    else:
        for x in d["passages"]:
            docs = x["docs"] if p == 7 else [{"head": x["head"], "body": x["body"]}]
            groups.append({"kind": x["kind"], "docs": [{k: y[k] for k in ("title", "head", "fields", "body") if y.get(k)} for y in docs],
                           "questions": [{"n": q["number"], "options": q["options"], **({"text": q["question"]} if p == 7 else {})} for q in d["questions"] if q["passage"] == x["id"]]})
    for q in d.get("questions") or [q for g in d["groups"] for q in g["questions"]]:
        why = q["why"] if p in (3, 4) else q["match"]["why"] if p < 3 else q["blank"]["why"] if p == 5 else q["clue"]["why"] if p == 6 else q["clue"]["vi"]
        answers.setdefault(q["number"], {}).update(
            answer=q["answer"], why=why, vi=q.get("translation") if p in (5, 6) else q.get("question_vi") if p != 2 else None,
            options_vi=q.get("options_vi") if p in (3, 4, 7) else None,
            wrong={e["option"]: e["reason"] for e in q.get("eliminate", []) if e.get("reason")})
    parts.append({"part": p, "groups": groups})

length = round(len(full) / SR, 2)
borders = [0] + [next_speech(max(e for q, e in ends if q == p)) for p in (1, 2, 3)] + [length]
for part, a, b in zip(parts, borders, borders[1:]): part["audio"] = [a, b]
numbers = [q["n"] for p in parts for g in p["groups"] for q in g["questions"]]
if numbers != list(range(1, 201)) or any(answers[n]["answer"] not in "ABCD" for n in numbers):
    raise SystemExit(f"Test {test}: questions are missing or out of order")

# Constant bitrate: browsers jump to the exact second
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", source, "-map", "0:a:0", "-map_metadata", "-1", "-ac", "1", "-b:a", "64k", "-write_xing", "0", os.path.join(out, "listening.mp3")], check=True)
json.dump(answers, open(os.path.join(out, "answers.json"), "w"), ensure_ascii=False)
json.dump({"test": test, "parts": parts}, open(os.path.join(out, "exam.json"), "w"), ensure_ascii=False)
print(f"Test {test}: 200 questions, listening {length / 60:.1f} min, parts start at {borders[:4]}", flush=True)
