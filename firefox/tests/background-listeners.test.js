const { STATUS_MESSAGE_TYPE } = require("../src/status-report");
const {
  WATCH_MANUAL_TAB_MESSAGE_TYPE, SAVE_PROGRESS_CSV_MESSAGE_TYPE, START_DOI_LIST_MESSAGE_TYPE, STOP_DOI_LIST_MESSAGE_TYPE,
  GET_DOWNLOAD_FOLDER_MESSAGE_TYPE, SET_DOWNLOAD_FOLDER_MESSAGE_TYPE, START_JOB_MESSAGE_TYPE,
  REORGANIZE_PROGRESS_MESSAGE_TYPE, RESUME_DOI_LIST_MESSAGE_TYPE,
} = require("../src/status-view");
global.STATUS_MESSAGE_TYPE = STATUS_MESSAGE_TYPE;
global.WATCH_MANUAL_TAB_MESSAGE_TYPE = WATCH_MANUAL_TAB_MESSAGE_TYPE;
global.SAVE_PROGRESS_CSV_MESSAGE_TYPE = SAVE_PROGRESS_CSV_MESSAGE_TYPE;
global.START_DOI_LIST_MESSAGE_TYPE = START_DOI_LIST_MESSAGE_TYPE;
global.STOP_DOI_LIST_MESSAGE_TYPE = STOP_DOI_LIST_MESSAGE_TYPE;
global.RESUME_DOI_LIST_MESSAGE_TYPE = RESUME_DOI_LIST_MESSAGE_TYPE;
global.GET_DOWNLOAD_FOLDER_MESSAGE_TYPE = GET_DOWNLOAD_FOLDER_MESSAGE_TYPE;
global.SET_DOWNLOAD_FOLDER_MESSAGE_TYPE = SET_DOWNLOAD_FOLDER_MESSAGE_TYPE;
global.START_JOB_MESSAGE_TYPE = START_JOB_MESSAGE_TYPE;
global.REORGANIZE_PROGRESS_MESSAGE_TYPE = REORGANIZE_PROGRESS_MESSAGE_TYPE;
const backgroundListeners = require("../background-listeners");
const {
  registerBackgroundListeners, handleResponseHeaders, handleMessage,
  GET_PROGRESS_MESSAGE_TYPE, RECORD_PROGRESS_MESSAGE_TYPE, TAB_ID_REQUEST_MESSAGE_TYPE,
  ARM_CAPTURE_MESSAGE_TYPE, CAPTURE_LINK_MESSAGE_TYPE,
} = backgroundListeners;

const JOB_DOI = "10.1234/doi";
const SENDER_TAB_ID = 7;
const MESSAGE_TAB_ID = 8;
const PDF_URL = "https://publisher.example/article.pdf";
const RESPONSE_DETAILS = { tabId: SENDER_TAB_ID, url: PDF_URL };
const TIMEOUT_ID = 42;
const PAGE_NUMBER = 2;
const PAGE_REQUESTS_FILTER = { urls: ["<all_urls>"], types: ["main_frame"] };
const REQUEST_LISTENER_OPTIONS = ["blocking"];
const ALL_RESPONSES_FILTER = { urls: ["<all_urls>"] };
const RESPONSE_LISTENER_OPTIONS = ["blocking", "responseHeaders"];

