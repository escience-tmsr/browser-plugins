const { STATUS_SUCCESS, STATUS_NOT_FOUND } = require("../src/progress-table");
const {
  STATUS_VIEW_PAGE, PROGRESS_ELEMENT_ID, LOG_ELEMENT_ID, COUNT_ID_SUFFIX, NEW_ENTRIES_ID_SUFFIX, SCROLLED_CLASS,
  SCROLL_BOTTOM_TOLERANCE_PX, CSV_BUTTON_ID, REORGANIZE_BUTTON_ID, DOI_LIST_BUTTON_ID, DOI_LIST_FILE_INPUT_ID,
  STOP_DOI_LIST_BUTTON_ID, LIST_STOP_BUTTON_ID, CONTINUE_DOI_LIST_BUTTON_ID, LIST_CONTINUE_BUTTON_ID,
  DOWNLOAD_FOLDER_BUTTON_ID, DOWNLOAD_FOLDER_PROMPT_TEXT,
  ILLEGAL_FOLDER_NAME_TEXT,
  PROCESS_SINGLE_DOI_BUTTON_ID, DOI_PROMPT_TEXT, MISSING_DOI_TEXT,
  SHOWN_PARTS_SELECT_ID, SHOW_DETAILS_BUTTON_ID, SIMPLE_VIEW_CLASS, SIMPLE_VIEW_CHOICE,
} = require("../src/status-view");

const DOI = "10.1000/example";
const EXTENSION_BASE_URL = "moz-extension://extension-id/";
const STATUS_PAGE_URL = EXTENSION_BASE_URL + STATUS_VIEW_PAGE;
const OTHER_TAB = { id: 7, windowId: 3, url: "http://example.com" };
const STATUS_TAB = { id: 2, windowId: 4, url: STATUS_PAGE_URL };
const SUCCESS_CLASS = "status-success";
const TABLE_HTML = `<table><tbody><tr><td class="${SUCCESS_CLASS}">${STATUS_SUCCESS}</td></tr></tbody></table>`;
const NEW_TABLE_HTML = `<table><tbody><tr><td>${STATUS_NOT_FOUND}</td></tr></tbody></table>`;
const TWO_ROWS_HTML = TABLE_HTML.replace("</tbody>", "<tr><td></td></tr></tbody>");
const LOG_TEXT = "PDF response detected; capturing…";
const LOG_TEXTS = [LOG_TEXT, `✅ Saved PDF to ${DOI.replace("/", "_")}.pdf`];
const UNSAFE_TEXT = "<b>not bold</b>";
const SESSION_FOLDER = "tmsr-20261211-143005";
// jsdom does not lay out pages, so each scrolling area gets its size by hand:
// CONTENT_HEIGHT of content, of which VIEW_HEIGHT is visible
const CONTENT_HEIGHT = 500;
const VIEW_HEIGHT = 100;
const TOP_POSITION = 0;
const BOTTOM_POSITION = CONTENT_HEIGHT - VIEW_HEIGHT;

let statusView;

// the same structure as status-view.html: a pane with a heading with a count, and a scroll box
// with the scrolling area and its "new entries" button
function createPaneHtml(scrollAreaId) {
  return `<section class="pane"><h2><span id="${scrollAreaId}${COUNT_ID_SUFFIX}"></span></h2>
    <div><div id="${scrollAreaId}"></div><button id="${scrollAreaId}${NEW_ENTRIES_ID_SUFFIX}" hidden></button></div>
    </section>`;
}

function setUpStatusPage() {
  document.body.innerHTML = `<button id="${CSV_BUTTON_ID}"></button><button id="${DOI_LIST_BUTTON_ID}"></button>` +
    `<button id="${REORGANIZE_BUTTON_ID}"></button>` +
    `<button id="${STOP_DOI_LIST_BUTTON_ID}"></button><button id="${LIST_STOP_BUTTON_ID}"></button>` +
    `<button id="${CONTINUE_DOI_LIST_BUTTON_ID}"></button><button id="${LIST_CONTINUE_BUTTON_ID}"></button>` +
    `<input type="file" id="${DOI_LIST_FILE_INPUT_ID}" hidden>` +
    `<button id="${DOWNLOAD_FOLDER_BUTTON_ID}"></button>` +
    `<select id="${SHOWN_PARTS_SELECT_ID}"><option value="${SIMPLE_VIEW_CHOICE}"></option>` +
    `<option value="both" selected></option><option value="progress"></option><option value="log"></option></select>` +
    `<button id="${PROCESS_SINGLE_DOI_BUTTON_ID}"></button>` +
    `<button id="${SHOW_DETAILS_BUTTON_ID}"></button>` +
    createPaneHtml(PROGRESS_ELEMENT_ID) + createPaneHtml(LOG_ELEMENT_ID);
  // status-view.html opens in the simple view
  document.body.classList.add(SIMPLE_VIEW_CLASS);
}

function readFirstCell(tableHtml) {
  return new DOMParser().parseFromString(tableHtml, "text/html").querySelector("td");
}

function findProgressArea() {
  return document.getElementById(PROGRESS_ELEMENT_ID);
}

function findLogArea() {
  return document.getElementById(LOG_ELEMENT_ID);
}

function setScrollPosition(scrollArea, scrollTop) {
  Object.defineProperty(scrollArea, "scrollHeight", { value: CONTENT_HEIGHT, configurable: true });
  Object.defineProperty(scrollArea, "clientHeight", { value: VIEW_HEIGHT, configurable: true });
  Object.defineProperty(scrollArea, "scrollTop", { value: scrollTop, writable: true, configurable: true });
}

