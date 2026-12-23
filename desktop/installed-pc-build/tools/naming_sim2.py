"""Compare the old and new naming rules on the enrolled staff photos (leave-out simulation).

For every person with 3+ photos: take 4 of their photos as the "live faces" of a visit (removed from the gallery),
then apply the rule the engine uses. Counts: named right / named WRONG / left undecided ("Identifying..." forever).
Prints counts only.
"""
import itertools, json, random, sys
from pathlib import Path
import cv2, numpy as np

ENGINE = Path(r"C:\Users\Omfinitive\AppData\Local\Programs\NetraIQ Offline\resources\engine")
STAFF = Path(r"C:\Users\Omfinitive\AppData\Roaming\NetraIQ Offline\photos\staff")
sys.path.insert(0, str(ENGINE))
import faces as FC  # noqa: E402

m = FC.FaceModel(ENGINE, prefer="sface")
people = json.loads((STAFF / "index.json").read_text(encoding="utf-8"))
emb = []  # (person, photo, vec)
for s in people:
    for ph in s.get("photos", []):
        img = cv2.imread(str(STAFF / ph))
        f = m.best_in(img, 16) if img is not None else None
        if f is not None:
            v = m.embed(img, f)
            if v is not None:
                emb.append((s["name"], ph, v))


def rank(vec, gallery):
    per = {}
    for n, _, g in gallery:
        c = float(vec @ g)
        if c > per.get(n, -1):
            per[n] = c
    return sorted(((c, n) for n, c in per.items()), reverse=True)


def decide(vecs, gallery, rule):
    tpl = m.template(vecs)
    r = rank(tpl, gallery)
    best, who = r[0]
    second = r[1][0] if len(r) > 1 else -1
    if rule == "strict":
        return who if best >= 0.50 and best - second >= 0.12 else None
    if rule == "old":
        return who if best >= 0.40 and best - second >= 0.06 else None
    if best >= 0.363 and best - second >= 0.06:
        return who
    if len(vecs) >= 4 and best >= 0.33 and best - second >= 0.04:
        votes = [rank(v, gallery)[0][1] for v in vecs[-6:]]
        if votes.count(who) >= max(3, int(0.7 * len(votes) + 0.5)):
            return who
    return None


random.seed(1)
res = {"old": [0, 0, 0], "new": [0, 0, 0], "strict": [0, 0, 0]}
by_person = {}
for n, ph, v in emb:
    by_person.setdefault(n, []).append((n, ph, v))
trials = 0
for n, items in by_person.items():
    if len(items) < 3:
        continue
    combos = list(itertools.combinations(range(len(items)), min(4, len(items) - 1)))
    random.shuffle(combos)
    for c in combos[:25]:
        live = [items[i][2] for i in c]
        gallery = [e for e in emb if not (e[0] == n and e[1] in {items[i][1] for i in c})]
        trials += 1
        for rule in ("old", "new", "strict"):
            d = decide(live, gallery, rule)
            res[rule][0 if d == n else 1 if d else 2] += 1
print(f"{trials} simulated visits by {sum(1 for v in by_person.values() if len(v) >= 3)} people with 3+ photos")
for rule in ("old", "new", "strict"):
    ok, wrong, undecided = res[rule]
    print(f"{rule:>3} rules: named right {ok} ({ok * 100 // trials}%), named WRONG {wrong}, undecided {undecided} ({undecided * 100 // trials}%)")

# unknown visitors: a person NOT in the gallery must never get a name
fp = {"old": 0, "new": 0, "strict": 0}
outs = 0
for n, items in by_person.items():
    gallery = [e for e in emb if e[0] != n]
    vecs = [x[2] for x in items][:6]
    if len(vecs) < 1:
        continue
    vecs = (vecs * 4)[:4] if len(vecs) < 4 else vecs[:4]
    outs += 1
    for rule in ("old", "new", "strict"):
        if decide(vecs, gallery, rule):
            fp[rule] += 1
print(f"stranger test ({outs} people removed from the staff list): wrongly named old {fp['old']}, new {fp['new']}, strict {fp['strict']}")
