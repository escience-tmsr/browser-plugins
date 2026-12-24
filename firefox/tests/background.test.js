const {
  EMPTY_TAB_URL, DOI_LIST_BUSY_STATE, DOI_LIST_FINISHED_STATE, DOI_LIST_STOPPED_STATE,
} = require("../src/status-view");
Object.assign(global, { EMPTY_TAB_URL, DOI_LIST_BUSY_STATE, DOI_LIST_FINISHED_STATE, DOI_LIST_STOPPED_STATE });
const {
  CAPTURE_TIMEOUT_MS, PAGE_LOAD_TIMEOUT_MS, PAGE_LOAD_PENDING_REASON, OBJECT_URL_LIFETIME_MS, SESSION_FOLDER_NAME,
  createSessionFolderName, saveProgressCsv, changeAttachmentToInline, isPageResponse, finishJob, stopJobTimeLimit,
  JOB_TIME_LIMIT_MS, LIST_PAUSE_MS, startDoiList, stopDoiList, readDownloadFolder, chooseDownloadFolder,
  armCapture, armCaptureAndNavigate, armCaptureOnly, checkBackgroundRequest, checkPageRequest, isAttachmentResponse, isCapturingPdfInTab,
  isPaywallUrl, isPdfResponse, makePdfFilename, processDownloadChange, processIncomingPdfData, recordCapture,
  recordCaptureFailure, recordContentProgress, recordDownload, replaceUnsafeFilenameCharacters, reportPdfDownloadFailure,
  recordArrivingPdf, sanitizeDoi, summarizeDoiList, resumeDoiList, sendProgressUpdate, startJob, startPageLoadWatch,
  storeDetailsInSessionData,
  forgetAllManualTabs, forgetManualTab, noticeManualTabResponse, watchManualTab,
  watchTabOpenedFromManualTab, makeDoiUrl,
} = require("../src/background.functions");
const {
  STATUS_SUCCESS, STATUS_NOT_FOUND, STATUS_ACCESS_ERROR, STATUS_SKIPPED, STATUS_PENDING,
  STAGE_PUBLISHER_PAGE, STAGE_PDF_LINK, STAGE_PDF_DOWNLOAD,
} = require("../src/progress-table");
const STATUS_CONSTANTS = { STATUS_SUCCESS, STATUS_NOT_FOUND, STATUS_ACCESS_ERROR, STATUS_SKIPPED, STATUS_PENDING };
const STAGE_CONSTANTS = { STAGE_PUBLISHER_PAGE, STAGE_PDF_LINK, STAGE_PDF_DOWNLOAD };

const DOI = "10.1234/doi";
const DOI_URL = "https://doi.org/" + DOI;
const TAB_ID = 123;
const PROGRESS_TABLE_HTML = "<table></table>";

const PDF_FILENAME = "10.1234_doi.pdf";
const BLOCKED_URL = "https://publisher.example/pdf/1.pdf";
const ROBOTS_BLOCK_REASON = "blocked by robots.txt";
const BLOCK_STATUS = `${STATUS_ACCESS_ERROR}: ${ROBOTS_BLOCK_REASON}`;
const CAPTURE_PAGE_NUMBER = 2;
const CLICKED_URL = "https://publisher.example/article/1";
const MANUAL_PAGE_LABEL = "2 (by hand)";
const VIEWER_PDF_URL = "https://pdf.publisher.example/1-S0004-main.pdf?token=abc";
const MANUAL_PDF_FILE_NAME = "10.1234_doi-by-hand.pdf";
const OTHER_SESSION = { doi: "10.1234/other", pageNumber: 3 };
const OTHER_PDF_FILENAME = "10.1234_other.pdf";
const PAPER_METADATA = { title: "A paper", authors: "R. Sebastiani", year: "1994" };
const EXTENSION_BASE_URL = "moz-extension://extension-id/";
const DOWNLOADS_PATH = "/home/user/Downloads";
const PROBE_URL = "blob:moz-extension://extension-id/probe";

function mockOtherBackgroundScripts() {
  const recordedStageCells = new Map();
  global.self = {
    ...STATUS_CONSTANTS,
    ...STAGE_CONSTANTS,
    openOrFocusStatusTab: jest.fn().mockResolvedValue({}),
    // summarizeDoiList: none of the list's DOIs has a saved PDF
    countDoisWithSavedPdf: jest.fn().mockReturnValue(0),
    // the DOI's last row in the progress table is its first page
    findLastPageNumber: jest.fn().mockReturnValue(1),
    // startOrSkipDoi / requestDoiMetadata
    fetchDoiMetadata: jest.fn().mockResolvedValue({ doiMetadata: PAPER_METADATA, failureReason: null }),
    recordClickedLink: jest.fn(),
    recordDoiMetadata: jest.fn(),
    recordSavedPdfPath: jest.fn(),
    // recordProgressStage and readArrivedPdfUrl: a progress table that holds the recorded cells
    recordStage: jest.fn((doi, pageNumber, stageName, stageStatus, stageResult) =>
      recordedStageCells.set(`${doi}/${pageNumber}/${stageName}`, { stageStatus, stageResult })),
    readStageCells: jest.fn((doi, pageNumber, stageName) =>
      recordedStageCells.get(`${doi}/${pageNumber}/${stageName}`) ?? null),
    renderProgressTableHtml: jest.fn().mockReturnValue(PROGRESS_TABLE_HTML),
    reportStatus: jest.fn(),
  };
  global.browser = { runtime: { sendMessage: jest.fn().mockResolvedValue(undefined) } };
  // startUnsavedDoi / findSavedPdf: no PDF of the DOI was saved before
  mockDownloadFolder([]);
}

// findSavedPdf / probeFilePath: Firefox saves an empty probe file in a download folder that holds the files of
// savedFilePaths under the name it was given, or with (1) added when a file has that name
function mockDownloadFolder(savedFilePaths, folderPath = DOWNLOADS_PATH) {
  const probeFilePaths = [];
  global.browser.downloads = {
    download: jest.fn((downloadOptions) => {
      probeFilePaths.push(createProbeFilePath(downloadOptions.filename, savedFilePaths, folderPath));
      return Promise.resolve(probeFilePaths.length);
    }),
    search: jest.fn(({ id }) => Promise.resolve([{ id, state: "complete", filename: probeFilePaths[id - 1] }])),
    onChanged: { addListener: jest.fn(), removeListener: jest.fn() },
    removeFile: jest.fn().mockResolvedValue(undefined),
    erase: jest.fn().mockResolvedValue([]),
  };
  Object.assign(URL, { createObjectURL: jest.fn().mockReturnValue(PROBE_URL), revokeObjectURL: jest.fn() });
}

// Windows separates folders with a backslash
function createProbeFilePath(requestedFilePath, savedFilePaths, folderPath) {
  const nameIsTaken = savedFilePaths.includes(requestedFilePath);
  const probeFilePath = nameIsTaken ? requestedFilePath.replace(/\.pdf$/, "(1).pdf") : requestedFilePath;
  const folderSeparator = folderPath.includes("\\") ? "\\" : "/";
  return folderPath + folderSeparator + probeFilePath.replaceAll("/", folderSeparator);
}

function resetBackgroundState() {
  global.captureSession = null;
  global.jobPageCounter = 0;
  global.pageLoadTimeoutId = null;
  global.runningJobDoi = null;
  global.jobTimeLimitId = null;
  global.runningDoiList = null;
  global.reportedDoiList = null;
  global.listPauseTimeoutId = null;
  global.manualPdfCopies = new Map();
  global.repeatedManualPdfUrls = new Set();
  global.probedFileUrls = new Set();
  global.manualPageLabels = new Map();
  global.chosenDownloadFolder = null;
}

function createManualTab() {
  return { doi: DOI, clickedPageNumber: "1", manualPageLabel: MANUAL_PAGE_LABEL, clickedUrl: CLICKED_URL };
}

// readManualTabs, storeManualTabs, readManualDownloads and storeManualDownloads, with storedValues as the storage
function mockStorage(storedValues) {
  global.browser.storage = {
    local: {
      get: jest.fn((storageKeys) => Promise.resolve(Object.fromEntries([storageKeys].flat().map((storageKey) => [storageKey, storedValues[storageKey]])))),
      set: jest.fn((newValues) => Promise.resolve(Object.assign(storedValues, newValues))),
    },
  };
}

function expectPdfDownloadFailureReported(failureReasonPattern) {
  expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching(`^❌ PDF download failed: ${failureReasonPattern}`), true);
}

// recordProgressStage records the download stage and sends the table, whose DOI cells are green only after
// recordSavedPdfPath
function expectSavedPdfBeforeProgressUpdate() {
  const savedPdfCallOrder = self.recordSavedPdfPath.mock.invocationCallOrder[0];
  const downloadStageCallIndex = self.recordStage.mock.calls
    .findIndex(([, , stageName]) => stageName === STAGE_PDF_DOWNLOAD);
  expect(savedPdfCallOrder).toBeLessThan(self.recordStage.mock.invocationCallOrder[downloadStageCallIndex]);
}

function countReportedErrors() {
  return self.reportStatus.mock.calls.filter(([, isError]) => isError).length;
}

beforeEach(() => {
  mockOtherBackgroundScripts();
  resetBackgroundState();
});

afterEach(() => {
  jest.useRealTimers();
});

// a comment before a check or a mock gives the path of calls from the tested function to the checked or mocked call
describe("startJob", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    // startJobForDoi / openDoiPageInBackgroundTab and startJobForDoi / openDoiPageInBackgroundTab / startJobInTab
    global.browser.tabs = {
      create: jest.fn().mockResolvedValue({ id: TAB_ID }),
      update: jest.fn().mockResolvedValue({ id: TAB_ID }),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    // startJobForDoi / openDoiPageInBackgroundTab / storeJobForTab
    global.browser.storage = { local: { set: jest.fn().mockResolvedValue(undefined) } };
  });

  test("opens the DOI page and stores the job for its tab", async () => {
    await startJob(DOI);
    // startJobForDoi / openDoiPageInBackgroundTab / startJobInTab / storeJobForTab
    const [storedValues] = browser.storage.local.set.mock.calls[0];
    expect(storedValues.job).toEqual(expect.objectContaining({ url: DOI_URL, doi: DOI, tabId: TAB_ID }));
    // startJobForDoi / openDoiPageInBackgroundTab / startJobInTab
    expect(browser.tabs.update).toHaveBeenCalledWith(TAB_ID, { url: DOI_URL });
  });

  test("stores the job before the DOI page is requested, so the robots.txt check recognises the tab", async () => {
    await startJob(DOI);
    // startJobForDoi / openDoiPageInBackgroundTab
    expect(browser.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: "about:blank" }));
    // startJobForDoi / openDoiPageInBackgroundTab / startJobInTab / storeJobForTab and
    // startJobForDoi / openDoiPageInBackgroundTab / startJobInTab
    expect(browser.storage.local.set.mock.invocationCallOrder[0]).toBeLessThan(browser.tabs.update.mock.invocationCallOrder[0]);
  });

  test("opens the status tab and keeps it in view", async () => {
    await startJob(DOI);
    // startJobForDoi / showStatusTable
    expect(self.openOrFocusStatusTab).toHaveBeenCalledTimes(1);
    // startJobForDoi / openDoiPageInBackgroundTab
    expect(browser.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ active: false }));
  });

  test("still starts the job when the status tab cannot be opened", async () => {
    // startJobForDoi / showStatusTable
    self.openOrFocusStatusTab.mockRejectedValue(new Error("no tabs"));
    await startJob(DOI);
    await Promise.resolve();  // let the rejection handler run
    // startJobForDoi / openDoiPageInBackgroundTab / startJobInTab
    expect(browser.tabs.update).toHaveBeenCalledWith(TAB_ID, { url: DOI_URL });
    // startJobForDoi / openDoiPageInBackgroundTab / startJobInTab / storeJobForTab
    expect(browser.storage.local.set).toHaveBeenCalledTimes(1);
    // startJobForDoi / showStatusTable
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Could not open status table"), true);
  });

  test("reports an error without a message by its value", async () => {
    // startJobForDoi / openDoiPageInBackgroundTab
    browser.tabs.create.mockRejectedValue("no tab created");
    await startJob(DOI);
    // startJobForDoi / openDoiPageInBackgroundTab
    expect(self.reportStatus).toHaveBeenCalledWith("Could not start job: no tab created", true);
  });

  test("rejects a text that is not a DOI without opening a tab", async () => {
    // rejectInvalidDoi
    await expect(startJob("???")).rejects.toThrow('Invalid DOI: "???"');
    expect(self.reportStatus).toHaveBeenCalledWith('Could not start job: Invalid DOI: "???"', true);
    // startJobForDoi / openDoiPageInBackgroundTab
    expect(browser.tabs.create).not.toHaveBeenCalled();
    // startJobForDoi / startPageLoadWatch / recordProgressStage
    expect(self.recordStage).not.toHaveBeenCalled();
  });

  test("shows a placeholder row for the DOI page", async () => {
    await startJob(DOI);
    // startJobForDoi / startPageLoadWatch / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(
      DOI, 1, STAGE_PUBLISHER_PAGE, `${STATUS_PENDING}: ${PAGE_LOAD_PENDING_REASON}`, DOI_URL);
  });

  test("starts counting pages from zero again", async () => {
    global.jobPageCounter = 3;
    await startJob(DOI);
    // startJobForDoi
    expect(global.jobPageCounter).toBe(0);
  });

  test("reports a job that cannot be stored", async () => {
    // startJobForDoi / openDoiPageInBackgroundTab / storeJobForTab
    global.browser.storage.local.set = jest.fn().mockImplementation(() => {
      throw new Error("something went wrong!");
    });
    await startJob(DOI);
    // startJobForDoi / openDoiPageInBackgroundTab
    expect(self.reportStatus).toHaveBeenCalledWith("Could not start job: something went wrong!", true);
  });
});

describe("sanitizeDoi", () => {
  const MAX_DOI_LENGTH = 100;

  test("strips a doi: prefix", () => {
    expect(sanitizeDoi("doi:10.1613/jair.1.20161"))
      .toBe("10.1613/jair.1.20161");
  });

  test("strips a doi.org url prefix", () => {
    expect(sanitizeDoi("https://doi.org/10.1613/jair.1.20161"))
      .toBe("10.1613/jair.1.20161");
  });

  test("keeps brackets and the other visible characters", () => {
    expect(sanitizeDoi("10.1002/(SICI)1097-4571(199806)49:8<693::AID-ASI4>3.0.CO;2-O"))
      .toBe("10.1002/(SICI)1097-4571(199806)49:8<693::AID-ASI4>3.0.CO;2-O");
  });

  test("keeps existing underscores", () => {
    expect(sanitizeDoi("10.1234/a__b"))
      .toBe("10.1234/a__b");
  });

  test("replaces whitespace and control characters by single underscores", () => {
    expect(sanitizeDoi("10.1234/a \t\u0000b"))
      .toBe("10.1234/a_b");
  });

  test("removes surrounding whitespace", () => {
    expect(sanitizeDoi(" 10.1234/abc "))
      .toBe("10.1234/abc");
  });

  test("limits the length", () => {
    expect(sanitizeDoi("10.1234/" + "a".repeat(200)))
      .toHaveLength(MAX_DOI_LENGTH);
  });
});

