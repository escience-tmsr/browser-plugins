# TMSR DOI Downloader: Browser Plugin

TMSR DOI Downloader helps you to download and collect PDFs of research papers. The browser plugin supports using an institutional login to access the PDFs.

## 0. Prerequisite

TMSR DOI Downloader currently works only with the Firefox web browser. We are working on a version for Microsoft Edge. For now:

* Download, install and start the [Firefox web browser](https://www.firefox.com/en-US/download)

## 1. Installation

These steps assume that Firefox is installed on your computer

1. Download the zip file with the latest release of the software:
   https://github.com/escience-tmsr/browser-plugins/releases/download/v5.0/tmsr-doi-downloader-5.0.zip
2. In Firefox, enter `about:debugging` in the address bar
3. Click on "This Firefox" in the top left
4. Click on "Load Temporary Add-on..." on the right
5. A file browser will open: select the downloaded zip file
6. You should now see a new add-on: "TMSR DOI Downloader"

Firefox removes the extension when it closes, so steps 2-5 need to
be repeated after each restart of Firefox

## 2. Usage

These steps assume that you have installed the TMSR DOI Downloader extension in Firefox

### 2.1. Downloading a single PDF

1. In Firefox, click on the puzzle icon in the top right (Extensions)
2. Next, click on "TMSR DOI Downloader"
3. A new web page will open
4. (Optional) Click on the download folder (Downloads/tmsr...) to change it
5. Click on the "Show details" button
6. Click on the "Process single DOI" button
7. Enter a DOI in the box that opens (for example: 10.1613/jair.49)
8. The software will fetch the PDF related to the DOI, which takes some time
9. The PDF file will be stored in the selected download folder

### 2.2. Downloading multiple PDFs

1. Create a text file with one DOI per line (for example: [doi-list.txt](doi-list.txt))
2. In Firefox, click on the puzzle icon in the top right (Extensions)
3. Next, click on "TMSR DOI Downloader"
4. A new web page will open
5. (Optional) Click on the download folder (Downloads/tmsr...) to change it
6. Press the button "Process DOI list"
7. A file browser will open: select the text file with DOIs
8. The software will fetch the PDFs related to the DOIs, which takes some time
9. A status line shows the DOI being processed, the number of PDFs downloaded and the time
10. When all DOIs have been processed, the status line will start with "Finished"
11. The PDF files will be stored in the selected download folder
12. DOIs with existing PDF files will be skipped

## 3. Tips

### 3.1. When a download process fails

A download process may fail because of a block by a website. In that case you may help:

1. Switch to the details view ("Show details") and find the DOI that failed
2. Click on the right-most link in the corresponding table row
3. A new tab will open
4. Try to access and download the PDF via this tab
5. When you get asked for your institutional credentials, please log in
6. The PDF will be stored in the selected download folder
7. The progress table will create a new row with "SUCCESS" for this DOI
8. Extra actions might be necessary until "SUCCESS" appears in the "pdf download" column
9. A check mark (✓) left of a link indicates that the link has been clicked

### 3.2. Overview of the downloaded PDFs

1. When you are finished, click on "Download Progress CSV"
2. A CSV file with the process results will be saved in your download folder
3. It is a table with the name of the PDF including its full path for each DOI
4. DOIs for which no PDF was found, have an empty string as file name

### 3.3. Decluttering the table

In the details view, the process creates a row for each download attempt.
Rows related to the same DOI might become separated. In that case:

1. Click on "Reorganize table"
2. The table rows related to the same DOIs are grouped together
3. Row groups with successful downloads move up
4. Row groups with unsuccessful downloads move down

This makes it easier to see which DOIs could benefit from manual assistance:
the ones at the bottom of the table

### 3.4. Paper metadata

In the details view, hovering the mouse pointer over a DOI in the table
will reveal the title, the authors and the year of the paper. This
information will also be available in the downloaded progress CSV file.

### 3.5. Stopping and continuing the download process

You can always stop a running download process by pressing the "Stop" button
next to the status line. If you are processing a DOI list, processing the
current DOI and the rest of the list will be stopped. Pressing the "Continue"
button continues the list with the DOI that was stopped. Starting a new list
or a single DOI replaces the stopped list, which then cannot be continued.

## 4. Code

The JavaScript code of the browser plugin can be found in the [firefox](firefox) directory

---

*AI involvement in this project is declared in
[aidecl.yaml](./aidecl.yaml) following the
[AI Declaration Format](https://ai-declaration.org).*