function mockBackgroundEnvironment() {
  global.browser = {
    downloads: { onChanged: { addListener: jest.fn() } },
    runtime: { onMessage: { addListener: jest.fn() }, onStartup: { addListener: jest.fn() } },
    browserAction: { onClicked: { addListener: jest.fn() } },
    tabs: { onCreated: { addListener: jest.fn() }, onRemoved: { addListener: jest.fn() } },
    webRequest: { onBeforeRequest: { addListener: jest.fn() }, onHeadersReceived: { addListener: jest.fn() } },
  };
  Object.assign(self, {
    STATUS_SUCCESS: "success",
    armCaptureAndNavigate: jest.fn().mockResolvedValue(undefined),
    armCaptureOnly: jest.fn().mockResolvedValue(true),
    checkPageRequest: jest.fn().mockResolvedValue({}),
    checkBackgroundRequest: jest.fn().mockResolvedValue({}),
    finishJob: jest.fn().mockResolvedValue(undefined),
    stopJobTimeLimit: jest.fn(),
    changeAttachmentToInline: jest.fn().mockReturnValue([{ name: "Content-Disposition", value: "inline" }]),
    isPageResponse: jest.fn().mockReturnValue(true),
    forgetAllManualTabs: jest.fn().mockResolvedValue(undefined),
    noticeManualTabResponse: jest.fn().mockResolvedValue(undefined),
    forgetManualTab: jest.fn().mockResolvedValue(undefined),
    isAttachmentResponse: jest.fn().mockReturnValue(false),
    isCapturingPdfInTab: jest.fn().mockReturnValue(true),
    isPdfResponse: jest.fn().mockReturnValue(true),
    processDownloadChange: jest.fn().mockResolvedValue(undefined),
    processIncomingPdfData: jest.fn(),
    recordArrivingPdf: jest.fn(),
    recordContentProgress: jest.fn(),
    renderProgressTableHtml: jest.fn().mockReturnValue("<table></table>"),
    summarizeDoiList: jest.fn().mockReturnValue(null),
    reportStatus: jest.fn(),
    saveProgressCsv: jest.fn().mockResolvedValue(undefined),
    reorganizeProgressTable: jest.fn(),
    openOrFocusStatusTab: jest.fn().mockResolvedValue(undefined),
    readDownloadFolder: jest.fn().mockReturnValue("tmsr-20261211-143005"),
    chooseDownloadFolder: jest.fn().mockReturnValue({ downloadFolder: "papers" }),
    startDoiList: jest.fn().mockResolvedValue(undefined),
    stopDoiList: jest.fn().mockResolvedValue(undefined),
    resumeDoiList: jest.fn().mockResolvedValue(undefined),
    startJob: jest.fn().mockResolvedValue(undefined),
    storeDetailsInSessionData: jest.fn(),
    watchManualTab: jest.fn().mockResolvedValue(undefined),
    watchTabOpenedFromManualTab: jest.fn().mockResolvedValue(undefined),
  });
  jest.spyOn(global, "clearTimeout");
  backgroundListeners.captureSession = { sawPdf: false, timeoutId: TIMEOUT_ID, pageNumber: PAGE_NUMBER, lastMainUrl: null };
}

function handleMessageFromTab(message) {
  return handleMessage(message, { tab: { id: SENDER_TAB_ID } });
}

beforeEach(() => {
  mockBackgroundEnvironment();
});

afterEach(() => {
  jest.restoreAllMocks();
});

// a comment before a check or a mock gives the path of calls from the tested function to the checked or mocked call
describe("registerBackgroundListeners", () => {
  test("connects each browser event to its handler", () => {
    registerBackgroundListeners();
    expect(browser.webRequest.onHeadersReceived.addListener)
      .toHaveBeenCalledWith(handleResponseHeaders, ALL_RESPONSES_FILTER, RESPONSE_LISTENER_OPTIONS);
    expect(browser.webRequest.onBeforeRequest.addListener)
      .toHaveBeenCalledWith(self.checkPageRequest, PAGE_REQUESTS_FILTER, REQUEST_LISTENER_OPTIONS);
    expect(browser.webRequest.onBeforeRequest.addListener)
      .toHaveBeenCalledWith(self.checkBackgroundRequest, { urls: ["<all_urls>"], tabId: -1 }, REQUEST_LISTENER_OPTIONS);
    expect(browser.downloads.onChanged.addListener).toHaveBeenCalledWith(self.processDownloadChange);
    expect(browser.tabs.onCreated.addListener).toHaveBeenCalledWith(self.watchTabOpenedFromManualTab);
    expect(browser.tabs.onRemoved.addListener).toHaveBeenCalledWith(self.forgetManualTab);
    expect(browser.webRequest.onHeadersReceived.addListener)
      .toHaveBeenCalledWith(self.noticeManualTabResponse, { urls: ["<all_urls>"], types: ["main_frame", "sub_frame"] }, RESPONSE_LISTENER_OPTIONS);
    expect(browser.runtime.onStartup.addListener).toHaveBeenCalledWith(self.forgetAllManualTabs);
    expect(browser.runtime.onMessage.addListener).toHaveBeenCalledWith(handleMessage);
    expect(browser.browserAction.onClicked.addListener).toHaveBeenCalledWith(self.openOrFocusStatusTab);
  });
});

