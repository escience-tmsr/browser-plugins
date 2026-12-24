const GET_PROGRESS_MESSAGE_TYPE = "get-progress";
const RECORD_PROGRESS_MESSAGE_TYPE = "record-progress";
const TAB_ID_REQUEST_MESSAGE_TYPE = "what-is-my-tabid";
// STATUS_MESSAGE_TYPE defined in src/status-report.js, and WATCH_MANUAL_TAB_MESSAGE_TYPE,
// SAVE_PROGRESS_CSV_MESSAGE_TYPE, START_JOB_MESSAGE_TYPE, START_DOI_LIST_MESSAGE_TYPE, STOP_DOI_LIST_MESSAGE_TYPE,
// RESUME_DOI_LIST_MESSAGE_TYPE, GET_DOWNLOAD_FOLDER_MESSAGE_TYPE, SET_DOWNLOAD_FOLDER_MESSAGE_TYPE and
// REORGANIZE_PROGRESS_MESSAGE_TYPE
// in src/status-view.js, all loaded via manifest.json
const UNREPORTED_MESSAGE_TYPES = new Set([
  STATUS_MESSAGE_TYPE, GET_PROGRESS_MESSAGE_TYPE, RECORD_PROGRESS_MESSAGE_TYPE, TAB_ID_REQUEST_MESSAGE_TYPE,
  GET_DOWNLOAD_FOLDER_MESSAGE_TYPE,
]);
const ARM_CAPTURE_MESSAGE_TYPE = "arm_capture_for_tab";
const CAPTURE_LINK_MESSAGE_TYPE = "download_pdf_via_tab_capture";
const MESSAGE_HANDLERS = new Map([
  [STATUS_MESSAGE_TYPE, handleStatusMessage],
  [GET_PROGRESS_MESSAGE_TYPE, handleGetProgressMessage],
  [RECORD_PROGRESS_MESSAGE_TYPE, handleRecordProgressMessage],
  [TAB_ID_REQUEST_MESSAGE_TYPE, handleTabIdRequestMessage],
  [START_JOB_MESSAGE_TYPE, handleStartJobMessage],
  [ARM_CAPTURE_MESSAGE_TYPE, handleArmCaptureMessage],
  [CAPTURE_LINK_MESSAGE_TYPE, handleCaptureLinkMessage],
  [WATCH_MANUAL_TAB_MESSAGE_TYPE, handleWatchManualTabMessage],
  [SAVE_PROGRESS_CSV_MESSAGE_TYPE, handleSaveProgressCsvMessage],
  [START_DOI_LIST_MESSAGE_TYPE, handleStartDoiListMessage],
  [STOP_DOI_LIST_MESSAGE_TYPE, handleStopDoiListMessage],
  [RESUME_DOI_LIST_MESSAGE_TYPE, handleResumeDoiListMessage],
  [GET_DOWNLOAD_FOLDER_MESSAGE_TYPE, handleGetDownloadFolderMessage],
  [SET_DOWNLOAD_FOLDER_MESSAGE_TYPE, handleSetDownloadFolderMessage],
  [REORGANIZE_PROGRESS_MESSAGE_TYPE, handleReorganizeProgressMessage],
]);

const PAGE_REQUESTS_FILTER = { urls: ["<all_urls>"], types: ["main_frame"] };
// the background script's own requests belong to no tab
const BACKGROUND_REQUESTS_FILTER = { urls: ["<all_urls>"], tabId: -1 };
const REQUEST_LISTENER_OPTIONS = ["blocking"];
const ALL_RESPONSES_FILTER = { urls: ["<all_urls>"] };
const RESPONSE_LISTENER_OPTIONS = ["blocking", "responseHeaders"];
const PAGE_RESPONSES_FILTER = { urls: ["<all_urls>"], types: ["main_frame", "sub_frame"] };

let captureSession = null;
let jobPageCounter = 0;
let pageLoadTimeoutId = null;
let runningJobDoi = null;
let jobTimeLimitId = null;
let runningDoiList = null;
let reportedDoiList = null;
let listPauseTimeoutId = null;
const manualPdfCopies = new Map();
const repeatedManualPdfUrls = new Set();
const probedFileUrls = new Set();
const manualPageLabels = new Map();
let chosenDownloadFolder = null;

// main entry point, called from penultimate line
function registerBackgroundListeners() {
  browser.webRequest.onHeadersReceived.addListener(handleResponseHeaders, ALL_RESPONSES_FILTER, RESPONSE_LISTENER_OPTIONS);
  // function calls preceded by self involve functions defined elsewhere
  browser.webRequest.onBeforeRequest.addListener(self.checkPageRequest, PAGE_REQUESTS_FILTER, REQUEST_LISTENER_OPTIONS);
  browser.webRequest.onBeforeRequest.addListener(self.checkBackgroundRequest, BACKGROUND_REQUESTS_FILTER,
                                                 REQUEST_LISTENER_OPTIONS);
  browser.webRequest.onHeadersReceived.addListener(self.noticeManualTabResponse, PAGE_RESPONSES_FILTER,
                                                   RESPONSE_LISTENER_OPTIONS);
  browser.downloads.onChanged.addListener(self.processDownloadChange);
  browser.tabs.onCreated.addListener(self.watchTabOpenedFromManualTab);
  browser.tabs.onRemoved.addListener(self.forgetManualTab);
  browser.runtime.onStartup.addListener(self.forgetAllManualTabs);
  browser.runtime.onMessage.addListener(handleMessage);
  browser.browserAction.onClicked.addListener(self.openOrFocusStatusTab);
}

