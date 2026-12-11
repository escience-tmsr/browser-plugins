# Release 3.0 features missing from the current code

The pre-release [v3.0](https://github.com/escience-tmsr/browser-plugins/releases/tag/v3.0) of the default extension (2026-09-29, from the branch `progress_csv`) contained code that never reached `main`. The code was written just before a demo at the end of September and its pull requests were closed without merging on 2026-10-20.

The progress table of `visualize_progress_plan.md` (PRs #7–#11) is in the current code. Everything that v3.0 added on top of it is missing: 17 commits in seven features, with about 2,000 changed lines. The tag `v3.0` and the old branches are still on GitHub, but the code predates the Clean Code refactoring, so the features will be written anew rather than merged.

## Missing features

| # | Feature in v3.0 | Commits | Pull requests | Files in v3.0 |
|---|---|---|---|---|
| 1 | **robots.txt check** (RFC 9309): parse, fetch and cache robots.txt files, block disallowed page requests in the DOI's tab, and show blocks in the progress table and the log | b13d2b8, dd36deb, b3c9ba3, 726fefd, d6402a0, 562070d, d068828 | plan #13, code #15–#18 (closed) | new `src/robots.js` and `tests/robots.test.js`; background scripts, `progress.js` |
| 2 | **Blocks not overwritten** by a page that moves on by itself (seen on linkinghub, forwarding to ScienceDirect) | 8e95b33 | branch of #18 (closed) | background scripts, `progress.js` |
| 3 | **Clickable addresses** in the progress table, with long addresses shortened | 0035e36 | #18 (closed) | `progress.js`, `status-view.html`, `status-view.js` |
| 4 | **Downloading by hand** (steps 3 and 4 of the assisted download plan): tabs opened from the table are watched, and PDFs viewed or saved there are recorded in a row of their own, such as `1 (by hand)` | 5e4e411, 42bf589 | plan #19, code #20 and #21 (closed) | background scripts, `progress.js`, `status-view.js` |
| 5 | **Download CSV** button in the status tab, saving the DOIs with the full paths of their saved PDFs, including the ones saved by hand; it replaced the popup's **Save Log** button | cb2b0ab, d26f02c | #22 (merged into `assisted_download_record`, not into `main`) | popup, background scripts, `progress.js`, `status-view.html`, `status-view.js` |
| 6 | **Background script kept loaded** (`"persistent": true`), so the progress table survives a pause between DOIs | 8a951f3 | none | `manifest.json`, new `tests/manifest.test.js` |
| 7 | **Usability:** the status tab is named "DOI progress" and has the extension's icon; pressing Enter in the popup processes the DOI | ecbe8d3, d7bc824 | none | `status-view.html`, `popup.html`, `popup.js` |

## Missing outside the code

* The README evaluation of 2026-09-29: ten of the fourteen test DOIs (71%) instead of seven (50%). This result depended on features 1 and 4.
* Version `3.0` in `manifest.json`; the current version is `2.2`.
* The README and `aidecl.yaml` texts for these features.

## Plans

The plans for features 1 and 4 are on the old branches: `docs/robots_txt_plan.md` on `robots_txt_plan` and `docs/assisted_download_plan.md` on `assisted_download_plan`. They use the names of the code before the refactoring.