// the background's answers to the status tab's requests when it opens
function answerBackgroundRequest(message) {
  if (message.type === "get-download-folder") {
    return { downloadFolder: SESSION_FOLDER };
  } else {
    return { html: TABLE_HTML };
  }
}

beforeEach(() => {
  jest.resetModules();
  document.body.innerHTML = "";
  global.browser = {
    runtime: {
      getURL: jest.fn((pagePath) => EXTENSION_BASE_URL + pagePath),
      onMessage: { addListener: jest.fn() },
      // requestCurrentProgress and requestDownloadFolder
      sendMessage: jest.fn((message) => Promise.resolve(answerBackgroundRequest(message))),
    },
    tabs: {
      query: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
    },
    windows: { update: jest.fn().mockResolvedValue({}) },
  };
  statusView = require("../src/status-view");
});

// a comment before a check or a mock gives the path of calls from the tested function to the checked or mocked call
describe("openOrFocusStatusTab", () => {
  test("creates the status tab when none is open", async () => {
    // findTabWithUrl
    browser.tabs.query.mockResolvedValue([OTHER_TAB]);
    await statusView.openOrFocusStatusTab();
    expect(browser.runtime.getURL).toHaveBeenCalledWith(STATUS_VIEW_PAGE);
    expect(browser.tabs.create).toHaveBeenCalledWith({ url: STATUS_PAGE_URL });
    // focusTab
    expect(browser.tabs.update).not.toHaveBeenCalled();
  });

  test("focuses an already-open status tab instead of creating a new one", async () => {
    // findTabWithUrl
    browser.tabs.query.mockResolvedValue([OTHER_TAB, STATUS_TAB]);
    await statusView.openOrFocusStatusTab();
    expect(browser.tabs.create).not.toHaveBeenCalled();
    // focusTab
    expect(browser.windows.update).toHaveBeenCalledWith(STATUS_TAB.windowId, { focused: true });
    expect(browser.tabs.update).toHaveBeenCalledWith(STATUS_TAB.id, { active: true });
  });
});

describe("handleStatusViewMessage", () => {
  beforeEach(setUpStatusPage);

  test("progress-update replaces the table content", () => {
    statusView.handleStatusViewMessage({ type: "progress-update", html: TABLE_HTML });
    statusView.handleStatusViewMessage({ type: "progress-update", html: NEW_TABLE_HTML });
    // replaceProgressTable / updateAndFollowBottom
    expect(findProgressArea().querySelectorAll("table").length).toBe(1);
    expect(findProgressArea().querySelector("td").textContent).toBe(readFirstCell(NEW_TABLE_HTML).textContent);
  });

  test("progress-update keeps the status classes of the rendered table", () => {
    statusView.handleStatusViewMessage({ type: "progress-update", html: TABLE_HTML });
    // replaceProgressTable / parseHtmlNodes
    expect(findProgressArea().querySelector("td").className).toBe(readFirstCell(TABLE_HTML).className);
  });

  test("status appends a line to the log panel", () => {
    LOG_TEXTS.forEach((logText) => statusView.handleStatusViewMessage({ type: "status", text: logText }));
    // appendLogLine / updateAndFollowBottom
    const logLines = [...findLogArea().children].map((logLine) => logLine.textContent);
    expect(logLines).toEqual(LOG_TEXTS);
  });

  test("status text is shown as text, not parsed as HTML", () => {
    statusView.handleStatusViewMessage({ type: "status", text: UNSAFE_TEXT });
    // appendLogLine / createLogLine
    expect(findLogArea().querySelector("b")).toBeNull();
    expect(findLogArea().textContent).toBe(UNSAFE_TEXT);
  });

  test("other or missing messages change nothing", () => {
    statusView.handleStatusViewMessage({ type: "start-job", doi: DOI });
    statusView.handleStatusViewMessage(undefined);
    // replaceProgressTable and appendLogLine
    expect(findProgressArea().childNodes.length).toBe(0);
    expect(findLogArea().childNodes.length).toBe(0);
  });

  test("returns nothing, so it never answers another listener's message", () => {
    expect(statusView.handleStatusViewMessage({ type: "status", text: LOG_TEXT })).toBeUndefined();
  });
});

describe("following the bottom of the table and the log", () => {
  beforeEach(setUpStatusPage);

  test("a new table is scrolled to the bottom when the table was at the bottom", () => {
    setScrollPosition(findProgressArea(), BOTTOM_POSITION);
    statusView.handleStatusViewMessage({ type: "progress-update", html: TABLE_HTML });
    // replaceProgressTable / updateAndFollowBottom / scrollToBottom
    expect(findProgressArea().scrollTop).toBe(BOTTOM_POSITION);
  });

  test("a new table keeps the scroll position when the viewer scrolled up", () => {
    setScrollPosition(findProgressArea(), TOP_POSITION);
    statusView.handleStatusViewMessage({ type: "progress-update", html: TABLE_HTML });
    // replaceProgressTable / updateAndFollowBottom / scrollToBottom
    expect(findProgressArea().scrollTop).toBe(TOP_POSITION);
  });

  test("a new log line is scrolled into view when the log was at the bottom", () => {
    setScrollPosition(findLogArea(), BOTTOM_POSITION);
    statusView.handleStatusViewMessage({ type: "status", text: LOG_TEXT });
    // appendLogLine / updateAndFollowBottom / scrollToBottom
    expect(findLogArea().scrollTop).toBe(BOTTOM_POSITION);
  });

  test("a new log line keeps the scroll position when the viewer scrolled up", () => {
    setScrollPosition(findLogArea(), TOP_POSITION);
    statusView.handleStatusViewMessage({ type: "status", text: LOG_TEXT });
    // appendLogLine / updateAndFollowBottom / scrollToBottom
    expect(findLogArea().scrollTop).toBe(TOP_POSITION);
  });

  test("a position just above the bottom still counts as the bottom", () => {
    setScrollPosition(findLogArea(), BOTTOM_POSITION - SCROLL_BOTTOM_TOLERANCE_PX);
    statusView.handleStatusViewMessage({ type: "status", text: LOG_TEXT });
    // appendLogLine / updateAndFollowBottom / scrollToBottom
    expect(findLogArea().scrollTop).toBe(BOTTOM_POSITION);
  });

  test("a position further above the bottom does not", () => {
    const scrollPosition = BOTTOM_POSITION - SCROLL_BOTTOM_TOLERANCE_PX - 1;
    setScrollPosition(findLogArea(), scrollPosition);
    statusView.handleStatusViewMessage({ type: "status", text: LOG_TEXT });
    // appendLogLine / updateAndFollowBottom / scrollToBottom
    expect(findLogArea().scrollTop).toBe(scrollPosition);
  });
});

