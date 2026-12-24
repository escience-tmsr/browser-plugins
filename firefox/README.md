# TMSR DOI Downloader

TMSR DOI Downloader is a Firefox extension that downloads the PDFs of research papers from their DOIs. It opens the
paper's web page via doi.org, looks for a PDF or Download link on the page and saves the PDF in a folder in the user's
`Downloads` directory. Because it works inside the user's own browser, it can also reach papers that the user has access
to through an institutional login. When the extension cannot get a PDF by itself, the user can find it by hand from the
progress table, and the extension saves a copy.

This describes version 4.3 of the extension. Step-by-step usage instructions are in the repository's main
[README.md](../README.md). The extension is in the folder `firefox` because it is made for the Firefox web browser.

## Installation

1. Download the file `tmsr-doi-downloader-4.3.zip` of
   [release 4.3](https://github.com/escience-tmsr/browser-plugins/releases/tag/v4.3), or clone this repository:
   `git clone https://github.com/escience-tmsr/browser-plugins.git`
2. Open [about:debugging](about:debugging) in the address bar of Firefox
3. Click on `This Firefox` in the left menu
4. Click on the button `Load Temporary Add-on`
5. Open the zip file, or the file `firefox/manifest.json` of the cloned repository

A temporary add-on stays installed until Firefox is closed. The extension's properties should now show the status
"Running". If the status is "Stopped", open [about:addons](about:addons), click on `TMSR DOI Downloader` and then on
"Allow" next to "Run in Private Windows".

## How it works

The extension processes one DOI at a time, in these steps:

1. It opens `https://doi.org/<DOI>` in a background tab, and doi.org forwards the tab to the publisher's page.
2. On that page, it looks for a link or button whose text contains "PDF" or "download".
3. It follows the link or clicks the button. When the answer is a PDF, it saves the PDF in the download folder. When the
   answer is another web page, it searches that page in the same way.
4. When the DOI has finished, it closes the tab and asks doi.org for the paper's title, authors and year.

A DOI has finished when its PDF is saved, when no link or button is found, when no PDF follows a link or button within
15 seconds, when the page does not load within 30 seconds, or after 2 minutes, not counting the time a PDF takes to
download. The log shows the outcome, such as `DOI finished: PDF saved`.

A PDF is saved with the DOI as file name, such as `10.1613_jair.49.pdf`: slashes and the characters that Windows does not
allow in file names, such as `:` and `?`, become underscores. A PDF that the website sends as a download is shown in the
tab instead, so that the extension can save it in the download folder.

### robots.txt

Before visiting a page, the extension checks the website's robots.txt file, following
[RFC 9309](https://www.rfc-editor.org/rfc/rfc9309), and does not visit pages that robots.txt disallows. A website without
a robots.txt file may be visited completely. A website whose robots.txt cannot be read (a server error, no answer within
10 seconds, or an HTML page instead of the file) is not visited at all. The check applies to the pages in the extension's
own tab, including each address a request is forwarded to, to the requests for the papers' metadata, and to the PDFs
that the extension downloads again for the user (see [Downloading by hand](#downloading-by-hand)). It does not apply to
the user's own browsing. robots.txt files are kept for 24 hours, or 10 minutes when they could not be read.

## The status tab

A click on the jigsaw puzzle piece in the toolbar ![](../images/puzzle_piece.png "") and then on `TMSR DOI Downloader`
opens the status tab "DOI progress", or brings it to the front. The title links to the usage instructions. The tab opens
in the simple view, which shows the list's progress in one line; `Show details` switches to the details, with all
buttons, a progress table and a log, and the choice `Simple view` in the `Show` list switches back.

### The simple view

The simple view has the buttons `Process DOI list`, the folder button, `Download Progress CSV` and `Show details`, and a
status line for the current or last list, also for a single DOI, which is processed as a list of one:

* before any list: `Choose a DOI list to start`
* `⏳ Busy, processing DOI 7 of 12, PDFs downloaded: 5, time: 3:05`, with a `Stop` button
* `✅ Finished: 12 DOIs, PDFs downloaded: 9, time: 14:02`
* `⏹ Stopped after 6 of 12 DOIs, PDFs downloaded: 5, time: 2:10`, with a `Continue` button

*PDFs downloaded* counts the finished DOIs of the list with a saved PDF, also when it was saved before or downloaded by
hand later. The time, in minutes and seconds, counts up while the list is busy and stands still when it has ended; a
PDF of the list downloaded by hand after the end extends it until that download. The tab's title shows the same state,
such as `⏳ DOI progress`, so it can be seen from another tab.

### The button bar

* `Process single DOI` (details only) asks for a DOI in an input box and processes it. An empty answer asks again;
  Cancel does nothing. Example: 10.1613/jair.49, from the open access journal [JAIR](https://jair.org).
* `Process DOI list` processes the DOIs of a text file (see [DOI lists](#doi-lists)).
* `Stop`, shown only while a DOI or a list is being processed, stops it and leaves the DOI's tab open.
* `Continue`, shown only after a stop, continues the stopped list with the DOI that was stopped, which starts again.
  The time goes on from the time at the stop, without the pause. A new list or a single DOI replaces the stopped list,
  which can then no longer be continued.
* `Reorganize table` (details only) moves the later rows of each DOI up to its first row, and the DOIs without a saved
  PDF to the bottom of the table, so that the DOIs that may still need to be downloaded by hand are together. Otherwise
  the order stays as it was, and rows added later appear at the bottom again.
* `Show` (details only) shows the progress table and the log, only the table or only the log, or the simple view. A
  hidden part keeps receiving its entries, and a reloaded status tab shows both.
* `Show details` (simple view only) shows the details again, with the parts that were shown before.
* The folder button shows the download folder, such as `📁 Downloads/tmsr-20261203-040506`, and changes it (see
  [The download folder](#the-download-folder)).
* `Download Progress CSV` saves the table's DOIs in the file `doi-progress-<folder>.csv` in the download folder, with
  the columns `doi`, `pdf path`, `title`, `authors` and `year`. A DOI gets one line per saved PDF, also for PDFs
  downloaded by hand, or one line with an empty path when no PDF was saved. Authors are separated by semicolons.

### The progress table

The table has a row for each web page that the extension searched for a DOI. A DOI can take more than one row, for
example when its PDF link leads to a viewer page with its own download link. The columns are:

* *DOI*: green on all the DOI's rows once one of its PDFs has been saved, also when it was saved before or downloaded
  by hand. Moving the mouse over it shows the paper's title, authors and year, which doi.org gets from the agency that
  registered the DOI, such as Crossref.
* *attempt #*: the row's number within the DOI, such as `1`, or `2 (by hand)` for a PDF found by hand.
* *publisher page access*: did the page load? The result is its address.
* *pdf link search*: was a link or button found? The result is the link's address, or empty for a button.
* *pdf download*: did the link or button give a PDF, and was it saved? While the PDF arrives, the cell shows
  `PENDING (PDF arriving)` with the PDF's address; once it is saved, the result is the file name.

Each cell has a status, followed by a reason in brackets where needed:

* `SUCCESS` (green)
* `NOT_FOUND` or `ACCESS_ERROR` (red), such as `ACCESS_ERROR (blocked by robots.txt)`,
  `ACCESS_ERROR (robots.txt unreachable)`, `ACCESS_ERROR (page did not load)` or `ACCESS_ERROR (time limit reached)`
* `SKIPPED` (gray), for a link that led to another web page instead of a PDF, which the next row continues with, or
  for a DOI whose PDF was already saved
* `PENDING` (light blue), still waiting, such as `PENDING (waiting for the page to load)` in a new row

When a DOI reaches its time limit, the first cell of its row that has not finished shows
`ACCESS_ERROR (time limit reached)`.

When a download fails after the PDF arrived, the cell keeps the PDF's address, so that it can be opened by hand.
Addresses in the table are links: clicking one opens it in a new tab and puts a ✓ in front of every link to that
address, so it is easy to see which addresses were already tried. Moving the mouse over a cell shows its complete text.

The table is kept by the extension's background script, so closing and reopening the status tab shows it again. It is
emptied when the extension is reloaded.

### The log

The log shows the extension's status messages, one per line, for as long as the status tab is open. A DOI without
metadata is reported here, such as `No metadata for 10.1234/unknown: the DOI registry answered with status 404`.

The table and the log each take half of the tab and scroll separately, with their newest entries at the bottom. After
scrolling up, the view stays put until it is scrolled back to the bottom; a button such as "▼ 3 new lines" shows the
entries that arrived meanwhile, and jumps back to the bottom when clicked. The Progress heading counts the DOIs and the
DOIs with a saved PDF, such as `(5 DOIs, 3 with PDF)`, and the Log heading counts the log lines. A shadow under a
heading shows that there are entries above the visible part.

## DOI lists

`Process DOI list` processes the DOIs of a text file with one DOI per line, one after the other. Empty lines, lines
starting with `#`, invalid DOIs and DOIs that appear more than once are skipped. A valid DOI starts with `10.`, followed
by a prefix, a slash and a suffix, which may contain any visible characters, such as the brackets in
`10.1016/S1090-5138(97)00014-7`. A `doi:` or `https://doi.org/` in front of the DOI is removed. For example:

```
# DOIs from the workshop
10.1613/jair.49
10.1016/j.artint.2021.103535
```

The log shows the start of the list, such as `Processing 12 DOIs (skipped: 1 invalid, 2 duplicates)`, and each DOI as it
starts, such as `DOI 3 of 12: 10.1613/jair.49`. A DOI starts 5 seconds after the previous one has finished, which is
gentler on websites that several DOIs come from. Starting a new DOI or list stops the one that is running. Links in the
table can be clicked and PDFs downloaded by hand while a list is being processed.

## The download folder

The PDFs and the CSV file are saved in a session folder in `Downloads`, named after the time the extension started, such
as `tmsr-20261203-040506`. All DOIs share this folder until the extension is reloaded or Firefox is closed.

Clicking the folder button opens an input box in which another folder in `Downloads` can be chosen, such as `papers` or
`tmsr/workshop`. The new folder applies to the next saved file, until the extension is reloaded or Firefox is closed.
An empty name brings back the session folder, and Cancel keeps the folder as it is. A long folder name is cut off on the
button and shown in full in its tooltip. Firefox only lets
the extension save files in `Downloads`. Names with `..` or with one of the characters `< > : " \ | ? *` are refused: the
input box then opens again with `Illegal name`.

Before processing a DOI, the extension checks whether its PDF is already in the download folder, as `<DOI>.pdf` or
`<DOI>-by-hand.pdf`. If it is, the DOI is skipped: the table shows `SKIPPED (already saved)` with the file name, and the
log a line such as `Skipped 10.1613/jair.49: already saved as papers/10.1613_jair.49.pdf`. This also works for PDFs saved
before Firefox was restarted, after choosing the earlier run's folder with the folder button. For the check, the
extension asks Firefox to save an empty test file under each name; Firefox renames the test file when the name is
taken. The test file is removed again at once, from the folder and from Firefox's list of downloads.

## Downloading by hand

When the extension cannot get a PDF by itself, for example because robots.txt disallows a page or a login is needed, the
PDF can often be found by hand from an address in the table. A link clicked in the table opens in a tab that the
extension watches, together with the tabs opened from it. When a PDF shows up there, the extension saves a copy of it in
the download folder, as `<DOI>-by-hand.pdf`. The table gets a new row for it, numbered after the DOI's last row, such as
`2 (by hand)`:

* *publisher page access*: a copy of the clicked row's cell when its page was reached, and otherwise
  `SUCCESS (opened by hand)` with the clicked address;
* *pdf download*: `PENDING (viewed by hand)` with the PDF's address while the PDF is shown, then
  `SUCCESS (downloaded by hand)` with the file name, or `ACCESS_ERROR` with the reason and the PDF's address.

Further PDFs found from links in the same row go into the same row. The extension does not search, click or load
anything in watched tabs: the copy is made from the PDF data as it arrives in the tab, without a new request to the
website. It only looks at the PDFs of the watched tabs, not at their pages, and forgets a tab when it is closed. There
is no need to save the PDF yourself; if you do, Firefox saves it in its own download location.

Some websites, such as Springer, have a download button that makes Firefox save the PDF itself, in `Downloads` under the
website's own file name. The extension cannot copy such a transfer, which Firefox reports as
`PDF transfer stopped: Invalid request ID`. When the extension already saved a copy for the row, it keeps it. Otherwise
it downloads the PDF's address once more into the download folder, after checking it against robots.txt; Firefox's own
copy stays in `Downloads`. When robots.txt
disallows it, as the robots.txt of a university's proxy often does, the cell shows
`ACCESS_ERROR (not downloaded again, blocked by robots.txt)` with the PDF's address as a link: clicking it opens the PDF
in a watched tab, where the extension can copy it. Each address is downloaded again at most once.

## Known limitations

* The extension only works in the Firefox web browser.
* One DOI is processed at a time.
* A stopped list is kept in the background's memory only, so it cannot be continued after the extension is reloaded or
  Firefox is restarted; processing the list file again skips the PDFs that were saved.
* When a button (not a link) opens the PDF in a new tab, the extension does not capture it; the download is reported as
  failed after 15 seconds.
* When the same DOI is processed twice, the second run overwrites the first run's cells only where it records something
  new.
* Changes to a website's robots.txt may take a day to have effect.
* When a page moves on by itself (with a script or a meta refresh) to a page that robots.txt disallows, Firefox stays on
  the first page.
* Downloading by hand was tested with ScienceDirect and Springer. Websites that show the PDF in another way, for example
  inside their own page or with their own PDF viewer, may not be recorded.
* Firefox may open a saved PDF in a new tab (setting: Settings, Applications, Portable Document Format), which moves the
  status tab out of view.
* The check for PDFs that are already saved saves and removes two empty test files per DOI. When Firefox is set to show
  its downloads panel for every download, the panel may briefly show them.

## For developers

### Files

| File | Contents |
|---|---|
| `manifest.json` | the extension's manifest (Manifest V2): permissions, background scripts and content scripts |
| `status-view.html` | the status tab's page |
| `background-listeners.js` | the background's listeners for messages, web requests, downloads and tabs |
| `src/background.functions.js` | the background's work: DOI jobs and lists, saving PDFs, downloading by hand, the download folder |
| `src/progress-table.js` | the progress table: its rows, its HTML, the CSV and the reorganization |
| `src/status-view.js` | the status tab: the buttons, the table, the log and the switch between the views; also opens the tab for the background |
| `src/simple-view.js` | the simple view's status line and the tab's title |
| `src/status-report.js` | status messages to the toolbar icon, the browser console and the status tab |
| `src/robots-txt.js` | the robots.txt parser, matcher and cache ([plan](../docs/robots_txt_plan.md)) |
| `src/doi-metadata.js` | the papers' title, authors and year, asked from doi.org |
| `content-script.js`, `src/content.functions.js` | the content script, which searches a page for the PDF link or button |
| `tests/*.test.js` | the unit tests |

The background scripts share one global scope, in the order of `manifest.json`. Functions from another file are called
with a `self.` prefix, so that the tests can replace them. Top-level names must be unique across the files, which
`tests/manifest.test.js` checks.

### Running the tests

The unit tests use [Jest](https://jestjs.io) and require [Node.js](https://nodejs.org). Run them from this directory:

```bash
npm install             # first time only
npm test
npm run test:coverage   # the tests with a coverage report
```

### Making a release zip

From the repository's main directory, after updating the version in `manifest.json`, `CITATION.cff` and the READMEs:

```bash
git archive --format=zip -o tmsr-doi-downloader-<version>.zip HEAD:firefox \
  README.md background-listeners.js content-script.js icons manifest.json src status-view.html
```

### Code sequence diagram

| Source                         |     | Target                                | Task                    |
|--------------------------------|-----|---------------------------------------|-------------------------|
| status tab                     | ->> | background: startJob                  | Open DOI page           |
| doi page                       | ->> | content-script: runStoredJob          |                         |
| runStoredJob                   | ->> | content-script: followPdfLinkOrButton | Find PDF link or button |
| followPdfLinkOrButton (link)   | ->> | send download_pdf_via_tab_capture     |                         |
| download_pdf_via_tab_capture   | ->> | background: armCaptureAndNavigate     | Load web page           |
| followPdfLinkOrButton (button) | ->> | send arm_capture_for_tab              | Click button            |
| arm_capture_for_tab            | ->> | background: armCaptureOnly            | Wait for web page       |
| page request                   | ->> | background: checkPageRequest          | Check robots.txt        |
| web page                       | ->> | background: handleResponseHeaders     | Check for PDF           |
| web page                       | ->> | content-script: runStoredJob          |                         |

The progress table is updated along the way:

| Source                                                    |     | Target                            | Task                                    |
|-----------------------------------------------------------|-----|-----------------------------------|-----------------------------------------|
| background: startPageLoadWatch                            | ->> | background: recordProgressStage   | Start the row: "waiting for the page"   |
| content-script: runStoredJob                              | ->> | background: recordContentProgress | Record "Page loaded"                    |
| content-script: followPdfLinkOrButton                     | ->> | background: recordContentProgress | Record "Link found/not found"           |
| background: handleResponseHeaders                         | ->> | background: recordArrivingPdf     | Record "PDF arriving"                   |
| background: handleCaptureTimeout, closePreviousCapture    | ->> | background: recordCapture         | Record "No PDF" or "Skipped"            |
| background: processIncomingPdfData, processDownloadChange | ->> | background: recordDownload        | Record "Saved file" or the failure      |
| background: checkPageRequest                              | ->> | background: recordProgressStage   | Record "Blocked by robots.txt"          |
| background: recordProgressStage                           | ->> | status tab                        | Send updated table (sendProgressUpdate) |
| background: startUniqueDois, startNextListDoi, stopRunningDoiList, resumeStoppedDoiList | ->> | background: recordDoiListState | Record the list's state for the simple view |

## Evaluation

An early version of the extension was compared to Zotero and other tools in March 2026; see
[docs/evaluation.md](../docs/evaluation.md).

## Links

* Icon source: [Google icons](https://fonts.google.com/icons)
