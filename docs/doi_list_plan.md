# Process a list of DOIs: A Plan

Users have asked for the extension to accept a list of DOIs: a text file with one DOI per
line, processed one DOI after the other, with all results in the progress table. Today
the extension processes one DOI at a time, entered in the popup, and starting a new DOI
while another is still being processed stops the first one.

This document is step 1: a plan only, without any code. It builds on the session folder
(PR #63).

## 1. Decisions

Taken by the maintainer on 2026-12-11:

1. **The file format.** A plain text file with one DOI per line. Leading and trailing
   white space is ignored, and so are empty lines and lines starting with `#`, so a list
   can carry comments. Every other line is a DOI, cleaned up as a DOI from the popup is
   (`sanitizeDoi`).
2. **Duplicates are skipped.** A DOI that appears twice in the list is processed once:
   a second run would write into the rows of the first (a known limitation of the table).
3. **The file is chosen in the status tab.** In Firefox, a file dialog opened from an
   extension's popup closes the popup, and the chosen file is lost. The status tab is a
   normal tab, where a file input works.
4. **One DOI at a time.** The next DOI starts when the previous one has finished
   (section 3), as the extension can follow only one job tab and one capture at a time.
5. **A time limit of 2 minutes per DOI, not counting the download.** A DOI that has not
   finished within 2 minutes is finished anyway, so a list can never get stuck. The time
   while a PDF is being transferred and saved does not count, so a large PDF on a slow
   connection is not cut off.
6. **A pause between DOIs.** The next DOI starts a few seconds (5) after the previous one
   has finished, which is gentler on publishers when several DOIs of a list come from the
   same website.
7. **A "Stop" button.** The status tab can stop a running list, and also a single DOI
   from the popup, which is processed as a list of one DOI (decided during step 4).
8. **The tabs of finished DOIs are closed.** Each DOI opens a tab of its own, so a list
   of 100 DOIs would leave 100 tabs. The tab of a DOI is closed when the DOI has
   finished, for a single DOI too; the table keeps its links, which open the pages
   again when needed.

## 2. What the user sees

1. The status tab gets a "Process DOI list" button next to "Download CSV". It opens a
   file dialog; after a file has been chosen, the extension reads it and starts. While a
   list or a single DOI is running, a "Stop" button stops it: the current DOI is finished
   and no next DOI starts. The log shows `Stopped after 5 of 12 DOIs`.
2. The log shows the start, such as `Processing 12 DOIs (skipped: 1 invalid, 2 duplicates)`,
   and for every DOI `DOI 3 of 12: 10.1613/jair.49`.
3. The table fills up DOI by DOI, as it does for single DOIs. Two DOIs never share a row,
   since the table keys its rows by DOI and page number, so the blocks, links and PDFs
   found by hand of each DOI stay in that DOI's rows.
4. The status tab comes to the front when the list starts, but not for every next DOI,
   so a user who is downloading a PDF by hand in another tab is not pulled away.
5. When the last DOI has finished, the log shows `Finished the list of 12 DOIs`, and the
   CSV can be saved as usual.

Clicking links in the table while the list is processed works as it does now: the
clicked page opens in a watched tab of its own, and everything that steers the job (the
robots.txt guard, the PDF capture and the content script) is tied to the job's tab.
Downloads by hand are matched before the extension's own capture (PR #59), so the two
cannot be mixed up.

## 3. When a DOI is finished

The extension has no "job finished" moment yet; it was an open question of the robots.txt
plan. A DOI ends in one of these ways, all of which the background already sees:

| Outcome | Where the background sees it |
|---|---|
| PDF saved | `recordDownloadOutcome`, for a completed download |
| PDF download failed | `recordDownloadOutcome` (interrupted), `failPdfDownload`, `failBrokenTransfer` |
| no PDF after a link or button | `handleCaptureTimeout` |
| no link or button found | `recordContentProgress`, for a `pdf-link` report with `found: false` |
| link already visited | `reportRejectedCaptureLink` |
| page did not load | `markPageLoadFailed` |
| blocked by robots.txt | `recordPageRequestBlock`, for a block of the extension's own request |

Each of these calls a new function, `finishJob(doi, outcome)`. It ignores an end signal
for a DOI that is not the current job's, as one DOI can give two signals (for example "no
link found" on a page reached by a link, followed later by that link's capture timeout).
It marks the stored job as finished, logs `DOI finished: <outcome>`, and starts the next
DOI of a running list.

A block that a page caused by itself does not end the DOI: the page stays in the tab and
its content script goes on (robots.txt plan, section 5).

As a safety net, a DOI that has not finished within 2 minutes is finished with the
outcome `time limit reached`, so a list can never get stuck (decision 5). The timer is
paused when a PDF is detected (`markPdfDetected`) and is not restarted for that PDF: its
transfer and save end with signals of their own (saved, interrupted, failed or broken
off), each of which finishes the DOI. When the time limit is reached, the DOI's current
row gets `ACCESS_ERROR: time limit reached` in its first stage that has not finished
(empty, or still `PENDING`), so the table shows that the extension gave up; the other
ways a DOI ends record their result in the table already.

Marking the job as finished also answers the open question of the robots.txt plan: the
robots.txt guard and the content script ignore a finished job's tab, so a tab left open
after its DOI is no longer watched or searched.

## 4. The list

- The background keeps the list in its memory, as the DOIs and the index of the current
  one, like the running DOI and its time limit. The background script stays loaded
  (PR #61), and a reloaded extension cannot go on with a list anyway, since its tabs
  and timers are gone.
- `startDoiList(dois)` removes the duplicates, stores the list, brings the status tab to
  the front and starts the first DOI. For a DOI of the list, `finishJob` closes the DOI's
  tab and starts the next DOI after a pause of 5 seconds (decision 6), or reports the end
  of the list.
- `stopDoiList()`, for the "Stop" button, removes the list, so no next DOI starts; the
  DOI that is being processed is finished with the outcome `stopped`, and its tab stays
  open, so the user can see where processing stopped.
- `startJob`, for a single DOI from the popup, checks the DOI as before and processes it
  as a list of one. Like any new list, it stops a running list; the log says so.

## 5. Files to change

- `default/src/background.functions.js`: `finishJob` and its calls, the time limit, the
  finished mark in the stored job, `startDoiList` and starting the next DOI, and focusing
  the status tab only at the start of a list.
- `default/background-listeners.js`: the `start-doi-list` and `stop-doi-list` messages.
- `default/src/content.functions.js`: ignore a finished job.
- `default/status-view.html`, `default/src/status-view.js`: the "Process DOI list"
  button with a file input, reading the file and sending the list, and the "Stop"
  button.
- Tests for each of these files.
- `default/README.md` and `aidecl.yaml`: short updates in each step's PR.

## 6. Suggested breakup into reviewable steps

One PR per step, each built on the previous one. Small README and `aidecl.yaml` updates go
into the code PRs, as separate commits.

1. **This plan.**
2. **The end of a DOI:** `finishJob` with its calls and the time limit (paused during the
   download, and recorded in the table when it is reached), the finished mark, and the
   guard and content script ignoring a finished job. For a single DOI the only visible change is the log line `DOI finished: <outcome>`.
3. **The list in the background:** the `start-doi-list` and `stop-doi-list` messages,
   `startDoiList` and `stopDoiList`, starting the next DOI from `finishJob` after the
   pause, closing the finished DOI's tab, the log lines, and the status tab's focus.
4. **The file in the status tab:** the "Process DOI list" and "Stop" buttons,
   reading and cleaning the lines, and sending the list. Manual Firefox tests with a list that includes a DOI
   blocked by robots.txt (10.1016/j.artint.2021.103535), a DOI with a PDF (10.1613/jair.49),
   an invalid line and a duplicate, while downloading a PDF by hand during the run.

## 7. Open questions

None at the moment: the questions of the first draft became decisions 5 to 8.
