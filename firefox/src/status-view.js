// this file is loaded by the status page and the background scripts,
// but only the status page shows the progress table and the log
const STATUS_VIEW_PAGE = "status-view.html";
const PROGRESS_ELEMENT_ID = "progress";
const LOG_ELEMENT_ID = "log";
const COUNT_ID_SUFFIX = "-count";
const NEW_ENTRIES_ID_SUFFIX = "-new";
const SCROLLED_CLASS = "scrolled";
// allows for fractional scroll positions
const SCROLL_BOTTOM_TOLERANCE_PX = 5;
const PROGRESS_TABLE_MESSAGE_TYPE = "progress-update";
const LOG_LINE_MESSAGE_TYPE = "status";
const PROGRESS_REQUEST_MESSAGE_TYPE = "get-progress";
const WATCH_MANUAL_TAB_MESSAGE_TYPE = "watch-manual-tab";
const SAVE_PROGRESS_CSV_MESSAGE_TYPE = "save-progress-csv";
const START_JOB_MESSAGE_TYPE = "start-job";
const PROCESS_SINGLE_DOI_BUTTON_ID = "process-single-doi";
const DOI_PROMPT_TEXT = "DOI to process, such as 10.1613/jair.49:";
const MISSING_DOI_TEXT = "Please enter a DOI.";
const START_DOI_LIST_MESSAGE_TYPE = "start-doi-list";
const DOI_LIST_BUSY_STATE = "busy";
const DOI_LIST_FINISHED_STATE = "finished";
const DOI_LIST_STOPPED_STATE = "stopped";
const STOP_DOI_LIST_MESSAGE_TYPE = "stop-doi-list";
const RESUME_DOI_LIST_MESSAGE_TYPE = "resume-doi-list";
const CSV_BUTTON_ID = "progress-csv";
const REORGANIZE_PROGRESS_MESSAGE_TYPE = "reorganize-progress-table";
const REORGANIZE_BUTTON_ID = "reorganize-progress";
const DOI_LIST_BUTTON_ID = "doi-list";
const DOI_LIST_FILE_INPUT_ID = "doi-list-file";
const STOP_DOI_LIST_BUTTON_ID = "stop-doi-list";
const CONTINUE_DOI_LIST_BUTTON_ID = "continue-doi-list";
// the simple view has its own Stop and Continue buttons, next to the list's status
const LIST_STOP_BUTTON_ID = "list-stop";
const LIST_CONTINUE_BUTTON_ID = "list-continue";
const DOI_LIST_LINE_BREAK_PATTERN = /\r\n|\r|\n/;
const DOI_LIST_COMMENT_START = "#";
const GET_DOWNLOAD_FOLDER_MESSAGE_TYPE = "get-download-folder";
const SET_DOWNLOAD_FOLDER_MESSAGE_TYPE = "set-download-folder";
const DOWNLOAD_FOLDER_BUTTON_ID = "download-folder";
const DOWNLOADS_FOLDER_PREFIX = "Downloads/";
const DOWNLOAD_FOLDER_PROMPT_TEXT = "Folder in Downloads for the PDFs and the CSV:";
const ILLEGAL_FOLDER_NAME_TEXT = `Illegal name. ${DOWNLOAD_FOLDER_PROMPT_TEXT}`;
const PRIMARY_MOUSE_BUTTON = 0;
const MIDDLE_MOUSE_BUTTON = 1;
const EMPTY_TAB_URL = "about:blank";
const SHOWN_PARTS_SELECT_ID = "shown-parts";
const SHOW_DETAILS_BUTTON_ID = "show-details";
const SIMPLE_VIEW_CLASS = "simple-view";
const SIMPLE_VIEW_CHOICE = "simple";
const DEFAULT_DETAILS_CHOICE = "both";
const PANE_CLASS = "pane";
const SHOWN_PARTS_CHOICES = {
  both: [PROGRESS_ELEMENT_ID, LOG_ELEMENT_ID],
  [PROGRESS_ELEMENT_ID]: [PROGRESS_ELEMENT_ID],
  [LOG_ELEMENT_ID]: [LOG_ELEMENT_ID],
};
// the class that progress-table.js gives the DOI cells of a DOI with a saved PDF
const DOI_WITH_PDF_CLASS = "status-success";
const ENTRY_KINDS = {
  [PROGRESS_ELEMENT_ID]: {
    singularName: "row", pluralName: "rows", countEntries: countTableBodyRows, listHeadingCounts: listDoiCounts,
  },
  [LOG_ELEMENT_ID]: {
    singularName: "line", pluralName: "lines", countEntries: countLogLines, listHeadingCounts: listLogLineCount,
  },
};

