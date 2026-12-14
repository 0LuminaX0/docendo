"""Coding rounds: the files to code by hand, and the agreement between coders.

    python analysis/coding.py status     who has coded what, and the next step
    python analysis/coding.py kit 1      data/coding/kit/round1.html, one offline page to open in a browser and code
    python analysis/coding.py check 1    who agrees with whom on round 1, and data/coding/round1-differences.html

A round is half of the calibration set (lib/coding.ts): round 1 is for agreeing on the rules, round 2 is answers nobody
has discussed, and its kappa is the one to report. Each coder saves their codes from the page into data/coding/codes/.
The AI's codes (data/coding/blind/) were made before anyone coded and are never in the page.
data/ is gitignored: these files hold what learners wrote.
"""
from __future__ import annotations

import html
import json
import sys
from collections import Counter
from itertools import combinations
from pathlib import Path

import numpy as np
import pandas as pd
from statsmodels.stats.inter_rater import cohens_kappa

ROOT = Path(__file__).resolve().parent.parent
DIR = ROOT / "data" / "coding"
HALF = {1: "tune", 2: "check"}
KAPPA_MIN = 0.61  # Landis and Koch's "substantial", the threshold of lib/coding.ts


def load() -> list[dict]:
    return json.loads((DIR / "units.json").read_text(encoding="utf-8"))["tasks"]


def ai_codes() -> dict[str, dict]:
    """The AI raters' codes by rater name (two separate runs that saw only the codebook and the answers)."""
    out = {}
    for k in (1, 2):
        f = DIR / "blind" / f"rater{k}.json"
        if f.exists():
            out[f"AI {k}"] = json.loads(f.read_text(encoding="utf-8"))
    return out


def human_codes() -> dict[str, dict]:
    """Every colleague's codes, all rounds together, by name."""
    out: dict[str, dict] = {}
    for f in sorted((DIR / "codes").glob("*.json")):
        d = json.loads(f.read_text(encoding="utf-8"))
        out.setdefault(d["coder"].strip().lower(), {}).update(d["codes"])
    for r in panel_rows():
        if r["rater"] == "human" and r["kind"] == "code":
            out.setdefault(r["coder"], {}).setdefault(r["unit"], {"codes": {}})["codes"][r["field"]] = r["value"]
    return out


def panel_rows() -> list[dict]:
    """Codes made on the admin panel's Coding page, if its coding.csv was downloaded into data/coding/."""
    fs = sorted(DIR.glob("docendo-coding-*.csv"))
    return pd.read_csv(fs[-1], dtype=str, keep_default_na=False).to_dict("records") if fs else []


def panel_ai() -> dict[str, dict]:
    """The AI's codes from the admin panel, with the current guidance only: the ones its final codes use."""
    out: dict[str, dict] = {}
    for r in panel_rows():
        if r["rater"] == "ai" and r["kind"] == "code" and r["current"].lower() == "true":
            out.setdefault(r["unit"], {"codes": {}})["codes"][r["field"]] = r["value"]
    return out


def settled() -> dict[str, dict]:
    """{unit: {field: code}}: what the team decided where two colleagues differed."""
    f = DIR / "settled.json"
    out = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
    for r in panel_rows():
        if r["kind"] == "settled":
            out.setdefault(r["unit"], {})[r["field"]] = r["value"]
    return out


def kappa(pairs: list[tuple[str, str]], cats: list[str], ordinal: bool) -> float:
    """Cohen's kappa, quadratic weights for an ordered scale; nan where it is undefined (one code throughout)."""
    if not pairs or len({x for p in pairs for x in p}) < 2:
        return float("nan")
    a, b = zip(*pairs)
    tab = pd.crosstab(pd.Series(a), pd.Series(b)).reindex(index=cats, columns=cats, fill_value=0).to_numpy(float)
    return float(cohens_kappa(tab, wt="quadratic" if ordinal else None).kappa)