describe("scroll indicators", () => {
  // while the table has no rows, the content fits in the view exactly, so the area is
  // both at the top and at the bottom; once the table has rows, it can scroll down
  function setUpTableThatOutgrowsTheView(progressArea) {
    const countTableRows = () => progressArea.querySelectorAll("tbody tr").length;
    Object.defineProperty(progressArea, "scrollHeight", {
      get: () => (countTableRows() > 0 ? CONTENT_HEIGHT : VIEW_HEIGHT),
      configurable: true,
    });
    Object.defineProperty(progressArea, "clientHeight", { value: VIEW_HEIGHT, configurable: true });
    Object.defineProperty(progressArea, "scrollTop", { value: TOP_POSITION, writable: true, configurable: true });
  }

  function scrollTo(scrollArea, scrollTop) {
    scrollArea.scrollTop = scrollTop;
    scrollArea.dispatchEvent(new Event("scroll"));
  }

  function readCountText(scrollAreaId) {
    return document.getElementById(scrollAreaId + COUNT_ID_SUFFIX).textContent;
  }

  function findNewEntriesButton(scrollAreaId) {
    return document.getElementById(scrollAreaId + NEW_ENTRIES_ID_SUFFIX);
  }

  function hasShadow(scrollArea) {
    return scrollArea.parentElement.classList.contains(SCROLLED_CLASS);
  }

  function sendLogLines(logTexts) {
    logTexts.forEach((logText) => statusView.handleStatusViewMessage({ type: "status", text: logText }));
  }

  beforeEach(async () => {
    setUpStatusPage();
    browser.runtime.sendMessage.mockResolvedValue({});  // start with an empty table
    await statusView.initStatusView();
  });

  test("the headings count the DOIs and the log lines", () => {
    statusView.handleStatusViewMessage({ type: "progress-update", html: TWO_ROWS_HTML });
    sendLogLines(LOG_TEXTS);
    // replaceProgressTable or appendLogLine / updateAndFollowBottom / refreshIndicators / setHeadingText
    expect(readCountText(PROGRESS_ELEMENT_ID)).toBe("(2 DOIs, 1 with PDF)");
    expect(readCountText(LOG_ELEMENT_ID)).toBe(`(${LOG_TEXTS.length} lines)`);
  });

  test("the progress heading counts each DOI once, and each DOI with a saved PDF once", () => {
    // the rows of 10.1/a, one with a PDF saved automatically and one with a PDF downloaded by hand,
    // and the row of 10.1/b, without a PDF
    const doiRowsHtml = ["10.1/a", "10.1/a", "10.1/b"].map((doi) => {
      const doiCellClass = doi === "10.1/a" ? ` class="${SUCCESS_CLASS}"` : "";
      return `<tr><td${doiCellClass}>${doi}</td><td>1</td></tr>`;
    }).join("");
    statusView.handleStatusViewMessage({ type: "progress-update", html: `<table><tbody>${doiRowsHtml}</tbody></table>` });
    // replaceProgressTable / updateAndFollowBottom / refreshIndicators / setHeadingText / listDoiCounts
    expect(readCountText(PROGRESS_ELEMENT_ID)).toBe("(2 DOIs, 1 with PDF)");
  });

  test("an empty table counts no DOIs", () => {
    // initStatusView / watchScrolling / refreshIndicators / setHeadingText / listDoiCounts / formatDoiCount
    expect(readCountText(PROGRESS_ELEMENT_ID)).toBe("(0 DOIs, 0 with PDF)");
  });

  test("a count of one uses the singular", () => {
    statusView.handleStatusViewMessage({ type: "status", text: LOG_TEXT });
    // appendLogLine / updateAndFollowBottom / refreshIndicators / setHeadingText / listLogLineCount / formatEntriesLabel
    expect(readCountText(LOG_ELEMENT_ID)).toBe("(1 line)");
    statusView.handleStatusViewMessage({ type: "progress-update", html: TABLE_HTML });
    // replaceProgressTable / updateAndFollowBottom / refreshIndicators / setHeadingText / listDoiCounts / formatDoiCount
    expect(readCountText(PROGRESS_ELEMENT_ID)).toBe("(1 DOI, 1 with PDF)");
  });

  test("the shadow shows while the content is scrolled down", () => {
    setScrollPosition(findLogArea(), TOP_POSITION);
    scrollTo(findLogArea(), BOTTOM_POSITION);
    // watchScrolling / refreshIndicators / updateScrolledShadow
    expect(hasShadow(findLogArea())).toBe(true);
    scrollTo(findLogArea(), TOP_POSITION);
    // watchScrolling / refreshIndicators / updateScrolledShadow
    expect(hasShadow(findLogArea())).toBe(false);
  });

  test("following the bottom scrolls the content down, which shows the shadow", () => {
    setUpTableThatOutgrowsTheView(findProgressArea());
    scrollTo(findProgressArea(), TOP_POSITION);  // updates the indicators
    // watchScrolling / refreshIndicators / updateScrolledShadow
    expect(hasShadow(findProgressArea())).toBe(false);
    statusView.handleStatusViewMessage({ type: "progress-update", html: TABLE_HTML });
    // replaceProgressTable / updateAndFollowBottom / scrollToBottom
    expect(findProgressArea().scrollTop).toBe(BOTTOM_POSITION);
    // replaceProgressTable / updateAndFollowBottom / refreshIndicators / updateScrolledShadow
    expect(hasShadow(findProgressArea())).toBe(true);
  });

  test("new log lines below the view are counted on the button", () => {
    setScrollPosition(findLogArea(), TOP_POSITION);
    sendLogLines(LOG_TEXTS);
    // appendLogLine / updateAndFollowBottom / refreshIndicators / updateNewEntriesButton
    expect(findNewEntriesButton(LOG_ELEMENT_ID).hidden).toBe(false);
    expect(findNewEntriesButton(LOG_ELEMENT_ID).textContent).toBe(`▼ ${LOG_TEXTS.length} new lines`);
  });

  test("new table rows below the view are counted on the button", () => {
    setScrollPosition(findProgressArea(), TOP_POSITION);
    statusView.handleStatusViewMessage({ type: "progress-update", html: TABLE_HTML });
    // replaceProgressTable / updateAndFollowBottom / refreshIndicators / updateNewEntriesButton
    expect(findNewEntriesButton(PROGRESS_ELEMENT_ID).textContent).toBe("▼ 1 new row");
    statusView.handleStatusViewMessage({ type: "progress-update", html: TWO_ROWS_HTML });
    // replaceProgressTable / updateAndFollowBottom / refreshIndicators / updateNewEntriesButton
    expect(findNewEntriesButton(PROGRESS_ELEMENT_ID).textContent).toBe("▼ 2 new rows");
  });

  test("a table update without new rows adds nothing to the button", () => {
    setScrollPosition(findProgressArea(), TOP_POSITION);
    statusView.handleStatusViewMessage({ type: "progress-update", html: TABLE_HTML });
    statusView.handleStatusViewMessage({ type: "progress-update", html: TABLE_HTML });
    // replaceProgressTable / updateAndFollowBottom / refreshIndicators / updateNewEntriesButton
    expect(findNewEntriesButton(PROGRESS_ELEMENT_ID).textContent).toBe("▼ 1 new row");
  });

  test("the button stays hidden while the view follows the bottom", () => {
    setScrollPosition(findLogArea(), BOTTOM_POSITION);
    sendLogLines(LOG_TEXTS);
    // appendLogLine / updateAndFollowBottom / refreshIndicators / updateNewEntriesButton
    expect(findNewEntriesButton(LOG_ELEMENT_ID).hidden).toBe(true);
  });

  test("clicking the button jumps to the bottom and hides it", () => {
    setScrollPosition(findLogArea(), TOP_POSITION);
    sendLogLines(LOG_TEXTS);
    findNewEntriesButton(LOG_ELEMENT_ID).click();
    // watchScrolling / jumpToBottom / scrollToBottom
    expect(findLogArea().scrollTop).toBe(BOTTOM_POSITION);
    // watchScrolling / jumpToBottom / refreshIndicators / updateNewEntriesButton
    expect(findNewEntriesButton(LOG_ELEMENT_ID).hidden).toBe(true);
  });

  test("scrolling back to the bottom hides the button", () => {
    setScrollPosition(findLogArea(), TOP_POSITION);
    sendLogLines(LOG_TEXTS);
    scrollTo(findLogArea(), BOTTOM_POSITION);
    // watchScrolling / refreshIndicators / updateNewEntriesButton
    expect(findNewEntriesButton(LOG_ELEMENT_ID).hidden).toBe(true);
  });
});