const seenEntryCounts = { [PROGRESS_ELEMENT_ID]: 0, [LOG_ELEMENT_ID]: 0 };

// openOrFocusStatusTab is an entry point function
async function openOrFocusStatusTab() {
  const statusPageUrl = browser.runtime.getURL(STATUS_VIEW_PAGE);
  const statusTab = await findTabWithUrl(statusPageUrl);
  if (statusTab) {
    return focusTab(statusTab);
  } else {
    return browser.tabs.create({ url: statusPageUrl });
  }
}

async function findTabWithUrl(tabUrl) {
  const openTabs = await browser.tabs.query({});
  return openTabs.find((openTab) => openTab.url === tabUrl);
}

async function focusTab(openTab) {
  await browser.windows.update(openTab.windowId, { focused: true });
  return browser.tabs.update(openTab.id, { active: true });
}

// handleStatusViewMessage is an entry point function
function handleStatusViewMessage(statusViewMessage) {
  if (statusViewMessage?.type === PROGRESS_TABLE_MESSAGE_TYPE) {
    replaceProgressTable(statusViewMessage.html);
  } else if (statusViewMessage?.type === LOG_LINE_MESSAGE_TYPE) {
    appendLogLine(statusViewMessage.text);
  }
}

function replaceProgressTable(tableHtml) {
  const progressArea = findScrollArea(PROGRESS_ELEMENT_ID);
  const tableNodes = parseHtmlNodes(tableHtml);
  updateAndFollowBottom(progressArea, () => progressArea.replaceChildren(...tableNodes));
}

function findScrollArea(scrollAreaId) {
  return document.getElementById(scrollAreaId);
}

function parseHtmlNodes(htmlText) {
  return new DOMParser().parseFromString(htmlText, "text/html").body.childNodes;
}

// a viewer who has scrolled up keeps their position, and the new entries are counted on a button
function updateAndFollowBottom(scrollArea, applyUpdate) {
  const wasAtBottom = isScrolledToBottom(scrollArea);
  applyUpdate();
  if (wasAtBottom) {
    scrollToBottom(scrollArea);
  }
  refreshIndicators(scrollArea);
}

function isScrolledToBottom(scrollArea) {
  return measureHiddenHeightBelow(scrollArea) <= SCROLL_BOTTOM_TOLERANCE_PX;
}

function measureHiddenHeightBelow(scrollArea) {
  return scrollArea.scrollHeight - scrollArea.scrollTop - scrollArea.clientHeight;
}

function scrollToBottom(scrollArea) {
  scrollArea.scrollTop = scrollArea.scrollHeight - scrollArea.clientHeight;
}

function refreshIndicators(scrollArea) {
  setHeadingText(scrollArea);
  updateScrolledShadow(scrollArea);
  if (isScrolledToBottom(scrollArea)) {
    markEntriesAsSeen(scrollArea);
  }
  updateNewEntriesButton(scrollArea);
}

function setHeadingText(scrollArea) {
  const headingCounts = getEntryKind(scrollArea).listHeadingCounts(scrollArea);
  findHeadingCountElement(scrollArea).textContent = `(${headingCounts.join(", ")})`;
}

function findHeadingCountElement(scrollArea) {
  return document.getElementById(scrollArea.id + COUNT_ID_SUFFIX);
}

function formatEntriesLabel(scrollArea, entryCount, labelPrefix = "") {
  return `${entryCount} ${labelPrefix}${chooseEntryName(scrollArea, entryCount)}`;
}

function chooseEntryName(scrollArea, entryCount) {
  const entryKind = getEntryKind(scrollArea);
  return entryCount === 1 ? entryKind.singularName : entryKind.pluralName;
}

function getEntryKind(scrollArea) {
  return ENTRY_KINDS[scrollArea.id];
}

function countEntries(scrollArea) {
  return getEntryKind(scrollArea).countEntries(scrollArea);
}

function countTableBodyRows(progressArea) {
  return progressArea.querySelectorAll("tbody tr").length;
}

