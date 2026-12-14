# The study's analysis

- [analysis.ipynb](analysis.ipynb): the whole analysis with its results: the sample, the three declared tests, the process, the ratings, the comparison with Okita and Schwartz (2013) and the themes.
- [quantitative.ipynb](quantitative.ipynb): the quantitative questions in depth: distributions, alternative tests and models, the test's items, 42 combinations of analysis choices, mediation, and the sample a next study needs. It writes [results.json](results.json) and the report's figures.
- [The PDF report](../report/Group_G_Team_Docendo_analysis-report.pdf) (source: [report/analysis/](../report/analysis/)) explains every step: why it was run, how the method works and what it showed. Start here.

The results are for 16 learners, 8 per condition. One further learner, whose score was an outlier, is left out; the report (section 2.1) and both notebooks give the reason and the results with this learner included. The written answers were coded on the website: people coded a calibration set of each task, and an AI coded the remaining reasons and practice writing after it agreed with them (report, section 10). The themes in the open answers are an AI's first pass and have not been reviewed.

The repository is public and holds no participant data: no learners' words and no session ids. The exports stay in `data/`, which git ignores.

## Run it again

```
py -3.11 -m venv analysis/.venv                                  # python3.11 -m venv on a Mac
analysis/.venv/Scripts/python -m pip install -r analysis/requirements.txt     # .venv/bin/python on a Mac
pnpm events export                                               # needs the Upstash keys in .env, Node 22 or newer
pnpm events audit                                                # checks that Kai showed nothing it wasn't taught
pnpm exec tsx scripts/coding-units.ts data/export-<time>         # the written answers to code
analysis/.venv/Scripts/python -m jupyter nbconvert --to notebook --execute --inplace analysis/analysis.ipynb analysis/quantitative.ipynb
cd report/analysis && latexmk -xelatex analysis-report.tex       # the PDF
```

The notebooks take the newest `data/export-*`. The codes come from `coding.csv`, downloaded from the admin panel's Coding page into `data/coding/` (as `docendo-coding-<date>.csv`). [coding.py](coding.py) reads it, computes the agreement between raters and the final codes, and can also prepare the answers for coding offline.