function handleResponseHeaders(responseDetails) {
  if (self.isCapturingPdfInTab(captureSession, responseDetails.tabId)) {
    self.storeDetailsInSessionData(captureSession, responseDetails);
    return captureIfPdfResponse(responseDetails);
  }
}

function captureIfPdfResponse(responseDetails) {
  if (self.isPdfResponse(responseDetails)) {
    return captureIncomingPdf(responseDetails);
  }
}

// Firefox saves a forced download of a page itself, in a folder the extension cannot choose, so it is shown instead;
// Firefox does not save a forced download that a page loads by itself, such as for its PDF viewer, and neither does the extension
function captureIncomingPdf(responseDetails) {
  markPdfDetected(responseDetails.url);
  if (!self.isAttachmentResponse(responseDetails)) {
    self.processIncomingPdfData(captureSession, responseDetails);
  } else if (self.isPageResponse(responseDetails)) {
    self.processIncomingPdfData(captureSession, responseDetails);
    return { responseHeaders: self.changeAttachmentToInline(responseDetails.responseHeaders) };
  }
}

function markPdfDetected(pdfUrl) {
  captureSession.sawPdf = true;
  clearTimeout(captureSession.timeoutId);
  self.stopJobTimeLimit();
  self.reportStatus("PDF response detected; capturing…");
  self.recordArrivingPdf(captureSession, pdfUrl);
}

function handleMessage(message, sender) {
  const messageHandler = MESSAGE_HANDLERS.get(message?.type);
  if (messageHandler) {
    reportReceivedMessage(message.type);
    return messageHandler(message, sender);
  } else {
    self.reportStatus(`onMessage: cannot process message: ${message?.type}`, true);
  }
}

function reportReceivedMessage(messageType) {
  if (!UNREPORTED_MESSAGE_TYPES.has(messageType)) {
    self.reportStatus(`received message: ${messageType}`);
  }
}

function handleStatusMessage(message) {
  self.reportStatus(`status: ${message.text}`);
}

function handleGetProgressMessage() {
  return Promise.resolve({ html: self.renderProgressTableHtml(), doiList: self.summarizeDoiList() });
}

function handleRecordProgressMessage(message) {
  self.recordContentProgress(message);
  return Promise.resolve();
}

function handleTabIdRequestMessage(message, sender) {
  return Promise.resolve({ tabId: readSenderTabId(sender) });
}

function handleStartJobMessage(message) {
  return self.startJob(message.doi);
}

function handleArmCaptureMessage(message) {
  return self.armCaptureOnly(message.doi, message.tabId);
}

function handleCaptureLinkMessage(message, sender) {
  const tabId = message.tabId || readSenderTabId(sender);
  if (tabId && !isPreviouslyVisitedUrl(message.pdfUrl)) {
    return self.armCaptureAndNavigate(message.doi, tabId, message.pdfUrl);
  } else {
    reportRejectedCaptureLink(tabId, message.pdfUrl);
    return self.finishJob(message.doi, "link not followed");
  }
}

function handleGetDownloadFolderMessage() {
  return Promise.resolve({ downloadFolder: self.readDownloadFolder() });
}

function handleSetDownloadFolderMessage(message) {
  return Promise.resolve(self.chooseDownloadFolder(message.folderName));
}

function handleStartDoiListMessage(message) {
  return self.startDoiList(message.dois);
}

function handleStopDoiListMessage() {
  return self.stopDoiList();
}

function handleResumeDoiListMessage() {
  return self.resumeDoiList();
}

// only the status tab asks, so the reorganized table goes back with the answer
function handleReorganizeProgressMessage() {
  self.reorganizeProgressTable();
  return handleGetProgressMessage();
}

function handleSaveProgressCsvMessage() {
  return self.saveProgressCsv();
}

function handleWatchManualTabMessage(message) {
  return self.watchManualTab(message.tabId, message.doi, message.pageNumber, message.clickedUrl);
}

function reportRejectedCaptureLink(tabId, pdfUrl) {
  if (tabId) {
    self.reportStatus(`skipping already processed url: ${pdfUrl}`);
  } else {
    self.reportStatus("Cannot download: missing tabId.", true);
  }
}

function readSenderTabId(sender) {
  return sender?.tab?.id ?? null;
}

function isPreviouslyVisitedUrl(pdfUrl) {
  return captureSession?.lastMainUrl === pdfUrl;
}

/* istanbul ignore next */
if (typeof module !== "undefined") {
  module.exports = {
    registerBackgroundListeners, handleResponseHeaders, handleMessage,
    GET_PROGRESS_MESSAGE_TYPE, RECORD_PROGRESS_MESSAGE_TYPE, TAB_ID_REQUEST_MESSAGE_TYPE,
    ARM_CAPTURE_MESSAGE_TYPE, CAPTURE_LINK_MESSAGE_TYPE,
    get captureSession() { return captureSession; },
    get runningJobDoi() { return runningJobDoi; },
    set runningJobDoi(doi) { runningJobDoi = doi; },
    set captureSession(session) { captureSession = session; },
  };
}
/* istanbul ignore next */
if (typeof browser !== "undefined" && browser.webRequest) {
  registerBackgroundListeners();
}