// a DOI with more than one row, or with more than one saved PDF, counts once
function listDoiCounts(progressArea) {
  const doiCells = [...progressArea.querySelectorAll("tbody tr")].map((tableRow) => tableRow.cells[0]);
  const doiCellsWithPdf = doiCells.filter((doiCell) => doiCell.classList.contains(DOI_WITH_PDF_CLASS));
  return [formatDoiCount(countDistinctTexts(doiCells)), `${countDistinctTexts(doiCellsWithPdf)} with PDF`];
}

function formatDoiCount(doiCount) {
  return `${doiCount} ${doiCount === 1 ? "DOI" : "DOIs"}`;
}

function countDistinctTexts(tableCells) {
  return new Set(tableCells.map((tableCell) => tableCell.textContent)).size;
}

function listLogLineCount(logArea) {
  return [formatEntriesLabel(logArea, countLogLines(logArea))];
}

function countLogLines(logArea) {
  return logArea.children.length;
}

// the scroll box around the area does not scroll, so its shadow stays under the heading
function updateScrolledShadow(scrollArea) {
  const scrollBox = scrollArea.parentElement;
  scrollBox.classList.toggle(SCROLLED_CLASS, isScrolledDownFromTop(scrollArea));
}

function isScrolledDownFromTop(scrollArea) {
  return scrollArea.scrollTop > 0;
}

function markEntriesAsSeen(scrollArea) {
  seenEntryCounts[scrollArea.id] = countEntries(scrollArea);
}

function updateNewEntriesButton(scrollArea) {
  const newEntriesButton = findNewEntriesButton(scrollArea);
  const unseenEntryCount = countUnseenNewEntries(scrollArea);
  newEntriesButton.hidden = unseenEntryCount === 0;
  newEntriesButton.textContent = `▼ ${formatEntriesLabel(scrollArea, unseenEntryCount, "new ")}`;
}

function findNewEntriesButton(scrollArea) {
  return document.getElementById(scrollArea.id + NEW_ENTRIES_ID_SUFFIX);
}

// a replaced progress table can have fewer rows than were seen
function countUnseenNewEntries(scrollArea) {
  return Math.max(0, countEntries(scrollArea) - seenEntryCounts[scrollArea.id]);
}

function appendLogLine(lineText) {
  const logArea = findScrollArea(LOG_ELEMENT_ID);
  const logLine = createLogLine(lineText);
  updateAndFollowBottom(logArea, () => logArea.appendChild(logLine));
}

function createLogLine(lineText) {
  const logLine = document.createElement("div");
  logLine.textContent = lineText;
  return logLine;
}

// initStatusView is an entry point function
function initStatusView() {
  for (const scrollAreaId of Object.keys(ENTRY_KINDS)) {
    watchScrolling(findScrollArea(scrollAreaId));
  }
  watchLinkClicks(findScrollArea(PROGRESS_ELEMENT_ID));
  document.getElementById(CSV_BUTTON_ID).addEventListener("click", requestProgressCsvSave);
  document.getElementById(REORGANIZE_BUTTON_ID).addEventListener("click", requestProgressReorganization);
  document.getElementById(PROCESS_SINGLE_DOI_BUTTON_ID).addEventListener("click", () => askForDoi(DOI_PROMPT_TEXT));
  watchDoiListButtons(document.getElementById(DOI_LIST_FILE_INPUT_ID));
  const folderButton = document.getElementById(DOWNLOAD_FOLDER_BUTTON_ID);
  watchDownloadFolderButton(folderButton);
  watchShownPartsChoice(document.getElementById(SHOWN_PARTS_SELECT_ID));
  browser.runtime.onMessage.addListener(handleStatusViewMessage);
  return Promise.all([requestCurrentProgress(), requestDownloadFolder(folderButton)]);
}

function watchScrolling(scrollArea) {
  scrollArea.addEventListener("scroll", () => refreshIndicators(scrollArea));
  findNewEntriesButton(scrollArea).addEventListener("click", () => jumpToBottom(scrollArea));
  refreshIndicators(scrollArea);
}

function jumpToBottom(scrollArea) {
  scrollToBottom(scrollArea);
  refreshIndicators(scrollArea);
}

// the table is replaced on every update, so the clicks are watched on the area around it
function watchLinkClicks(progressArea) {
  progressArea.addEventListener("click", openClickedLinkInWatchedTab);
  progressArea.addEventListener("auxclick", openClickedLinkInWatchedTab);
}

