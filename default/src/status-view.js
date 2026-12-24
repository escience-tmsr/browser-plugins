// this file is loaded by the status page, the popup and the background scripts,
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
const PROGRESS_CSV_REQUEST_MESSAGE_TYPE = "get-progress-csv";
const CSV_BUTTON_ID = "progress-csv";
const CSV_FILE_NAME_PREFIX = "doi-progress-";
const CSV_FILE_TYPE = "text/csv";
// Firefox reads the file from its temporary address after the click
const CSV_URL_LIFETIME_MS = 30000;
const PRIMARY_MOUSE_BUTTON = 0;
const MIDDLE_MOUSE_BUTTON = 1;
const EMPTY_TAB_URL = "about:blank";
const ENTRY_KINDS = {
  [PROGRESS_ELEMENT_ID]: { singularName: "row", pluralName: "rows", countEntries: countTableBodyRows },
  [LOG_ELEMENT_ID]: { singularName: "line", pluralName: "lines", countEntries: countLogLines },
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
  findHeadingCountElement(scrollArea).textContent = `(${formatEntriesLabel(scrollArea, countEntries(scrollArea))})`;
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
  document.getElementById(CSV_BUTTON_ID).addEventListener("click", downloadProgressCsv);
  browser.runtime.onMessage.addListener(handleStatusViewMessage);
  return requestCurrentProgress();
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

async function downloadProgressCsv() {
  const csvResponse = await browser.runtime.sendMessage({ type: PROGRESS_CSV_REQUEST_MESSAGE_TYPE }).catch(() => null);
  if (csvResponse?.csv) {
    saveCsvFile(csvResponse.csv, createCsvFileName(new Date()));
  } else {
    appendLogLine("Could not get the progress table as CSV.");
  }
}

// a link with a download attribute lets Firefox save the file like any other download
function saveCsvFile(csvText, csvFileName) {
  const csvUrl = URL.createObjectURL(new Blob([csvText], { type: CSV_FILE_TYPE }));
  const downloadLink = document.createElement("a");
  downloadLink.href = csvUrl;
  downloadLink.download = csvFileName;
  downloadLink.click();
  setTimeout(() => URL.revokeObjectURL(csvUrl), CSV_URL_LIFETIME_MS);
}

function createCsvFileName(downloadDate) {
  const dateParts = [downloadDate.getFullYear(), downloadDate.getMonth() + 1, downloadDate.getDate()];
  return `${CSV_FILE_NAME_PREFIX}${dateParts.map((datePart) => String(datePart).padStart(2, "0")).join("-")}.csv`;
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
    SCROLL_BOTTOM_TOLERANCE_PX, WATCH_MANUAL_TAB_MESSAGE_TYPE, EMPTY_TAB_URL, PROGRESS_CSV_REQUEST_MESSAGE_TYPE,
    CSV_BUTTON_ID, CSV_URL_LIFETIME_MS,
    openOrFocusStatusTab, handleStatusViewMessage, initStatusView,
  };
}
/* istanbul ignore next */
if (typeof document !== "undefined" && document.getElementById(PROGRESS_ELEMENT_ID)) {
  initStatusView();
}