describe("startPageLoadWatch", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  test("shows page 1 as pending until it is confirmed", () => {
    startPageLoadWatch(DOI, DOI_URL);
    // recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(
      DOI, 1, STAGE_PUBLISHER_PAGE, `${STATUS_PENDING}: ${PAGE_LOAD_PENDING_REASON}`, DOI_URL);
    // recordProgressStage / sendProgressUpdate
    expect(browser.runtime.sendMessage).toHaveBeenCalledTimes(1);
  });

  test("marks page 1 as failed when it is not confirmed in time", () => {
    startPageLoadWatch(DOI, DOI_URL);
    jest.advanceTimersByTime(PAGE_LOAD_TIMEOUT_MS);
    // markPageLoadFailed / recordProgressStage
    expect(self.recordStage).toHaveBeenLastCalledWith(
      DOI, 1, STAGE_PUBLISHER_PAGE, `${STATUS_ACCESS_ERROR}: page did not load`, DOI_URL);
    // recordProgressStage / sendProgressUpdate and markPageLoadFailed / recordProgressStage / sendProgressUpdate
    expect(browser.runtime.sendMessage).toHaveBeenCalledTimes(2);
    // markPageLoadFailed
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching(DOI_URL), true);
  });

  test("cancels the timeout of an earlier job", () => {
    const OTHER_DOI = "10.1234/other";
    startPageLoadWatch(OTHER_DOI, "https://doi.org/" + OTHER_DOI);
    startPageLoadWatch(DOI, DOI_URL);
    jest.runAllTimers();
    // markPageLoadFailed / recordProgressStage
    expect(self.recordStage).not.toHaveBeenCalledWith(
      OTHER_DOI, 1, STAGE_PUBLISHER_PAGE, expect.stringMatching(`^${STATUS_ACCESS_ERROR}`), expect.anything());
  });
});

describe("sendProgressUpdate", () => {
  test("sends the current table to the status tab", () => {
    sendProgressUpdate();
    // summarizeDoiList: no list was started
    expect(browser.runtime.sendMessage)
      .toHaveBeenCalledWith({ type: "progress-update", html: PROGRESS_TABLE_HTML, doiList: null });
  });

  test("ignores a missing status tab", () => {
    browser.runtime.sendMessage.mockRejectedValue(new Error("no receiver"));
    expect(() => sendProgressUpdate()).not.toThrow();
  });
});

describe("recordContentProgress", () => {
  const PAGE_URL = "https://publisher.example/article";
  const PDF_URL = "https://publisher.example/article.pdf";

  beforeEach(() => {
    jest.useFakeTimers();
  });

  test("a confirmed page load is recorded and cancels the page-load timeout", () => {
    startPageLoadWatch(DOI, DOI_URL);
    recordContentProgress({ stage: "page", doi: DOI, url: PAGE_URL });
    // recordProgressStage
    expect(self.recordStage).toHaveBeenLastCalledWith(DOI, 1, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    jest.runAllTimers();
    // startPageLoadWatch / markPageLoadFailed / recordProgressStage, prevented by cancelPageLoadTimeout
    expect(self.recordStage).not.toHaveBeenCalledWith(
      DOI, 1, STAGE_PUBLISHER_PAGE, expect.stringMatching(`^${STATUS_ACCESS_ERROR}`), DOI_URL);
  });

  test("a page load belongs to the page after the ones already captured", () => {
    global.jobPageCounter = 2;
    recordContentProgress({ stage: "page", doi: DOI, url: PAGE_URL });
    // recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, 3, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
  });

  test("a found link is recorded with its url", () => {
    recordContentProgress({ stage: "pdf-link", doi: DOI, found: true, url: PDF_URL });
    // recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, 1, STAGE_PDF_LINK, STATUS_SUCCESS, PDF_URL);
    // recordProgressStage / sendProgressUpdate
    expect(browser.runtime.sendMessage).toHaveBeenCalledTimes(1);
  });

  test("a found button is recorded without a url", () => {
    recordContentProgress({ stage: "pdf-link", doi: DOI, found: true, url: null });
    // recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, 1, STAGE_PDF_LINK, STATUS_SUCCESS, null);
  });

  test("a missing link is recorded as not found", () => {
    recordContentProgress({ stage: "pdf-link", doi: DOI, found: false, url: null });
    // recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, 1, STAGE_PDF_LINK, STATUS_NOT_FOUND, null);
  });

  test("an unknown stage records nothing", () => {
    recordContentProgress({ stage: "other", doi: DOI });
    // recordProgressStage
    expect(self.recordStage).not.toHaveBeenCalled();
    // recordProgressStage / sendProgressUpdate
    expect(browser.runtime.sendMessage).not.toHaveBeenCalled();
  });
});

describe("armCaptureAndNavigate", () => {
  test("arms a capture for the expected url and navigates the tab to it", () => {
    global.browser.tabs = { update: jest.fn() };
    const expectedUrl = "https://domain/dir";
    armCaptureAndNavigate(DOI, TAB_ID, expectedUrl);
    expect(self.reportStatus).toHaveBeenCalledWith(`Entering armCaptureAndNavigate for ${expectedUrl}`);
    expect(browser.tabs.update).toHaveBeenCalledWith(TAB_ID, { url: expectedUrl });
    // armCapture
    expect(global.captureSession).toEqual(expect.objectContaining({ doi: DOI, tabId: TAB_ID, expectedUrl }));
  });
});

describe("armCapture", () => {
  let expectedUrl = "";

  beforeEach(() => {
    jest.useFakeTimers();
    expectedUrl = "https://domain/dir";
  });

  test("starts a capture session for the first page", () => {
    const returnedFileType = armCapture(DOI, TAB_ID, expectedUrl);
    expect(self.reportStatus).toHaveBeenCalledTimes(1);
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Armed capture"));
    // createCaptureSession
    expect(global.captureSession).toEqual(expect.objectContaining(
      { tabId: TAB_ID, doi: DOI, expectedUrl, sawPdf: false, pageNumber: 1 }));
    // guessTargetType / guessTargetTypeFromUrl
    expect(returnedFileType).toBe("HTML");
  });

  test("expects a PDF for a download url", () => {
    expectedUrl = "download?file=abc.pdf";
    // guessTargetType / guessTargetTypeFromUrl
    expect(armCapture(DOI, TAB_ID, expectedUrl)).toBe("PDF");
  });

  test("has an unknown target type without an expected url", () => {
    // guessTargetType
    expect(armCapture(DOI, TAB_ID, null)).toBe("unknown");
  });

  test("reports a capture without any PDF response when it times out", () => {
    armCapture(DOI, TAB_ID, expectedUrl);
    // startCaptureTimeout / handleCaptureTimeout / recordCaptureFailure / reportPdfDownloadFailure
    expect(countReportedErrors()).toBe(0);
    jest.runAllTimers();
    // startCaptureTimeout / handleCaptureTimeout / recordCaptureFailure / reportPdfDownloadFailure
    expectPdfDownloadFailureReported("No PDF response");
    // startCaptureTimeout / handleCaptureTimeout / endCaptureSession
    expect(global.captureSession).toBe(null);
  });

  test("reports an html page instead of a PDF when it times out", () => {
    armCapture(DOI, TAB_ID, expectedUrl);
    global.captureSession.lastMainContentType = "text/html";
    jest.runAllTimers();
    // startCaptureTimeout / handleCaptureTimeout / recordCaptureFailure / reportPdfDownloadFailure
    expectPdfDownloadFailureReported("Received HTML");
    // startCaptureTimeout / handleCaptureTimeout / endCaptureSession
    expect(global.captureSession).toBe(null);
  });

  test("reports an html page with a paywall url as a redirect when it times out", () => {
    armCapture(DOI, TAB_ID, expectedUrl);
    global.captureSession.lastMainContentType = "text/html";
    global.captureSession.lastMainUrl = "https://domain/login";
    jest.runAllTimers();
    // startCaptureTimeout / handleCaptureTimeout / recordCaptureFailure / reportPdfDownloadFailure
    expectPdfDownloadFailureReported("Redirected");
    // startCaptureTimeout / handleCaptureTimeout / endCaptureSession
    expect(global.captureSession).toBe(null);
  });

  test("reports a denied access when it times out", () => {
    armCapture(DOI, TAB_ID, expectedUrl);
    global.captureSession.lastMainStatus = 401;
    jest.runAllTimers();
    // startCaptureTimeout / handleCaptureTimeout / recordCaptureFailure / reportPdfDownloadFailure
    expectPdfDownloadFailureReported("Access denied");
    // startCaptureTimeout / handleCaptureTimeout / endCaptureSession
    expect(global.captureSession).toBe(null);
  });

  test("a failed capture is recorded with its status and target url", () => {
    armCapture(DOI, TAB_ID, expectedUrl);
    global.captureSession.lastMainStatus = 403;
    jest.runAllTimers();
    // startCaptureTimeout / handleCaptureTimeout / recordCaptureFailure / recordCapture / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(
      DOI, 1, STAGE_PDF_DOWNLOAD, expect.stringMatching(`^${STATUS_ACCESS_ERROR}: Access denied`), expectedUrl);
  });

  test("a capture without any PDF response is recorded as not found", () => {
    armCapture(DOI, TAB_ID, expectedUrl);
    jest.runAllTimers();
    // startCaptureTimeout / handleCaptureTimeout / recordCaptureFailure / recordCapture / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(
      DOI, 1, STAGE_PDF_DOWNLOAD, expect.stringMatching(`^${STATUS_NOT_FOUND}: No PDF response`), expectedUrl);
  });

  test("a failed capture without any known url is recorded with an empty url", () => {
    armCapture(DOI, TAB_ID, null);
    jest.runAllTimers();
    // startCaptureTimeout / handleCaptureTimeout / recordCaptureFailure / recordCapture / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(
      DOI, 1, STAGE_PDF_DOWNLOAD, expect.stringMatching(`^${STATUS_NOT_FOUND}`), "");
  });

  test("each capture of a job gets the next page number", () => {
    armCapture(DOI, TAB_ID, expectedUrl);
    // createCaptureSession
    expect(global.captureSession.pageNumber).toBe(1);
    armCapture(DOI, TAB_ID, expectedUrl);
    expect(global.jobPageCounter).toBe(2);
    // createCaptureSession
    expect(global.captureSession.pageNumber).toBe(2);
  });

  test("captures after the first one also guess the target type from the url", () => {
    // guessTargetType / guessTargetTypeFromUrl
    expect(armCapture(DOI, TAB_ID, expectedUrl)).toBe("HTML");
    expect(armCapture(DOI, TAB_ID, "download?file=abc.pdf")).toBe("PDF");
  });

  test("a new capture records the previous page's capture as skipped", () => {
    const LANDING_URL = "https://domain/landing";
    armCapture(DOI, TAB_ID, expectedUrl);
    const previousSession = global.captureSession;
    previousSession.lastMainUrl = LANDING_URL;
    armCapture(DOI, TAB_ID, expectedUrl);
    // closePreviousCapture / recordStoppedCapture / recordCapture / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, previousSession.pageNumber, STAGE_PDF_DOWNLOAD,
      `${STATUS_SKIPPED}: capture stopped by new capture on page ${previousSession.pageNumber + 1}`, LANDING_URL);
  });

  test("a new capture records a previous capture whose PDF was not saved as skipped, with the PDF's address", () => {
    armCapture(DOI, TAB_ID, expectedUrl);
    const previousSession = global.captureSession;
    // markPdfDetected: a PDF that the page loads by itself
    recordArrivingPdf(previousSession, BLOCKED_URL);
    armCapture(DOI, TAB_ID, expectedUrl);
    // closePreviousCapture / recordStoppedCapture / readArrivedPdfUrl / recordCapture / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, previousSession.pageNumber, STAGE_PDF_DOWNLOAD,
      `${STATUS_SKIPPED}: capture stopped by new capture on page ${previousSession.pageNumber + 1}`, BLOCKED_URL);
  });

  test("a new capture does not overwrite a previous capture that saved its PDF", () => {
    armCapture(DOI, TAB_ID, expectedUrl);
    recordDownload(global.captureSession, STATUS_SUCCESS, PDF_FILENAME);
    self.recordStage.mockClear();
    armCapture(DOI, TAB_ID, expectedUrl);
    // closePreviousCapture / recordStoppedCapture
    expect(self.recordStage).not.toHaveBeenCalled();
  });

  test("a new capture cancels the previous capture's timeout", () => {
    armCapture(DOI, TAB_ID, expectedUrl);
    jest.advanceTimersByTime(CAPTURE_TIMEOUT_MS / 1.5);
    armCapture(DOI, TAB_ID, expectedUrl);
    jest.advanceTimersByTime(CAPTURE_TIMEOUT_MS / 1.5);
    // startCaptureTimeout / handleCaptureTimeout / recordCaptureFailure / reportPdfDownloadFailure
    expect(countReportedErrors()).toBe(0);
    // startCaptureTimeout / handleCaptureTimeout / endCaptureSession
    expect(global.captureSession).not.toBe(null);
    jest.runAllTimers();
    // startCaptureTimeout / handleCaptureTimeout / recordCaptureFailure / reportPdfDownloadFailure
    expect(countReportedErrors()).toBe(1);
  });
});

describe("recordCapture", () => {
  const PDF_URL = "https://domain/a.pdf";

  test("records in the given session's row and pushes the table", () => {
    recordCapture(OTHER_SESSION, STATUS_SUCCESS, PDF_URL);
    // recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(
      OTHER_SESSION.doi, OTHER_SESSION.pageNumber, STAGE_PDF_DOWNLOAD, STATUS_SUCCESS, PDF_URL);
    // recordProgressStage / sendProgressUpdate
    expect(browser.runtime.sendMessage).toHaveBeenCalledTimes(1);
  });
});

describe("recordArrivingPdf", () => {
  test("shows the PDF's address as pending in the download stage of the session's row", () => {
    recordArrivingPdf(OTHER_SESSION, BLOCKED_URL);
    // recordCapture / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(
      OTHER_SESSION.doi, OTHER_SESSION.pageNumber, STAGE_PDF_DOWNLOAD, `${STATUS_PENDING}: PDF arriving`, BLOCKED_URL);
  });
});

describe("isPaywallUrl", () => {
  test("text with paywall words 1/2", () => {
    expect(isPaywallUrl("https://domain/some_paywall_file"))
      .toBe(true);
  });

  test("text with paywall words 2/2", () => {
    expect(isPaywallUrl("https://domain/some_account_file"))
      .toBe(true);
  });

  test("text with paywall words in upper case", () => {
    expect(isPaywallUrl("https://domain/SignIn?next=/article"))
      .toBe(true);
  });

  test("text without paywall words", () => {
    expect(isPaywallUrl("https://domain/no_special_file"))
      .toBe(false);
  });
});

describe("recordCaptureFailure", () => {
  const PDF_URL = "https://domain/a.pdf";
  const REASON = "paywall";

  test("records the status with its reason and reports the failure", () => {
    recordCaptureFailure(OTHER_SESSION, STATUS_ACCESS_ERROR, REASON, PDF_URL);
    // recordCapture / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(
      OTHER_SESSION.doi, OTHER_SESSION.pageNumber, STAGE_PDF_DOWNLOAD, `${STATUS_ACCESS_ERROR}: ${REASON}`, PDF_URL);
    // reportPdfDownloadFailure
    expectPdfDownloadFailureReported(REASON);
  });
});