describe("clicking a link in the progress table", () => {
  const LINK_URL = "https://publisher.example/article/1";
  const WATCHED_TAB_ID = 31;
  const LINK_TABLE_HTML = `<table><tbody><tr data-doi="${DOI}" data-page-number="1">` +
    `<td>${STATUS_SUCCESS}: <a href="${LINK_URL}" target="_blank">${LINK_URL}</a></td><td>no link</td></tr></tbody></table>`;

  function clickInTable(cssSelector, eventType, eventOptions) {
    const clickEvent = new MouseEvent(eventType, { bubbles: true, cancelable: true, ...eventOptions });
    findProgressArea().querySelector(cssSelector).dispatchEvent(clickEvent);
    return clickEvent;
  }

  function waitForClickHandler() {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  beforeEach(async () => {
    setUpStatusPage();
    await statusView.initStatusView();
    statusView.handleStatusViewMessage({ type: "progress-update", html: LINK_TABLE_HTML });
    // watchLinkClicks / openClickedLinkInWatchedTab / openWatchedTab
    browser.tabs.create.mockResolvedValue({ id: WATCHED_TAB_ID });
    browser.runtime.sendMessage.mockClear();
  });

  test("opens the link in a new tab that the background watches", async () => {
    const clickEvent = clickInTable("a", "click", { button: 0 });
    await waitForClickHandler();
    expect(clickEvent.defaultPrevented).toBe(true);
    // watchLinkClicks / openClickedLinkInWatchedTab / openWatchedTab
    expect(browser.tabs.create).toHaveBeenCalledWith({ url: "about:blank", active: true });
    // watchLinkClicks / openClickedLinkInWatchedTab / openWatchedTab / createWatchMessage
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith(
      { type: "watch-manual-tab", tabId: WATCHED_TAB_ID, doi: DOI, pageNumber: "1", clickedUrl: LINK_URL });
    // watchLinkClicks / openClickedLinkInWatchedTab / openWatchedTab
    expect(browser.tabs.update).toHaveBeenCalledWith(WATCHED_TAB_ID, { url: LINK_URL });
  });

  test("loads the clicked page only after the background watches its tab", async () => {
    clickInTable("a", "click", { button: 0 });
    await waitForClickHandler();
    // watchLinkClicks / openClickedLinkInWatchedTab / openWatchedTab
    expect(browser.runtime.sendMessage.mock.invocationCallOrder[0]).toBeLessThan(browser.tabs.update.mock.invocationCallOrder[0]);
  });

  test("opens the link in the background for a middle click", async () => {
    clickInTable("a", "auxclick", { button: 1 });
    await waitForClickHandler();
    // watchLinkClicks / openClickedLinkInWatchedTab / openWatchedTab
    expect(browser.tabs.create).toHaveBeenCalledWith({ url: "about:blank", active: false });
  });

  test("opens the link in the background for a Ctrl+click", async () => {
    clickInTable("a", "click", { button: 0, ctrlKey: true });
    await waitForClickHandler();
    // watchLinkClicks / openClickedLinkInWatchedTab / openWatchedTab
    expect(browser.tabs.create).toHaveBeenCalledWith({ url: "about:blank", active: false });
  });

  test("leaves a right click to the browser", async () => {
    const clickEvent = clickInTable("a", "auxclick", { button: 2 });
    await waitForClickHandler();
    expect(clickEvent.defaultPrevented).toBe(false);
    // watchLinkClicks / openClickedLinkInWatchedTab / openWatchedTab
    expect(browser.tabs.create).not.toHaveBeenCalled();
  });

  test("ignores a click outside a link", async () => {
    clickInTable("td:last-child", "click", { button: 0 });
    await waitForClickHandler();
    // watchLinkClicks / openClickedLinkInWatchedTab / openWatchedTab
    expect(browser.tabs.create).not.toHaveBeenCalled();
  });
});

describe("saving the progress table as CSV", () => {
  beforeEach(async () => {
    setUpStatusPage();
    await statusView.initStatusView();
    browser.runtime.sendMessage.mockClear();
  });

  function waitForCsvRequest() {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  test("asks the background to save the CSV", async () => {
    document.getElementById(CSV_BUTTON_ID).click();
    await waitForCsvRequest();
    // requestProgressCsvSave
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: "save-progress-csv" });
  });

  test("reports in the log when the CSV cannot be saved", async () => {
    // requestProgressCsvSave
    browser.runtime.sendMessage.mockRejectedValue(new Error("no receiver"));
    document.getElementById(CSV_BUTTON_ID).click();
    await waitForCsvRequest();
    // requestProgressCsvSave / appendLogLine
    expect(findLogArea().textContent).toBe("Could not save the progress table as CSV.");
  });
});