describe("handleResponseHeaders", () => {
  test("ignores a response outside a capture session", () => {
    self.isCapturingPdfInTab.mockReturnValue(false);
    handleResponseHeaders(RESPONSE_DETAILS);
    expect(self.isCapturingPdfInTab).toHaveBeenCalledWith(backgroundListeners.captureSession, SENDER_TAB_ID);
    expect(self.storeDetailsInSessionData).not.toHaveBeenCalled();
    // captureIfPdfResponse / captureIncomingPdf
    expect(self.processIncomingPdfData).not.toHaveBeenCalled();
  });

  test("stores the details of a response that is not a pdf", () => {
    // captureIfPdfResponse
    self.isPdfResponse.mockReturnValue(false);
    handleResponseHeaders(RESPONSE_DETAILS);
    expect(self.storeDetailsInSessionData).toHaveBeenCalledWith(backgroundListeners.captureSession, RESPONSE_DETAILS);
    // captureIfPdfResponse / captureIncomingPdf / markPdfDetected
    expect(backgroundListeners.captureSession.sawPdf).toBe(false);
    // captureIfPdfResponse / captureIncomingPdf
    expect(self.processIncomingPdfData).not.toHaveBeenCalled();
  });

  test("captures a pdf response", () => {
    expect(handleResponseHeaders(RESPONSE_DETAILS)).toBeUndefined();
    // captureIfPdfResponse / captureIncomingPdf / markPdfDetected
    expect(self.stopJobTimeLimit).toHaveBeenCalledTimes(1);
    // captureIfPdfResponse / captureIncomingPdf / markPdfDetected
    expect(backgroundListeners.captureSession.sawPdf).toBe(true);
    expect(clearTimeout).toHaveBeenCalledWith(TIMEOUT_ID);
    expect(self.reportStatus).toHaveBeenCalledWith("PDF response detected; capturing…");
    expect(self.recordArrivingPdf).toHaveBeenCalledWith(backgroundListeners.captureSession, PDF_URL);
    // captureIfPdfResponse / captureIncomingPdf
    expect(self.processIncomingPdfData).toHaveBeenCalledWith(backgroundListeners.captureSession, RESPONSE_DETAILS);
  });

  test("captures a pdf attachment itself and has Firefox show it instead of downloading it", () => {
    const attachmentHeaders = [{ name: "Content-Disposition", value: "attachment;filename=article.pdf" }];
    // captureIfPdfResponse / captureIncomingPdf
    self.isAttachmentResponse.mockReturnValue(true);
    const changedResponse = handleResponseHeaders({ ...RESPONSE_DETAILS, responseHeaders: attachmentHeaders });
    expect(changedResponse).toEqual({ responseHeaders: [{ name: "Content-Disposition", value: "inline" }] });
    // captureIfPdfResponse / captureIncomingPdf
    expect(self.changeAttachmentToInline).toHaveBeenCalledWith(attachmentHeaders);
    expect(self.processIncomingPdfData).toHaveBeenCalledWith(
      backgroundListeners.captureSession, { ...RESPONSE_DETAILS, responseHeaders: attachmentHeaders });
    // captureIfPdfResponse / captureIncomingPdf / markPdfDetected
    expect(self.recordArrivingPdf).toHaveBeenCalledWith(backgroundListeners.captureSession, PDF_URL);
  });

  test("leaves a pdf attachment that a page loads by itself alone, as Firefox does not save it", () => {
    // captureIfPdfResponse / captureIncomingPdf
    self.isAttachmentResponse.mockReturnValue(true);
    self.isPageResponse.mockReturnValue(false);
    expect(handleResponseHeaders(RESPONSE_DETAILS)).toBeUndefined();
    // captureIfPdfResponse / captureIncomingPdf
    expect(self.processIncomingPdfData).not.toHaveBeenCalled();
    // captureIfPdfResponse / captureIncomingPdf / markPdfDetected
    expect(self.recordArrivingPdf).toHaveBeenCalledWith(backgroundListeners.captureSession, PDF_URL);
  });
});