describe("reportPdfDownloadFailure", () => {
  test("reports the failure with its reason as an error", () => {
    reportPdfDownloadFailure("text");
    expectPdfDownloadFailureReported("text");
  });
});

describe("armCaptureOnly", () => {
  test("arms a capture for the tab without an expected url", async () => {
    const result = await armCaptureOnly(DOI, TAB_ID);
    expect(result).toBe(true);
    expect(self.reportStatus).toHaveBeenCalledWith("Entering armCaptureOnly");
    // armCapture
    expect(global.captureSession).toEqual(expect.objectContaining({ doi: DOI, tabId: TAB_ID, expectedUrl: null }));
  });
});

describe("isCapturingPdfInTab", () => {
  test("is not capturing without a capture session", () => {
    expect(isCapturingPdfInTab(null, 1))
      .toBe(false);
  });

  test("is capturing in the session's tab", () => {
    expect(isCapturingPdfInTab({ tabId: 1 }, 1))
      .toBe(true);
  });

  test("is not capturing in another tab than the session's", () => {
    expect(isCapturingPdfInTab({ tabId: 2 }, 1))
      .toBe(false);
  });
});

describe("storeDetailsInSessionData", () => {
  const responseDetails = {
    type: "main_frame",
    url: "url",
    statusCode: "statusCode",
    responseHeaders: [{ name: "Content-type", value: "Content-type" }],
  };

  test("stores the details of a main frame response in the session", () => {
    const sessionData = {};
    storeDetailsInSessionData(sessionData, responseDetails);
    expect(sessionData.lastMainUrl).toBe(responseDetails.url);
    expect(sessionData.lastMainStatus).toBe(responseDetails.statusCode);
    // readHeaderValue
    expect(sessionData.lastMainContentType).toBe("content-type");
  });

  test("ignores the details of a response that is not a main frame", () => {
    const sessionData = {};
    storeDetailsInSessionData(sessionData, { ...responseDetails, type: "image" });
    expect(sessionData).toEqual({});
  });
});

describe("isPdfResponse", () => {
  test("is not a pdf response without headers", () => {
    expect(isPdfResponse({ responseHeaders: null }))
      .toBe(false);
  });

  test("is a pdf response with a pdf content type", () => {
    expect(isPdfResponse({
           responseHeaders: [ { name: "Content-type",
                                value: "application/pdf" } ]
           }))
      .toBe(true);
  });
});

describe("isPageResponse", () => {
  test("is a response to a page loaded in the tab", () => {
    expect(isPageResponse({ type: "main_frame" })).toBe(true);
  });

  test("is not a response to a request that a page makes by itself", () => {
    expect(isPageResponse({ type: "xmlhttprequest" })).toBe(false);
  });
});

describe("changeAttachmentToInline", () => {
  test("makes a forced download a response that Firefox shows, keeping its file name", () => {
    const responseHeaders = [
      { name: "content-type", value: "application/pdf" },
      { name: "content-disposition", value: "attachment;filename=live-49-1387-jair.pdf" },
    ];
    expect(changeAttachmentToInline(responseHeaders)).toEqual([
      { name: "content-type", value: "application/pdf" },
      { name: "content-disposition", value: "inline;filename=live-49-1387-jair.pdf" },
    ]);
  });

  test("reads the header name and its value in any case", () => {
    expect(changeAttachmentToInline([{ name: "Content-Disposition", value: " Attachment; filename=a.pdf" }]))
      .toEqual([{ name: "Content-Disposition", value: "inline; filename=a.pdf" }]);
  });
});

describe("isAttachmentResponse", () => {
  test("is not an attachment response without headers", () => {
    expect(isAttachmentResponse({ responseHeaders: null }))
      .toBe(false);
  });

  test("is an attachment response with an attachment disposition", () => {
    expect(isAttachmentResponse({
           responseHeaders: [ { name: "Content-disposition",
                                value: "attachment" } ]
           }))
      .toBe(true);
  });
});

describe("finishJob", () => {
  let storedValues;

  beforeEach(() => {
    storedValues = { job: { doi: DOI, tabId: TAB_ID } };
    mockStorage(storedValues);
    global.runningJobDoi = DOI;
  });

  test("finishes the running job, reports its outcome and marks its tab as finished", async () => {
    await finishJob(DOI, "PDF saved");
    expect(self.reportStatus).toHaveBeenCalledWith("DOI finished: PDF saved");
    expect(global.runningJobDoi).toBeNull();
    // markJobFinished
    expect(storedValues.finishedJobTabId).toBe(TAB_ID);
  });

  test("ignores the end of a DOI that is not running", async () => {
    await finishJob("10.1234/other", "PDF saved");
    expect(self.reportStatus).not.toHaveBeenCalled();
    expect(global.runningJobDoi).toBe(DOI);
  });

  test("marks no tab as finished when no job is stored", async () => {
    delete storedValues.job;
    await finishJob(DOI, "PDF saved");
    // markJobFinished
    expect(storedValues.finishedJobTabId).toBeNull();
  });

  test("ignores a second end signal of the same DOI", async () => {
    await finishJob(DOI, "no link or button found");
    await finishJob(DOI, "no PDF after the link or button");
    expect(self.reportStatus).toHaveBeenCalledTimes(1);
  });
});