// the background can only watch a tab whose id it knows, so the status tab opens the link itself
function openClickedLinkInWatchedTab(clickEvent) {
  const clickedLink = clickEvent.target.closest("a");
  if (clickedLink !== null && isOpeningClick(clickEvent)) {
    clickEvent.preventDefault();
    return openWatchedTab(clickedLink, isBackgroundClick(clickEvent));
  }
}

function isOpeningClick(clickEvent) {
  return clickEvent.button === PRIMARY_MOUSE_BUTTON || clickEvent.button === MIDDLE_MOUSE_BUTTON;
}

// a middle click or a Ctrl+click opens a link in the background, as the browser would
function isBackgroundClick(clickEvent) {
  return clickEvent.button === MIDDLE_MOUSE_BUTTON || clickEvent.ctrlKey || clickEvent.metaKey;
}

// the tab starts empty, so the background watches it before the clicked page can send a PDF
async function openWatchedTab(clickedLink, opensInBackground) {
  const watchedTab = await browser.tabs.create({ url: EMPTY_TAB_URL, active: !opensInBackground });
  await browser.runtime.sendMessage(createWatchMessage(watchedTab.id, clickedLink));
  return browser.tabs.update(watchedTab.id, { url: clickedLink.href });
}

function createWatchMessage(tabId, clickedLink) {
  const tableRow = clickedLink.closest("tr");
  return {
    type: WATCH_MANUAL_TAB_MESSAGE_TYPE,
    tabId,
    doi: tableRow.dataset.doi,
    pageNumber: tableRow.dataset.pageNumber,
    clickedUrl: clickedLink.href,
  };
}

// the background saves the file, so it can put it in the session's folder
function requestProgressCsvSave() {
  return browser.runtime.sendMessage({ type: SAVE_PROGRESS_CSV_MESSAGE_TYPE })
    .catch(() => appendLogLine("Could not save the progress table as CSV."));
}

function requestProgressReorganization() {
  return browser.runtime.sendMessage({ type: REORGANIZE_PROGRESS_MESSAGE_TYPE })
    .then(showReorganizedProgressTable)
    .catch(() => appendLogLine("Could not reorganize the progress table."));
}

// the unseen rows have moved up among the other rows, so the button would no longer point at them
function showReorganizedProgressTable(progressResponse) {
  showReceivedProgressTable(progressResponse);
  forgetUnseenEntries(findScrollArea(PROGRESS_ELEMENT_ID));
}

function forgetUnseenEntries(scrollArea) {
  markEntriesAsSeen(scrollArea);
  updateNewEntriesButton(scrollArea);
}

// Firefox's input box gives null for Cancel, which asks nothing more
function askForDoi(promptText) {
  const promptAnswer = prompt(promptText, "");
  if (promptAnswer !== null) {
    return startAnsweredDoi(promptAnswer.trim());
  }
}

// an empty answer opens the input box again
function startAnsweredDoi(enteredDoi) {
  if (enteredDoi !== "") {
    return requestDoiStart(enteredDoi);
  } else {
    return askForDoi(MISSING_DOI_TEXT);
  }
}

// the background reports an invalid DOI in the log itself
function requestDoiStart(enteredDoi) {
  return browser.runtime.sendMessage({ type: START_JOB_MESSAGE_TYPE, doi: enteredDoi }).catch(() => {});
}

// a file dialog is opened through a hidden file input
function watchDoiListButtons(doiListFileInput) {
  document.getElementById(DOI_LIST_BUTTON_ID).addEventListener("click", () => doiListFileInput.click());
  doiListFileInput.addEventListener("change", () => startChosenDoiList(doiListFileInput));
  document.getElementById(STOP_DOI_LIST_BUTTON_ID).addEventListener("click", requestDoiListStop);
  document.getElementById(LIST_STOP_BUTTON_ID).addEventListener("click", requestDoiListStop);
  document.getElementById(CONTINUE_DOI_LIST_BUTTON_ID).addEventListener("click", requestDoiListResume);
  document.getElementById(LIST_CONTINUE_BUTTON_ID).addEventListener("click", requestDoiListResume);
}