describe("handleMessage", () => {
  test("reports a status message without reporting its receipt", () => {
    handleMessageFromTab({ type: STATUS_MESSAGE_TYPE, text: "searching" });
    // reportReceivedMessage and handleStatusMessage
    expect(self.reportStatus).toHaveBeenCalledTimes(1);
    // handleStatusMessage
    expect(self.reportStatus).toHaveBeenCalledWith("status: searching");
  });

  test("answers a progress request with the progress table", async () => {
    // handleGetProgressMessage
    await expect(handleMessageFromTab({ type: GET_PROGRESS_MESSAGE_TYPE }))
      .resolves.toEqual({ html: "<table></table>", doiList: null });
    // reportReceivedMessage
    expect(self.reportStatus).not.toHaveBeenCalled();
  });

  test("records the progress sent by a content script", async () => {
    const progressMessage = { type: RECORD_PROGRESS_MESSAGE_TYPE, stage: "page", doi: JOB_DOI };
    // handleRecordProgressMessage
    await expect(handleMessageFromTab(progressMessage)).resolves.toBeUndefined();
    expect(self.recordContentProgress).toHaveBeenCalledWith(progressMessage);
    // reportReceivedMessage
    expect(self.reportStatus).not.toHaveBeenCalled();
  });

  test("answers a tab id request with the id of the sender's tab", async () => {
    // handleTabIdRequestMessage / readSenderTabId
    await expect(handleMessageFromTab({ type: TAB_ID_REQUEST_MESSAGE_TYPE })).resolves.toEqual({ tabId: SENDER_TAB_ID });
    await expect(handleMessage({ type: TAB_ID_REQUEST_MESSAGE_TYPE }, {})).resolves.toEqual({ tabId: null });
    // reportReceivedMessage
    expect(self.reportStatus).not.toHaveBeenCalled();
  });

  test("starts a job and reports the receipt", () => {
    handleMessageFromTab({ type: START_JOB_MESSAGE_TYPE, doi: JOB_DOI });
    // reportReceivedMessage
    expect(self.reportStatus).toHaveBeenCalledWith(`received message: ${START_JOB_MESSAGE_TYPE}`);
    // handleStartJobMessage
    expect(self.startJob).toHaveBeenCalledWith(JOB_DOI);
  });

  test("arms a capture for the tab in the message", () => {
    handleMessageFromTab({ type: ARM_CAPTURE_MESSAGE_TYPE, doi: JOB_DOI, tabId: MESSAGE_TAB_ID });
    // handleArmCaptureMessage
    expect(self.armCaptureOnly).toHaveBeenCalledWith(JOB_DOI, MESSAGE_TAB_ID);
  });

  test("starts a list of DOIs", () => {
    handleMessageFromTab({ type: "start-doi-list", dois: [JOB_DOI, "10.1234/other"] });
    // handleStartDoiListMessage
    expect(self.startDoiList).toHaveBeenCalledWith([JOB_DOI, "10.1234/other"]);
  });

  test("stops a list of DOIs", () => {
    handleMessageFromTab({ type: "stop-doi-list" });
    // handleStopDoiListMessage
    expect(self.stopDoiList).toHaveBeenCalledTimes(1);
  });

  test("continues a stopped list of DOIs", () => {
    handleMessageFromTab({ type: "resume-doi-list" });
    // handleResumeDoiListMessage
    expect(self.resumeDoiList).toHaveBeenCalledTimes(1);
  });

  test("answers a request for the download folder without reporting it", async () => {
    await expect(handleMessageFromTab({ type: "get-download-folder" })).resolves.toEqual({ downloadFolder: "tmsr-20261211-143005" });
    // reportReceivedMessage
    expect(self.reportStatus).not.toHaveBeenCalled();
  });

  test("chooses the download folder in the message", async () => {
    await expect(handleMessageFromTab({ type: "set-download-folder", folderName: "papers" })).resolves.toEqual({ downloadFolder: "papers" });
    // handleSetDownloadFolderMessage
    expect(self.chooseDownloadFolder).toHaveBeenCalledWith("papers");
  });

  test("saves the progress table as CSV", () => {
    handleMessageFromTab({ type: "save-progress-csv" });
    // handleSaveProgressCsvMessage
    expect(self.saveProgressCsv).toHaveBeenCalledTimes(1);
  });

  test("reorganizes the progress table and answers with the reorganized table", async () => {
    await expect(handleMessageFromTab({ type: "reorganize-progress-table" }))
      .resolves.toEqual({ html: "<table></table>", doiList: null });
    // handleReorganizeProgressMessage
    expect(self.reorganizeProgressTable).toHaveBeenCalledTimes(1);
  });

  test("watches the tab in the message for a PDF found by hand", () => {
    const clickedUrl = "https://publisher.example/article/1";
    handleMessageFromTab({ type: "watch-manual-tab", tabId: MESSAGE_TAB_ID, doi: JOB_DOI, pageNumber: "1", clickedUrl });
    // handleWatchManualTabMessage
    expect(self.watchManualTab).toHaveBeenCalledWith(MESSAGE_TAB_ID, JOB_DOI, "1", clickedUrl);
  });

  test("reports an unknown message as an error", () => {
    expect(handleMessageFromTab({ type: "unknown" })).toBeUndefined();
    handleMessage(undefined, {});
    expect(self.reportStatus).toHaveBeenNthCalledWith(1, "onMessage: cannot process message: unknown", true);
    expect(self.reportStatus).toHaveBeenNthCalledWith(2, "onMessage: cannot process message: undefined", true);
  });
});