def agreement(raters: dict[str, dict], units: set[str] | None = None) -> pd.DataFrame:
    """Every pair of raters on every field: units both coded, share with the same code, Cohen's kappa."""
    rows = []
    for t in load():
        for f in t["fields"]:
            cats = [c["value"] for c in f["codes"]]
            for x, y in combinations(raters, 2):
                pairs = []
                for u in t["units"]:
                    if f["id"] not in u["fields"] or (units is not None and u["id"] not in units):
                        continue
                    p = [raters[r].get(u["id"], {}).get("codes", {}).get(f["id"]) for r in (x, y)]
                    if all(p):
                        pairs.append(tuple(p))
                if pairs:
                    rows.append({"task": t["id"], "field": f["id"], "raters": f"{x} / {y}", "answers": len(pairs),
                                 "same code": float(np.mean([a == b for a, b in pairs])), "kappa": kappa(pairs, cats, bool(f.get("ordinal")))})
    return pd.DataFrame(rows)


def panel_agreement() -> pd.DataFrame:
    """The admin panel's agreement, from the codes given before anyone saw another's: colleague and colleague, then the AI
    against the colleagues on each half of the calibration set. An answer two colleagues coded differently is left out
    against the AI, also once it is settled, because the team saw the AI's code while settling. The practice writing gets
    an extra row for what declared test 3 counts: an explanation (Constructive or Interactive) or not."""
    got: dict[tuple, dict] = {}
    for r in panel_rows():
        if r["kind"] == "code" and r["cal"].lower() == "true" and (r["rater"] == "human" or r["current"].lower() == "true"):
            got.setdefault((r["task"], r["field"], r["unit"], r["half"]), {})[r["coder"]] = r["value"]
    rows = []
    def add(task, name, who, pairs, cats, ordinal):
        if pairs:
            rows.append({"task": task, "field": name, "raters": who, "answers": len(pairs), "same code": float(np.mean([a == b for a, b in pairs])), "kappa": kappa(pairs, cats, ordinal)})
    for t in load():
        for f in t["fields"]:
            cats, o = [c["value"] for c in f["codes"]], bool(f.get("ordinal"))
            here = {k: v for k, v in got.items() if k[:2] == (t["id"], f["id"])}
            people = lambda v: [x for c, x in sorted(v.items()) if c != "ai"]
            add(t["id"], f["id"], "person and person", [tuple(people(v)[:2]) for v in here.values() if len(people(v)) > 1], cats, o)
            for half, name in (("check", "AI and people, held-out half"), ("tune", "AI and people, tuning half")):
                p = [(people(v)[0], v["ai"]) for k, v in here.items() if k[3] == half and "ai" in v and len(set(people(v))) == 1]
                add(t["id"], f["id"], name, p, cats, o)
                if f["id"] == "mode":
                    g = lambda x: "explains" if x in "CI" else "not"
                    add(t["id"], "mode: explains or not", name, [(g(a), g(b)) for a, b in p], ["explains", "not"], False)
    return pd.DataFrame(rows)


def final_codes() -> pd.DataFrame:
    """One code per answer and field, and where it comes from: settled by the team, else the colleagues' shared code, else
    the AI's (provisional until the colleagues' kappa with it is at least .61): the admin panel's if its coding.csv is
    here, else the two offline runs. Two runs that differ: run 1 stands, marked, unless a third look settled it
    (data/coding/blind/tiebreak.json)."""
    hum, ai, panel, done = human_codes(), ai_codes(), panel_ai(), settled()
    tie = DIR / "blind" / "tiebreak.json"
    tb = json.loads(tie.read_text(encoding="utf-8")) if tie.exists() else {}
    rows = []
    for t in load():
        for u in t["units"]:
            for f in u["fields"]:
                h = [c[u["id"]]["codes"][f] for c in hum.values() if f in c.get(u["id"], {}).get("codes", {})]
                a = [c[u["id"]]["codes"][f] for c in ai.values() if f in c.get(u["id"], {}).get("codes", {})]
                if done.get(u["id"], {}).get(f):
                    v, src = done[u["id"]][f], "settled"
                elif h and len(set(h)) == 1:
                    v, src = h[0], "human"
                elif h:
                    v, src = Counter(h).most_common(1)[0][0] if len(h) > 2 else None, "open"
                elif f in panel.get(u["id"], {}).get("codes", {}):
                    v, src = panel[u["id"]]["codes"][f], "AI, checked"
                elif a and len(set(a)) == 1:
                    v, src = a[0], "AI, both runs"
                elif a:
                    v, src = tb.get(u["id"], {}).get("codes", {}).get(f, a[0]), "AI, third look" if u["id"] in tb else "AI, run 1"
                else:
                    v, src = None, "none"
                rows.append({"task": t["id"], "unit": u["id"], "sid": u["sid"], "item": u["item"], "hidden": u["hidden"], "field": f, "final": v, "source": src})
    return pd.DataFrame(rows)