// an emptied file input lets the same file be chosen again
async function startChosenDoiList(doiListFileInput) {
  const [doiListFile] = doiListFileInput.files;
  const doiListText = await doiListFile.text();
  doiListFileInput.value = "";
  return requestDoiListStart(readDoiLines(doiListText));
}

// the background cleans the DOIs and skips the duplicates
function readDoiLines(doiListText) {
  return doiListText
    .split(DOI_LIST_LINE_BREAK_PATTERN)
    .map((doiLine) => doiLine.trim())
    .filter((doiLine) => doiLine !== "" && !doiLine.startsWith(DOI_LIST_COMMENT_START));
}

function requestDoiListStart(listedDois) {
  return browser.runtime.sendMessage({ type: START_DOI_LIST_MESSAGE_TYPE, dois: listedDois })
    .catch(() => appendLogLine("Could not start the DOI list."));
}

function requestDoiListStop() {
  return browser.runtime.sendMessage({ type: STOP_DOI_LIST_MESSAGE_TYPE })
    .catch(() => appendLogLine("Could not stop the DOI list."));
}

function requestDoiListResume() {
  return browser.runtime.sendMessage({ type: RESUME_DOI_LIST_MESSAGE_TYPE })
    .catch(() => appendLogLine("Could not continue the DOI list."));
}

// the field's text is used when the field is left or Enter is pressed, not while it is being typed
// the input box starts with the folder in use, so it is easy to change a little
function watchDownloadFolderButton(folderButton) {
  folderButton.addEventListener("click", () => askForDownloadFolder(folderButton, DOWNLOAD_FOLDER_PROMPT_TEXT,
                                                                    folderButton.dataset.folderName));
}

// Firefox's input box gives null for Cancel, which leaves the folder as it is
function askForDownloadFolder(folderButton, promptText, proposedFolderName) {
  const promptAnswer = prompt(promptText, proposedFolderName ?? "");
  if (promptAnswer !== null) {
    return requestDownloadFolderChange(folderButton, promptAnswer);
  }
}

// the background checks the name, and answers with the folder in use, which is the old one for a refused name
function requestDownloadFolderChange(folderButton, requestedFolderName) {
  return browser.runtime.sendMessage({ type: SET_DOWNLOAD_FOLDER_MESSAGE_TYPE, folderName: requestedFolderName })
    .then((folderResponse) => showChosenDownloadFolder(folderButton, requestedFolderName, folderResponse))
    .catch(() => appendLogLine("Could not change the download folder."));
}

// a refused name opens the input box again, with the refused name to correct
function showChosenDownloadFolder(folderButton, requestedFolderName, folderResponse) {
  showDownloadFolder(folderButton, folderResponse);
  if (!folderResponse.folderNameAccepted) {
    return askForDownloadFolder(folderButton, ILLEGAL_FOLDER_NAME_TEXT, requestedFolderName);
  }
}

// the page opens in the simple view, which hides the table, the log and the buttons that work on them;
// Show details brings back the parts that were shown before
function watchShownPartsChoice(shownPartsSelect) {
  shownPartsSelect.addEventListener("change", () => applyShownPartsChoice(shownPartsSelect));
  document.getElementById(SHOW_DETAILS_BUTTON_ID).addEventListener("click", () => showDetails(shownPartsSelect));
}

function applyShownPartsChoice(shownPartsSelect) {
  if (shownPartsSelect.value !== SIMPLE_VIEW_CHOICE) {
    shownPartsSelect.dataset.detailsChoice = shownPartsSelect.value;
    showChosenParts(shownPartsSelect.value);
  } else {
    document.body.classList.add(SIMPLE_VIEW_CLASS);
  }
}

function showDetails(shownPartsSelect) {
  document.body.classList.remove(SIMPLE_VIEW_CLASS);
  shownPartsSelect.value = shownPartsSelect.dataset.detailsChoice ?? DEFAULT_DETAILS_CHOICE;
  jumpToNewestEntries();
}

// the table and the log had no height while they were hidden, so they start at their newest entries
function jumpToNewestEntries() {
  for (const scrollAreaId of Object.keys(ENTRY_KINDS)) {
    jumpToBottom(findScrollArea(scrollAreaId));
  }
}

