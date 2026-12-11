const {
  initPopup, openStatusTable, saveLogFile, startJobFromPopup,
  START_BUTTON_ID, START_JOB_MESSAGE_TYPE, SAVE_LOG_BUTTON_ID, SAVE_LOG_MESSAGE_TYPE,
  OPEN_STATUS_TABLE_BUTTON_ID, DOI_INPUT_ID, ERROR_COLOR, ERROR_MISSING_DOI, LOG_PREFIX, STATUS_LINE_ID,
} = require("../popup");

const ERROR_CHILD_PROCESS_UNREACHABLE = "Cannot reach child process";
const ERROR_NO_TABS = "no tabs";

const JOB_DOI = "10.1234/doi";
const POPUP_HTML = `
  <input type="text" id="${DOI_INPUT_ID}">
  <button id="${SAVE_LOG_BUTTON_ID}">Save Log</button>
  <button id="${START_BUTTON_ID}">Process DOI</button>
  <button id="${OPEN_STATUS_TABLE_BUTTON_ID}">Open status table</button>
  <p id="${STATUS_LINE_ID}"></p>`;

function mockPopupEnvironment() {
  document.body.innerHTML = POPUP_HTML;
  global.browser = { runtime: { sendMessage: jest.fn().mockResolvedValue(undefined) } };
  global.openOrFocusStatusTab = jest.fn().mockResolvedValue(undefined);
  jest.spyOn(window, "close").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
}

function enterDoi(doiText) {
  document.getElementById(DOI_INPUT_ID).value = doiText;
}

function readStatusLine() {
  return document.getElementById(STATUS_LINE_ID);
}

function waitForClickHandlers() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  mockPopupEnvironment();
});

afterEach(() => {
  jest.restoreAllMocks();
});

// a comment before a check or a mock gives the path of calls from the tested function to the checked or mocked call
describe("startJobFromPopup", () => {
  test("starts a job for the entered doi and closes the popup", async () => {
    enterDoi(`  ${JOB_DOI}  `);
    await startJobFromPopup();
    // requestJobStart
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: START_JOB_MESSAGE_TYPE, doi: JOB_DOI, caller: "requestJobStart" });
    // requestJobStart / closePopup
    expect(window.close).toHaveBeenCalledTimes(1);
  });

  test("shows an error when no doi was entered", async () => {
    enterDoi("   ");
    await startJobFromPopup();
    // requestJobStart
    expect(browser.runtime.sendMessage).not.toHaveBeenCalled();
    // showError
    expect(readStatusLine().textContent).toBe(ERROR_MISSING_DOI);
    expect(readStatusLine().style.color).toBe(ERROR_COLOR);
    expect(console.error).toHaveBeenCalledWith(`${LOG_PREFIX} ${ERROR_MISSING_DOI}`);
  });

  test("shows an error and stays open when the job cannot be started", async () => {
    enterDoi(JOB_DOI);
    // requestJobStart
    browser.runtime.sendMessage.mockRejectedValue(new Error(ERROR_CHILD_PROCESS_UNREACHABLE));
    await startJobFromPopup();
    // requestJobStart / showError
    expect(readStatusLine().textContent).toBe(`Error starting job: ${ERROR_CHILD_PROCESS_UNREACHABLE}`);
    expect(readStatusLine().style.color).toBe(ERROR_COLOR);
    // requestJobStart / closePopup
    expect(window.close).not.toHaveBeenCalled();
  });
});

describe("saveLogFile", () => {
  test("asks the background to save the log", async () => {
    await saveLogFile();
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: SAVE_LOG_MESSAGE_TYPE });
    // showError
    expect(readStatusLine().textContent).toBe("");
  });

  test("shows an error when the log cannot be saved", async () => {
    browser.runtime.sendMessage.mockRejectedValue(new Error(ERROR_CHILD_PROCESS_UNREACHABLE));
    await saveLogFile();
    // showError
    expect(readStatusLine().textContent).toBe(`Could not save logfile: ${ERROR_CHILD_PROCESS_UNREACHABLE}`);
    expect(readStatusLine().style.color).toBe(ERROR_COLOR);
  });
});

describe("openStatusTable", () => {
  test("opens the status table and closes the popup", async () => {
    await openStatusTable();
    expect(openOrFocusStatusTab).toHaveBeenCalledTimes(1);
    // closePopup
    expect(window.close).toHaveBeenCalledTimes(1);
  });

  test("shows an error and stays open when the status table cannot be opened", async () => {
    openOrFocusStatusTab.mockRejectedValue(new Error(ERROR_NO_TABS));
    await openStatusTable();
    // showError
    expect(readStatusLine().textContent).toBe(`Error opening status table: ${ERROR_NO_TABS}`);
    // closePopup
    expect(window.close).not.toHaveBeenCalled();
  });
});

describe("initPopup", () => {
  beforeEach(() => {
    initPopup();
  });

  test("connects start button to its action: startJobFromPopup", async () => {
    enterDoi(JOB_DOI);
    document.getElementById(START_BUTTON_ID).click();
    await waitForClickHandlers();
    // startJobFromPopup / requestJobStart
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: START_JOB_MESSAGE_TYPE, doi: JOB_DOI, caller: "requestJobStart" });
  });

  test("connects save log button to its action: saveLogFile", async () => {
    document.getElementById(SAVE_LOG_BUTTON_ID).click();
    await waitForClickHandlers();
    // saveLogFile
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: SAVE_LOG_MESSAGE_TYPE });
  });

  test("connects open status button to its action: openStatusTable", async () => {
    document.getElementById(OPEN_STATUS_TABLE_BUTTON_ID).click();
    await waitForClickHandlers();
    // openStatusTable
    expect(openOrFocusStatusTab).toHaveBeenCalledTimes(1);
  });
});