describe("reorganizing the progress table", () => {
  beforeEach(async () => {
    setUpStatusPage();
    await statusView.initStatusView();
    browser.runtime.sendMessage.mockClear();
  });

  function waitForReorganizeRequest() {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  test("shows the reorganized table that the background sends back", async () => {
    // requestProgressReorganization
    browser.runtime.sendMessage.mockResolvedValue({ html: "<table><tbody><tr><td>10.1/b</td></tr></tbody></table>" });
    document.getElementById(REORGANIZE_BUTTON_ID).click();
    await waitForReorganizeRequest();
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: "reorganize-progress-table" });
    // requestProgressReorganization / showReceivedProgressTable / replaceProgressTable
    expect(findProgressArea().textContent).toBe("10.1/b");
  });

  test("hides the button with the number of new rows, which are no longer at the bottom", async () => {
    setScrollPosition(findProgressArea(), TOP_POSITION);
    statusView.handleStatusViewMessage({ type: "progress-update", html: TWO_ROWS_HTML });
    // requestProgressReorganization
    browser.runtime.sendMessage.mockResolvedValue({ html: TWO_ROWS_HTML });
    document.getElementById(REORGANIZE_BUTTON_ID).click();
    await waitForReorganizeRequest();
    // requestProgressReorganization / showReorganizedProgressTable / forgetUnseenEntries / updateNewEntriesButton
    expect(document.getElementById(PROGRESS_ELEMENT_ID + NEW_ENTRIES_ID_SUFFIX).hidden).toBe(true);
  });

  test("counts rows added after the reorganization as new again", async () => {
    setScrollPosition(findProgressArea(), TOP_POSITION);
    statusView.handleStatusViewMessage({ type: "progress-update", html: TABLE_HTML });
    // requestProgressReorganization
    browser.runtime.sendMessage.mockResolvedValue({ html: TABLE_HTML });
    document.getElementById(REORGANIZE_BUTTON_ID).click();
    await waitForReorganizeRequest();
    statusView.handleStatusViewMessage({ type: "progress-update", html: TWO_ROWS_HTML });
    // replaceProgressTable / updateAndFollowBottom / refreshIndicators / updateNewEntriesButton
    expect(document.getElementById(PROGRESS_ELEMENT_ID + NEW_ENTRIES_ID_SUFFIX).textContent).toBe("▼ 1 new row");
  });

  test("reports in the log when the table cannot be reorganized", async () => {
    // requestProgressReorganization
    browser.runtime.sendMessage.mockRejectedValue(new Error("no receiver"));
    document.getElementById(REORGANIZE_BUTTON_ID).click();
    await waitForReorganizeRequest();
    // requestProgressReorganization / appendLogLine
    expect(findLogArea().textContent).toBe("Could not reorganize the progress table.");
  });
});