// a hidden part keeps receiving its rows or lines, so it is complete when it is shown again
function showChosenParts(shownPartsChoice) {
  const chosenAreaIds = SHOWN_PARTS_CHOICES[shownPartsChoice];
  for (const scrollAreaId of Object.keys(ENTRY_KINDS)) {
    showOrHidePart(findScrollArea(scrollAreaId), chosenAreaIds.includes(scrollAreaId));
  }
}

// a hidden part has no height to keep a scroll position in, so a part shown again starts at its newest entries
function showOrHidePart(scrollArea, isChosen) {
  const pane = scrollArea.closest(`.${PANE_CLASS}`);
  const wasHidden = pane.hidden;
  pane.hidden = !isChosen;
  if (wasHidden && isChosen) {
    jumpToBottom(scrollArea);
  }
}

// without an answer from the background, the button shows only Downloads
function requestDownloadFolder(folderButton) {
  return browser.runtime.sendMessage({ type: GET_DOWNLOAD_FOLDER_MESSAGE_TYPE })
    .then((folderResponse) => showDownloadFolder(folderButton, folderResponse))
    .catch(() => {});
}

// a long name is cut off on the button, so the tooltip shows it in full
function showDownloadFolder(folderButton, folderResponse) {
  const folderPath = DOWNLOADS_FOLDER_PREFIX + folderResponse.downloadFolder;
  folderButton.dataset.folderName = folderResponse.downloadFolder;
  folderButton.textContent = `📁 ${folderPath}`;
  folderButton.title = `The PDFs and the CSV are saved in ${folderPath}; click to change the folder`;
}

// a reopened status tab shows the current table without waiting for the next update;
// without an answer from the background, the table stays empty
function requestCurrentProgress() {
  return browser.runtime.sendMessage({ type: PROGRESS_REQUEST_MESSAGE_TYPE })
    .then(showReceivedProgressTable)
    .catch(() => {});
}

function showReceivedProgressTable(progressResponse) {
  if (progressResponse?.html) {
    replaceProgressTable(progressResponse.html);
  }
}

/* istanbul ignore next */
if (typeof module !== "undefined") {
  module.exports = {
    STATUS_VIEW_PAGE, PROGRESS_ELEMENT_ID, LOG_ELEMENT_ID, COUNT_ID_SUFFIX, NEW_ENTRIES_ID_SUFFIX, SCROLLED_CLASS,
    SCROLL_BOTTOM_TOLERANCE_PX, WATCH_MANUAL_TAB_MESSAGE_TYPE, EMPTY_TAB_URL, SAVE_PROGRESS_CSV_MESSAGE_TYPE,
    CSV_BUTTON_ID, REORGANIZE_PROGRESS_MESSAGE_TYPE, REORGANIZE_BUTTON_ID, START_DOI_LIST_MESSAGE_TYPE,
    STOP_DOI_LIST_MESSAGE_TYPE, DOI_LIST_BUTTON_ID, DOI_LIST_FILE_INPUT_ID,
    STOP_DOI_LIST_BUTTON_ID, LIST_STOP_BUTTON_ID, CONTINUE_DOI_LIST_BUTTON_ID, LIST_CONTINUE_BUTTON_ID,
    RESUME_DOI_LIST_MESSAGE_TYPE, START_JOB_MESSAGE_TYPE, PROCESS_SINGLE_DOI_BUTTON_ID, DOI_PROMPT_TEXT,
    MISSING_DOI_TEXT,
    GET_DOWNLOAD_FOLDER_MESSAGE_TYPE, SET_DOWNLOAD_FOLDER_MESSAGE_TYPE, DOWNLOAD_FOLDER_BUTTON_ID, DOWNLOAD_FOLDER_PROMPT_TEXT,
    ILLEGAL_FOLDER_NAME_TEXT, SHOWN_PARTS_SELECT_ID, DOI_LIST_BUSY_STATE, DOI_LIST_FINISHED_STATE, DOI_LIST_STOPPED_STATE,
    SHOW_DETAILS_BUTTON_ID, SIMPLE_VIEW_CLASS, SIMPLE_VIEW_CHOICE, PROGRESS_TABLE_MESSAGE_TYPE,
    PROGRESS_REQUEST_MESSAGE_TYPE,
    openOrFocusStatusTab, handleStatusViewMessage, initStatusView, formatDoiCount,
  };
}
/* istanbul ignore next */
if (typeof document !== "undefined" && document.getElementById(PROGRESS_ELEMENT_ID)) {
  initStatusView();
}