describe("the time limit of a job", () => {
  const TIME_LIMIT_STATUS = `${STATUS_ACCESS_ERROR}: time limit reached`;

  function mockStageCells(stageCellsByRowAndStage) {
    // handleJobTimeLimit / recordReachedTimeLimit / findUnfinishedStage
    self.readStageCells = jest.fn((doi, rowNumber, stageName) => stageCellsByRowAndStage[`${rowNumber}/${stageName}`] ?? null);
  }

  // the page-load watch of startJob finishes the job after 30 seconds, unless the content script reports the page
  async function startJobWithLoadedPage() {
    await startJob(DOI);
    recordContentProgress({ stage: "page", doi: DOI, url: DOI_URL });
    self.recordStage.mockClear();
  }

  beforeEach(() => {
    jest.useFakeTimers();
    // startJobForDoi / openDoiPageInBackgroundTab
    global.browser.tabs = {
      create: jest.fn().mockResolvedValue({ id: TAB_ID }),
      update: jest.fn().mockResolvedValue({ id: TAB_ID }),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    // startJobForDoi / openDoiPageInBackgroundTab / startJobInTab / storeJobForTab and finishJob / markJobFinished
    mockStorage({});
  });

  test("finishes a job that has not finished in time, and records it in the first unfinished stage of its row", async () => {
    mockStageCells({ [`1/${STAGE_PUBLISHER_PAGE}`]: { stageStatus: STATUS_SUCCESS, stageResult: DOI_URL } });
    await startJobWithLoadedPage();
    jest.advanceTimersByTime(JOB_TIME_LIMIT_MS);
    // startJobForDoi / startJobTimeLimit / handleJobTimeLimit / recordReachedTimeLimit / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, 1, STAGE_PDF_LINK, TIME_LIMIT_STATUS, null);
    // startJobForDoi / startJobTimeLimit / handleJobTimeLimit / finishJob
    expect(self.reportStatus).toHaveBeenCalledWith("DOI finished: time limit reached");
  });

  test("does not finish a job before its time limit", async () => {
    await startJobWithLoadedPage();
    jest.advanceTimersByTime(JOB_TIME_LIMIT_MS - 1);
    // startJobForDoi / startJobTimeLimit / handleJobTimeLimit / finishJob
    expect(global.runningJobDoi).toBe(DOI);
  });

  test("keeps the result of a stage that is still pending", async () => {
    mockStageCells({ [`1/${STAGE_PUBLISHER_PAGE}`]: { stageStatus: `${STATUS_PENDING}: waiting`, stageResult: DOI_URL } });
    await startJobWithLoadedPage();
    jest.advanceTimersByTime(JOB_TIME_LIMIT_MS);
    // startJobForDoi / startJobTimeLimit / handleJobTimeLimit / recordReachedTimeLimit / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, 1, STAGE_PUBLISHER_PAGE, TIME_LIMIT_STATUS, DOI_URL);
  });

  test("records the time limit in the row of a capture that is waiting", async () => {
    mockStageCells({ [`2/${STAGE_PUBLISHER_PAGE}`]: { stageStatus: STATUS_SUCCESS, stageResult: DOI_URL },
                     [`2/${STAGE_PDF_LINK}`]: { stageStatus: STATUS_SUCCESS, stageResult: null } });
    await startJobWithLoadedPage();
    global.captureSession = { doi: DOI, pageNumber: 2, sawPdf: false };
    jest.advanceTimersByTime(JOB_TIME_LIMIT_MS);
    // startJobForDoi / startJobTimeLimit / handleJobTimeLimit / recordReachedTimeLimit / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, 2, STAGE_PDF_DOWNLOAD, TIME_LIMIT_STATUS, null);
  });

  test("records nothing in a row whose stages have all finished", async () => {
    const finishedCells = { stageStatus: STATUS_SUCCESS, stageResult: null };
    mockStageCells({ [`1/${STAGE_PUBLISHER_PAGE}`]: finishedCells, [`1/${STAGE_PDF_LINK}`]: finishedCells,
                     [`1/${STAGE_PDF_DOWNLOAD}`]: finishedCells });
    await startJobWithLoadedPage();
    jest.advanceTimersByTime(JOB_TIME_LIMIT_MS);
    // startJobForDoi / startJobTimeLimit / handleJobTimeLimit / recordReachedTimeLimit / recordProgressStage
    expect(self.recordStage).not.toHaveBeenCalled();
    // startJobForDoi / startJobTimeLimit / handleJobTimeLimit / finishJob
    expect(self.reportStatus).toHaveBeenCalledWith("DOI finished: time limit reached");
  });

  test("does not count the time after a PDF was detected", async () => {
    await startJobWithLoadedPage();
    stopJobTimeLimit();
    jest.advanceTimersByTime(JOB_TIME_LIMIT_MS);
    // startJobForDoi / startJobTimeLimit / handleJobTimeLimit / finishJob
    expect(global.runningJobDoi).toBe(DOI);
  });

  test("stops when the job finishes", async () => {
    await startJobWithLoadedPage();
    await finishJob(DOI, "PDF saved");
    self.reportStatus.mockClear();
    jest.advanceTimersByTime(JOB_TIME_LIMIT_MS);
    // startJobForDoi / startJobTimeLimit / handleJobTimeLimit / finishJob
    expect(self.reportStatus).not.toHaveBeenCalledWith("DOI finished: time limit reached");
  });
});

describe("the ends of a job", () => {
  const BLOCKED_REQUEST = { tabId: TAB_ID, url: BLOCKED_URL };

  beforeEach(() => {
    // finishJob / markJobFinished
    mockStorage({ job: { doi: DOI, tabId: TAB_ID } });
    global.runningJobDoi = DOI;
  });

  test("a page that did not load", () => {
    jest.useFakeTimers();
    startPageLoadWatch(DOI, DOI_URL);
    jest.advanceTimersByTime(PAGE_LOAD_TIMEOUT_MS);
    // markPageLoadFailed / finishJob
    expect(self.reportStatus).toHaveBeenCalledWith("DOI finished: page did not load");
  });

  test("a page without a link or button", () => {
    recordContentProgress({ stage: "pdf-link", doi: DOI, found: false, url: null });
    // finishJobWithoutLink / finishJob
    expect(self.reportStatus).toHaveBeenCalledWith("DOI finished: no link or button found");
  });

  test("but not a page with a link or button", () => {
    recordContentProgress({ stage: "pdf-link", doi: DOI, found: true, url: BLOCKED_URL });
    // finishJobWithoutLink / finishJob
    expect(global.runningJobDoi).toBe(DOI);
  });

  test("a link or button without a PDF", () => {
    jest.useFakeTimers();
    armCapture(DOI, TAB_ID, BLOCKED_URL);
    jest.advanceTimersByTime(CAPTURE_TIMEOUT_MS);
    // startCaptureTimeout / handleCaptureTimeout / finishJob
    expect(self.reportStatus).toHaveBeenCalledWith("DOI finished: no PDF after the link or button");
  });

  test("a saved PDF", async () => {
    global.browser.downloads = { search: jest.fn().mockResolvedValue([{ id: 1, mime: "application/pdf", filename: "/d/a.pdf", url: "" }]) };
    global.captureSession = { doi: DOI, pageNumber: 1 };
    await processDownloadChange({ id: 1, state: { current: "complete" } });
    // recordFinishedDownload / finishJob
    expect(self.reportStatus).toHaveBeenCalledWith("DOI finished: PDF saved");
  });

  test("an interrupted download", async () => {
    global.browser.downloads = { search: jest.fn().mockResolvedValue([{ id: 1, mime: "application/pdf", filename: "/d/a.pdf", url: "" }]) };
    global.captureSession = { doi: DOI, pageNumber: 1 };
    await processDownloadChange({ id: 1, state: { current: "interrupted" } });
    // recordFinishedDownload / readDownloadOutcome and recordFinishedDownload / finishJob
    expect(self.reportStatus).toHaveBeenCalledWith("DOI finished: PDF download interrupted");
  });

  test("a PDF that could not be saved", async () => {
    const fakeFilter = { disconnect: jest.fn(), write: jest.fn() };
    global.browser.webRequest = { filterResponseData: jest.fn().mockReturnValue(fakeFilter) };
    // savePdfChunks / downloadAsFile
    global.browser.downloads = { download: jest.fn().mockRejectedValue(new Error("disk full")) };
    Object.assign(URL, { createObjectURL: jest.fn().mockReturnValue("blob:fake"), revokeObjectURL: jest.fn() });
    global.captureSession = { doi: DOI, pageNumber: 1 };
    processIncomingPdfData(global.captureSession, { requestId: "req-1" });
    await fakeFilter.onstop();
    // savePdfChunks / failPdfDownload / finishJob
    expect(self.reportStatus).toHaveBeenCalledWith("DOI finished: PDF download failed");
  });

  test("a block of the extension's own page request", async () => {
    // checkJobPageRequest
    self.checkRobotsAccess = jest.fn().mockResolvedValue({ accessAllowed: false, blockReason: ROBOTS_BLOCK_REASON });
    await checkPageRequest(BLOCKED_REQUEST);
    // checkJobPageRequest / blockPageRequest / recordPageRequestBlock / recordPageBlock / finishJob
    expect(self.reportStatus).toHaveBeenCalledWith(`DOI finished: ${ROBOTS_BLOCK_REASON}`);
  });

  test("a block of a capture's request", async () => {
    // checkJobPageRequest
    self.checkRobotsAccess = jest.fn().mockResolvedValue({ accessAllowed: false, blockReason: ROBOTS_BLOCK_REASON });
    global.captureSession = { doi: DOI, pageNumber: 1, sawPdf: false, timeoutId: null };
    await checkPageRequest(BLOCKED_REQUEST);
    // checkJobPageRequest / blockPageRequest / recordPageRequestBlock / recordCaptureBlock / finishJob
    expect(self.reportStatus).toHaveBeenCalledWith(`DOI finished: ${ROBOTS_BLOCK_REASON}`);
  });

  test("but not a block of a request that a page started by itself", async () => {
    // checkJobPageRequest
    self.checkRobotsAccess = jest.fn().mockResolvedValue({ accessAllowed: false, blockReason: ROBOTS_BLOCK_REASON });
    await checkPageRequest({ ...BLOCKED_REQUEST, originUrl: "https://linkinghub.example/retrieve/1" });
    // checkJobPageRequest / blockPageRequest / recordPageRequestBlock / finishJob
    expect(global.runningJobDoi).toBe(DOI);
  });
});

describe("a list of DOIs", () => {
  const FIRST_DOI = "10.1234/first";
  const SECOND_DOI = "10.1234/second";
  let nextTabId;

  // the tab of each DOI gets an id of its own
  function mockTabs() {
    nextTabId = 1;
    global.browser.tabs = {
      create: jest.fn(() => Promise.resolve({ id: nextTabId++ })),
      update: jest.fn().mockResolvedValue({}),
      remove: jest.fn().mockResolvedValue(undefined),
    };
  }

  async function waitForPromises() {
    for (let promiseRound = 0; promiseRound < 10; promiseRound++) {
      await Promise.resolve();
    }
  }

  beforeEach(() => {
    jest.useFakeTimers();
    mockTabs();
    // startJobForDoi / openDoiPageInBackgroundTab / startJobInTab / storeJobForTab and finishJob / markJobFinished
    mockStorage({});
  });

  test("starts with its first DOI, skipping invalid lines and duplicates", async () => {
    await startDoiList([FIRST_DOI, "???", `doi:${FIRST_DOI}`, SECOND_DOI]);
    // startUniqueDois
    expect(self.reportStatus).toHaveBeenCalledWith("Processing 2 DOIs (skipped: 1 invalid, 1 duplicates)");
    // startUniqueDois / startCurrentListDoi
    expect(self.reportStatus).toHaveBeenCalledWith(`DOI 1 of 2: ${FIRST_DOI}`);
    expect(global.runningJobDoi).toBe(FIRST_DOI);
  });

  test("brings the status tab to the front once, not for each DOI", async () => {
    await startDoiList([FIRST_DOI, SECOND_DOI]);
    await finishJob(FIRST_DOI, "PDF saved");
    jest.advanceTimersByTime(LIST_PAUSE_MS);
    await waitForPromises();
    // startUniqueDois / showStatusTable
    expect(self.openOrFocusStatusTab).toHaveBeenCalledTimes(1);
  });

  test("closes the tab of a finished DOI and starts the next DOI after a pause", async () => {
    await startDoiList([FIRST_DOI, SECOND_DOI]);
    await waitForPromises();
    await finishJob(FIRST_DOI, "PDF saved");
    // continueDoiList / closeTab
    expect(browser.tabs.remove).toHaveBeenCalledWith(1);
    jest.advanceTimersByTime(LIST_PAUSE_MS - 1);
    // continueDoiList / startNextListDoi / startCurrentListDoi
    expect(global.runningJobDoi).toBeNull();
    jest.advanceTimersByTime(1);
    await waitForPromises();
    expect(self.reportStatus).toHaveBeenCalledWith(`DOI 2 of 2: ${SECOND_DOI}`);
    expect(global.runningJobDoi).toBe(SECOND_DOI);
  });

  test("goes on when the tab of a finished DOI was closed already", async () => {
    browser.tabs.remove.mockRejectedValue(new Error("Invalid tab ID: 1"));
    await startDoiList([FIRST_DOI, SECOND_DOI]);
    await waitForPromises();
    await finishJob(FIRST_DOI, "PDF saved");
    jest.advanceTimersByTime(LIST_PAUSE_MS);
    await waitForPromises();
    // continueDoiList / startNextListDoi / startCurrentListDoi
    expect(global.runningJobDoi).toBe(SECOND_DOI);
  });

  test("reports the end of the list after its last DOI", async () => {
    await startDoiList([FIRST_DOI]);
    await finishJob(FIRST_DOI, "PDF saved");
    // continueDoiList / startNextListDoi
    expect(self.reportStatus).toHaveBeenCalledWith("Finished processing 1 DOI");
    expect(global.runningDoiList).toBeNull();
  });

  test("starts nothing for a list without valid DOIs", async () => {
    await startDoiList(["???", ""]);
    expect(self.reportStatus).toHaveBeenCalledWith("The list contains no valid DOIs", true);
    // startUniqueDois / startCurrentListDoi / startJobForDoi / openDoiPageInBackgroundTab
    expect(browser.tabs.create).not.toHaveBeenCalled();
  });

  test("can be stopped while a DOI is processed, which finishes that DOI", async () => {
    await startDoiList([FIRST_DOI, SECOND_DOI]);
    await stopDoiList();
    // stopRunningDoiList
    expect(self.reportStatus).toHaveBeenCalledWith("Stopped after 0 of 2 DOIs");
    // stopRunningDoiList / finishJob
    expect(self.reportStatus).toHaveBeenCalledWith("DOI finished: stopped");
    jest.advanceTimersByTime(LIST_PAUSE_MS);
    expect(self.reportStatus).not.toHaveBeenCalledWith(`DOI 2 of 2: ${SECOND_DOI}`);
  });

  test("can be stopped during the pause between two DOIs", async () => {
    await startDoiList([FIRST_DOI, SECOND_DOI]);
    await finishJob(FIRST_DOI, "PDF saved");
    await stopDoiList();
    // stopRunningDoiList
    expect(self.reportStatus).toHaveBeenCalledWith("Stopped after 1 of 2 DOIs");
    // stopRunningDoiList / finishJob: no DOI is running during the pause
    expect(self.reportStatus).not.toHaveBeenCalledWith("DOI finished: stopped");
    jest.advanceTimersByTime(LIST_PAUSE_MS);
    // continueDoiList / startNextListDoi / startCurrentListDoi, prevented by stopRunningDoiList
    expect(global.runningJobDoi).toBeNull();
  });

  test("is stopped by a single DOI started from the popup", async () => {
    await startDoiList([FIRST_DOI, SECOND_DOI]);
    await startJob(SECOND_DOI);
    // startDoiList / stopDoiList / stopRunningDoiList
    expect(self.reportStatus).toHaveBeenCalledWith("Stopped after 0 of 2 DOIs");
    expect(global.runningJobDoi).toBe(SECOND_DOI);
  });

  test("is stopped by a new list", async () => {
    await startDoiList([FIRST_DOI]);
    await startDoiList([SECOND_DOI]);
    // stopDoiList / stopRunningDoiList
    expect(self.reportStatus).toHaveBeenCalledWith("Stopped after 0 of 1 DOI");
    expect(global.runningJobDoi).toBe(SECOND_DOI);
  });

  test("processes a single DOI from the popup as a list of one, which closes its tab when it finishes", async () => {
    await startJob(FIRST_DOI);
    await waitForPromises();
    // startDoiList / startUniqueDois / describeDoiList
    expect(self.reportStatus).toHaveBeenCalledWith("Processing 1 DOI");
    await finishJob(FIRST_DOI, "PDF saved");
    // continueDoiList / closeTab
    expect(browser.tabs.remove).toHaveBeenCalledWith(1);
    // continueDoiList / startNextListDoi
    expect(self.reportStatus).toHaveBeenCalledWith("Finished processing 1 DOI");
  });

  test("can stop a single DOI from the popup", async () => {
    await startJob(FIRST_DOI);
    await stopDoiList();
    // stopRunningDoiList
    expect(self.reportStatus).toHaveBeenCalledWith("Stopped after 0 of 1 DOI");
    // stopRunningDoiList / finishJob
    expect(self.reportStatus).toHaveBeenCalledWith("DOI finished: stopped");
  });

  test("does nothing when stopped while no list is running", async () => {
    await stopDoiList();
    expect(self.reportStatus).not.toHaveBeenCalled();
  });

  describe("its summary for the simple view", () => {
    const LIST_START_TIME = 1_000_000;
    const LIST_DURATION_MS = 65_000;

    beforeEach(() => {
      jest.setSystemTime(LIST_START_TIME);
    });

    test("is empty before a list has started", () => {
      expect(summarizeDoiList()).toBeNull();
    });

    test("is busy with the first DOI at the start, without an end time, and is sent to the status tab", async () => {
      await startDoiList([FIRST_DOI, SECOND_DOI]);
      const startSummary = {
        doiCount: 2, finishedCount: 0, pdfCount: 0, listState: DOI_LIST_BUSY_STATE,
        startTime: LIST_START_TIME, endTime: null,
      };
      expect(summarizeDoiList()).toEqual(startSummary);
      // startUniqueDois / recordDoiListState / sendProgressUpdate
      expect(browser.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ doiList: startSummary }));
    });

    test("counts the finished DOIs and those of them with a saved PDF", async () => {
      self.countDoisWithSavedPdf.mockReturnValue(1);
      await startDoiList([FIRST_DOI, SECOND_DOI]);
      await finishJob(FIRST_DOI, "PDF saved");
      expect(summarizeDoiList()).toEqual(
        expect.objectContaining({ doiCount: 2, finishedCount: 1, pdfCount: 1, listState: DOI_LIST_BUSY_STATE }));
      // summarizeDoiList: only the finished DOIs are counted
      expect(self.countDoisWithSavedPdf).toHaveBeenLastCalledWith([FIRST_DOI]);
    });

    test("is finished after the last DOI, with its end time, and stays so after the list has ended", async () => {
      await startDoiList([FIRST_DOI]);
      jest.setSystemTime(LIST_START_TIME + LIST_DURATION_MS);
      await finishJob(FIRST_DOI, "PDF saved");
      // continueDoiList / startNextListDoi / recordDoiListState / chooseListEndTime
      expect(summarizeDoiList()).toEqual(expect.objectContaining({
        finishedCount: 1, listState: DOI_LIST_FINISHED_STATE, startTime: LIST_START_TIME,
        endTime: LIST_START_TIME + LIST_DURATION_MS,
      }));
      expect(global.runningDoiList).toBeNull();
    });

    test("is busy again after Continue, with the time of the stop and without the pause", async () => {
      await startDoiList([FIRST_DOI, SECOND_DOI]);
      await finishJob(FIRST_DOI, "PDF saved");
      jest.setSystemTime(LIST_START_TIME + LIST_DURATION_MS);
      await stopDoiList();
      const PAUSE_MS = 600_000;
      jest.setSystemTime(LIST_START_TIME + LIST_DURATION_MS + PAUSE_MS);
      await resumeDoiList();
      // resumeDoiList / resumeStoppedDoiList / recordDoiListState
      expect(summarizeDoiList()).toEqual(expect.objectContaining({
        finishedCount: 1, listState: DOI_LIST_BUSY_STATE, startTime: LIST_START_TIME + PAUSE_MS, endTime: null,
      }));
    });

    test("continues with the DOI that was stopped", async () => {
      await startDoiList([FIRST_DOI, SECOND_DOI]);
      await finishJob(FIRST_DOI, "PDF saved");
      jest.advanceTimersByTime(LIST_PAUSE_MS);
      await waitForPromises();
      await stopDoiList();
      self.reportStatus.mockClear();
      await resumeDoiList();
      await waitForPromises();
      // resumeStoppedDoiList
      expect(self.reportStatus).toHaveBeenCalledWith("Continuing after 1 of 2 DOIs");
      // resumeStoppedDoiList / startCurrentListDoi
      expect(self.reportStatus).toHaveBeenCalledWith(`DOI 2 of 2: ${SECOND_DOI}`);
      expect(global.runningJobDoi).toBe(SECOND_DOI);
    });

    test("does nothing for a list that was not stopped", async () => {
      await startDoiList([FIRST_DOI]);
      await finishJob(FIRST_DOI, "PDF saved");
      self.reportStatus.mockClear();
      await resumeDoiList();
      // resumeDoiList
      expect(self.reportStatus).not.toHaveBeenCalled();
      expect(global.runningDoiList).toBeNull();
    });

    test("is stopped after a stop, with the DOIs finished until then and its end time", async () => {
      await startDoiList([FIRST_DOI, SECOND_DOI]);
      await finishJob(FIRST_DOI, "PDF saved");
      jest.setSystemTime(LIST_START_TIME + LIST_DURATION_MS);
      await stopDoiList();
      // stopRunningDoiList / recordDoiListState / chooseListEndTime
      expect(summarizeDoiList()).toEqual(expect.objectContaining({
        doiCount: 2, finishedCount: 1, listState: DOI_LIST_STOPPED_STATE, endTime: LIST_START_TIME + LIST_DURATION_MS,
      }));
    });
  });
});