describe("processing a DOI list", () => {
  function findFileInput() {
    return document.getElementById(DOI_LIST_FILE_INPUT_ID);
  }

  // jsdom cannot choose a file in a file input, so the chosen file is set by hand
  function chooseFile(fileText) {
    const chosenFile = { text: () => Promise.resolve(fileText) };
    Object.defineProperty(findFileInput(), "files", { value: [chosenFile], configurable: true });
    findFileInput().dispatchEvent(new Event("change"));
  }

  function waitForListRequest() {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  beforeEach(async () => {
    setUpStatusPage();
    await statusView.initStatusView();
    browser.runtime.sendMessage.mockClear();
  });

  test("opens the file dialog of the hidden file input", () => {
    const fileInputClick = jest.spyOn(findFileInput(), "click").mockImplementation(() => {});
    document.getElementById(DOI_LIST_BUTTON_ID).click();
    // watchDoiListButtons
    expect(fileInputClick).toHaveBeenCalledTimes(1);
  });

  test("sends the DOIs of the chosen file, without empty lines, comments and surrounding spaces", async () => {
    chooseFile("  10.1613/jair.49 \n\n# from the workshop\r\n10.1016/j.artint.2021.103535\r\n   \n");
    await waitForListRequest();
    // watchDoiListButtons / startChosenDoiList / requestDoiListStart
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith(
      { type: "start-doi-list", dois: ["10.1613/jair.49", "10.1016/j.artint.2021.103535"] });
  });

  test("empties the file input, so the same file can be chosen again", async () => {
    const valueSetter = jest.fn();
    Object.defineProperty(findFileInput(), "value", { set: valueSetter, configurable: true });
    chooseFile("10.1613/jair.49");
    await waitForListRequest();
    // watchDoiListButtons / startChosenDoiList
    expect(valueSetter).toHaveBeenCalledWith("");
  });

  test("reports in the log when the list cannot be started", async () => {
    // watchDoiListButtons / startChosenDoiList / requestDoiListStart
    browser.runtime.sendMessage.mockRejectedValue(new Error("no receiver"));
    chooseFile("10.1613/jair.49");
    await waitForListRequest();
    // watchDoiListButtons / startChosenDoiList / requestDoiListStart / appendLogLine
    expect(findLogArea().textContent).toBe("Could not start the DOI list.");
  });

  test("asks the background to stop the list", async () => {
    document.getElementById(STOP_DOI_LIST_BUTTON_ID).click();
    await waitForListRequest();
    // watchDoiListButtons / requestDoiListStop
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: "stop-doi-list" });
  });

  test("asks the background to stop the list from the Stop button of the simple view", async () => {
    document.getElementById(LIST_STOP_BUTTON_ID).click();
    await waitForListRequest();
    // watchDoiListButtons / requestDoiListStop
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: "stop-doi-list" });
  });

  test.each([CONTINUE_DOI_LIST_BUTTON_ID, LIST_CONTINUE_BUTTON_ID])(
    "asks the background to continue the stopped list from the Continue button %s", async (continueButtonId) => {
      document.getElementById(continueButtonId).click();
      await waitForListRequest();
      // watchDoiListButtons / requestDoiListResume
      expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: "resume-doi-list" });
    });

  test("reports in the log when the list cannot be continued", async () => {
    // watchDoiListButtons / requestDoiListResume
    browser.runtime.sendMessage.mockRejectedValue(new Error("no receiver"));
    document.getElementById(LIST_CONTINUE_BUTTON_ID).click();
    await waitForListRequest();
    // watchDoiListButtons / requestDoiListResume / appendLogLine
    expect(findLogArea().textContent).toBe("Could not continue the DOI list.");
  });

  test("reports in the log when the list cannot be stopped", async () => {
    // watchDoiListButtons / requestDoiListStop
    browser.runtime.sendMessage.mockRejectedValue(new Error("no receiver"));
    document.getElementById(STOP_DOI_LIST_BUTTON_ID).click();
    await waitForListRequest();
    // watchDoiListButtons / requestDoiListStop / appendLogLine
    expect(findLogArea().textContent).toBe("Could not stop the DOI list.");
  });
});

describe("processing a single DOI", () => {
  const ENTERED_DOI = "10.1613/jair.49";

  function answerInputBoxes(promptAnswers) {
    global.prompt = jest.fn();
    promptAnswers.forEach((promptAnswer) => global.prompt.mockReturnValueOnce(promptAnswer));
  }

  function clickProcessSingleDoi() {
    document.getElementById(PROCESS_SINGLE_DOI_BUTTON_ID).click();
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  beforeEach(async () => {
    setUpStatusPage();
    await statusView.initStatusView();
    browser.runtime.sendMessage.mockClear();
  });

  test("asks for a DOI in an empty input box, and asks the background to process it", async () => {
    answerInputBoxes([`  ${ENTERED_DOI} `]);
    await clickProcessSingleDoi();
    // askForDoi
    expect(prompt).toHaveBeenCalledWith(DOI_PROMPT_TEXT, "");
    // askForDoi / startAnsweredDoi / requestDoiStart
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: "start-job", doi: ENTERED_DOI });
  });

  test("asks again for a DOI after an empty answer", async () => {
    answerInputBoxes(["   ", ENTERED_DOI]);
    await clickProcessSingleDoi();
    // askForDoi / startAnsweredDoi / askForDoi
    expect(prompt.mock.calls).toEqual([[DOI_PROMPT_TEXT, ""], [MISSING_DOI_TEXT, ""]]);
    // askForDoi / startAnsweredDoi / askForDoi / startAnsweredDoi / requestDoiStart
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: "start-job", doi: ENTERED_DOI });
  });

  test("does nothing when the input box is cancelled, also after an empty answer", async () => {
    answerInputBoxes(["", null]);
    await clickProcessSingleDoi();
    // askForDoi / startAnsweredDoi / askForDoi
    expect(prompt).toHaveBeenCalledTimes(2);
    // askForDoi / startAnsweredDoi / requestDoiStart
    expect(browser.runtime.sendMessage).not.toHaveBeenCalled();
  });

  test("leaves a DOI that the background does not accept to the background's log line", async () => {
    // askForDoi / startAnsweredDoi / requestDoiStart
    browser.runtime.sendMessage.mockRejectedValue(new Error('Invalid DOI: "???"'));
    answerInputBoxes(["???"]);
    await clickProcessSingleDoi();
    // askForDoi
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(findLogArea().textContent).toBe("");
  });
});

