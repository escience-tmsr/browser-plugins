# Record PDFs the user downloads by hand from the status table: A Plan

> **Note:** this plan was implemented in PRs #58 and #59, and changed later by PR #68.
> Since then the extension saves a copy of each PDF that shows up in a watched tab, in
> the session folder, and no longer recognises the user's own saves: the parts about
> the status `viewed, not downloaded yet` and about matching the user's downloads to
> their tabs (in sections 2, 3 and 4) no longer apply. PR #71 changed decision 2: a row
> of PDFs found by hand is numbered after the DOI's last row, such as `2 (by hand)`,
> instead of after the row whose link was clicked.
> The current behaviour is described in [default/README.md](../default/README.md).

When the extension cannot get a PDF by itself, the progress table often shows where to
find it. For example, for DOI 10.1016/j.artint.2021.103535 the extension reaches
linkinghub.elsevier.com, which forwards to ScienceDirect; ScienceDirect's robots.txt
disallows robots, so the extension stops there (`docs/robots_txt_plan.md`). Clicking the
blocked ScienceDirect address in the table opens the article page, where the user can
click the PDF button.

This plan lets the extension notice that download and record it in the table, in a row
of its own next to the extension's own attempt, so the table shows which DOIs have a PDF
however it was obtained. The extension only watches: every request in the tab is the
user's own, so robots.txt does not apply, and the extension does not search, click or
load anything there.

This is the second version of the plan. The first version (branch
`assisted_download_plan`, PR #19) was implemented for the v3.0 pre-release, but its code
was never merged (see `docs/release_3_0_differences.md`). This version keeps its
decisions and the results of its Firefox check, and describes the new code in terms of
the refactored files and in the Clean Code style of the other files. It builds on the
robots.txt check (PRs #49–#53) and the clickable addresses (PR #54).

This document is step 1: a plan only, without any code.

## 1. Decisions

Taken by the maintainer for the first version, kept here:

1. **The extension only watches** (option B of 2026-09-28). Option A, in which the
   extension continues the job in the new tab, would need an exception to robots.txt.
2. **A row of its own.** A PDF found by hand gets a new row, so the extension's own
   attempt in the row the address came from stays as it is. Its page number is that
   row's page number followed by `(by hand)`, such as `1 (by hand)`; it shows where the
   manual part started and cannot clash with the plain numbers of a running job.
3. **Viewed and downloaded.** A PDF shown in the tab counts as reached; it is recorded
   as viewed until it is saved.

Changed for this version:

4. **No shortened addresses.** The first version showed long addresses without their
   query string. The clickable addresses of PR #54 leave addresses complete, because the
   table cells already cut long text off with "…" and the tooltip shows everything.

## 2. What the user sees

1. The user clicks an address in the progress table. It opens in a new tab, as now.
2. The user finds the PDF in that tab, or in a tab opened from it (many publishers open
   "View PDF" in a new tab).
3. As soon as a PDF shows up in a watched tab, the new row appears:
   - *DOI*: the DOI of the row the address came from;
   - *page #*: that row's page number followed by `(by hand)`;
   - *publisher page*: a copy of the clicked row's publisher page cells when their
     status is `SUCCESS`; otherwise `SUCCESS: opened by hand` with the clicked address;
   - *pdf link*: empty, as the extension does not see how the user found the PDF;
   - *pdf capture*: `SUCCESS: viewed by hand` with the PDF's address;
   - *pdf download*: `PENDING: viewed, not downloaded yet`.
4. When the PDF is saved, the *pdf download* cells show `SUCCESS: downloaded by hand`
   with the file name, and the log shows `📥 PDF downloaded by hand for <DOI>: <file
   name>`. A download the user cancels is shown as `ACCESS_ERROR: Download interrupted
   (<reason>)`, as for the extension's own downloads.

For the example above the two rows read:

| page # | publisher page | pdf link | pdf capture | pdf download |
|---|---|---|---|---|
| 1 | `SUCCESS` linkinghub… | `NOT_FOUND` | `ACCESS_ERROR (blocked by robots.txt)` sciencedirect… | |
| 1 (by hand) | `SUCCESS` linkinghub… (copied) | | `SUCCESS (viewed by hand)` PDF address | `SUCCESS (downloaded by hand)` file name |

Clicking an address in the same row again continues in the same `(by hand)` row. A click
that leads to no PDF adds no row. The file keeps the name the website gives it: Firefox
does not let extensions choose the name of a download they did not start.

## 3. Results of the Firefox check (2026-09-28)

The first version checked four Firefox behaviours with a throw-away logging branch
(`assisted_download_check`), on DOI 10.1016/j.artint.2021.103535: the ScienceDirect
address was clicked in the table, the PDF button opened the PDF in Firefox's viewer in a
new tab, and the PDF was saved with the viewer's download button.

1. **The PDF response is seen with its tab.** `onHeadersReceived` reported a
   `main_frame` response with content type `application/pdf` and
   `Content-Disposition: inline; filename=1-s2.0-S0004370221000862-main.pdf`.
2. **Tabs opened from a watched tab can be followed.** A tab opened from the status tab
   reports it as its `openerTabId`, and so does the tab ScienceDirect opened for the PDF.
3. **A download from Firefox's PDF viewer cannot be matched by address.** It has the
   address `blob:resource://pdf.js/…`, no `referrer` and no `mime`. Its file name equals
   the `filename` of the PDF response's `Content-Disposition`, which section 4 uses
   instead.
4. **Clicks reach the status tab.** A left click and Ctrl+click arrive as `click`, a
   middle click as `auxclick`.

Only ScienceDirect was checked. Other publishers may force a download
(`Content-Disposition: attachment`), show the PDF inside their page (a `sub_frame`
response), have their own PDF viewer (a `blob:https://…` download), open the PDF in the
same tab, or send no file name. The manual tests of step 3 cover as many of these as can
be found.

## 4. Design

### Watching the tabs opened from the table

- `renderRowHtml` in `progress-table.js` gives each row its DOI and page number:
  `<tr data-doi="…" data-page-number="…">`. The links stay plain links, so they still
  work without the click handler.
- `status-view.js` listens for `click` and `auxclick` on the progress area, not on each
  link, because the table is replaced on every update. For a click on a link it prevents
  the default, opens the address with `browser.tabs.create` (in the background for a
  middle click, as the browser would), and sends a `watch-manual-tab` message with the
  new tab's id, the row's DOI and page number, and the clicked address.
- The background keeps the watched tabs in `browser.storage.local` under `manualTabs`, so
  they survive an unloaded background script, like the job. Per tab: the DOI, the
  clicked row's page number, the new row's page label, the clicked address and the PDF
  responses seen (address and file name).
- `background-listeners.js` registers `tabs.onCreated`, which watches a tab whose
  `openerTabId` is watched for the same row, and `tabs.onRemoved`, which forgets a
  closed tab.

### Noticing the PDF

- A second, non-blocking `onHeadersReceived` listener handles responses in watched tabs:
  the existing blocking listener stays as it is for the job's tab. A `main_frame` or
  `sub_frame` response for which `isPdfResponse` holds is added to the tab's PDF
  responses. Unless it is a download (`isAttachmentResponse`), Firefox shows it, so it
  is recorded as viewed (section 2), unless the row already shows a download by hand.
- The first time a watched tab records anything, the new row gets its publisher page
  cells (section 2). Copying them needs a new function in `progress-table.js` that reads
  a row's stage status and result without creating the row. The table keys rows by
  `` `${doi}#${pageNumber}` `` and prints the page number as text, so a label such as
  `1 (by hand)` needs no other changes.
- A new `downloads.onCreated` listener decides which watched tab a download belongs to,
  when it starts, because the active tab may have changed by the time it ends:
  - a download whose address is one of a watched tab's PDF responses: that tab. This
    covers websites that force a download;
  - a download from Firefox's PDF viewer (address starting with
    `blob:resource://pdf.js/`): the active tab, if it is watched and has seen a PDF, and
    if the file name equals that PDF's file name (apart from the " (1)"-style suffix
    Firefox adds to names that exist already). A mismatch is logged and not recorded.
  The decision is stored per download id under `manualDownloads`.
