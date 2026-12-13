"""The study's data and the statistics both notebooks use: one row per learner, no words, no printing of session ids.

    import study as st
    st.full   the 17 learners who finished the main study      st.a   the 16 the team analyses (one low scorer left out)
"""
from __future__ import annotations

import json
import os
from pathlib import Path

import numpy as np
import pandas as pd
import statsmodels.formula.api as smf
from scipy import optimize, stats

ROOT = Path(__file__).resolve().parent.parent
# the newest export: `pnpm events export` (sessions.csv, events.jsonl) or the admin panel's downloads (docendo-sessions-*.csv, ...)
EXPORT = Path(os.environ["DOCENDO_EXPORT"]) if os.environ.get("DOCENDO_EXPORT") else sorted((ROOT / "data").glob("export-20*"))[-1]
newest = lambda *patterns: next(f for p in patterns for f in sorted(EXPORT.glob(p), reverse=True))
CONDS = ["direct", "recursive"]                                # the reference first
COLORS = {"direct": "#257de0", "recursive": "#f47230"}         # apart for red-green colour blindness; markers say it again
MARKERS = {"direct": "o", "recursive": "^"}
INK, MUTED, GRID = "#2b2f36", "#6b717b", "#e6e8eb"
ITEMS = {"t01": "greedy drops a lucky leader", "t12": "greedy locks in after a small dip", "v14": "which options UCB could pick", "v07": "close options cost UCB more",
         "t06": "a bonus that stops growing", "v21": "read greedy and UCB from logs", "v19": "when exploring costs"}
PROBLEMS = {"p7": "P7", "p3": "P3", "p2": "P2", "p8": "P8"}

yes = lambda s: s.astype(str).str.strip().str.lower().eq("true")


def load() -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """One row per learner who finished the main study, every event, and the practice table."""
    raw = pd.read_csv(newest("sessions.csv", "docendo-sessions-*.csv"), low_memory=False)
    with newest("events.jsonl", "docendo-events-*.jsonl").open(encoding="utf-8") as f:
        ev = pd.DataFrame([{k: v for k, v in json.loads(line).items() if k != "accessCode"} for line in f])
    p = raw[raw.entry.eq("participant")].assign(hidden=lambda d: yes(d.hidden), excluded=lambda d: yes(d.excluded))
    main = p.settingsVersion.mode()[0]                          # the main study's setup; the pilots ran under others
    d = p[p.settingsVersion.eq(main) & p.testScore.notna()].copy()
    d["cond"] = pd.Categorical(d.condition, categories=CONDS)
    d = d.assign(post=d.testScore.astype(float), pre=d.pretestScore.astype(float), teach=d.factsCorrect.astype(float), outlier=d.hidden,
                 rec=(d.condition == "recursive").astype(float), timedOut=yes(d.testTimedOut), spoke=d.dictatedChars > 0).sort_values(["cond", "startedAt"]).reset_index(drop=True)
    grade = ev[ev.t.eq("grade") & ev.sid.isin(d.sid)].sort_values("at").groupby("sid").head(1).set_index("sid")
    for s, its in grade["items"].items():
        for it in its:
            d.loc[d.sid == s, it["id"]] = float(bool(it["correct"]))
            d.loc[d.sid == s, it["id"] + "_open"] = float(it["chosen"] in (None, "idk") or it["chosen"] != it["chosen"])
            d.loc[d.sid == s, it["id"] + "_blank"] = float(it["chosen"] is None or it["chosen"] != it["chosen"])
    d["openItems"] = d[[i + "_open" for i in ITEMS]].sum(axis=1)
    pr = pd.read_csv(newest("practice.csv", "docendo-practice-*.csv"))
    pr = pr[pr.sid.isin(d.sid)].merge(d[["sid", "cond", "outlier"]], on="sid")
    return d, ev[ev.sid.isin(d.sid)], pr


full, events, practice = load()
a = full[~full.outlier].reset_index(drop=True)
assert len(a) == 16 and (a.cond.value_counts() == 8).all(), "the sample changed: check which sessions are hidden"

split = lambda d, y: (d.loc[d.cond == "recursive", y].dropna(), d.loc[d.cond == "direct", y].dropna())


def cohen_d(r, q) -> float:
    return float((np.mean(r) - np.mean(q)) / np.sqrt(((len(r) - 1) * np.var(r, ddof=1) + (len(q) - 1) * np.var(q, ddof=1)) / (len(r) + len(q) - 2)))


def d_ci(d: float, n1: int, n2: int, level=.95) -> tuple[float, float]:
    """Interval of Cohen's d from the noncentral t distribution."""
    k, df, t = np.sqrt(n1 * n2 / (n1 + n2)), n1 + n2 - 2, (1 - level) / 2
    f = lambda target: optimize.brentq(lambda nc: stats.nct.cdf(d * k, df, nc) - target, -14, 14) / k
    return f(1 - t), f(t)


def perm_p(d: pd.DataFrame, stat, n=20000, seed=411) -> float:
    """Two-sided permutation p: how often shuffled condition labels give a statistic at least as far from 0."""
    g = np.random.default_rng(seed); c = d.rec.to_numpy(); obs = abs(stat(c))
    return (1 + sum(abs(stat(g.permutation(c))) >= obs - 1e-12 for _ in range(n))) / (n + 1)