describe("choosing the shown parts", () => {
  function findPane(scrollArea) {
    return scrollArea.closest(".pane");
  }

  // jsdom does not open the list, so the change event that Firefox sends after a choice is sent by hand
  function chooseShownParts(shownPartsChoice) {
    const shownPartsSelect = document.getElementById(SHOWN_PARTS_SELECT_ID);
    shownPartsSelect.value = shownPartsChoice;
    shownPartsSelect.dispatchEvent(new Event("change"));
  }

  beforeEach(async () => {
    setUpStatusPage();
    await statusView.initStatusView();
  });

  test("shows only the progress table", () => {
    chooseShownParts("progress");
    // watchShownPartsChoice / showChosenParts / showOrHidePart
    expect(findPane(findProgressArea()).hidden).toBe(false);
    expect(findPane(findLogArea()).hidden).toBe(true);
  });

  test("shows only the log", () => {
    chooseShownParts("log");
    // watchShownPartsChoice / showChosenParts / showOrHidePart
    expect(findPane(findProgressArea()).hidden).toBe(true);
    expect(findPane(findLogArea()).hidden).toBe(false);
  });

  test("shows both parts again", () => {
    chooseShownParts("log");
    chooseShownParts("both");
    // watchShownPartsChoice / showChosenParts / showOrHidePart
    expect(findPane(findProgressArea()).hidden).toBe(false);
    expect(findPane(findLogArea()).hidden).toBe(false);
  });

  test("keeps adding log lines to a hidden log", () => {
    chooseShownParts("progress");
    statusView.handleStatusViewMessage({ type: "status", text: LOG_TEXT });
    // handleStatusViewMessage / appendLogLine
    expect(findLogArea().textContent).toBe(LOG_TEXT);
  });

  test("shows a part that is shown again at its newest entries", () => {
    chooseShownParts("progress");
    setScrollPosition(findLogArea(), TOP_POSITION);
    chooseShownParts("both");
    // showChosenParts / showOrHidePart / jumpToBottom
    expect(findLogArea().scrollTop).toBe(BOTTOM_POSITION);
  });

  test("keeps the scroll position of a part that stays shown", () => {
    setScrollPosition(findProgressArea(), TOP_POSITION);
    chooseShownParts("progress");
    // showChosenParts / showOrHidePart / jumpToBottom
    expect(findProgressArea().scrollTop).toBe(TOP_POSITION);
  });
});

describe("switching between the simple view and the details", () => {
  function clickShowDetails() {
    document.getElementById(SHOW_DETAILS_BUTTON_ID).click();
  }

  // jsdom does not open the list, so the change event that Firefox sends after a choice is sent by hand
  function chooseShownParts(shownPartsChoice) {
    const shownPartsSelect = document.getElementById(SHOWN_PARTS_SELECT_ID);
    shownPartsSelect.value = shownPartsChoice;
    shownPartsSelect.dispatchEvent(new Event("change"));
  }

  function showsSimpleView() {
    return document.body.classList.contains(SIMPLE_VIEW_CLASS);
  }

  beforeEach(async () => {
    setUpStatusPage();
    await statusView.initStatusView();
  });

  test("shows the details with the table and the log", () => {
    clickShowDetails();
    // watchShownPartsChoice / showDetails
    expect(showsSimpleView()).toBe(false);
    expect(document.getElementById(SHOWN_PARTS_SELECT_ID).value).toBe("both");
  });

  test("shows the simple view again when it is chosen in the Show list", () => {
    clickShowDetails();
    chooseShownParts(SIMPLE_VIEW_CHOICE);
    // watchShownPartsChoice / applyShownPartsChoice
    expect(showsSimpleView()).toBe(true);
  });

  test("brings back the parts that were shown before the simple view", () => {
    clickShowDetails();
    chooseShownParts("log");
    chooseShownParts(SIMPLE_VIEW_CHOICE);
    clickShowDetails();
    // watchShownPartsChoice / showDetails
    expect(document.getElementById(SHOWN_PARTS_SELECT_ID).value).toBe("log");
    expect(findProgressArea().closest(".pane").hidden).toBe(true);
  });

  test("shows the table and the log at their newest entries", () => {
    setScrollPosition(findProgressArea(), TOP_POSITION);
    setScrollPosition(findLogArea(), TOP_POSITION);
    clickShowDetails();
    // showDetails / jumpToNewestEntries / jumpToBottom
    expect(findProgressArea().scrollTop).toBe(BOTTOM_POSITION);
    expect(findLogArea().scrollTop).toBe(BOTTOM_POSITION);
  });
});

