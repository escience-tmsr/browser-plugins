const {
  PROGRESS_TABLE_MESSAGE_TYPE, PROGRESS_REQUEST_MESSAGE_TYPE, DOI_LIST_BUSY_STATE, DOI_LIST_FINISHED_STATE,
  DOI_LIST_STOPPED_STATE, formatDoiCount,
} = require("../src/status-view");
// status-view.html loads src/status-view.js before src/simple-view.js
Object.assign(global, {
  PROGRESS_TABLE_MESSAGE_TYPE, PROGRESS_REQUEST_MESSAGE_TYPE, DOI_LIST_BUSY_STATE, DOI_LIST_FINISHED_STATE,
  DOI_LIST_STOPPED_STATE,
});
self.formatDoiCount = formatDoiCount;
const { LIST_STATUS_ID, STATUS_TAB_TITLE, NO_LIST_TEXT } = require("../src/simple-view");

const LIST_START_TIME = 1_000_000;
// 3 minutes and 5 seconds after the start
const NOW = LIST_START_TIME + 185_000;
const BUSY_LIST = {
  doiCount: 12, finishedCount: 6, pdfCount: 5, listState: DOI_LIST_BUSY_STATE, startTime: LIST_START_TIME, endTime: null,
};
// 14 minutes and 2 seconds
const FINISHED_LIST = {
  doiCount: 12, finishedCount: 12, pdfCount: 9, listState: DOI_LIST_FINISHED_STATE, startTime: LIST_START_TIME,
  endTime: LIST_START_TIME + 842_000,
};
// 59 seconds
const STOPPED_LIST = { ...BUSY_LIST, listState: DOI_LIST_STOPPED_STATE, endTime: LIST_START_TIME + 59_000 };
const SINGLE_DOI_LIST = { ...FINISHED_LIST, doiCount: 1, finishedCount: 1, pdfCount: 1 };
const BUSY_TEXT = "⏳ Busy, processing DOI 7 of 12, PDFs downloaded: 5, time: 3:05";

let simpleView;

// the status line of the simple view in status-view.html
function setUpSimpleView() {
  document.body.innerHTML = `<p id="${LIST_STATUS_ID}"></p>`;
}

function mockBackgroundSummary(doiList) {
  // requestDoiListSummary
  browser.runtime.sendMessage.mockResolvedValue({ html: "<table></table>", doiList });
}

// handleSimpleViewMessage, as registered by initSimpleView
function sendProgressUpdate(doiList) {
  const [messageListener] = browser.runtime.onMessage.addListener.mock.calls[0];
  messageListener({ type: PROGRESS_TABLE_MESSAGE_TYPE, html: "<table></table>", doiList });
}

function readListStatus() {
  return document.getElementById(LIST_STATUS_ID);
}

beforeEach(() => {
  jest.resetModules();
  document.body.innerHTML = "";
  delete document.body.dataset.listState;
  document.title = STATUS_TAB_TITLE;
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  global.browser = {
    runtime: {
      onMessage: { addListener: jest.fn() },
      sendMessage: jest.fn().mockResolvedValue({ html: "<table></table>", doiList: null }),
    },
  };
  simpleView = require("../src/simple-view");
  setUpSimpleView();
});

describe("initSimpleView", () => {
  test("asks the background for the list's summary when the status tab opens", async () => {
    mockBackgroundSummary(BUSY_LIST);
    await simpleView.initSimpleView();
    // requestDoiListSummary
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: PROGRESS_REQUEST_MESSAGE_TYPE });
    // requestDoiListSummary / showDoiListSummary / showListState
    expect(readListStatus().textContent).toBe(BUSY_TEXT);
  });

  test("asks for a list when none was started", async () => {
    await simpleView.initSimpleView();
    // requestDoiListSummary / showDoiListSummary / showNoList
    expect(readListStatus().textContent).toBe(NO_LIST_TEXT);
    expect(document.body.dataset.listState).toBeUndefined();
    expect(document.title).toBe(STATUS_TAB_TITLE);
  });

  test("asks for a list when the background has no answer", async () => {
    // requestDoiListSummary
    browser.runtime.sendMessage.mockRejectedValue(new Error("no receiver"));
    await simpleView.initSimpleView();
    expect(readListStatus().textContent).toBe("");
  });

  test("runs automatically when the script loads on the status page", () => {
    jest.resetModules();
    require("../src/simple-view");
    // initSimpleView
    expect(browser.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
  });
});