describe("skipping a DOI whose PDF is saved already", () => {
  const SKIPPED_STATUS = `${STATUS_SKIPPED}: already saved`;
  const SAVED_FILE_PATH = `${DOWNLOADS_PATH}/${SESSION_FOLDER_NAME}/${PDF_FILENAME}`;

  async function waitForPromises() {
    for (let promiseRound = 0; promiseRound < 20; promiseRound++) {
      await Promise.resolve();
    }
  }

  beforeEach(() => {
    jest.useFakeTimers();
    // startJobForDoi / openDoiPageInBackgroundTab
    global.browser.tabs = {
      create: jest.fn().mockResolvedValue({ id: TAB_ID }),
      update: jest.fn().mockResolvedValue({}),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    // startJobForDoi / openDoiPageInBackgroundTab / startJobInTab / storeJobForTab
    mockStorage({});
    // skipSavedDoi: the DOI has no rows yet
    self.findLastPageNumber.mockReturnValue(0);
  });

  test("skips a DOI whose PDF is in the download folder, without opening its page", async () => {
    mockDownloadFolder([`${SESSION_FOLDER_NAME}/${PDF_FILENAME}`]);
    await startJob(DOI);
    // startUnsavedDoi / findSavedPdf / probeFilePath
    expect(browser.downloads.download).toHaveBeenCalledWith({
      url: PROBE_URL, filename: `${SESSION_FOLDER_NAME}/${PDF_FILENAME}`, conflictAction: "uniquify", saveAs: false,
    });
    // startUnsavedDoi / startOrSkipDoi / skipSavedDoi
    expect(self.reportStatus).toHaveBeenCalledWith(`Skipped ${DOI}: already saved as ${SESSION_FOLDER_NAME}/${PDF_FILENAME}`);
    // startUnsavedDoi / startOrSkipDoi / skipSavedDoi / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, 1, STAGE_PDF_DOWNLOAD, SKIPPED_STATUS, PDF_FILENAME);
    expect(self.recordSavedPdfPath).toHaveBeenCalledWith(DOI, 1, SAVED_FILE_PATH);
    expectSavedPdfBeforeProgressUpdate();
    // startUnsavedDoi / startOrSkipDoi / startJobForDoi / openDoiPageInBackgroundTab
    expect(browser.tabs.create).not.toHaveBeenCalled();
    // startUnsavedDoi / startOrSkipDoi / skipSavedDoi / startNextListDoi
    expect(self.reportStatus).toHaveBeenCalledWith("Finished processing 1 DOI");
  });

  test("removes the probe files from the folder and from the list of downloads", async () => {
    mockDownloadFolder([`${SESSION_FOLDER_NAME}/${PDF_FILENAME}`]);
    await startJob(DOI);
    // startUnsavedDoi / findSavedPdf / probeFilePath / removeProbe
    expect(browser.downloads.removeFile.mock.calls).toEqual([[1], [2]]);
    expect(browser.downloads.erase.mock.calls).toEqual([[{ id: 1 }], [{ id: 2 }]]);
    // startUnsavedDoi / findSavedPdf / probeFilePath
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
    expect(global.probedFileUrls.size).toBe(0);
  });

  test("skips a DOI whose PDF found by hand is in the download folder", async () => {
    mockDownloadFolder([`${SESSION_FOLDER_NAME}/${MANUAL_PDF_FILE_NAME}`]);
    await startJob(DOI);
    // startUnsavedDoi / startOrSkipDoi / skipSavedDoi / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, 1, STAGE_PDF_DOWNLOAD, SKIPPED_STATUS, MANUAL_PDF_FILE_NAME);
  });

  test("recognises a file path with Windows backslashes", async () => {
    mockDownloadFolder([`${SESSION_FOLDER_NAME}/${PDF_FILENAME}`], "C:\\Users\\user\\Downloads");
    await startJob(DOI);
    // startUnsavedDoi / startOrSkipDoi / skipSavedDoi / createTakenFilePath
    const windowsFilePath = `C:\\Users\\user\\Downloads\\${SESSION_FOLDER_NAME}\\${PDF_FILENAME}`;
    expect(self.recordSavedPdfPath).toHaveBeenCalledWith(DOI, 1, windowsFilePath);
    // startUnsavedDoi / startOrSkipDoi / startJobForDoi / openDoiPageInBackgroundTab
    expect(browser.tabs.create).not.toHaveBeenCalled();
  });

  test("puts the skipped DOI in a row after its earlier rows", async () => {
    mockDownloadFolder([`${SESSION_FOLDER_NAME}/${PDF_FILENAME}`]);
    // skipSavedDoi
    self.findLastPageNumber.mockReturnValue(2);
    await startJob(DOI);
    // startUnsavedDoi / startOrSkipDoi / skipSavedDoi / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, 3, STAGE_PDF_DOWNLOAD, SKIPPED_STATUS, PDF_FILENAME);
  });

  test("probes the folder in use, and processes a DOI whose PDF is only in another folder", async () => {
    mockDownloadFolder([`${SESSION_FOLDER_NAME}/${PDF_FILENAME}`]);
    global.chosenDownloadFolder = "papers";
    await startJob(DOI);
    // startUnsavedDoi / findSavedPdf / probeFilePath
    expect(browser.downloads.download)
      .toHaveBeenCalledWith(expect.objectContaining({ filename: `papers/${PDF_FILENAME}` }));
    // startUnsavedDoi / startOrSkipDoi / startJobForDoi / openDoiPageInBackgroundTab
    expect(browser.tabs.create).toHaveBeenCalledTimes(1);
  });

  test("waits until a probe has ended before removing it", async () => {
    mockDownloadFolder([]);
    // removeProbe / waitForDownloadEnd: the first probe is still being saved when its end is waited for
    const folderSearch = browser.downloads.search.getMockImplementation();
    const searchCounts = new Map();
    browser.downloads.search.mockImplementation(async (downloadQuery) => {
      const [probeItem] = await folderSearch(downloadQuery);
      searchCounts.set(downloadQuery.id, (searchCounts.get(downloadQuery.id) ?? 0) + 1);
      return [downloadQuery.id === 1 && searchCounts.get(1) === 2 ? { ...probeItem, state: "in_progress" } : probeItem];
    });
    function sendDownloadChange(downloadDelta) {
      browser.downloads.onChanged.addListener.mock.calls.forEach(([endListener]) => endListener(downloadDelta));
    }
    const jobStart = startJob(DOI);
    await waitForPromises();
    sendDownloadChange({ id: 1, state: { current: "in_progress" } });
    await waitForPromises();
    // removeProbe
    expect(browser.downloads.removeFile).not.toHaveBeenCalledWith(1);
    sendDownloadChange({ id: 1, state: { current: "complete" } });
    await jobStart;
    // removeProbe
    expect(browser.downloads.removeFile).toHaveBeenCalledWith(1);
    // removeProbe / waitForDownloadEnd
    expect(browser.downloads.onChanged.removeListener).toHaveBeenCalledTimes(2);
  });

  test("processes a DOI when the folder cannot be probed", async () => {
    // startUnsavedDoi / findSavedPdf / probeFilePath
    browser.downloads.download.mockRejectedValue(new Error("Invalid filename"));
    await startJob(DOI);
    // startUnsavedDoi / startOrSkipDoi / startJobForDoi / openDoiPageInBackgroundTab
    expect(browser.tabs.create).toHaveBeenCalledTimes(1);
  });

  test("still processes a DOI when a probe file cannot be removed", async () => {
    // startUnsavedDoi / findSavedPdf / probeFilePath / removeProbe
    browser.downloads.removeFile.mockRejectedValue(new Error("file is gone"));
    await startJob(DOI);
    // removeProbe
    expect(browser.downloads.erase).toHaveBeenCalledTimes(2);
    // startUnsavedDoi / startOrSkipDoi / startJobForDoi / openDoiPageInBackgroundTab
    expect(browser.tabs.create).toHaveBeenCalledTimes(1);
  });

  test("starts the next DOI of a list right after a skipped DOI", async () => {
    mockDownloadFolder([`${SESSION_FOLDER_NAME}/${PDF_FILENAME}`]);
    await startDoiList([DOI, "10.1234/other"]);
    jest.advanceTimersByTime(0);
    await waitForPromises();
    // startUnsavedDoi / startOrSkipDoi / skipSavedDoi / startNextListDoi / startCurrentListDoi
    expect(global.runningJobDoi).toBe("10.1234/other");
  });

  test("starts nothing when the list was stopped while the download folder was probed", async () => {
    let failProbe;
    // startUnsavedDoi / findSavedPdf / probeFilePath
    browser.downloads.download.mockReturnValue(new Promise((resolve, reject) => { failProbe = reject; }));
    const listStart = startDoiList([DOI]);
    await waitForPromises();
    await stopDoiList();
    failProbe(new Error("too late"));
    await listStart;
    // startUnsavedDoi / startOrSkipDoi / startJobForDoi
    expect(global.runningJobDoi).toBeNull();
    expect(browser.tabs.create).not.toHaveBeenCalled();
  });
});

describe("a finished job's tab", () => {
  test("is not checked against robots.txt anymore", async () => {
    mockStorage({ job: { doi: DOI, tabId: TAB_ID }, finishedJobTabId: TAB_ID });
    // checkJobPageRequest
    self.checkRobotsAccess = jest.fn();
    await expect(checkPageRequest({ tabId: TAB_ID, url: BLOCKED_URL })).resolves.toEqual({});
    // readJobFromStorage / readUnfinishedJob
    expect(self.checkRobotsAccess).not.toHaveBeenCalled();
  });
});

describe("choosing the download folder", () => {
  test("is the session folder until another folder is chosen", () => {
    expect(readDownloadFolder()).toBe(SESSION_FOLDER_NAME);
  });

  test("uses a chosen folder, and reports it", () => {
    expect(chooseDownloadFolder("  tmsr/workshop papers "))
      .toEqual({ downloadFolder: "tmsr/workshop papers", folderNameAccepted: true });
    expect(readDownloadFolder()).toBe("tmsr/workshop papers");
    expect(self.reportStatus).toHaveBeenCalledWith("Saving files in Downloads/tmsr/workshop papers");
  });

  test("goes back to the session folder for an empty name", () => {
    global.chosenDownloadFolder = "papers";
    expect(chooseDownloadFolder(" ")).toEqual({ downloadFolder: SESSION_FOLDER_NAME, folderNameAccepted: true });
    expect(self.reportStatus).toHaveBeenCalledWith(`Saving files in Downloads/${SESSION_FOLDER_NAME}`);
  });

  test.each(["../papers", "papers/./x", "/papers", "papers//x", "papers/", "papers:2026", "a<b", "what?", "tab\tname"])(
    "refuses the name %p, which Firefox would not accept, and keeps the folder in use", (refusedName) => {
      global.chosenDownloadFolder = "papers";
      expect(chooseDownloadFolder(refusedName)).toEqual({ downloadFolder: "papers", folderNameAccepted: false });
      expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching(/^Cannot save files in Downloads\//), true);
    });

  test("saves the PDFs in the chosen folder", async () => {
    chooseDownloadFolder("papers");
    const fakeFilter = { disconnect: jest.fn(), write: jest.fn() };
    global.browser.webRequest = { filterResponseData: jest.fn().mockReturnValue(fakeFilter) };
    // processIncomingPdfData / collectPdfData / savePdfChunks / downloadAsFile
    global.browser.downloads = { download: jest.fn().mockResolvedValue(1) };
    Object.assign(URL, { createObjectURL: jest.fn().mockReturnValue("blob:pdf"), revokeObjectURL: jest.fn() });
    processIncomingPdfData({ doi: DOI, pageNumber: 1 }, { requestId: "req-1" });
    await fakeFilter.onstop();
    // processIncomingPdfData / collectPdfData / savePdfChunks / createDownloadFilePath
    expect(browser.downloads.download)
      .toHaveBeenCalledWith(expect.objectContaining({ filename: `papers/${PDF_FILENAME}` }));
  });
});

describe("the session folder", () => {
  test("is named after the time the extension started", () => {
    expect(SESSION_FOLDER_NAME).toMatch(/^tmsr-\d{8}-\d{6}$/);
  });

  test("has a name with two digits for each number but the year", () => {
    expect(createSessionFolderName(new Date(2026, 11, 3, 4, 5, 6))).toBe("tmsr-20261203-040506");
    expect(createSessionFolderName(new Date(2026, 9, 13, 14, 25, 36))).toBe("tmsr-20261013-142536");
  });
});

describe("saveProgressCsv", () => {
  const CSV_TEXT = `"doi","pdf path"\n"${DOI}",""\n`;

  beforeEach(() => {
    self.renderProgressCsv = jest.fn().mockReturnValue(CSV_TEXT);
    // downloadAsFile
    global.browser.downloads = { download: jest.fn().mockResolvedValue(1) };
    Object.assign(URL, { createObjectURL: jest.fn().mockReturnValue("blob:csv"), revokeObjectURL: jest.fn() });
  });

  test("saves the CSV in the download folder, with the folder's name in its own name", async () => {
    await saveProgressCsv();
    const csvFilePath = `${SESSION_FOLDER_NAME}/doi-progress-${SESSION_FOLDER_NAME}.csv`;
    // createDownloadFilePath / downloadAsFile
    expect(browser.downloads.download).toHaveBeenCalledWith(
      { url: "blob:csv", filename: csvFilePath, saveAs: false, conflictAction: "uniquify" });
    const [csvBlob] = URL.createObjectURL.mock.calls[0];
    expect(csvBlob.type).toBe("text/csv");
    expect(self.reportStatus).toHaveBeenCalledWith(`Saved the progress table to ${csvFilePath}`);
  });

  test("replaces the slashes of a chosen folder in the CSV's name", async () => {
    global.chosenDownloadFolder = "tmsr/workshop";
    await saveProgressCsv();
    // createDownloadFilePath / downloadAsFile
    expect(browser.downloads.download).toHaveBeenCalledWith(expect.objectContaining(
      { filename: "tmsr/workshop/doi-progress-tmsr_workshop.csv" }));
  });

  test("passes on a failed download", async () => {
    // downloadAsFile
    browser.downloads.download.mockRejectedValue(new Error("disk full"));
    await expect(saveProgressCsv()).rejects.toThrow("disk full");
  });
});

describe("processIncomingPdfData", () => {
  let fakeFilter = {};

  beforeEach(() => {
    fakeFilter = {
      disconnect: jest.fn(),
      write: jest.fn(),
    };
    global.browser.webRequest = { filterResponseData: jest.fn().mockReturnValue(fakeFilter) };
    // savePdfChunks / downloadAsFile
    global.browser.downloads = { download: jest.fn().mockResolvedValue(123) };
    Object.assign(URL, { createObjectURL: jest.fn().mockReturnValue("blob:fake"), revokeObjectURL: jest.fn() });
  });

  test("streams the PDF data and saves it as a download", async () => {
    global.captureSession = { doi: "10.1234/foo.bar" };
    processIncomingPdfData(global.captureSession, { requestId: "req-1" });
    expect(browser.webRequest.filterResponseData).toHaveBeenCalledWith("req-1");

    const chunk1 = new Uint8Array([1, 2, 3]);
    const chunk2 = new Uint8Array([4, 5]);
    fakeFilter.ondata({ data: chunk1 });
    fakeFilter.ondata({ data: chunk2 });
    await fakeFilter.onstop();

    expect(fakeFilter.write).toHaveBeenCalledTimes(2);
    expect(fakeFilter.write).toHaveBeenNthCalledWith(1, chunk1);
    expect(fakeFilter.write).toHaveBeenNthCalledWith(2, chunk2);
    // savePdfChunks
    expect(fakeFilter.disconnect).toHaveBeenCalled();
    // savePdfChunks / downloadAsFile
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(browser.downloads.download).toHaveBeenCalledWith({
      url: "blob:fake",
      filename: `${SESSION_FOLDER_NAME}/10.1234_foo.bar.pdf`,
      saveAs: false,
    });
    // savePdfChunks / failPdfDownload / reportPdfDownloadFailure
    expect(self.reportStatus).not.toHaveBeenCalled();
  });

  test("frees the PDF's temporary address once Firefox has had time to save it", async () => {
    jest.useFakeTimers();
    global.captureSession = { doi: DOI, pageNumber: 1 };
    processIncomingPdfData(global.captureSession, { requestId: "req-1" });
    await fakeFilter.onstop();
    jest.advanceTimersByTime(OBJECT_URL_LIFETIME_MS - 1);
    // savePdfChunks / downloadAsFile
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:fake");
  });

  test("a download that throws is reported as a failed capture", async () => {
    global.captureSession = { doi: DOI, pageNumber: 1 };
    // savePdfChunks / downloadAsFile
    global.browser.downloads.download = jest.fn().mockImplementation(() => {
      throw new Error("something went wrong!");
    });
    processIncomingPdfData(global.captureSession, { requestId: "req-4" });
    await fakeFilter.onstop();
    // savePdfChunks / failPdfDownload / reportPdfDownloadFailure
    expectPdfDownloadFailureReported("Saving PDF failed: something went wrong!");
  });

  test("a failed save is recorded in the download stage of the capture's row", async () => {
    const SAVE_SESSION = { doi: DOI, pageNumber: 2 };
    const SAVE_ERROR = "disk full";
    global.captureSession = SAVE_SESSION;
    // savePdfChunks / downloadAsFile
    global.browser.downloads.download = jest.fn().mockRejectedValue(new Error(SAVE_ERROR));
    recordArrivingPdf(global.captureSession, BLOCKED_URL);
    processIncomingPdfData(global.captureSession, { requestId: "req-5" });
    global.captureSession = null;  // a later event may already have ended the session
    await fakeFilter.onstop();
    // savePdfChunks / failPdfDownload / readArrivedPdfUrl / recordDownload / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(SAVE_SESSION.doi, SAVE_SESSION.pageNumber, STAGE_PDF_DOWNLOAD,
      `${STATUS_ACCESS_ERROR}: Saving PDF failed: ${SAVE_ERROR}`, BLOCKED_URL);
  });

  test("a failed save ends the capture", async () => {
    global.captureSession = { doi: DOI, pageNumber: 1 };
    // savePdfChunks / downloadAsFile
    global.browser.downloads.download = jest.fn().mockRejectedValue(new Error("disk full"));
    processIncomingPdfData(global.captureSession, { requestId: "req-6" });
    await fakeFilter.onstop();
    // savePdfChunks / failPdfDownload / endCaptureSession
    expect(global.captureSession).toBe(null);
  });

  test("a response that breaks off is recorded as a failed download and ends the capture", () => {
    const TRANSFER_SESSION = { doi: DOI, pageNumber: 2 };
    const TRANSFER_ERROR = "Channel redirected";
    global.captureSession = TRANSFER_SESSION;
    recordArrivingPdf(global.captureSession, BLOCKED_URL);
    processIncomingPdfData(global.captureSession, { requestId: "req-7" });
    fakeFilter.error = TRANSFER_ERROR;
    fakeFilter.onerror();
    const transferReason = `PDF transfer stopped: ${TRANSFER_ERROR}`;
    // failBrokenTransfer / failPdfDownload / readArrivedPdfUrl / recordDownload / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(TRANSFER_SESSION.doi, TRANSFER_SESSION.pageNumber, STAGE_PDF_DOWNLOAD,
      `${STATUS_ACCESS_ERROR}: ${transferReason}`, BLOCKED_URL);
    // failBrokenTransfer / failPdfDownload / reportPdfDownloadFailure
    expectPdfDownloadFailureReported(transferReason);
    // failBrokenTransfer / failPdfDownload / endCaptureSession
    expect(global.captureSession).toBe(null);
  });

  test("a response that breaks off after its capture ended reports nothing", () => {
    global.captureSession = { doi: DOI, pageNumber: 1 };
    processIncomingPdfData(global.captureSession, { requestId: "req-8" });
    global.captureSession = null;  // e.g. already ended by a capture timeout
    fakeFilter.onerror();
    // failBrokenTransfer / failPdfDownload / recordDownload / recordProgressStage
    expect(self.recordStage).not.toHaveBeenCalled();
    // failBrokenTransfer / failPdfDownload / reportPdfDownloadFailure
    expect(self.reportStatus).not.toHaveBeenCalled();
  });

  test("a response that breaks off does not end a newer capture", () => {
    global.captureSession = { doi: DOI, pageNumber: 1 };
    processIncomingPdfData(global.captureSession, { requestId: "req-9" });
    const newerSession = { doi: DOI, pageNumber: 2 };
    global.captureSession = newerSession;
    fakeFilter.onerror();
    // failBrokenTransfer / failPdfDownload / endCaptureSession
    expect(global.captureSession).toBe(newerSession);
    // failBrokenTransfer / failPdfDownload / recordDownload / recordProgressStage
    expect(self.recordStage).not.toHaveBeenCalled();
  });
});

