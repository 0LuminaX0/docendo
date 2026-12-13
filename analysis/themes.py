"""Themes in the learners' open answers (reflexive thematic analysis, Braun and Clarke 2006, 2019).

The themes and what each means are here; who said it, with the words, is in data/coding/themes.json (gitignored).

A first pass by the AI, not reviewed by a person yet.

    python analysis/themes.py      data/coding/themes.md: every theme with its quotes, to review together
"""
import json
from pathlib import Path

DIR = Path(__file__).resolve().parent.parent / "data" / "coding"

THEMES = {
    "mirror": ("Explaining shows me what I know", "Teaching or correcting Kai named as what helped, or as what showed the learner a gap, in the explanation or in their own understanding."),
    "solve-first": ("I solve it first, then I check Kai", "Before judging Kai's answer, the learner worked out or chose their own (recursive condition only)."),
    "pupil-stuck": ("A pupil that doesn't take the correction", "Kai is said to ignore, misread or not use what it was told."),
    "clock": ("The clock got in the way", "Time, in teaching or the final test, named as the difficulty."),
    "examples": ("The worked text did the groundwork", "The lesson's text, figures or examples named as what helped."),
    "wording": ("Reading the problem was the problem", "The problem's wording or numbers named as the difficulty, not the idea."),
    "never-wrong": ("Nothing went wrong, nothing to repair", "Says no answer of their own was marked wrong in practice."),
    "light-only": ("Right or wrong isn't enough", "Asks for the reason behind a wrong mark, or says a retry can be guessed."),
}


def load() -> list[dict]:
    """One entry per coded extract: sid (first eight characters), theme, question, quote."""
    f = DIR / "themes.json"
    return json.loads(f.read_text(encoding="utf-8")) if f.exists() else []


if __name__ == "__main__":
    rows = load()
    out = ["# Themes with quotes\n\nFirst pass by Claude, to be reviewed by the team. Not for git: these are the participants' words.\n"]
    for k, (name, what) in THEMES.items():
        mine = [r for r in rows if r["theme"] == k]
        out.append(f"\n## {name}\n\n{what} {len({r['sid'] for r in mine})} learners.\n")
        out += [f"- {r['condition']}, {r['question']}: “{r['quote']}”" + (" (hidden session, not counted)" if r["hidden"] else "") for r in mine]
    (DIR / "themes.md").write_text("\n".join(out) + "\n", encoding="utf-8")
    print("wrote data/coding/themes.md")
