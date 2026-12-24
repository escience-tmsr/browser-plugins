// Show the progress of the DOI list in the status tab's simple view, as a status line;
// the tab's title shows the same state, so it can be seen from another tab; the Stop button shows only while
// the list is busy, and the Continue button only after a stop
// PROGRESS_TABLE_MESSAGE_TYPE, PROGRESS_REQUEST_MESSAGE_TYPE, DOI_LIST_BUSY_STATE, DOI_LIST_FINISHED_STATE and
// DOI_LIST_STOPPED_STATE are defined in src/status-view.js, loaded before this file by status-view.html
// calls to functions preceded by self involve functions defined in src/status-view.js
const LIST_STATUS_ID = "list-status";
const STATUS_TAB_TITLE = "DOI progress";
const NO_LIST_TEXT = "Choose a DOI list to start";
const LIST_TIMER_INTERVAL_MS = 1000;
const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const LIST_STATE_DISPLAYS = {
  [DOI_LIST_BUSY_STATE]: { stateIcon: "⏳", describeList: describeBusyList },
  [DOI_LIST_FINISHED_STATE]: { stateIcon: "✅", describeList: describeFinishedList },
  [DOI_LIST_STOPPED_STATE]: { stateIcon: "⏹", describeList: describeStoppedList },
};

let listTimerId = null;

// initSimpleView is an entry point function
// each table update also carries the list's summary, so a PDF downloaded by hand later is counted too
function initSimpleView() {
  browser.runtime.onMessage.addListener(handleSimpleViewMessage);
  return requestDoiListSummary();
}

function handleSimpleViewMessage(simpleViewMessage) {
  if (simpleViewMessage?.type === PROGRESS_TABLE_MESSAGE_TYPE) {
    showDoiListSummary(simpleViewMessage.doiList ?? null);
  }
}

// without an answer from the background, the view keeps asking for a list
function requestDoiListSummary() {
  return browser.runtime.sendMessage({ type: PROGRESS_REQUEST_MESSAGE_TYPE })
    .then((progressResponse) => showDoiListSummary(progressResponse?.doiList ?? null))
    .catch(() => {});
}

function showDoiListSummary(doiList) {
  if (doiList !== null) {
    showListState(doiList);
  } else {
    showNoList();
  }
  restartListTimer(doiList);
}

// the time of a busy list counts up every second; the time of an ended list stands still
function restartListTimer(doiList) {
  clearInterval(listTimerId);
  if (doiList?.listState === DOI_LIST_BUSY_STATE) {
    listTimerId = setInterval(() => showListState(doiList), LIST_TIMER_INTERVAL_MS);
  }
}

// the state is also an attribute of the page, which colours the status line and shows the Stop or Continue button
function showListState(doiList) {
  const listStateDisplay = LIST_STATE_DISPLAYS[doiList.listState];
  const listDescription = listStateDisplay.describeList(doiList);
  document.getElementById(LIST_STATUS_ID).textContent = `${listStateDisplay.stateIcon} ${listDescription}`;
  document.body.dataset.listState = doiList.listState;
  document.title = `${listStateDisplay.stateIcon} ${STATUS_TAB_TITLE}`;
}

function showNoList() {
  document.getElementById(LIST_STATUS_ID).textContent = NO_LIST_TEXT;
  delete document.body.dataset.listState;
  document.title = STATUS_TAB_TITLE;
}

// the DOI being processed is the first one that has not finished
function describeBusyList(doiList) {
  return `Busy, processing DOI ${doiList.finishedCount + 1} of ${doiList.doiCount}, ${describeListResults(doiList)}`;
}

function describeFinishedList(doiList) {
  return `Finished: ${self.formatDoiCount(doiList.doiCount)}, ${describeListResults(doiList)}`;
}

function describeStoppedList(doiList) {
  const finishedPart = `${doiList.finishedCount} of ${self.formatDoiCount(doiList.doiCount)}`;
  return `Stopped after ${finishedPart}, ${describeListResults(doiList)}`;
}

function describeListResults(doiList) {
  return `PDFs downloaded: ${doiList.pdfCount}, time: ${formatListTime(doiList)}`;
}

// a busy list has no end time yet
function formatListTime(doiList) {
  const listSeconds = Math.floor(((doiList.endTime ?? Date.now()) - doiList.startTime) / MS_PER_SECOND);
  const remainingSeconds = listSeconds % SECONDS_PER_MINUTE;
  return `${Math.floor(listSeconds / SECONDS_PER_MINUTE)}:${String(remainingSeconds).padStart(2, "0")}`;
}

/* istanbul ignore next */
if (typeof module !== "undefined") {
  module.exports = {
    LIST_STATUS_ID, STATUS_TAB_TITLE, NO_LIST_TEXT, initSimpleView,
  };
}
/* istanbul ignore next */
if (typeof document !== "undefined" && document.getElementById(LIST_STATUS_ID)) {
  initSimpleView();
}
