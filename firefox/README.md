# TMSR DOI Downloader

This browser extension reads a DOI and tries to download the PDF of the paper associated with the DOI. The advantage of using the extension is that paper PDFs can be retrieved semi-automatically when the browser user has gained access rights to the papers via another tab in the browser. The extension is in the folder `firefox` because it is made for the Firefox web browser. PDFs of papers will be stored in a session folder in the user's `Downloads` directory. 

## Usage

This describes version 4.3 of the extension.

The browser extension was developed for and tested in the [Firefox](https://www.firefox.com) browser. Before being able to process a DOI, the extension needs to be installed in the browser:

1. Download or clone this repository: `git clone https://github.com/escience-tmsr/browser-plugins.git`
2. Open [about:debugging](about:debugging) in the address bar of Firefox
3. Click on `This Firefox` in the left menu
4. Click on the button `Load Temporary Add-on`
5. Open the extension's file `manifest.json`, it should be available from your computer disk together with the other files from this directory, file path: browser-plugins/firefox/manifest.json

Instead of downloading the repository, you can download the file `tmsr-doi-downloader-4.3.zip` of [release 4.3](https://github.com/escience-tmsr/browser-plugins/releases/tag/v4.3) in step 1, and open that file in step 5. A temporary add-on stays installed until Firefox is closed.

The properties of the extension should be shown now, including the status message "Running". If the status message is "Stopped", additional steps might be necessary:

6. Open [about:addons](about:addons) in the address bar of Firefox
7. Click on the extension name (TMSR DOI Downloader)
8. Next click on "Allow" next to "Run in Private Windows".

After these steps, the extension can be used for accessing paper PDFs via their DOIs:

1. Access the extension by clicking on the jigsaw puzzle piece logo in the top right of the browser window: ![](../images/puzzle_piece.png "")
2. Click on the extension's name, `TMSR DOI Downloader`: its status tab opens, or comes to the front when it is open already
3. Click the `Process single DOI` button above the progress table, enter a DOI in the input box that opens and press Enter or click OK. An empty answer opens the input box again, and Cancel closes it without processing anything. Here is an example DOI from the open access journal [JAIR](https://jair.org): 10.1613/jair.49
4. The status tab (see below) has a `Download Progress CSV` button, which saves the DOIs, the full paths of their saved PDFs and the papers' titles, authors and years in the file `doi-progress-<folder>.csv` in the session folder, `<folder>` being the folder's name.

The extension will open the main web page associated with DOI, look for a button labeled PDF or Download on the page and try to download the PDF linked from the page. If successful, the PDF will be stored with the DOI as name (slashes and the characters that Windows does not allow in file names, such as `:` and `?`, replaced by underscores) in a session folder in the `Downloads` directory of the browser user. The folder is named after the time the extension started, as `tmsr-YYYYMMDD-HHMMSS`, for example `tmsr-20261203-040506`, and is shared by all DOIs until the extension is reloaded or Firefox is closed. The folder button above the progress table shows the folder in use, such as `📁 Downloads/tmsr-20261203-040506`; a long name is cut off on the button and shown in full in its tooltip. Clicking the button opens an input box with the folder's name, without `Downloads/`, in which another folder in `Downloads` can be chosen, for example `papers` or `tmsr/workshop`. The name applies to the next saved file, until the extension is reloaded or Firefox is closed. An empty name brings back the session folder, and Cancel leaves the folder as it is. Firefox only lets the extension save files in `Downloads`, so a folder elsewhere on the computer cannot be chosen; names with `..` or with one of the characters `< > : " \ | ? *` are refused: the input box then opens again with `Illegal name` and the refused name, to correct it. Before processing a DOI, the extension checks whether its PDF is already in the download folder, as `<DOI>.pdf` or `<DOI>-by-hand.pdf`, also for PDFs saved before Firefox was restarted. It asks Firefox to save an empty test file under each of these names, which Firefox renames when the name is taken, and removes the test file again at once, from the folder and from Firefox's list of downloads. To skip the PDFs of an earlier run after a restart, choose that run's folder with the folder button first. If the PDF is there, the DOI is skipped: the log shows a line such as `Skipped 10.1613/jair.49: already saved as papers/10.1613_jair.49.pdf`, and the table shows `SKIPPED (already saved)` with the file name. A PDF that the website sends as a download is shown in the tab instead, so that the extension can save it in the session folder. When downloading fails, an error message will be displayed. 

Before visiting a page, the extension checks the website's robots.txt file, following [RFC 9309](https://www.rfc-editor.org/rfc/rfc9309), and does not visit pages that robots.txt disallows. A website whose robots.txt cannot be read (a server error, no answer within 10 seconds, or an HTML page instead of the file) is not visited at all. A website without a robots.txt file may be visited completely. The same check applies to the extension's own requests for the papers' metadata (see below), including each address a request is forwarded to, and to its repeated downloads of PDFs found by hand (see Downloading by hand).

### Status table

The extension works in its own status tab, named "DOI progress" and marked with the extension's icon, which a click on the extension's name in the toolbar opens. The page shows the extension's name, "TMSR DOI Downloader", as its title. Below the title, a button bar has the buttons for processing a single DOI, for processing a DOI list and for stopping, the `Reorganize table` button, the `Show` list, the folder button and the `Download Progress CSV` button. A DOI's web page is opened in a background tab, so the status tab stays in view.

The status tab contains:

* **A progress table** with one row per web page visited for a DOI, numbered in the column *attempt #*. A DOI can take more than one row, for example when its PDF link leads to a viewer page that has its own download link. The DOI is shown in green on all its rows once one of its PDFs has been saved, also when it was saved before or downloaded by hand. Moving the mouse over a DOI shows the paper's title, authors and year. The extension asks doi.org for them when the DOI has finished, which forwards the request to the agency that registered the DOI, such as Crossref; a DOI without metadata, for example because the agency has none, is reported in the log, such as `No metadata for 10.1234/unknown: the DOI registry answered with status 404`. For each page, the table shows the result of three stages, each with a status and a result:
  * *publisher page access*: did the page load (result: its URL)? A page that robots.txt disallows is shown as `ACCESS_ERROR (blocked by robots.txt)`, or as `ACCESS_ERROR (robots.txt unreachable)` when the website's robots.txt could not be read, with the blocked URL as result.
  * *pdf link search*: was a link or button containing "PDF" or "download" found on the page (result: the link's URL; empty for a button, which has no URL of its own)?
  * *pdf download*: did following the link or clicking the button give a PDF, and was it saved (result: the file name)? While the PDF arrives, the cell shows `PENDING (PDF arriving)` with the PDF's URL. A link, button or page that leads to a page disallowed by robots.txt is shown here as blocked too, with the blocked URL as result. A download that is cancelled or breaks off after the PDF arrived is shown as `ACCESS_ERROR` with the reason and the PDF's URL, so that it can be opened by hand.

  The status is `SUCCESS` (green), `NOT_FOUND` or `ACCESS_ERROR` (red, followed by the reason), `SKIPPED` (gray, for a link that led to another web page instead of a PDF, or for a DOI whose PDF was already saved) or `PENDING` (light blue, still waiting). A new row first appears as `PENDING: waiting for the page to load` while the DOI's page is loading; if the page has not loaded after 30 seconds, it is marked `ACCESS_ERROR: page did not load`. A DOI that has not finished after 2 minutes, not counting the time a PDF takes to download, is given up: its row shows `ACCESS_ERROR (time limit reached)` in the first stage that has not finished. Once a DOI has finished, which the log shows with a line such as `DOI finished: PDF saved`, the extension closes its tab. The `Stop` button in the button bar stops a DOI that is being processed, and leaves its tab open. URLs in the table are links: clicking one opens the page in a new tab, so the status tab stays in place, and puts a ✓ in front of every link to that address in the table, so it is easy to see which addresses were tried; moving the mouse over a cell shows its complete text.
* **A log** with the extension's status messages, one per line, for as long as the status tab is open.

The table and the log each take up half of the status tab and scroll separately. The `Show` list in the button bar can show only the table or only the log, which then takes up the whole page below the button bar; a hidden part keeps receiving its rows or lines, and starts at its newest entries when it is shown again. A reloaded status tab shows both. Each keeps its newest entries at the bottom in view; after scrolling up to read older entries, the view stays put until it is scrolled back to the bottom. The Progress heading counts the DOIs and the DOIs with a saved PDF, such as `(5 DOIs, 3 with PDF)`, where a DOI with more than one row or saved PDF counts once, and the Log heading counts the log lines; a shadow under a heading shows that there are entries above the visible part, and a button such as "▼ 3 new lines" shows that entries arrived below it while scrolled up; clicking it jumps back to the bottom.

The `Download Progress CSV` button in the button bar saves the table's DOIs as a CSV file, with one line per DOI and the full path of its saved PDF, also when the PDF was downloaded by hand, followed by the paper's title, authors and year. A DOI without a saved PDF gets an empty path, and a DOI with more than one saved PDF gets a line for each. The columns are `doi`, `pdf path`, `title`, `authors` and `year`; authors are separated by semicolons.

The `Reorganize table` button tidies up a table in which the rows of a DOI have become separated, for example by a list or by downloads by hand. It moves the later rows of each DOI up to the DOI's first row, and moves the DOIs without a saved PDF below those with one, so the DOIs that may still need downloading by hand are together at the bottom. A DOI whose PDF was already saved before counts as one with a saved PDF. Otherwise the order stays as it was, and the cells do not change. Rows added later appear at the bottom, until the button is pressed again. As the new rows that arrived while the table was scrolled up are no longer at the bottom, the button that counts them is reset.

The table is kept by the extension's background script, so closing and reopening the status tab shows the table again. It is emptied when the extension is reloaded.

### Processing a list of DOIs

The `Process DOI list` button in the button bar processes the DOIs of a text file, one after the other. The file has one DOI per line; empty lines and lines starting with `#` are skipped, and so are invalid DOIs and DOIs that appear more than once. A valid DOI starts with `10.`, followed by a prefix, a slash and a suffix; the suffix may contain any visible characters, such as the brackets in `10.1016/S1090-5138(97)00014-7`. For example:

```
# DOIs from the workshop
10.1613/jair.49
10.1016/j.artint.2021.103535
```

The log shows the start of the list, such as `Processing 12 DOIs (skipped: 1 invalid, 2 duplicates)`, and each DOI as it starts, such as `DOI 3 of 12: 10.1613/jair.49`. A DOI starts 5 seconds after the previous one has finished, which is gentler on websites that several DOIs of the list come from, and the tab of a finished DOI is closed. The `Stop` button stops the list. Links in the table can be clicked and PDFs downloaded by hand while the list is being processed.

### Downloading by hand

When the extension cannot get a PDF by itself, for example because robots.txt disallows a page, the PDF can often be found by hand from the address in the table. A link clicked in the progress table opens in a tab that the extension watches, together with the tabs opened from it. When a PDF shows up there, the extension saves a copy of it in the session folder, as `<DOI>-by-hand.pdf`, and the table gets a new row for it, numbered after the DOI's last row, such as `2 (by hand)` for a DOI with one row; further PDFs found from links in the same row of the table go into the same row:

* *publisher page access*: a copy of the clicked row's publisher page when that page was reached, and otherwise `SUCCESS (opened by hand)` with the clicked URL;
* *pdf download*: `PENDING (viewed by hand)` with the PDF's URL while the PDF is shown in the tab, then `SUCCESS (downloaded by hand)` with the file name of the copy, or `ACCESS_ERROR` with the reason and the PDF's URL when the copy could not be saved.

The extension does not search, click or load anything in these tabs, and robots.txt does not apply to the user's own requests: the copy is made from the PDF data as it arrives in the tab, without a new request to the website. A PDF that the website sends as a download is shown in the tab instead, so that the extension can copy it. The extension only looks at the PDFs of the watched tabs, not at the contents of their pages, and forgets a tab when it is closed. There is no need to save the PDF yourself; if you do, Firefox saves it where it saves downloads, as Firefox does not let an extension choose the folder of a download it did not start.

Some websites, such as Springer, have a download button that makes Firefox save the PDF itself, in `Downloads` under the website's own file name; the extension cannot copy such a transfer, which Firefox reports as `PDF transfer stopped: Invalid request ID`. When the extension already saved a copy for the row, it keeps it and only mentions the stopped transfer in the log. Otherwise it downloads the PDF's address once more into the download folder, after checking it against robots.txt, and records `SUCCESS (downloaded by hand)`; Firefox's own copy stays in `Downloads`. When robots.txt disallows the address, as the robots.txt of a university's proxy often does, the *pdf download* cell shows `ACCESS_ERROR (not downloaded again, blocked by robots.txt)` with the PDF's address as a link: clicking it opens the PDF in a watched tab, where the extension can copy it. Each address is downloaded again at most once.

### Known limitations

* This browser extension only works with the Firefox web browser
* One DOI is processed at a time. Starting a new DOI or DOI list while another is still being processed stops the first one.
* When a button (not a link) opens the PDF in a new tab, the extension does not capture it; the capture is reported as failed after 15 seconds.
* When the same DOI is processed twice, the second run overwrites the first run's table cells only where it records something new.
* robots.txt files are kept for 24 hours (10 minutes when they could not be read), so changes to a website's robots.txt may take a day to have effect.
* When a page moves on by itself (with a script or a meta refresh) to a page that robots.txt disallows, Firefox stays on the first page.
* Downloading by hand was tested with ScienceDirect only. Websites that send the PDF in another way, for example inside their own page or with their own PDF viewer, may not be recorded.
* Firefox may open a saved PDF in a new tab (setting: Settings, Applications, Portable Document Format), which moves the status tab out of view.
* The check for PDFs that are already saved saves and removes two empty test files per DOI. When Firefox is set to show its downloads panel for every download, the panel may briefly show them.

## Evaluation

The extension was compared to [Zotero](https://www.zotero.org/) (version 8.0.4) and [UnpaywallPDFDownloader](https://github.com/lixuliu/UnpaywallPDFDownloader) with respect to retrieving a PDF provided a DOI for fourteen DOIs representing papers from different publishers (test date 20260323). Zotero found six PDFs (43%) via the "Find Full Text" menu option while the extension was able to retrieve seven PDFs (50%). The only difference between the two methods involved Zotero being identified as a robot by the target website and successively being refused access to the PDF file. The test did not involve logging in to websites so PDFs behind paywalls were inaccessible to both approaches. The combination of five plugins of the doi-downloader outperformed the two approaches with nine successful downloads (64%). UnpaywallPDFDownloader only retrieved four PDFs (29%).

| DOI                               | Publisher/Journal       | Zotero | This extension | doi-downloader | Unpaywall |
|-----------------------------------|-------------------------|:------:|:--------------:|:--------------:|:---------:|
| 10.1613/jair.49                   | jair.org                |   +    |       +        |       +        |     +     |
| 10.1038/s41586-025-10047-5        | nature.com              |   +    |       +        |       +        |     -     |
| 10.3390/electronics15040795       | mdpi.com                |   +    |       +        |       -        |     +     |
| 10.3389/fpsyt.2025.1739639        | frontiersin.com         |   +    |       +        |       +        |     +     |
| 10.4236/jhrss.2026.141006         | scirp.com               |   +    |       +        |       +        |     -     |
| 10.3897/aiep.51.63489             | pensoft.com             |   +    |       +        |       +        |     -     |
| 10.1016/j.nlp.2026.100202         | sciencedirectassets.com |   -    |       +        |       -        |     -     |
| 10.1177/0022002714560349          | sagepub.com             |   -    |       -        |       +        |     -     |
| 10.1007/s10198-013-0496-x         | springer.com            |   -    |       -        |       -        |     -     |
| 10.1111/j.1465-7295.2010.00309.x  | wiley.com               |   -    |       -        |       +        |     -     |
| 10.1016/j.econlet.2009.08.024     | sciencedirect.com       |   -    |       -        |       +        |     +     |
| 10.1093/ei/cb1001                 | wiley.com               |   -    |       -        |       +        |     -     |
| 10.2174/2213476X07666200423081738 | bethamscience.com       |   -    |       -        |       -        |     -     |
| 10.1504/EJIM.2025.150039          | inderscience.com        |   -    |       -        |       -        |     -     |

## Running the tests

The extension's unit tests use [Jest](https://jestjs.io) and require [Node.js](https://nodejs.org). Run them from this directory (firefox):

```bash
npm install             # first time only
npm test
npm run test:coverage   # the tests with a coverage report
```

## Code sequence diagram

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

| Source                                                                        |     | Target                            | Task                                    |
|-------------------------------------------------------------------------------|-----|-----------------------------------|-----------------------------------------|
| background: startJob                                                          | ->> | status tab                        | Open status tab, seed row               |
| content-script: runStoredJob                                                  | ->> | background: recordContentProgress | Record "Page loaded"                    |
| content-script: followPdfLinkOrButton                                         | ->> | background: recordContentProgress | Record "Link found/not found"           |
| background: handleResponseHeaders, handleCaptureTimeout, closePreviousCapture | ->> | background: recordCapture         | Record "Captured result"                |
| background: processIncomingPdfData, processDownloadChange                     | ->> | background: recordDownload        | Record "Saved file"                     |
| background: checkPageRequest                                                  | ->> | background: recordProgressStage   | Record "Blocked by robots.txt"          |
| background: recordProgressStage                                               | ->> | status tab                        | Send updated table (sendProgressUpdate) |

## Links

* Icon source: [Google icons](https://fonts.google.com/icons)