describe("a busy list", () => {
  beforeEach(async () => {
    await simpleView.initSimpleView();
    sendProgressUpdate(BUSY_LIST);
  });

  test("shows the DOI being processed, which is the first one that has not finished, and the PDFs so far", () => {
    // handleSimpleViewMessage / showDoiListSummary / showListState / describeBusyList
    expect(readListStatus().textContent).toBe(BUSY_TEXT);
  });

  test("counts the time up every second", () => {
    jest.advanceTimersByTime(1000);
    // restartListTimer / showListState / describeListResults / formatListTime
    expect(readListStatus().textContent).toBe(BUSY_TEXT.replace("3:05", "3:06"));
  });

  test("stops counting when the list has ended", () => {
    sendProgressUpdate(FINISHED_LIST);
    jest.advanceTimersByTime(5000);
    // restartListTimer
    expect(readListStatus().textContent).toContain("time: 14:02");
  });

  test("marks the page as busy, which shows the Stop button", () => {
    // showListState
    expect(document.body.dataset.listState).toBe(DOI_LIST_BUSY_STATE);
  });

  test("shows its state in the tab's title", () => {
    // showListState
    expect(document.title).toBe(`⏳ ${STATUS_TAB_TITLE}`);
  });
});

describe("the end of a list", () => {
  beforeEach(async () => {
    await simpleView.initSimpleView();
  });

  test("shows a finished list with its DOIs with PDF", () => {
    sendProgressUpdate(FINISHED_LIST);
    // handleSimpleViewMessage / showDoiListSummary / showListState / describeFinishedList
    expect(readListStatus().textContent).toBe("✅ Finished: 12 DOIs, PDFs downloaded: 9, time: 14:02");
    expect(document.title).toBe(`✅ ${STATUS_TAB_TITLE}`);
    expect(document.body.dataset.listState).toBe(DOI_LIST_FINISHED_STATE);
  });

  test("uses the singular for a list of one DOI", () => {
    sendProgressUpdate(SINGLE_DOI_LIST);
    // describeFinishedList / formatDoiCount
    expect(readListStatus().textContent).toBe("✅ Finished: 1 DOI, PDFs downloaded: 1, time: 14:02");
  });

  test("shows a stopped list with the DOIs finished until then", () => {
    sendProgressUpdate(STOPPED_LIST);
    // handleSimpleViewMessage / showDoiListSummary / showListState / describeStoppedList
    expect(readListStatus().textContent).toBe("⏹ Stopped after 6 of 12 DOIs, PDFs downloaded: 5, time: 0:59");
    expect(document.title).toBe(`⏹ ${STATUS_TAB_TITLE}`);
  });

  test("asks for a list again when the extension was reloaded", () => {
    sendProgressUpdate(FINISHED_LIST);
    sendProgressUpdate(undefined);
    // handleSimpleViewMessage / showDoiListSummary / showNoList
    expect(readListStatus().textContent).toBe(NO_LIST_TEXT);
    expect(document.body.dataset.listState).toBeUndefined();
  });
});

describe("other messages", () => {
  test("leave the summary as it is", async () => {
    await simpleView.initSimpleView();
    sendProgressUpdate(BUSY_LIST);
    const [messageListener] = browser.runtime.onMessage.addListener.mock.calls[0];
    messageListener({ type: "status", text: "a log line" });
    // handleSimpleViewMessage
    expect(readListStatus().textContent).toBe(BUSY_TEXT);
  });
});