describe("makePdfFilename", () => {
  test("makes a file name from the DOI with underscores instead of slashes", () => {
    expect(makePdfFilename(DOI))
      .toBe(PDF_FILENAME);
  });
});

describe("replaceUnsafeFilenameCharacters", () => {
  test("replaces slashes in a DOI by underscores", () => {
    expect(replaceUnsafeFilenameCharacters("10.1613/jair.1.20161"))
      .toBe("10.1613_jair.1.20161");
  });

  test("keeps brackets and replaces characters that Windows does not allow in file names", () => {
    expect(replaceUnsafeFilenameCharacters("10.1002/(SICI)49:8<693::AID>3.0.CO;2-O"))
      .toBe("10.1002_(SICI)49_8_693_AID_3.0.CO;2-O");
  });
});

describe("makeDoiUrl", () => {
  test("keeps brackets in the doi.org address", () => {
    expect(makeDoiUrl("10.1016/S1090-5138(97)00014-7"))
      .toBe("https://doi.org/10.1016/S1090-5138(97)00014-7");
  });

  test("encodes the characters that would end the path of the address", () => {
    expect(makeDoiUrl("10.1234/a#b?c"))
      .toBe("https://doi.org/10.1234/a%23b%3Fc");
  });
});

describe("recordDownload", () => {
  test("records in the given session's row and pushes the table", () => {
    recordDownload(OTHER_SESSION, STATUS_SUCCESS, OTHER_PDF_FILENAME);
    // recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(
      OTHER_SESSION.doi, OTHER_SESSION.pageNumber, STAGE_PDF_DOWNLOAD, STATUS_SUCCESS, OTHER_PDF_FILENAME);
    // recordProgressStage / sendProgressUpdate
    expect(browser.runtime.sendMessage).toHaveBeenCalledTimes(1);
  });
});