describe("handleMessage for a capture link request", () => {
  test("captures the link in the tab from the message", () => {
    handleMessageFromTab({ type: CAPTURE_LINK_MESSAGE_TYPE, doi: JOB_DOI, tabId: MESSAGE_TAB_ID, pdfUrl: PDF_URL });
    // handleCaptureLinkMessage
    expect(self.armCaptureAndNavigate).toHaveBeenCalledWith(JOB_DOI, MESSAGE_TAB_ID, PDF_URL);
  });

  test("captures the link in the sender's tab when the message has no tab id", () => {
    handleMessageFromTab({ type: CAPTURE_LINK_MESSAGE_TYPE, doi: JOB_DOI, pdfUrl: PDF_URL });
    // handleCaptureLinkMessage / readSenderTabId
    expect(self.armCaptureAndNavigate).toHaveBeenCalledWith(JOB_DOI, SENDER_TAB_ID, PDF_URL);
  });

  test("captures the link without crashing when there is no capture session", () => {
    backgroundListeners.captureSession = null;
    handleMessageFromTab({ type: CAPTURE_LINK_MESSAGE_TYPE, doi: JOB_DOI, pdfUrl: PDF_URL });
    // handleCaptureLinkMessage / isPreviouslyVisitedUrl
    expect(self.armCaptureAndNavigate).toHaveBeenCalledWith(JOB_DOI, SENDER_TAB_ID, PDF_URL);
  });

  test("skips a link that was already visited", () => {
    backgroundListeners.captureSession.lastMainUrl = PDF_URL;
    handleMessageFromTab({ type: CAPTURE_LINK_MESSAGE_TYPE, doi: JOB_DOI, pdfUrl: PDF_URL });
    // handleCaptureLinkMessage / isPreviouslyVisitedUrl
    expect(self.armCaptureAndNavigate).not.toHaveBeenCalled();
    // handleCaptureLinkMessage / reportRejectedCaptureLink
    expect(self.reportStatus).toHaveBeenCalledWith(`skipping already processed url: ${PDF_URL}`);
    // handleCaptureLinkMessage
    expect(self.finishJob).toHaveBeenCalledWith(JOB_DOI, "link not followed");
  });

  test("reports an error when no tab id is known", () => {
    handleMessage({ type: CAPTURE_LINK_MESSAGE_TYPE, doi: JOB_DOI, pdfUrl: PDF_URL }, {});
    // handleCaptureLinkMessage / readSenderTabId
    expect(self.armCaptureAndNavigate).not.toHaveBeenCalled();
    // handleCaptureLinkMessage / reportRejectedCaptureLink
    expect(self.reportStatus).toHaveBeenCalledWith("Cannot download: missing tabId.", true);
    // handleCaptureLinkMessage
    expect(self.finishJob).toHaveBeenCalledWith(JOB_DOI, "link not followed");
  });
});