- `recordFinishedDownload` in `background.functions.js`, which already sees every
  download ending, first looks up the download id in `manualDownloads`, and records a
  manual download in the new row. Only then does it check the extension's own capture:
  `isCaptureDownload` accepts any PDF while a capture is armed, so the other order would
  record a download by hand as the capture's.

### What stays the same

- The job's tab and the robots.txt check are not involved: a watched tab is never the
  job's tab, and `checkPageRequest` passes requests in other tabs.
- The content script does nothing in watched tabs: `runStoredJob` only works in the
  job's tab.
- The row the address came from is not changed.
- A watched tab stays watched until it is closed. A later download in it replaces the
  new row's download cells.

## 5. Privacy

The extension only looks at the tabs the user opened from the table, and at their PDF
responses and downloads. It does not read page contents there, and forgets a tab when it
is closed. The README says so.

## 6. Files to change

- `default/src/progress-table.js`: `data-doi` and `data-page-number` on each row; reading
  a row's stage cells.
- `default/src/status-view.js`: the click and auxclick handler.
- `default/background-listeners.js`: the `watch-manual-tab` message, `tabs.onCreated`,
  `tabs.onRemoved`, the second `onHeadersReceived` listener and `downloads.onCreated`.
- `default/src/background.functions.js`: watching tabs, noticing PDFs and downloads, and
  `recordFinishedDownload` checking manual downloads first.
- Tests for each of these files.
- `default/README.md`: a "Downloading by hand" paragraph in the status table section,
  including the privacy note; `aidecl.yaml`: a short update.

New code follows the names of the existing files: `manual` for the tabs and downloads
watched for downloading by hand (`manualTabs`, `watch-manual-tab`), and new top-level
names must differ from those of the other background scripts, which share one global
scope.

## 7. Suggested breakup into reviewable steps

One PR per step, each built on the previous one. Small README and `aidecl.yaml` updates
go into the code PRs, as separate commits.

1. **This plan.**
2. Watching tabs: the row attributes, the status tab's click handler, the
   `watch-manual-tab` message and storing `manualTabs`, `tabs.onCreated` and
   `tabs.onRemoved`, with tests. Nothing is recorded yet.
3. Noticing PDF responses and downloads in watched tabs and recording them, with tests,
   the README paragraph and the `aidecl.yaml` update. Manual Firefox tests on
   ScienceDirect (10.1016/j.artint.2021.103535) and, if such DOIs can be found, on a
   publisher that forces a download, one that shows the PDF inside its page, and one
   with its own PDF viewer (section 3).

## 8. Open questions

- **The log of saved PDFs.** Should PDFs downloaded by hand also be added to the list
  that `Save Log` saves (`downloaded_pdfs.csv`)? This touches feature 5 of
  `docs/release_3_0_differences.md`, the CSV export.
- **Renaming.** Should the extension offer to save a copy under the DOI's name? That is
  a second request by the extension, to a site whose robots.txt may disallow robots, so
  it goes against decision 1; left out unless asked for.
- **Clickable file names.** Opening a saved PDF from the table would need the
  download's id in the row; it could share code with this feature.