describe("processDownloadChange", () => {
  const SAVED_PATH = "/home/user/Downloads/" + PDF_FILENAME;
  const PDF_URL = "https://publisher.example/article.pdf";
  const DOWNLOAD_ID = 42;
  const CANCELLED = "USER_CANCELED";

  function downloadItem(fields) {
    return { id: DOWNLOAD_ID, mime: "application/pdf", filename: SAVED_PATH, url: PDF_URL, ...fields };
  }

  function stateChange(state) {
    return { id: DOWNLOAD_ID, state: { current: state } };
  }

  beforeEach(() => {
    global.browser.downloads = { search: jest.fn().mockResolvedValue([downloadItem()]) };
    global.captureSession = { doi: DOI, pageNumber: 1, lastMainUrl: PDF_URL };
    mockStorage({});
  });

  test("records a saved copy of a PDF found by hand in its row, also while a capture is armed", async () => {
    global.manualPdfCopies.set(PDF_URL, createManualTab());
    const armedSession = global.captureSession;
    await processDownloadChange(stateChange("complete"));
    // recordFinishedDownload / recordManualDownloadOutcome / recordCompletedManualDownload / recordDownload / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, MANUAL_PAGE_LABEL, STAGE_PDF_DOWNLOAD, `${STATUS_SUCCESS}: downloaded by hand`, PDF_FILENAME);
    // recordFinishedDownload / recordManualDownloadOutcome / recordCompletedManualDownload
    expect(self.reportStatus).toHaveBeenCalledWith(`📥 PDF downloaded by hand for ${DOI}: ${PDF_FILENAME}`);
    expect(self.recordSavedPdfPath).toHaveBeenCalledWith(DOI, MANUAL_PAGE_LABEL, SAVED_PATH);
    expectSavedPdfBeforeProgressUpdate();
    // recordFinishedDownload / takeManualPdfCopy
    expect(global.manualPdfCopies.size).toBe(0);
    // recordFinishedDownload
    expect(global.captureSession).toBe(armedSession);
  });

  describe("the time of an ended list", () => {
    const LIST_END_TIME = 2_000_000;
    const DOWNLOAD_TIME = 2_500_000;

    function setReportedDoiList(listState, listDois) {
      global.reportedDoiList = {
        dois: listDois, finishedCount: 1, listState, startTime: 1_000_000, endTime: LIST_END_TIME,
      };
    }

    beforeEach(() => {
      global.manualPdfCopies.set(PDF_URL, createManualTab());
      jest.spyOn(Date, "now").mockReturnValue(DOWNLOAD_TIME);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    test("is extended by a PDF of the list downloaded by hand", async () => {
      setReportedDoiList(DOI_LIST_FINISHED_STATE, [DOI]);
      await processDownloadChange(stateChange("complete"));
      // recordFinishedDownload / recordManualDownloadOutcome / recordCompletedManualDownload / extendDoiListTime
      expect(global.reportedDoiList.endTime).toBe(DOWNLOAD_TIME);
    });

    test("is not extended by a PDF of another DOI", async () => {
      setReportedDoiList(DOI_LIST_STOPPED_STATE, ["10.1234/other"]);
      await processDownloadChange(stateChange("complete"));
      // recordCompletedManualDownload / extendDoiListTime / isDoiOfEndedList
      expect(global.reportedDoiList.endTime).toBe(LIST_END_TIME);
    });

    test("is not given an end by a PDF downloaded by hand while the list is busy", async () => {
      setReportedDoiList(DOI_LIST_BUSY_STATE, [DOI]);
      global.reportedDoiList.endTime = null;
      await processDownloadChange(stateChange("complete"));
      // recordCompletedManualDownload / extendDoiListTime / isDoiOfEndedList
      expect(global.reportedDoiList.endTime).toBeNull();
    });
  });

  test("records an interrupted copy of a PDF found by hand as failed", async () => {
    global.manualPdfCopies.set(PDF_URL, createManualTab());
    // copyManualPdf / recordViewedManualPdf: the PDF was viewed by hand
    self.recordStage(DOI, MANUAL_PAGE_LABEL, STAGE_PDF_DOWNLOAD, `${STATUS_PENDING}: viewed by hand`, PDF_URL);
    browser.downloads.search.mockResolvedValue([downloadItem({ error: CANCELLED })]);
    await processDownloadChange(stateChange("interrupted"));
    // recordFinishedDownload / recordManualDownloadOutcome / recordInterruptedDownload / readArrivedPdfUrl / recordDownload
    expect(self.recordStage).toHaveBeenCalledWith(DOI, MANUAL_PAGE_LABEL, STAGE_PDF_DOWNLOAD,
      `${STATUS_ACCESS_ERROR}: Download interrupted (${CANCELLED})`, PDF_URL);
  });

  test("records the repeated download of a PDF found by hand, known by its number", async () => {
    global.manualPdfCopies.set(DOWNLOAD_ID, createManualTab());
    await processDownloadChange(stateChange("complete"));
    // recordFinishedDownload / findManualPdfCopyKey / recordManualDownloadOutcome / recordCompletedManualDownload
    expect(self.recordStage).toHaveBeenCalledWith(DOI, MANUAL_PAGE_LABEL, STAGE_PDF_DOWNLOAD, `${STATUS_SUCCESS}: downloaded by hand`, PDF_FILENAME);
    // recordFinishedDownload / takeManualPdfCopy
    expect(global.manualPdfCopies.size).toBe(0);
  });

  test("ignores an empty probe of the download folder while a capture is armed", async () => {
    global.probedFileUrls.add(PROBE_URL);
    browser.downloads.search.mockResolvedValue([downloadItem({ url: PROBE_URL })]);
    await processDownloadChange(stateChange("complete"));
    // recordFinishedDownload / isArmedCaptureDownload
    expect(self.recordStage).not.toHaveBeenCalled();
    expect(global.captureSession).not.toBeNull();
  });

  test("ignores a copy that Firefox no longer knows", async () => {
    global.manualPdfCopies.set(PDF_URL, createManualTab());
    browser.downloads.search.mockResolvedValue([]);
    await processDownloadChange(stateChange("complete"));
    // recordFinishedDownload / recordManualDownloadOutcome / recordCompletedManualDownload / recordDownload / recordProgressStage
    expect(self.recordStage).not.toHaveBeenCalled();
  });

  test("a completed download is recorded, logged, and ends the capture", async () => {
    await processDownloadChange(stateChange("complete"));
    expect(browser.downloads.search).toHaveBeenCalledWith({ id: DOWNLOAD_ID });
    // recordFinishedDownload / recordDownloadOutcome / recordCompletedDownload / recordDownload / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, 1, STAGE_PDF_DOWNLOAD, STATUS_SUCCESS, PDF_FILENAME);
    // recordFinishedDownload / recordDownloadOutcome / recordCompletedDownload
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching(SAVED_PATH));
    expect(self.recordSavedPdfPath).toHaveBeenCalledWith(DOI, 1, SAVED_PATH);
    expectSavedPdfBeforeProgressUpdate();
    // recordFinishedDownload / endCaptureSession
    expect(global.captureSession).toBe(null);
  });

  test("readInterruptReason option 1: an interrupted download is recorded as failed with its reason, and ends the capture", async () => {
    recordArrivingPdf(global.captureSession, PDF_URL);
    browser.downloads.search.mockResolvedValue([downloadItem({ error: CANCELLED })]);
    await processDownloadChange(stateChange("interrupted"));
    const interruptReason = `Download interrupted (${CANCELLED})`;
    // recordFinishedDownload / recordDownloadOutcome / recordInterruptedDownload / readArrivedPdfUrl / recordDownload
    expect(self.recordStage).toHaveBeenCalledWith(DOI, 1, STAGE_PDF_DOWNLOAD,
      `${STATUS_ACCESS_ERROR}: ${interruptReason}`, PDF_URL);
    // recordFinishedDownload / recordDownloadOutcome / recordInterruptedDownload / reportPdfDownloadFailure
    expectPdfDownloadFailureReported(`Download interrupted \\(${CANCELLED}\\)`);
    // recordFinishedDownload / recordDownloadOutcome / recordCompletedDownload
    expect(self.recordSavedPdfPath).not.toHaveBeenCalled();
    // recordFinishedDownload / endCaptureSession
    expect(global.captureSession).toBe(null);
  });

  test("readInterruptReason option 2: the reason is taken from the change when the download item has none", async () => {
    await processDownloadChange({ ...stateChange("interrupted"), error: { current: CANCELLED } });
    // recordFinishedDownload / recordDownloadOutcome / recordInterruptedDownload / reportPdfDownloadFailure
    expectPdfDownloadFailureReported(`Download interrupted \\(${CANCELLED}\\)`);
  });

  test("readInterruptReason option 3: an interrupted download without any reason is recorded with an unknown reason", async () => {
    await processDownloadChange(stateChange("interrupted"));
    // recordFinishedDownload / recordDownloadOutcome / recordInterruptedDownload / reportPdfDownloadFailure
    expectPdfDownloadFailureReported("Download interrupted \\(unknown reason\\)");
  });

  test("an interrupted download of the captured address counts even without a PDF type or name", async () => {
    browser.downloads.search.mockResolvedValue([downloadItem({ mime: "", filename: "", error: CANCELLED })]);
    await processDownloadChange(stateChange("interrupted"));
    // recordFinishedDownload / recordDownloadOutcome / recordInterruptedDownload / reportPdfDownloadFailure
    expect(countReportedErrors()).toBe(1);
    // recordFinishedDownload / endCaptureSession
    expect(global.captureSession).toBe(null);
  });

  test("a download that is still running is ignored", async () => {
    await processDownloadChange(stateChange("in_progress"));
    await processDownloadChange({ id: DOWNLOAD_ID });
    expect(browser.downloads.search).not.toHaveBeenCalled();
  });

  test("a download without an active capture is ignored", async () => {
    global.captureSession = null;
    await processDownloadChange(stateChange("complete"));
    // recordFinishedDownload / recordDownloadOutcome / recordCompletedDownload / recordDownload / recordProgressStage
    expect(self.recordStage).not.toHaveBeenCalled();
    // recordFinishedDownload / recordDownloadOutcome / recordCompletedDownload
    expect(self.recordSavedPdfPath).not.toHaveBeenCalled();
  });

  test("a download that is not the captured PDF is ignored", async () => {
    browser.downloads.search.mockResolvedValue([
      downloadItem({ mime: "text/csv", filename: "downloaded_pdfs.csv", url: "blob:other" })]);
    await processDownloadChange(stateChange("complete"));
    // recordFinishedDownload / recordDownloadOutcome / recordCompletedDownload / recordDownload / recordProgressStage
    expect(self.recordStage).not.toHaveBeenCalled();
    // recordFinishedDownload / endCaptureSession
    expect(global.captureSession).not.toBe(null);
  });
});

describe("checkPageRequest", () => {
  const BLOCKED_REQUEST = { tabId: TAB_ID, url: BLOCKED_URL };

  beforeEach(() => {
    // readJobFromStorage
    global.browser.storage = { local: { get: jest.fn().mockResolvedValue({ job: { doi: DOI, tabId: TAB_ID } }) } };
    // checkJobPageRequest
    self.checkRobotsAccess = jest.fn().mockResolvedValue({ accessAllowed: false, blockReason: ROBOTS_BLOCK_REASON });
  });

  test("allows a request in another tab without checking robots.txt", async () => {
    await expect(checkPageRequest({ tabId: TAB_ID + 1, url: BLOCKED_URL })).resolves.toEqual({});
    // checkJobPageRequest
    expect(self.checkRobotsAccess).not.toHaveBeenCalled();
  });

  test("allows a request when no job is stored", async () => {
    // readJobFromStorage
    browser.storage.local.get.mockResolvedValue({});
    await expect(checkPageRequest(BLOCKED_REQUEST)).resolves.toEqual({});
    // checkJobPageRequest
    expect(self.checkRobotsAccess).not.toHaveBeenCalled();
  });

  test("allows a request in the job's tab that robots.txt allows", async () => {
    // checkJobPageRequest
    self.checkRobotsAccess.mockResolvedValue({ accessAllowed: true, blockReason: null });
    await expect(checkPageRequest(BLOCKED_REQUEST)).resolves.toEqual({});
    // checkJobPageRequest
    expect(self.checkRobotsAccess).toHaveBeenCalledWith(BLOCKED_URL);
    // checkJobPageRequest / blockPageRequest / recordPageRequestBlock / recordPageBlock / recordProgressStage
    expect(self.recordStage).not.toHaveBeenCalled();
  });

  test("cancels a request that robots.txt blocks and reports it", async () => {
    await expect(checkPageRequest(BLOCKED_REQUEST)).resolves.toEqual({ cancel: true });
    // checkJobPageRequest / blockPageRequest
    expect(self.reportStatus).toHaveBeenCalledWith(`🚫 Not visiting ${BLOCKED_URL}: ${ROBOTS_BLOCK_REASON}`, true);
  });

  test("records a block of a waiting capture in its download stage and ends the capture", async () => {
    jest.useFakeTimers();
    const captureTimeoutHandler = jest.fn();
    const captureTimeoutId = setTimeout(captureTimeoutHandler, CAPTURE_TIMEOUT_MS);
    global.captureSession = { doi: DOI, pageNumber: CAPTURE_PAGE_NUMBER, sawPdf: false, timeoutId: captureTimeoutId };
    await checkPageRequest(BLOCKED_REQUEST);
    jest.advanceTimersByTime(CAPTURE_TIMEOUT_MS);
    // checkJobPageRequest / blockPageRequest / recordPageRequestBlock / recordCaptureBlock / recordCaptureFailure /
    // recordCapture / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, CAPTURE_PAGE_NUMBER, STAGE_PDF_DOWNLOAD, BLOCK_STATUS, BLOCKED_URL);
    // checkJobPageRequest / blockPageRequest / recordPageRequestBlock / recordCaptureBlock
    expect(captureTimeoutHandler).not.toHaveBeenCalled();
    // checkJobPageRequest / blockPageRequest / recordPageRequestBlock / recordCaptureBlock / endCaptureSession
    expect(global.captureSession).toBeNull();
  });

  test("records a block of a request that a page started in the download stage of that page's row", async () => {
    global.jobPageCounter = 1;
    await checkPageRequest({ ...BLOCKED_REQUEST, originUrl: "https://linkinghub.example/retrieve/1" });
    // checkJobPageRequest / blockPageRequest / recordPageRequestBlock / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, 2, STAGE_PDF_DOWNLOAD, BLOCK_STATUS, BLOCKED_URL);
    expect(self.recordStage).toHaveBeenCalledTimes(1);
  });

  test("leaves a capture that already saw its PDF alone", async () => {
    const finishedSession = { doi: DOI, pageNumber: CAPTURE_PAGE_NUMBER, sawPdf: true, timeoutId: null };
    global.captureSession = finishedSession;
    await checkPageRequest({ ...BLOCKED_REQUEST, originUrl: "https://publisher.example/pdf/1.pdf" });
    // checkJobPageRequest / blockPageRequest / recordPageRequestBlock / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, 1, STAGE_PDF_DOWNLOAD, BLOCK_STATUS, BLOCKED_URL);
    expect(global.captureSession).toBe(finishedSession);
  });

  test("records a block of the DOI page in the row waiting for it, without a later page-load failure", async () => {
    jest.useFakeTimers();
    startPageLoadWatch(DOI, DOI_URL);
    self.recordStage.mockClear();
    await checkPageRequest({ ...BLOCKED_REQUEST, originUrl: "moz-extension://extension-id/background.html" });
    jest.advanceTimersByTime(PAGE_LOAD_TIMEOUT_MS);
    // checkJobPageRequest / blockPageRequest / recordPageRequestBlock / recordPageBlock / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, 1, STAGE_PUBLISHER_PAGE, BLOCK_STATUS, BLOCKED_URL);
    expect(self.recordStage).toHaveBeenCalledTimes(1);
    // checkJobPageRequest / blockPageRequest / recordPageRequestBlock / recordPageBlock / cancelPageLoadTimeout
    expect(global.pageLoadTimeoutId).toBeNull();
  });

  test("records a block after the page has loaded in the page stage of a new row", async () => {
    await checkPageRequest(BLOCKED_REQUEST);
    // checkJobPageRequest / blockPageRequest / recordPageRequestBlock / recordPageBlock / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, 2, STAGE_PUBLISHER_PAGE, BLOCK_STATUS, BLOCKED_URL);
    // checkJobPageRequest / blockPageRequest / recordPageRequestBlock / recordPageBlock
    expect(global.jobPageCounter).toBe(1);
  });
});

describe("checkBackgroundRequest", () => {
  const BACKGROUND_PAGE_URL = `${EXTENSION_BASE_URL}_generated_background_page.html`;
  const METADATA_URL = "https://api.crossref.org/v1/works/10.1234%2Fdoi/transform";

  beforeEach(() => {
    // isOwnBackgroundRequest
    global.browser.runtime.getURL = jest.fn((pagePath) => EXTENSION_BASE_URL + pagePath);
    // checkBackgroundRequestAccess
    self.checkRobotsAccess = jest.fn().mockResolvedValue({ accessAllowed: true, blockReason: null });
  });

  test("allows a request of the background script that robots.txt allows", async () => {
    await expect(checkBackgroundRequest({ url: METADATA_URL, originUrl: BACKGROUND_PAGE_URL })).resolves.toEqual({});
    // checkBackgroundRequestAccess
    expect(self.checkRobotsAccess).toHaveBeenCalledWith(METADATA_URL);
  });

  test("blocks a request of the background script that robots.txt disallows, and reports it", async () => {
    // checkBackgroundRequestAccess
    self.checkRobotsAccess.mockResolvedValue({ accessAllowed: false, blockReason: ROBOTS_BLOCK_REASON });
    await expect(checkBackgroundRequest({ url: METADATA_URL, originUrl: BACKGROUND_PAGE_URL }))
      .resolves.toEqual({ cancel: true });
    // checkBackgroundRequestAccess
    expect(self.reportStatus).toHaveBeenCalledWith(`🚫 Not fetching ${METADATA_URL}: ${ROBOTS_BLOCK_REASON}`, true);
  });

  test("allows a request of another extension or of Firefox without checking robots.txt", async () => {
    await expect(checkBackgroundRequest({ url: METADATA_URL, originUrl: "moz-extension://other-id/background.html" }))
      .resolves.toEqual({});
    await expect(checkBackgroundRequest({ url: METADATA_URL })).resolves.toEqual({});
    // checkBackgroundRequestAccess
    expect(self.checkRobotsAccess).not.toHaveBeenCalled();
  });
});

describe("the metadata of a DOI", () => {
  async function waitForPromises() {
    for (let promiseRound = 0; promiseRound < 10; promiseRound++) {
      await Promise.resolve();
    }
  }

  beforeEach(() => {
    jest.useFakeTimers();
    // startJobForDoi / openDoiPageInBackgroundTab
    global.browser.tabs = {
      create: jest.fn().mockResolvedValue({ id: TAB_ID }),
      update: jest.fn().mockResolvedValue({}),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    // startJobForDoi / openDoiPageInBackgroundTab / startJobInTab / storeJobForTab
    mockStorage({});
  });

  test("are fetched from the DOI's address when the DOI has finished, and recorded in the table", async () => {
    await startJob(DOI);
    await waitForPromises();
    // finishJob / requestDoiMetadata
    expect(self.fetchDoiMetadata).not.toHaveBeenCalled();
    finishJob(DOI, "PDF saved");
    await waitForPromises();
    // finishJob / requestDoiMetadata
    expect(self.fetchDoiMetadata).toHaveBeenCalledWith(DOI_URL);
    // finishJob / requestDoiMetadata / recordMetadataResult
    expect(self.recordDoiMetadata).toHaveBeenCalledWith(DOI, PAPER_METADATA);
    // finishJob / requestDoiMetadata / recordMetadataResult / sendProgressUpdate
    expect(browser.runtime.sendMessage)
      .toHaveBeenCalledWith(expect.objectContaining({ type: "progress-update", html: PROGRESS_TABLE_HTML }));
  });

  test("are fetched for a DOI that is skipped because its PDF is saved already", async () => {
    // startUnsavedDoi / findSavedPdf
    mockDownloadFolder([`${SESSION_FOLDER_NAME}/${PDF_FILENAME}`]);
    await startJob(DOI);
    await waitForPromises();
    // startUnsavedDoi / startOrSkipDoi / skipSavedDoi / requestDoiMetadata / recordMetadataResult
    expect(self.recordDoiMetadata).toHaveBeenCalledWith(DOI, PAPER_METADATA);
  });

  test("that cannot be fetched are reported in the log", async () => {
    // finishJob / requestDoiMetadata
    self.fetchDoiMetadata.mockResolvedValue({ doiMetadata: null, failureReason: "the request failed" });
    await startJob(DOI);
    finishJob(DOI, "PDF saved");
    await waitForPromises();
    // finishJob / requestDoiMetadata / recordMetadataResult
    expect(self.reportStatus).toHaveBeenCalledWith(`No metadata for ${DOI}: the request failed`, true);
    expect(self.recordDoiMetadata).not.toHaveBeenCalled();
  });
});

describe("watching tabs opened from the table", () => {
  const OPENED_TAB_ID = 456;
  const OTHER_TAB_ID = 789;

  function mockStoredManualTabs(manualTabs) {
    // readManualTabs and storeManualTabs
    global.browser.storage = {
      local: { get: jest.fn().mockResolvedValue({ manualTabs }), set: jest.fn().mockResolvedValue(undefined) },
    };
  }

  function readStoredManualTabs() {
    return browser.storage.local.set.mock.calls[0][0].manualTabs;
  }

  describe("watchManualTab", () => {
    test("stores the tab with the row's doi and the page label of the new row", async () => {
      mockStoredManualTabs(undefined);
      await watchManualTab(TAB_ID, DOI, "1", CLICKED_URL);
      // storeManualTabs
      expect(readStoredManualTabs()).toEqual({ [TAB_ID]: createManualTab() });
      expect(self.reportStatus).toHaveBeenCalledWith(`Watching tab ${TAB_ID} for a PDF found by hand for ${DOI}`);
    });

    test("marks the clicked link in the progress table", async () => {
      mockStoredManualTabs(undefined);
      await watchManualTab(TAB_ID, DOI, "1", CLICKED_URL);
      expect(self.recordClickedLink).toHaveBeenCalledWith(CLICKED_URL);
      // sendProgressUpdate
      expect(browser.runtime.sendMessage)
        .toHaveBeenCalledWith({ type: "progress-update", html: PROGRESS_TABLE_HTML, doiList: null });
    });

    test("numbers the row of PDFs found by hand after the DOI's last row", async () => {
      mockStoredManualTabs(undefined);
      // chooseManualPageLabel / findOrCreateManualPageLabel / createNextManualPageLabel
      self.findLastPageNumber.mockReturnValue(3);
      await watchManualTab(TAB_ID, DOI, "1", CLICKED_URL);
      // storeManualTabs
      expect(readStoredManualTabs()[TAB_ID].manualPageLabel).toBe("4 (by hand)");
    });

    test("uses the same row of PDFs found by hand for each link of a row", async () => {
      mockStoredManualTabs(undefined);
      await watchManualTab(TAB_ID, DOI, "1", CLICKED_URL);
      // chooseManualPageLabel / findOrCreateManualPageLabel / createNextManualPageLabel
      self.findLastPageNumber.mockReturnValue(2);
      await watchManualTab(OTHER_TAB_ID, DOI, "1", CLICKED_URL);
      // storeManualTabs
      expect(browser.storage.local.set.mock.calls[1][0].manualTabs[OTHER_TAB_ID].manualPageLabel).toBe(MANUAL_PAGE_LABEL);
    });

    test("gives the links of another row a row of their own", async () => {
      mockStoredManualTabs(undefined);
      await watchManualTab(TAB_ID, DOI, "1", CLICKED_URL);
      // chooseManualPageLabel / findOrCreateManualPageLabel / createNextManualPageLabel
      self.findLastPageNumber.mockReturnValue(2);
      await watchManualTab(OTHER_TAB_ID, DOI, "2", CLICKED_URL);
      // storeManualTabs
      expect(browser.storage.local.set.mock.calls[1][0].manualTabs[OTHER_TAB_ID].manualPageLabel).toBe("3 (by hand)");
    });

    test("continues in the row of PDFs found by hand when a link in that row is clicked", async () => {
      mockStoredManualTabs(undefined);
      await watchManualTab(TAB_ID, DOI, MANUAL_PAGE_LABEL, CLICKED_URL);
      // storeManualTabs
      expect(readStoredManualTabs()[TAB_ID].manualPageLabel).toBe(MANUAL_PAGE_LABEL);
    });

    test("keeps the tabs that are watched already", async () => {
      mockStoredManualTabs({ [OTHER_TAB_ID]: createManualTab() });
      await watchManualTab(TAB_ID, DOI, "1", CLICKED_URL);
      // storeManualTabs
      expect(Object.keys(readStoredManualTabs())).toEqual([String(TAB_ID), String(OTHER_TAB_ID)]);
    });
  });

  describe("watchTabOpenedFromManualTab", () => {
    test("watches a tab opened from a watched tab for the same row", async () => {
      mockStoredManualTabs({ [TAB_ID]: createManualTab() });
      await watchTabOpenedFromManualTab({ id: OPENED_TAB_ID, openerTabId: TAB_ID });
      // storeManualTabs
      expect(readStoredManualTabs()[OPENED_TAB_ID]).toEqual(createManualTab());
    });

    test("ignores a tab that was not opened from a watched tab", async () => {
      mockStoredManualTabs({ [TAB_ID]: createManualTab() });
      await watchTabOpenedFromManualTab({ id: OPENED_TAB_ID, openerTabId: OTHER_TAB_ID });
      await watchTabOpenedFromManualTab({ id: OTHER_TAB_ID });
      // storeManualTabs
      expect(browser.storage.local.set).not.toHaveBeenCalled();
    });
  });

  describe("forgetManualTab", () => {
    test("forgets a watched tab that was closed", async () => {
      mockStoredManualTabs({ [TAB_ID]: createManualTab(), [OTHER_TAB_ID]: createManualTab() });
      await forgetManualTab(TAB_ID);
      // storeManualTabs
      expect(Object.keys(readStoredManualTabs())).toEqual([String(OTHER_TAB_ID)]);
    });

    test("ignores a closed tab that was not watched", async () => {
      mockStoredManualTabs({ [TAB_ID]: createManualTab() });
      await forgetManualTab(OTHER_TAB_ID);
      // storeManualTabs
      expect(browser.storage.local.set).not.toHaveBeenCalled();
    });
  });

  describe("forgetAllManualTabs", () => {
    test("forgets all watched tabs", async () => {
      const storedValues = { manualTabs: { [TAB_ID]: createManualTab() } };
      mockStorage(storedValues);
      await forgetAllManualTabs();
      // storeManualTabs
      expect(storedValues).toEqual({ manualTabs: {} });
    });
  });
});

describe("noticeManualTabResponse", () => {
  const PUBLISHER_URL = "https://linkinghub.example/retrieve/1";
  const COPY_URL = "blob:moz-extension://extension-id/copy";
  let fakeFilter;

  function createPdfResponseDetails(contentDisposition) {
    const responseHeaders = [{ name: "Content-Type", value: "application/pdf" }];
    if (contentDisposition) {
      responseHeaders.push({ name: "Content-Disposition", value: contentDisposition });
    }
    return { tabId: TAB_ID, url: VIEWER_PDF_URL, requestId: "req-7", responseHeaders };
  }

  function mockStageCells(stageCellsByRowAndStage) {
    // copyManualPdf / startManualRow, and the cells recorded during the test
    const readRecordedStageCells = self.readStageCells;
    self.readStageCells = jest.fn((doi, pageNumber, stageName) =>
      stageCellsByRowAndStage[`${pageNumber}/${stageName}`] ?? readRecordedStageCells(doi, pageNumber, stageName));
  }

  beforeEach(() => {
    mockStorage({ manualTabs: { [TAB_ID]: createManualTab() } });
    mockStageCells({});
    fakeFilter = { disconnect: jest.fn(), write: jest.fn() };
    // copyManualPdf / collectPdfData
    global.browser.webRequest = { filterResponseData: jest.fn().mockReturnValue(fakeFilter) };
    // copyManualPdf / collectPdfData / saveManualPdfCopy / downloadObjectUrl
    global.browser.downloads = { download: jest.fn().mockResolvedValue(9) };
    Object.assign(URL, { createObjectURL: jest.fn().mockReturnValue(COPY_URL), revokeObjectURL: jest.fn() });
  });

  test("ignores a response that is not a PDF", () => {
    const pageResponse = { tabId: TAB_ID, url: CLICKED_URL, responseHeaders: [{ name: "Content-Type", value: "text/html" }] };
    expect(noticeManualTabResponse(pageResponse)).toBeUndefined();
    // noticeManualPdfResponse / readManualTabs
    expect(browser.storage.local.get).not.toHaveBeenCalled();
  });

  test("ignores a PDF in a tab that is not watched", async () => {
    await expect(noticeManualTabResponse({ ...createPdfResponseDetails(), tabId: TAB_ID + 1 })).resolves.toBeUndefined();
    // noticeManualPdfResponse / copyManualPdf / collectPdfData
    expect(browser.webRequest.filterResponseData).not.toHaveBeenCalled();
  });

  test("records a PDF shown in a watched tab as viewed, starting the new row with the clicked row's publisher page", async () => {
    mockStageCells({ [`1/${STAGE_PUBLISHER_PAGE}`]: { stageStatus: STATUS_SUCCESS, stageResult: PUBLISHER_URL } });
    await expect(noticeManualTabResponse(createPdfResponseDetails())).resolves.toBeUndefined();
    // noticeManualPdfResponse / copyManualPdf / startManualRow / recordManualPublisherPage / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, MANUAL_PAGE_LABEL, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PUBLISHER_URL);
    // noticeManualPdfResponse / copyManualPdf / recordViewedManualPdf / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, MANUAL_PAGE_LABEL, STAGE_PDF_DOWNLOAD,
      `${STATUS_PENDING}: viewed by hand`, VIEWER_PDF_URL);
  });

  test("starts the new row with the clicked address when the clicked row's publisher page was not reached", async () => {
    mockStageCells({ [`1/${STAGE_PUBLISHER_PAGE}`]: { stageStatus: `${STATUS_ACCESS_ERROR}: blocked by robots.txt`, stageResult: CLICKED_URL } });
    await noticeManualTabResponse(createPdfResponseDetails());
    // noticeManualPdfResponse / copyManualPdf / startManualRow / recordManualPublisherPage / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, MANUAL_PAGE_LABEL, STAGE_PUBLISHER_PAGE, `${STATUS_SUCCESS}: opened by hand`, CLICKED_URL);
  });

  test("does not start the new row again", async () => {
    mockStageCells({ [`${MANUAL_PAGE_LABEL}/${STAGE_PUBLISHER_PAGE}`]: { stageStatus: STATUS_SUCCESS, stageResult: PUBLISHER_URL } });
    await noticeManualTabResponse(createPdfResponseDetails());
    // noticeManualPdfResponse / copyManualPdf / startManualRow / recordManualPublisherPage / recordProgressStage
    expect(self.recordStage).not.toHaveBeenCalledWith(DOI, MANUAL_PAGE_LABEL, STAGE_PUBLISHER_PAGE, expect.anything(), expect.anything());
  });

  test("lets the PDF pass through to the tab and saves a copy in the session folder, with a name ending in -by-hand", async () => {
    await noticeManualTabResponse(createPdfResponseDetails());
    // noticeManualPdfResponse / copyManualPdf / collectPdfData
    expect(browser.webRequest.filterResponseData).toHaveBeenCalledWith("req-7");
    const pdfChunk = new Uint8Array([1, 2, 3]);
    fakeFilter.ondata({ data: pdfChunk });
    expect(fakeFilter.write).toHaveBeenCalledWith(pdfChunk);
    await fakeFilter.onstop();
    // noticeManualPdfResponse / copyManualPdf / collectPdfData / saveManualPdfCopy
    expect(fakeFilter.disconnect).toHaveBeenCalledTimes(1);
    expect(global.manualPdfCopies.get(COPY_URL)).toEqual(createManualTab());
    // noticeManualPdfResponse / copyManualPdf / collectPdfData / saveManualPdfCopy / downloadObjectUrl
    expect(browser.downloads.download).toHaveBeenCalledWith(
      { url: COPY_URL, filename: `${SESSION_FOLDER_NAME}/${MANUAL_PDF_FILE_NAME}`, saveAs: false });
  });

  test("has Firefox show a forced download in the tab, so that the extension can save it", async () => {
    const attachmentResponse = createPdfResponseDetails("attachment; filename=1-S0004-main.pdf");
    await expect(noticeManualTabResponse(attachmentResponse)).resolves.toEqual({
      responseHeaders: [
        { name: "Content-Type", value: "application/pdf" },
        { name: "Content-Disposition", value: "inline; filename=1-S0004-main.pdf" },
      ],
    });
  });

  test("records a copy that could not be saved as failed", async () => {
    // noticeManualPdfResponse / copyManualPdf / collectPdfData / saveManualPdfCopy / downloadObjectUrl
    browser.downloads.download.mockRejectedValue(new Error("disk full"));
    await noticeManualTabResponse(createPdfResponseDetails());
    await fakeFilter.onstop();
    // noticeManualPdfResponse / copyManualPdf / collectPdfData / saveManualPdfCopy / failManualPdfCopy / recordDownload / recordProgressStage
    expect(self.recordStage).toHaveBeenCalledWith(DOI, MANUAL_PAGE_LABEL, STAGE_PDF_DOWNLOAD,
      `${STATUS_ACCESS_ERROR}: Saving PDF failed: disk full`, VIEWER_PDF_URL);
    // noticeManualPdfResponse / copyManualPdf / collectPdfData / saveManualPdfCopy
    expect(global.manualPdfCopies.size).toBe(0);
  });

  describe("a transfer that broke off, such as one that Firefox saves as its own download", () => {
    const TRANSFER_ERROR = "Invalid request ID";
    const REPEAT_DOWNLOAD_ID = 9;

    async function breakOffTransfer() {
      await noticeManualTabResponse(createPdfResponseDetails());
      fakeFilter.error = TRANSFER_ERROR;
      return fakeFilter.onerror();
    }

    function mockRobotsAccess(accessAllowed) {
      // handleBrokenManualTransfer / repeatManualPdfDownload
      const blockReason = accessAllowed ? null : ROBOTS_BLOCK_REASON;
      self.checkRobotsAccess = jest.fn().mockResolvedValue({ accessAllowed, blockReason });
    }

    // the PDF's arrival in the tab is not counted
    function countDownloadStageRecords() {
      return self.recordStage.mock.calls.filter(([, , stageName, stageStatus]) =>
        stageName === STAGE_PDF_DOWNLOAD && !stageStatus.startsWith(STATUS_PENDING)).length;
    }

    test("downloads the PDF's address again into the download folder when robots.txt allows it", async () => {
      mockRobotsAccess(true);
      await breakOffTransfer();
      expect(self.checkRobotsAccess).toHaveBeenCalledWith(VIEWER_PDF_URL);
      // handleBrokenManualTransfer / repeatManualPdfDownload / downloadManualPdfAgain
      expect(browser.downloads.download).toHaveBeenCalledWith({
        url: VIEWER_PDF_URL, filename: `${SESSION_FOLDER_NAME}/${MANUAL_PDF_FILE_NAME}`, saveAs: false,
      });
      // handleBrokenManualTransfer / repeatManualPdfDownload / downloadManualPdfAgain
      expect(global.manualPdfCopies.get(REPEAT_DOWNLOAD_ID)).toEqual(createManualTab());
      // handleBrokenManualTransfer / repeatManualPdfDownload
      expect(self.reportStatus).toHaveBeenCalledWith(
        `PDF transfer stopped: ${TRANSFER_ERROR}; downloading ${VIEWER_PDF_URL} again for ${DOI}`);
      expect(countDownloadStageRecords()).toBe(0);
    });

    test("offers the address in the table when robots.txt does not allow downloading it again", async () => {
      mockRobotsAccess(false);
      await breakOffTransfer();
      // handleBrokenManualTransfer / repeatManualPdfDownload / offerManualPdfRepeat / recordDownload / recordProgressStage
      expect(self.recordStage).toHaveBeenCalledWith(DOI, MANUAL_PAGE_LABEL, STAGE_PDF_DOWNLOAD,
        `${STATUS_ACCESS_ERROR}: not downloaded again, ${ROBOTS_BLOCK_REASON}`, VIEWER_PDF_URL);
      // handleBrokenManualTransfer / repeatManualPdfDownload / offerManualPdfRepeat
      expect(self.reportStatus).toHaveBeenCalledWith(`🚫 Not downloading ${VIEWER_PDF_URL} again for ${DOI}: ` +
        `${ROBOTS_BLOCK_REASON}; open it from the table to save it by hand`, true);
      // handleBrokenManualTransfer / repeatManualPdfDownload / downloadManualPdfAgain
      expect(browser.downloads.download).not.toHaveBeenCalled();
    });

    test("downloads an address again only once, and records a second broken transfer as failed", async () => {
      mockRobotsAccess(false);
      await breakOffTransfer();
      self.recordStage.mockClear();
      await breakOffTransfer();
      // handleBrokenManualTransfer / repeatManualPdfDownload
      expect(self.checkRobotsAccess).toHaveBeenCalledTimes(1);
      // handleBrokenManualTransfer / failManualPdfCopy / recordDownload / recordProgressStage
      expect(self.recordStage).toHaveBeenCalledWith(DOI, MANUAL_PAGE_LABEL, STAGE_PDF_DOWNLOAD,
        `${STATUS_ACCESS_ERROR}: PDF transfer stopped: ${TRANSFER_ERROR}`, VIEWER_PDF_URL);
      // handleBrokenManualTransfer / failManualPdfCopy / reportPdfDownloadFailure
      expectPdfDownloadFailureReported(`PDF transfer stopped: ${TRANSFER_ERROR}`);
    });

    test("records a repeated download that cannot start as failed", async () => {
      mockRobotsAccess(true);
      // handleBrokenManualTransfer / repeatManualPdfDownload / downloadManualPdfAgain
      browser.downloads.download.mockRejectedValue(new Error("Invalid filename"));
      await breakOffTransfer();
      // handleBrokenManualTransfer / repeatManualPdfDownload / downloadManualPdfAgain / failManualPdfCopy / recordDownload
      expect(self.recordStage).toHaveBeenCalledWith(DOI, MANUAL_PAGE_LABEL, STAGE_PDF_DOWNLOAD,
        `${STATUS_ACCESS_ERROR}: Downloading the PDF again failed: Invalid filename`, VIEWER_PDF_URL);
    });

    test("keeps the success of a copy that was saved before, and only logs the broken transfer", async () => {
      mockRobotsAccess(true);
      // handleBrokenManualTransfer / hasManualPdfCopy / isManualPdfCopySaved
      const savedCopyCells = { stageStatus: `${STATUS_SUCCESS}: downloaded by hand` };
      mockStageCells({ [`${MANUAL_PAGE_LABEL}/${STAGE_PDF_DOWNLOAD}`]: savedCopyCells });
      await breakOffTransfer();
      // copyManualPdf / recordViewedManualPdf
      expect(self.recordStage).not.toHaveBeenCalledWith(DOI, MANUAL_PAGE_LABEL, STAGE_PDF_DOWNLOAD,
        `${STATUS_PENDING}: viewed by hand`, VIEWER_PDF_URL);
      expect(countDownloadStageRecords()).toBe(0);
      expect(self.checkRobotsAccess).not.toHaveBeenCalled();
      // handleBrokenManualTransfer
      expect(self.reportStatus).toHaveBeenCalledWith(
        `PDF transfer stopped: ${TRANSFER_ERROR}, but the PDF for ${DOI} was already copied`);
      expect(countReportedErrors()).toBe(0);
    });

    test("keeps a copy that is still being saved", async () => {
      mockRobotsAccess(true);
      await noticeManualTabResponse(createPdfResponseDetails());
      await fakeFilter.onstop();  // saveManualPdfCopy: the copy is being saved
      await breakOffTransfer();
      // handleBrokenManualTransfer / hasManualPdfCopy / isManualPdfCopyBeingSaved
      expect(self.checkRobotsAccess).not.toHaveBeenCalled();
      expect(countDownloadStageRecords()).toBe(0);
    });

    test("does not count a copy of another row as this row's copy", async () => {
      mockRobotsAccess(true);
      global.manualPdfCopies.set(COPY_URL, { ...createManualTab(), manualPageLabel: "3 (by hand)" });
      await breakOffTransfer();
      // handleBrokenManualTransfer / hasManualPdfCopy / isManualPdfCopyBeingSaved / isSameManualRow
      expect(self.checkRobotsAccess).toHaveBeenCalled();
    });
  });
});