describe("the download folder", () => {
  function findFolderButton() {
    return document.getElementById(DOWNLOAD_FOLDER_BUTTON_ID);
  }

  function answerInputBoxes(promptAnswers) {
    global.prompt = jest.fn();
    promptAnswers.forEach((promptAnswer) => global.prompt.mockReturnValueOnce(promptAnswer));
  }

  // the background's answers to the folder names in the order they are sent
  function answerFolderChanges(folderResponses) {
    browser.runtime.sendMessage.mockReset();
    folderResponses.forEach((folderResponse) => browser.runtime.sendMessage.mockResolvedValueOnce(folderResponse));
  }

  function clickFolderButton() {
    findFolderButton().click();
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  beforeEach(async () => {
    setUpStatusPage();
    await statusView.initStatusView();
  });

  test("shows the folder in use on the button, and in full in its tooltip, when the status tab opens", () => {
    // requestDownloadFolder / showDownloadFolder
    expect(findFolderButton().textContent).toBe(`📁 Downloads/${SESSION_FOLDER}`);
    expect(findFolderButton().title)
      .toBe(`The PDFs and the CSV are saved in Downloads/${SESSION_FOLDER}; click to change the folder`);
  });

  test("asks for a folder, starting with the folder in use, and shows the folder that the background uses", async () => {
    answerInputBoxes([" papers "]);
    answerFolderChanges([{ downloadFolder: "papers", folderNameAccepted: true }]);
    await clickFolderButton();
    // watchDownloadFolderButton / askForDownloadFolder
    expect(prompt).toHaveBeenCalledWith(DOWNLOAD_FOLDER_PROMPT_TEXT, SESSION_FOLDER);
    // watchDownloadFolderButton / askForDownloadFolder / requestDownloadFolderChange
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: "set-download-folder", folderName: " papers " });
    // watchDownloadFolderButton / askForDownloadFolder / requestDownloadFolderChange / showChosenDownloadFolder / showDownloadFolder
    expect(findFolderButton().textContent).toBe("📁 Downloads/papers");
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  test("asks again, with the refused name, after an illegal name", async () => {
    answerInputBoxes(["a:b", "a-b"]);
    answerFolderChanges([
      { downloadFolder: SESSION_FOLDER, folderNameAccepted: false }, { downloadFolder: "a-b", folderNameAccepted: true },
    ]);
    await clickFolderButton();
    // watchDownloadFolderButton / askForDownloadFolder / requestDownloadFolderChange / showChosenDownloadFolder / askForDownloadFolder
    expect(prompt.mock.calls).toEqual([[DOWNLOAD_FOLDER_PROMPT_TEXT, SESSION_FOLDER], [ILLEGAL_FOLDER_NAME_TEXT, "a:b"]]);
    expect(ILLEGAL_FOLDER_NAME_TEXT).toMatch(/^Illegal name/);
    // ... / showChosenDownloadFolder / askForDownloadFolder / requestDownloadFolderChange / showChosenDownloadFolder / showDownloadFolder
    expect(findFolderButton().textContent).toBe("📁 Downloads/a-b");
  });

  test("leaves the folder as it is when the input box is cancelled", async () => {
    answerInputBoxes([null]);
    browser.runtime.sendMessage.mockClear();
    await clickFolderButton();
    // watchDownloadFolderButton / askForDownloadFolder / requestDownloadFolderChange
    expect(browser.runtime.sendMessage).not.toHaveBeenCalled();
    expect(findFolderButton().textContent).toBe(`📁 Downloads/${SESSION_FOLDER}`);
  });

  test("reports in the log when the folder cannot be changed", async () => {
    answerInputBoxes(["papers"]);
    // watchDownloadFolderButton / askForDownloadFolder / requestDownloadFolderChange
    browser.runtime.sendMessage.mockRejectedValue(new Error("no receiver"));
    await clickFolderButton();
    // watchDownloadFolderButton / askForDownloadFolder / requestDownloadFolderChange / appendLogLine
    expect(findLogArea().textContent).toBe("Could not change the download folder.");
  });

  test("starts the input box empty when the background has not told the folder in use", async () => {
    setUpStatusPage();
    // requestDownloadFolder
    browser.runtime.sendMessage.mockRejectedValue(new Error("no receiver"));
    await statusView.initStatusView();
    answerInputBoxes([null]);
    await clickFolderButton();
    // watchDownloadFolderButton / askForDownloadFolder
    expect(prompt).toHaveBeenCalledWith(DOWNLOAD_FOLDER_PROMPT_TEXT, "");
  });
});

describe("outside the status page", () => {
  test("loading the script does not register listeners", () => {
    expect(browser.runtime.onMessage.addListener).not.toHaveBeenCalled();
    expect(browser.runtime.sendMessage).not.toHaveBeenCalled();
  });
});

describe("initStatusView", () => {
  beforeEach(setUpStatusPage);

  test("registers the message listener and pulls the current table", async () => {
    await statusView.initStatusView();
    expect(browser.runtime.onMessage.addListener).toHaveBeenCalledWith(statusView.handleStatusViewMessage);
    // requestCurrentProgress
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: "get-progress" });
    // requestCurrentProgress / showReceivedProgressTable / replaceProgressTable
    expect(findProgressArea().querySelector("td").textContent).toBe(readFirstCell(TABLE_HTML).textContent);
  });

  test("runs automatically when the script loads on the status page", () => {
    jest.resetModules();
    require("../src/status-view");
    // initStatusView
    expect(browser.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
  });

  test("keeps the table empty when the background has no answer", async () => {
    // requestCurrentProgress
    browser.runtime.sendMessage.mockRejectedValue(new Error("no receiver"));
    await statusView.initStatusView();
    // requestCurrentProgress / showReceivedProgressTable / replaceProgressTable
    expect(findProgressArea().childNodes.length).toBe(0);
  });
});