# ---------- the page a colleague codes on ----------

PAGE = r"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Docendo coding, round __ROUND__</title><style>
:root{--ink:#22262e;--muted:#626873;--line:#dfe2e7;--blue:#1f63c4;--soft:#eef4fd}
*{box-sizing:border-box}body{margin:0;font:16px/1.5 "Segoe UI",system-ui,sans-serif;color:var(--ink);background:#f6f7f9}
header{position:sticky;top:0;z-index:2;display:flex;gap:16px;align-items:center;padding:10px 24px;background:#fff;border-bottom:1px solid var(--line)}
header b{font-size:17px}header .bar{flex:1;height:8px;background:var(--line);border-radius:4px;overflow:hidden}header .bar i{display:block;height:100%;background:var(--blue);transition:width .2s}
main{display:grid;grid-template-columns:minmax(0,1fr) minmax(360px,46%);gap:32px;max-width:1400px;margin:0 auto;padding:24px}
@media(max-width:900px){main{grid-template-columns:minmax(0,1fr)}}
h1{font-size:24px;margin:0 0 8px}h2{font-size:19px;margin:0 0 6px}.muted{color:var(--muted)}ol{padding-left:0;list-style:none;margin:10px 0}ol li{padding:3px 0}
.key{font-size:12.5px;padding:1px 7px;border-radius:9px;background:#dff3e4;color:#165c2d;margin-left:6px}.cho{background:#e4e7ec;color:#333a45}
blockquote{margin:14px 0;padding:14px 18px;background:#fff;border-left:4px solid var(--blue);border-radius:4px;font-size:17.5px;white-space:pre-wrap;overflow-wrap:anywhere}
.lab{font-weight:600;margin:16px 0 0}table{border-collapse:collapse;margin:10px 0}td,th{border:1px solid var(--line);padding:4px 10px;text-align:right}td:first-child,th:first-child{text-align:left}
.rub{background:#fff8e2;padding:10px 14px;border-radius:6px;margin:12px 0}
button{font:inherit;cursor:pointer}.code{display:block;width:100%;text-align:left;background:#fff;border:1.5px solid var(--line);border-radius:8px;padding:9px 13px;margin:7px 0}
.code:hover{border-color:var(--blue)}.code.on{border-color:var(--blue);background:var(--soft)}.code b{display:block}.code span{color:var(--muted);font-size:14.5px}
button:focus-visible,textarea:focus-visible,input:focus-visible{outline:3px solid #8fb7ef;outline-offset:1px}
textarea,input{font:inherit;width:100%;border:1.5px solid var(--line);border-radius:8px;padding:9px 12px;background:#fff}
.nav{display:flex;gap:10px;margin-top:16px}.main{background:var(--blue);color:#fff;border:0;border-radius:8px;padding:10px 20px}.main:disabled{background:#a9b4c4;cursor:default}.sec{background:#fff;border:1.5px solid var(--line);border-radius:8px;padding:10px 16px}
.start{max-width:680px;margin:40px auto;padding:0 24px}
</style></head><body><div id="app"></div><script id="data" type="application/json">__DATA__</script><script>
const D=JSON.parse(document.getElementById("data").textContent),K="docendo-coding-round-"+D.round;
let S={coder:"",i:-1,codes:{}};try{S=Object.assign(S,JSON.parse(localStorage.getItem(K)||"{}"))}catch(e){}
const U=D.units,A=document.getElementById("app"),save=()=>{try{localStorage.setItem(K,JSON.stringify(S))}catch(e){}};
const e=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const done=u=>u.fields.every(f=>S.codes[u.id]?.codes?.[f]);
const task=u=>D.tasks[u.task];
function q(v,ch){let h=`<p>${e(v.prompt)}</p>`;if(v.table)h+=`<table><tr>${v.table.head.map(x=>`<th>${e(x)}</th>`).join("")}</tr>${v.table.rows.map(r=>`<tr>${r.map(x=>`<td>${e(x)}</td>`).join("")}</tr>`).join("")}</table>`;
 if(v.question)h+=`<p>${e(v.question)}</p>`;return h+`<ol>${v.options.map((o,i)=>{const l="ABCDEF"[i];return`<li><b>${l}</b> ${e(o)}${l===v.key?'<span class="key">right answer</span>':""}${l===ch?'<span class="key cho">chosen</span>':""}</li>`}).join("")}</ol>`}
function view(u){const v=u.view;if(u.task==="reasons")return`<h2>${e(v.title)}</h2>${q(v,v.chosen)}<div class="rub"><b>Rubric.</b> ${e(v.rubric)}</div><p class="lab">The learner's reason</p><blockquote>${e(v.reason)}</blockquote>`;
 if(u.task==="survey")return(v.beforeCall?`<p class="lab">What did you do before you called Kai's answer right or wrong?</p><blockquote>${e(v.beforeCall)}</blockquote>`:"")+`<p class="lab">How did you decide what to do after an answer was marked wrong?</p><blockquote>${e(v.decided||"(not answered)")}</blockquote>`;
 let h=`<h2>${e(v.title)}</h2>${q(v)}`;if(v.whose==="own")return h+`<p>The learner solved it themselves. Tries: <b>${e(v.tries.join(", ")||"none")}</b></p>`+(v.work?`<p class="lab">Their working</p><blockquote>${e(v.work)}</blockquote>`:"")+(v.text?`<p class="lab">After a wrong first try: what they thought went wrong</p><blockquote>${e(v.text)}</blockquote>`:"");
 return h+`<p class="lab">Kai solved it and answered ${e(v.tries[0])}, which is wrong</p><ol>${v.kaiSteps.map((s,i)=>`<li>${i+1}. ${e(s)}</li>`).join("")}</ol><p class="lab">The learner's correction to Kai</p><blockquote>${e(v.text)}</blockquote>`}
function draw(){const n=U.filter(done).length;if(S.i<0||!S.coder){A.innerHTML=`<div class="start"><h1>Coding, round ${D.round}</h1><p>You will read ${U.length} short answers and give each one a code. It takes about 25 minutes, and your progress is kept in this browser.</p><p><b>Work alone.</b> Please don't discuss the answers or ask anyone, people or AI, until you have saved your codes: the point is to find out whether we read the codebook the same way.</p><p>Code what is written, not what you think the person meant. If you hesitate between two codes, pick one and say why in the note.</p><p class="lab">Your first name</p><input id="nm" value="${e(S.coder)}" maxlength="30"><div class="nav"><button class="main" id="go">${n?"Continue":"Start"}</button></div></div>`;
 document.getElementById("go").onclick=()=>{const v=document.getElementById("nm").value.trim();if(!v){document.getElementById("nm").focus();return}S.coder=v;const k=U.findIndex(u=>!done(u));S.i=k<0?U.length:k;save();draw()};return}
 const head=`<header><b>Round ${D.round}</b><div class="bar"><i style="width:${100*n/U.length}%"></i></div><span>${n} of ${U.length} coded</span><button class="sec" id="dl">Save my codes</button></header>`;
 if(S.i>=U.length){const left=U.length-n;A.innerHTML=head+`<div class="start"><h1>${left?left+" still open":"All coded, thank you"}</h1><p>${left?"Go back to the ones you skipped, or save what you have.":"Press “Save my codes” at the top right and put the file into <b>data/coding/codes/</b>, or send it to Andrii."}</p><div class="nav"><button class="sec" id="bk">${left?"Go to the first open one":"Look through them again"}</button></div></div>`;document.getElementById("bk").onclick=()=>{S.i=left?U.findIndex(u=>!done(u)):0;save();draw()};document.getElementById("dl").onclick=dl;return}
 const u=U[S.i],t=task(u),c=S.codes[u.id]||{codes:{},note:""};
 A.innerHTML=head+`<main><section><p class="muted">${e(t.label)}, answer ${S.i+1} of ${U.length}</p><details ${S.i===0||U[S.i-1].task!==u.task?"open":""}><summary>What to code here</summary><p>${e(t.about)}</p></details>${view(u)}</section><section>${t.fields.filter(f=>u.fields.includes(f.id)).map(f=>`<p class="lab">${e(f.label)}</p>${f.codes.map(o=>`<button class="code ${c.codes[f.id]===o.value?"on":""}" aria-pressed="${c.codes[f.id]===o.value}" data-f="${f.id}" data-v="${e(o.value)}"><b>${e(o.label)}</b><span>${e(o.desc)}</span></button>`).join("")}`).join("")}<p class="lab">Note, if you hesitated (optional)</p><textarea id="nt" rows="2">${e(c.note)}</textarea><div class="nav"><button class="sec" id="pv" ${S.i?"":"disabled"}>Back</button><button class="main" id="nx">${done(u)?"Next":"Skip for now"}</button></div></section></main>`;
 A.querySelectorAll(".code").forEach(b=>b.onclick=()=>{const r=S.codes[u.id]||{codes:{},note:""};r.codes[b.dataset.f]=b.dataset.v;r.note=document.getElementById("nt").value;S.codes[u.id]=r;save();const y=scrollY;draw();scrollTo(0,y)});
 document.getElementById("nt").oninput=x=>{const r=S.codes[u.id]||{codes:{},note:""};r.note=x.target.value;S.codes[u.id]=r;save()};
 const mv=k=>{S.i=k;save();draw();scrollTo(0,0)};document.getElementById("pv").onclick=()=>mv(S.i-1);document.getElementById("nx").onclick=()=>mv(S.i+1);document.getElementById("dl").onclick=dl}
function dl(){const b=new Blob([JSON.stringify({round:D.round,coder:S.coder,saved:new Date().toISOString(),codes:S.codes},null,1)],{type:"application/json"}),a=document.createElement("a");a.href=URL.createObjectURL(b);a.download=S.coder.toLowerCase().replace(/[^a-z0-9]+/g,"-")+"-round"+D.round+".json";a.click()}
draw();</script></body></html>"""


def kit(n: int) -> Path:
    tasks = load()
    units = [{"id": u["id"], "task": t["id"], "fields": u["fields"], "view": u["view"]} for t in tasks for u in t["units"] if u["half"] == HALF[n]]
    # never in the page: whose answer it is, whether the session is hidden, and the AI's codes
    data = {"round": n, "tasks": {t["id"]: {k: t[k] for k in ("label", "about", "fields")} for t in tasks}, "units": units}
    out = DIR / "kit" / f"round{n}.html"
    out.parent.mkdir(parents=True, exist_ok=True)
    (DIR / "codes").mkdir(exist_ok=True)
    out.write_text(PAGE.replace("__ROUND__", str(n)).replace("__DATA__", json.dumps(data, ensure_ascii=False).replace("</", "<\\/")), encoding="utf-8")
    print(f"{out.relative_to(ROOT)}: {len(units)} answers")
    return out


def check(n: int) -> None:
    """Agreement on a round, and a page with every answer the raters read differently, to settle together."""
    tasks, hum, ai = load(), human_codes(), ai_codes()
    ids = {u["id"] for t in tasks for u in t["units"] if u["half"] == HALF[n]}
    hum = {k: {i: c for i, c in v.items() if i in ids} for k, v in hum.items()}
    hum = {k: v for k, v in hum.items() if v}
    if not hum:
        print(f"Nobody has coded round {n} yet: put the saved files into data/coding/codes/.")
        return
    raters = {**hum, "Claude": panel_ai() or ai["AI 1"]}
    a = agreement(raters, ids)
    a["enough (.61)"] = np.where(a.kappa.isna(), a["same code"].eq(1), a.kappa >= KAPPA_MIN)
    print(a.round(2).to_string(index=False))
    esc = html.escape
    rows = []
    for t in tasks:
        for u in t["units"]:
            if u["id"] not in ids:
                continue
            for f in t["fields"]:
                got = {r: c[u["id"]] for r, c in raters.items() if f["id"] in c.get(u["id"], {}).get("codes", {})}
                if len({c["codes"][f["id"]] for c in got.values()}) < 2:
                    continue
                label = {c["value"]: c["label"] for c in f["codes"]}
                v = u["view"]
                said = v.get("reason") or v.get("text") or v.get("work") or " / ".join(x for x in (v.get("beforeCall"), v.get("decided")) if x)
                rows.append(f"<section><p><b>{esc(t['label'])}</b> {esc(v.get('title', ''))}, {esc(f['label'])} <code>{u['id']}</code></p><blockquote>{esc(said)}</blockquote><ul>"
                            + "".join(f"<li><b>{esc(r)}</b>: {esc(label[c['codes'][f['id']]])}. {esc(c.get('why') or c.get('note') or '')}</li>" for r, c in got.items()) + "</ul></section>")
    out = DIR / f"round{n}-differences.html"
    out.write_text("<!doctype html><meta charset=utf-8><title>Round " + str(n) + " differences</title><style>body{font:16px/1.5 system-ui;max-width:820px;margin:32px auto;padding:0 20px}section{border-top:1px solid #ddd;padding:12px 0}blockquote{margin:8px 0;padding:10px 16px;background:#f3f5f8;white-space:pre-wrap}</style>"
                   + f"<h1>Round {n}: {len(rows)} codes we read differently</h1><p>For each: which words decided your code, and what should the codebook say so that everyone picks the same one next time?</p>" + "".join(rows), encoding="utf-8")
    print(f"\n{len(rows)} differences to discuss: {out.relative_to(ROOT)}")


def status() -> None:
    """The next step of the coding."""
    if not (DIR / "units.json").exists():
        print("NEXT: data/coding/ isn't on this computer. It is not in the repository, because it holds learners' words.")
        return
    tasks, hum = load(), human_codes()
    size = {n: {(u["id"], f) for t in tasks for u in t["units"] if u["half"] == HALF[n] for f in u["fields"]} for n in HALF}
    full = {1: [], 2: []}
    for who, codes in hum.items():
        have = {(i, f) for i, c in codes.items() for f in c.get("codes", {})}
        for n in HALF:
            k = len(have & size[n])
            if k:
                print(f"{who}: round {n}, {k} of {len(size[n])} codes")
            if k == len(size[n]):
                full[n].append(who)
    if not hum:
        print("No person has coded anything yet. H2, H3 and the themes rest on the AI's codes and are provisional.")
    if not full[1]:
        print("NEXT: round 1, alone, about 25 minutes. Open data/coding/kit/round1.html in a browser, code the answers, save the file into data/coding/codes/.")
    elif not full[2]:
        print("NEXT: coding.py check 1, go through the differences, reword the codebook (lib/coding.ts) where it let two readings through, build round 2 (coding.py kit 2), then code it alone.")
    else:
        print("NEXT: coding.py check 2. Its kappa is the one to report. Settle what still differs (data/coding/settled.json), run the notebook again, review the themes.")


if __name__ == "__main__":
    if sys.argv[1:2] == ["status"]:
        sys.exit(status())
    cmd, n = (sys.argv + ["", ""])[1], int((sys.argv + ["", "1"])[2] or 1)
    {"kit": kit, "check": check}.get(cmd, lambda _: print(__doc__))(n)
