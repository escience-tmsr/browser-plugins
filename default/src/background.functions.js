const CAPTURE_TIMEOUT_MS = 15000;
const PAGE_LOAD_TIMEOUT_MS = 30000;
const PAGE_LOAD_PENDING_REASON = "waiting for the page to load";
const OBJECT_URL_LIFETIME_MS = 30000;
const SESSION_FOLDER_PREFIX = "tmsr-";
const CSV_FILE_NAME_PREFIX = "doi-progress-";
const CSV_FILE_TYPE = "text/csv";
const ATTACHMENT_DISPOSITION_PATTERN = /^\s*attachment/i;
const JOB_TIME_LIMIT_MS = 2 * 60 * 1000;
const TIME_LIMIT_REASON = "time limit reached";
const FINISHED_JOB_TAB_ID_KEY = "finishedJobTabId";
// gentler on publishers when several DOIs of a list come from the same website
const LIST_PAUSE_MS = 5000;
const DOI_RESOLVER_URL = "https://doi.org/";
const MAX_DOI_LENGTH = 100;
const SEARCH_PHRASES = ["PDF", "download"];
const FIRST_PAGE_NUMBER = 1;
const PROGRESS_STAGE_PAGE = "page";
const PROGRESS_STAGE_PDF_LINK = "pdf-link";
const PROGRESS_UPDATE_MESSAGE_TYPE = "progress-update";
const PAYWALL_URL_WORDS = ["paywall", "subscribe", "purchase", "checkout", "cart", "basket", "login", "signin", "account"];
const PDF_CONTENT_TYPE = "application/pdf";
const HTML_CONTENT_TYPE = "text/html";
const MAIN_FRAME_REQUEST_TYPE = "main_frame";
const COMPLETE_DOWNLOAD_STATE = "complete";
const FINISHED_DOWNLOAD_STATES = new Set([COMPLETE_DOWNLOAD_STATE, "interrupted"]);
const ACCESS_DENIED_STATUS_CODES = new Set([401, 403]);
const WEB_ADDRESS_PATTERN = /^https?:/;
const MANUAL_TABS_STORAGE_KEY = "manualTabs";
const MANUAL_DOWNLOADS_STORAGE_KEY = "manualDownloads";
const MANUAL_PAGE_LABEL_SUFFIX = " (by hand)";
const PDF_VIEWER_DOWNLOAD_URL_START = "blob:resource://pdf.js/";
const CONTENT_DISPOSITION_FILE_NAME_PATTERN = /filename="?([^";]+)"?/i;
const DUPLICATE_FILE_NAME_SUFFIX_PATTERN = / ?\(\d+\)(?=(\.[^.]*)?$)/;

// the background script starts with the extension, so this is the folder of the session's downloads
const SESSION_FOLDER_NAME = createSessionFolderName(new Date());

// global variables captureSession, jobPageCounter, pageLoadTimeoutId, runningJobDoi, jobTimeLimitId, runningDoiList
// and listPauseTimeoutId are declared in background-listeners.js
// EMPTY_TAB_URL is defined in src/status-view.js, loaded via manifest.json
// browser, clearTimeout, setTimeout, Blob and URL are provided by the environment
// calls to functions preceded by self involve functions defined in other files

// startJob is an entry point function
function startJob(doi) {
  self.reportStatus("Entering startJob");
  const normalizedDoi = sanitizeDoi(doi);
  if (normalizedDoi) {
    return startDoiList([normalizedDoi]);
  } else {
    return rejectInvalidDoi(doi);
  }
}

function sanitizeDoi(doi) {
  return doi
    .trim()
    .replace(/^doi:\s*/i, "")
    .replace(/^(https?:\/\/)?doi.org\//i, "")
    .replace(/[^a-z0-9./-]+/gi, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, MAX_DOI_LENGTH);
}

function startJobForDoi(normalizedDoi) {
  const doiUrl = DOI_RESOLVER_URL + normalizedDoi;
  jobPageCounter = 0;
  runningJobDoi = normalizedDoi;
  startJobTimeLimit(normalizedDoi);
  startPageLoadWatch(normalizedDoi, doiUrl);
  return openDoiPageInBackgroundTab(normalizedDoi, doiUrl);
}

// a list of DOIs can only go on when its current DOI has finished, which a stuck page would never do
function startJobTimeLimit(doi) {
  stopJobTimeLimit();
  jobTimeLimitId = setTimeout(() => handleJobTimeLimit(doi), JOB_TIME_LIMIT_MS);
}

// stopJobTimeLimit is an entry point function
// a detected PDF's download ends with signals of its own, so its time does not count
function stopJobTimeLimit() {
  clearTimeout(jobTimeLimitId);
  jobTimeLimitId = null;
}

function handleJobTimeLimit(doi) {
  jobTimeLimitId = null;
  recordReachedTimeLimit(doi);
  return finishJob(doi, TIME_LIMIT_REASON);
}

function recordReachedTimeLimit(doi) {
  const currentRowNumber = captureSession?.pageNumber ?? jobPageCounter + 1;
  const unfinishedStage = findUnfinishedStage(doi, currentRowNumber);
  if (unfinishedStage !== undefined) {
    const stageResult = self.readStageCells(doi, currentRowNumber, unfinishedStage)?.stageResult ?? null;
    const timeLimitStatus = `${self.STATUS_ACCESS_ERROR}: ${TIME_LIMIT_REASON}`;
    recordProgressStage(doi, currentRowNumber, unfinishedStage, timeLimitStatus, stageResult);
  }
}

function findUnfinishedStage(doi, rowNumber) {
  const stageNames = [self.STAGE_PUBLISHER_PAGE, self.STAGE_PDF_LINK, self.STAGE_PDF_CAPTURE, self.STAGE_PDF_DOWNLOAD];
  return stageNames.find((stageName) => isUnfinishedStage(self.readStageCells(doi, rowNumber, stageName)));
}

function isUnfinishedStage(stageCells) {
  return !stageCells?.stageStatus || stageCells.stageStatus.startsWith(self.STATUS_PENDING);
}

// finishJob is an entry point function
// one DOI can send two end signals, such as "no link found" on a page reached by a link, and then the link's capture timeout
function finishJob(doi, outcome) {
  if (doi === runningJobDoi) {
    runningJobDoi = null;
    stopJobTimeLimit();
    self.reportStatus(`DOI finished: ${outcome}`);
    return markJobFinished().then(continueDoiList);
  } else {
    return Promise.resolve();
  }
}

// the robots.txt check and the content script leave the tab of a finished job alone
async function markJobFinished() {
  const storedValues = await browser.storage.local.get("job");
  const finishedJobTabId = storedValues.job?.tabId ?? null;
  await browser.storage.local.set({ [FINISHED_JOB_TAB_ID_KEY]: finishedJobTabId });
  return finishedJobTabId;
}

// a list of 100 DOIs would otherwise leave 100 tabs; the table keeps the links to their pages
async function continueDoiList(finishedJobTabId) {
  if (runningDoiList !== null) {
    await closeTab(finishedJobTabId);
    startNextListDoiAfterPause();
  }
}

// the user may have closed the tab already
function closeTab(tabId) {
  return browser.tabs.remove(tabId).catch(() => {});
}

function startNextListDoiAfterPause() {
  runningDoiList.currentIndex++;
  if (runningDoiList.currentIndex < runningDoiList.dois.length) {
    listPauseTimeoutId = setTimeout(startCurrentListDoi, LIST_PAUSE_MS);
  } else {
    self.reportStatus(`Finished processing ${countDois(runningDoiList.dois.length)}`);
    runningDoiList = null;
  }
}

function startCurrentListDoi() {
  const currentDoi = runningDoiList.dois[runningDoiList.currentIndex];
  self.reportStatus(`DOI ${runningDoiList.currentIndex + 1} of ${runningDoiList.dois.length}: ${currentDoi}`);
  return startJobForDoi(currentDoi);
}

function countDois(doiCount) {
  if (doiCount === 1) {
    return "1 DOI";
  } else {
    return `${doiCount} DOIs`;
  }
}

// startDoiList is an entry point function
// a single DOI from the popup is processed as a list of one, and starting it stops a running list
async function startDoiList(listedDois) {
  await stopDoiList();
  const validDois = listedDois.map(sanitizeDoi).filter((normalizedDoi) => normalizedDoi !== "");
  const uniqueDois = [...new Set(validDois)];
  if (uniqueDois.length > 0) {
    return startUniqueDois(uniqueDois, listedDois.length - validDois.length, validDois.length - uniqueDois.length);
  } else {
    self.reportStatus("The list contains no valid DOIs", true);
  }
}

// the status tab comes to the front for the list, not for each of its DOIs
function startUniqueDois(uniqueDois, invalidDoiCount, duplicateCount) {
  self.reportStatus(describeDoiList(uniqueDois.length, invalidDoiCount, duplicateCount));
  runningDoiList = { dois: uniqueDois, currentIndex: 0 };
  showStatusTable();
  return startCurrentListDoi();
}

function describeDoiList(doiCount, invalidDoiCount, duplicateCount) {
  if (invalidDoiCount + duplicateCount > 0) {
    return `Processing ${countDois(doiCount)} (skipped: ${invalidDoiCount} invalid, ${duplicateCount} duplicates)`;
  } else {
    return `Processing ${countDois(doiCount)}`;
  }
}

// stopDoiList is an entry point function
function stopDoiList() {
  if (runningDoiList !== null) {
    return stopRunningDoiList();
  } else {
    return Promise.resolve();
  }
}

function stopRunningDoiList() {
  clearTimeout(listPauseTimeoutId);
  self.reportStatus(`Stopped after ${runningDoiList.currentIndex} of ${countDois(runningDoiList.dois.length)}`);
  runningDoiList = null;
  return finishJob(runningJobDoi, "stopped");
}

// a DOI page that fails to load runs no content script, so only this timeout can report it
function startPageLoadWatch(doi, doiUrl) {
  cancelPageLoadTimeout();
  recordProgressStage(doi, FIRST_PAGE_NUMBER, self.STAGE_PUBLISHER_PAGE, `${self.STATUS_PENDING}: ${PAGE_LOAD_PENDING_REASON}`, doiUrl);
  pageLoadTimeoutId = setTimeout(() => markPageLoadFailed(doi, doiUrl), PAGE_LOAD_TIMEOUT_MS);
}

function cancelPageLoadTimeout() {
  clearTimeout(pageLoadTimeoutId);
  pageLoadTimeoutId = null;
}

function recordProgressStage(doi, pageNumber, stageName, stageStatus, stageResult) {
  self.recordStage(doi, pageNumber, stageName, stageStatus, stageResult);
  sendProgressUpdate();
}

// the status tab may be closed, so a missing receiver is ignored
function sendProgressUpdate() {
  browser.runtime.sendMessage({ type: PROGRESS_UPDATE_MESSAGE_TYPE, html: self.renderProgressTableHtml() }).catch(() => {});
}

function markPageLoadFailed(doi, doiUrl) {
  pageLoadTimeoutId = null;
  recordProgressStage(doi, FIRST_PAGE_NUMBER, self.STAGE_PUBLISHER_PAGE, `${self.STATUS_ACCESS_ERROR}: page did not load`, doiUrl);
  self.reportStatus(`❌ DOI page did not load: ${doiUrl}`, true);
  finishJob(doi, "page did not load");
}

function showStatusTable() {
  self.openOrFocusStatusTab().catch((error) => {
    self.reportStatus(`Could not open status table: ${readErrorMessage(error)}`, true);
  });
}

function readErrorMessage(error) {
  return error?.message || error;
}

// the robots.txt check recognises the job's tab only after the job has been stored, so the tab starts empty
function openDoiPageInBackgroundTab(normalizedDoi, doiUrl) {
  return browser.tabs.create({ url: EMPTY_TAB_URL, active: false })
    .then((createdTab) => startJobInTab(normalizedDoi, doiUrl, createdTab))
    .catch((error) => {
      self.reportStatus(`Could not start job: ${readErrorMessage(error)}`, true);
    });
}

async function startJobInTab(normalizedDoi, doiUrl, createdTab) {
  await storeJobForTab(normalizedDoi, doiUrl, createdTab);
  await browser.tabs.update(createdTab.id, { url: doiUrl });
}

function storeJobForTab(normalizedDoi, doiUrl, createdTab) {
  self.reportStatus(`Opened DOI page in tab ${createdTab.id}. Looking for "${SEARCH_PHRASES}" link…`);
  return browser.storage.local.set({ job: createJob(normalizedDoi, doiUrl, createdTab.id) });
}

function createJob(normalizedDoi, doiUrl, tabId) {
  return { url: doiUrl, phrase: SEARCH_PHRASES, doi: normalizedDoi, usedUrls: [], tabId };
}

function rejectInvalidDoi(doi) {
  const invalidDoiMessage = `Invalid DOI: "${doi}"`;
  self.reportStatus(`Could not start job: ${invalidDoiMessage}`, true);
  return Promise.reject(new Error(invalidDoiMessage));
}

// recordContentProgress is an entry point function
function recordContentProgress(progressMessage) {
  const contentPageNumber = jobPageCounter + 1;
  if (progressMessage.stage === PROGRESS_STAGE_PAGE) {
    cancelPageLoadTimeout();
    recordProgressStage(progressMessage.doi, contentPageNumber, self.STAGE_PUBLISHER_PAGE, self.STATUS_SUCCESS, progressMessage.url);
  } else if (progressMessage.stage === PROGRESS_STAGE_PDF_LINK) {
    recordProgressStage(progressMessage.doi, contentPageNumber, self.STAGE_PDF_LINK, readLinkStatus(progressMessage), progressMessage.url);
    finishJobWithoutLink(progressMessage);
  }
}

function finishJobWithoutLink(progressMessage) {
  if (!progressMessage.found) {
    finishJob(progressMessage.doi, "no link or button found");
  }
}

function readLinkStatus(progressMessage) {
  if (progressMessage.found) {
    return self.STATUS_SUCCESS;
  } else {
    return self.STATUS_NOT_FOUND;
  }
}

// armCaptureAndNavigate is an entry point function
function armCaptureAndNavigate(doi, tabId, expectedUrl) {
  self.reportStatus(`Entering armCaptureAndNavigate for ${expectedUrl}`);
  armCapture(doi, tabId, expectedUrl);
  return browser.tabs.update(tabId, { url: expectedUrl });
}

// only processes looking for PDF files involve arming capture
function armCapture(doi, tabId, expectedUrl) {
  closePreviousCapture(captureSession);
  jobPageCounter++;
  captureSession = createCaptureSession(doi, tabId, expectedUrl, jobPageCounter);
  captureSession.timeoutId = startCaptureTimeout(captureSession);
  const targetType = guessTargetType(expectedUrl);
  self.reportStatus(`Armed capture; navigating to ${targetType}… (${captureSession.pageNumber})`);
  return targetType;
}

function closePreviousCapture(previousSession) {
  if (previousSession) {
    clearTimeout(previousSession.timeoutId);
    recordStoppedCapture(previousSession);
  }
}

function recordStoppedCapture(previousSession) {
  if (!previousSession.sawPdf) {
    recordCapture(previousSession, `${self.STATUS_SKIPPED}: capture stopped by new capture on page ${jobPageCounter + 1}`,
                  readSessionUrl(previousSession));
  }
}

// recordCapture is an entry point function
function recordCapture(recordedSession, stageStatus, targetUrl) {
  recordProgressStage(recordedSession.doi, recordedSession.pageNumber, self.STAGE_PDF_CAPTURE, stageStatus, targetUrl);
}

function readSessionUrl(sessionWithUrls) {
  return sessionWithUrls.lastMainUrl || sessionWithUrls.expectedUrl;
}

function createCaptureSession(doi, tabId, expectedUrl, pageNumber) {
  return {
    tabId,
    doi,
    expectedUrl,
    sawPdf: false,
    timeoutId: null,
    pageNumber,
    lastMainUrl: null,
    lastMainStatus: null,
    lastMainContentType: null,
  };
}

function startCaptureTimeout(runningSession) {
  return setTimeout(() => handleCaptureTimeout(runningSession), CAPTURE_TIMEOUT_MS);
}

function handleCaptureTimeout(runningSession) {
  const sessionUrl = readSessionUrl(runningSession) || "";
  const missingPdfFailure = explainMissingPdf(runningSession, sessionUrl);
  recordCaptureFailure(runningSession, missingPdfFailure.failureStatus, missingPdfFailure.failureReason, sessionUrl);
  finishJob(runningSession.doi, "no PDF after the link or button");
  endCaptureSession();
}

function explainMissingPdf(runningSession, sessionUrl) {
  const statusCode = runningSession.lastMainStatus;
  const contentType = runningSession.lastMainContentType || "";
  if (ACCESS_DENIED_STATUS_CODES.has(statusCode)) {
    return { failureStatus: self.STATUS_ACCESS_ERROR, failureReason: `Access denied (${statusCode}) — likely paywall/login required.` };
  } else if (contentType.includes(HTML_CONTENT_TYPE) && isPaywallUrl(sessionUrl)) {
    return { failureStatus: self.STATUS_ACCESS_ERROR, failureReason: "Redirected to a paywall/purchase/login page (no PDF served)." };
  } else if (contentType.includes(HTML_CONTENT_TYPE)) {
    return { failureStatus: self.STATUS_ACCESS_ERROR, failureReason: "Received HTML instead of PDF (likely paywall/login)." };
  } else {
    return { failureStatus: self.STATUS_NOT_FOUND, failureReason: "No PDF response detected (possible paywall/login or blocked access)." };
  }
}

function isPaywallUrl(url) {
  const lowerCaseUrl = url.toLowerCase();
  return PAYWALL_URL_WORDS.some((paywallWord) => lowerCaseUrl.includes(paywallWord));
}

function recordCaptureFailure(recordedSession, failureStatus, failureReason, targetUrl) {
  recordCapture(recordedSession, `${failureStatus}: ${failureReason}`, targetUrl);
  reportPdfDownloadFailure(failureReason);
}

function reportPdfDownloadFailure(failureReason) {
  self.reportStatus(`❌ PDF download failed: ${failureReason}`, true);
}

function endCaptureSession() {
  captureSession = null;
}

function guessTargetType(expectedUrl) {
  if (expectedUrl !== null) {
    return guessTargetTypeFromUrl(expectedUrl);
  } else {
    return "unknown";
  }
}

function guessTargetTypeFromUrl(expectedUrl) {
  const lowerCaseUrl = expectedUrl.toLowerCase();
  if (lowerCaseUrl.includes("download") || lowerCaseUrl.includes("pdf")) {
    return "PDF";
  } else {
    return "HTML";
  }
}

// armCaptureOnly is an entry point function
function armCaptureOnly(doi, tabId) {
  self.reportStatus("Entering armCaptureOnly");
  armCapture(doi, tabId, null);
  return Promise.resolve(true);
}

// isCapturingPdfInTab is an entry point function
function isCapturingPdfInTab(activeSession, tabId) {
  return Boolean(activeSession && tabId === activeSession.tabId);
}

// storeDetailsInSessionData is an entry point function
function storeDetailsInSessionData(activeSession, responseDetails) {
  if (isPageResponse(responseDetails)) {
    activeSession.lastMainUrl = responseDetails.url;
    activeSession.lastMainStatus = responseDetails.statusCode;
    activeSession.lastMainContentType = readHeaderValue(responseDetails, "content-type");
  }
}

function readHeaderValue(responseDetails, headerName) {
  return readOriginalHeaderValue(responseDetails, headerName).toLowerCase();
}

function readOriginalHeaderValue(responseDetails, headerName) {
  const responseHeaders = responseDetails.responseHeaders || [];
  const matchingHeader = responseHeaders.find((responseHeader) => responseHeader.name.toLowerCase() === headerName);
  return matchingHeader?.value || "";
}

// isPdfResponse is an entry point function
function isPdfResponse(responseDetails) {
  return readHeaderValue(responseDetails, "content-type").includes(PDF_CONTENT_TYPE);
}

// isAttachmentResponse is an entry point function
function isAttachmentResponse(responseDetails) {
  return readHeaderValue(responseDetails, "content-disposition").includes("attachment");
}

// isPageResponse is an entry point function
function isPageResponse(responseDetails) {
  return responseDetails.type === MAIN_FRAME_REQUEST_TYPE;
}

// changeAttachmentToInline is an entry point function
function changeAttachmentToInline(responseHeaders) {
  return responseHeaders.map(changeAttachmentHeaderToInline);
}

function changeAttachmentHeaderToInline(responseHeader) {
  if (responseHeader.name.toLowerCase() === "content-disposition") {
    return { ...responseHeader, value: responseHeader.value.replace(ATTACHMENT_DISPOSITION_PATTERN, "inline") };
  } else {
    return responseHeader;
  }
}

// processIncomingPdfData is an entry point function
function processIncomingPdfData(pdfCaptureSession, responseDetails) {
  const pdfFilename = makePdfFilename(pdfCaptureSession.doi);
  const responseFilter = browser.webRequest.filterResponseData(responseDetails.requestId);
  const pdfChunks = [];
  responseFilter.ondata = (dataEvent) => {
    responseFilter.write(dataEvent.data);
    pdfChunks.push(dataEvent.data);
  };
  responseFilter.onstop = () => savePdfChunks(pdfCaptureSession, responseFilter, pdfChunks, pdfFilename);
  responseFilter.onerror = () => failBrokenTransfer(pdfCaptureSession, responseFilter, pdfFilename);
}

function makePdfFilename(doi) {
  return `${replaceSlashes(sanitizeDoi(doi))}.pdf`;
}

function replaceSlashes(doi) {
  return doi.replace(/\/+/g, "_");
}

async function savePdfChunks(pdfCaptureSession, responseFilter, pdfChunks, pdfFilename) {
  try {
    responseFilter.disconnect();
    const pdfBlob = new Blob(pdfChunks, { type: PDF_CONTENT_TYPE });
    await downloadAsFile(pdfBlob, { filename: createSessionFilePath(pdfFilename), saveAs: false });
  } catch (error) {
    failPdfDownload(pdfCaptureSession, `Saving PDF failed: ${error.message}`, pdfFilename);
  }
}

function createSessionFilePath(fileName) {
  return `${SESSION_FOLDER_NAME}/${fileName}`;
}

async function downloadAsFile(fileBlob, downloadOptions) {
  const fileObjectUrl = URL.createObjectURL(fileBlob);
  await browser.downloads.download({ url: fileObjectUrl, ...downloadOptions });
  setTimeout(() => URL.revokeObjectURL(fileObjectUrl), OBJECT_URL_LIFETIME_MS);
}

function failPdfDownload(pdfCaptureSession, failureReason, pdfFilename) {
  recordDownload(pdfCaptureSession, `${self.STATUS_ACCESS_ERROR}: ${failureReason}`, pdfFilename);
  reportPdfDownloadFailure(failureReason);
  if (isCurrentCaptureSession(pdfCaptureSession)) {
    finishJob(pdfCaptureSession.doi, "PDF download failed");
    endCaptureSession();
  }
}

function recordDownload(recordedSession, stageStatus, pdfFilename) {
  recordProgressStage(recordedSession.doi, recordedSession.pageNumber, self.STAGE_PDF_DOWNLOAD, stageStatus, pdfFilename);
}

function isCurrentCaptureSession(candidateSession) {
  return captureSession === candidateSession;
}

function failBrokenTransfer(pdfCaptureSession, responseFilter, pdfFilename) {
  if (isCurrentCaptureSession(pdfCaptureSession)) {
    failPdfDownload(pdfCaptureSession, `PDF transfer stopped: ${responseFilter.error}`, pdfFilename);
  }
}

// processDownloadChange is an entry point function
function processDownloadChange(downloadDelta) {
  if (isFinishedDownload(downloadDelta)) {
    return browser.downloads.search({ id: downloadDelta.id })
      .then(([downloadItem]) => recordFinishedDownload(downloadDelta, downloadItem));
  } else {
    return Promise.resolve();
  }
}

function isFinishedDownload(downloadDelta) {
  return FINISHED_DOWNLOAD_STATES.has(downloadDelta.state?.current);
}

// isCaptureDownload accepts any PDF while a capture is armed, so downloads by hand are checked first
async function recordFinishedDownload(downloadDelta, downloadItem) {
  const manualDownload = await takeManualDownload(downloadDelta.id);
  if (manualDownload !== undefined && downloadItem) {
    recordManualDownloadOutcome(manualDownload, downloadDelta, downloadItem);
  } else if (downloadItem && captureSession !== null && isCaptureDownload(captureSession, downloadItem)) {
    recordDownloadOutcome(captureSession, downloadDelta, downloadItem);
    finishJob(captureSession.doi, readDownloadOutcome(downloadDelta));
    endCaptureSession();
  }
}

function readDownloadOutcome(downloadDelta) {
  if (downloadDelta.state.current === COMPLETE_DOWNLOAD_STATE) {
    return "PDF saved";
  } else {
    return "PDF download interrupted";
  }
}

async function takeManualDownload(downloadId) {
  const manualDownloads = await readManualDownloads();
  const manualDownload = manualDownloads[downloadId];
  if (manualDownload !== undefined) {
    delete manualDownloads[downloadId];
    await storeManualDownloads(manualDownloads);
  }
  return manualDownload;
}

function readManualDownloads() {
  return browser.storage.local.get(MANUAL_DOWNLOADS_STORAGE_KEY)
    .then((storedValues) => storedValues[MANUAL_DOWNLOADS_STORAGE_KEY] ?? {});
}

function storeManualDownloads(manualDownloads) {
  return browser.storage.local.set({ [MANUAL_DOWNLOADS_STORAGE_KEY]: manualDownloads });
}

function recordManualDownloadOutcome(manualDownload, downloadDelta, downloadItem) {
  const manualRow = { doi: manualDownload.doi, pageNumber: manualDownload.manualPageLabel };
  startManualRow(manualDownload);
  if (downloadDelta.state.current === COMPLETE_DOWNLOAD_STATE) {
    recordCompletedManualDownload(manualRow, downloadItem);
  } else {
    recordInterruptedDownload(manualRow, downloadDelta, downloadItem);
  }
}

// the publisher page cells of the row the link came from are copied when that page was reached
function startManualRow(manualTab) {
  if (self.readStageCells(manualTab.doi, manualTab.manualPageLabel, self.STAGE_PUBLISHER_PAGE) === null) {
    const clickedPublisherPage = self.readStageCells(manualTab.doi, manualTab.clickedPageNumber, self.STAGE_PUBLISHER_PAGE);
    recordManualPublisherPage(manualTab, clickedPublisherPage);
  }
}

function recordManualPublisherPage(manualTab, clickedPublisherPage) {
  if (clickedPublisherPage?.stageStatus === self.STATUS_SUCCESS) {
    recordProgressStage(manualTab.doi, manualTab.manualPageLabel, self.STAGE_PUBLISHER_PAGE,
                        clickedPublisherPage.stageStatus, clickedPublisherPage.stageResult);
  } else {
    recordProgressStage(manualTab.doi, manualTab.manualPageLabel, self.STAGE_PUBLISHER_PAGE,
                        `${self.STATUS_SUCCESS}: opened by hand`, manualTab.clickedUrl);
  }
}

function recordCompletedManualDownload(manualRow, downloadItem) {
  const fileName = readFileBasename(downloadItem.filename);
  self.reportStatus(`📥 PDF downloaded by hand for ${manualRow.doi}: ${fileName}`);
  recordDownload(manualRow, `${self.STATUS_SUCCESS}: downloaded by hand`, fileName);
  self.recordSavedPdfPath(manualRow.doi, manualRow.pageNumber, downloadItem.filename);
}

function isCaptureDownload(activeSession, downloadItem) {
  return downloadItem.mime.includes(PDF_CONTENT_TYPE) || downloadItem.filename.endsWith(".pdf")
    || downloadItem.url === activeSession.lastMainUrl;
}

function recordDownloadOutcome(finishedSession, downloadDelta, downloadItem) {
  if (downloadDelta.state.current === COMPLETE_DOWNLOAD_STATE) {
    recordCompletedDownload(finishedSession, downloadItem);
  } else {
    recordInterruptedDownload(finishedSession, downloadDelta, downloadItem);
  }
}

function recordCompletedDownload(finishedSession, downloadItem) {
  self.reportStatus(`✅ Saved PDF to ${downloadItem.filename}`);
  recordDownload(finishedSession, self.STATUS_SUCCESS, readFileBasename(downloadItem.filename));
  self.recordSavedPdfPath(finishedSession.doi, finishedSession.pageNumber, downloadItem.filename);
}

function readFileBasename(filePath) {
  return filePath.split(/[\\/]/).pop();
}

function recordInterruptedDownload(finishedSession, downloadDelta, downloadItem) {
  const interruptReason = `Download interrupted (${readInterruptReason(downloadDelta, downloadItem)})`;
  recordDownload(finishedSession, `${self.STATUS_ACCESS_ERROR}: ${interruptReason}`, readFileBasename(downloadItem.filename));
  reportPdfDownloadFailure(interruptReason);
}

function readInterruptReason(downloadDelta, downloadItem) {
  return downloadDelta.error?.current || downloadItem.error || "unknown reason";
}

// checkPageRequest is an entry point function
async function checkPageRequest(requestDetails) {
  const storedJob = await readJobFromStorage();
  if (isRequestInJobTab(storedJob, requestDetails)) {
    return checkJobPageRequest(storedJob, requestDetails);
  } else {
    return {};
  }
}

function readJobFromStorage() {
  return browser.storage.local.get(["job", FINISHED_JOB_TAB_ID_KEY]).then(readUnfinishedJob);
}

function readUnfinishedJob(storedValues) {
  if (storedValues.job?.tabId !== storedValues[FINISHED_JOB_TAB_ID_KEY]) {
    return storedValues.job;
  } else {
    return undefined;
  }
}

function isRequestInJobTab(storedJob, requestDetails) {
  return storedJob !== undefined && storedJob.tabId === requestDetails.tabId;
}

async function checkJobPageRequest(storedJob, requestDetails) {
  const accessDecision = await self.checkRobotsAccess(requestDetails.url);
  if (accessDecision.accessAllowed) {
    return {};
  } else {
    return blockPageRequest(storedJob.doi, requestDetails, accessDecision.blockReason);
  }
}

function blockPageRequest(doi, requestDetails, blockReason) {
  self.reportStatus(`🚫 Not visiting ${requestDetails.url}: ${blockReason}`, true);
  recordPageRequestBlock(doi, requestDetails, blockReason);
  return { cancel: true };
}

function recordPageRequestBlock(doi, requestDetails, blockReason) {
  if (isWaitingCapture(captureSession)) {
    recordCaptureBlock(requestDetails.url, blockReason);
  } else if (isRequestedByPage(requestDetails)) {
    recordProgressStage(doi, jobPageCounter + 1, self.STAGE_PDF_CAPTURE, createBlockStatus(blockReason), requestDetails.url);
  } else {
    recordPageBlock(doi, requestDetails.url, blockReason);
  }
}

function isWaitingCapture(currentSession) {
  return currentSession !== null && !currentSession.sawPdf;
}

function recordCaptureBlock(blockedUrl, blockReason) {
  clearTimeout(captureSession.timeoutId);
  recordCaptureFailure(captureSession, self.STATUS_ACCESS_ERROR, blockReason, blockedUrl);
  finishJob(captureSession.doi, blockReason);
  endCaptureSession();
}

// a page that moves on by itself stays in the tab, and its content script reports it as loaded in the page stage
function isRequestedByPage(requestDetails) {
  return WEB_ADDRESS_PATTERN.test(requestDetails.originUrl ?? "");
}

function createBlockStatus(blockReason) {
  return `${self.STATUS_ACCESS_ERROR}: ${blockReason}`;
}

// the page-load timeout of a row waiting for its page would overwrite the block
function recordPageBlock(doi, blockedUrl, blockReason) {
  if (pageLoadTimeoutId !== null) {
    cancelPageLoadTimeout();
  } else {
    jobPageCounter++;
  }
  recordProgressStage(doi, jobPageCounter + 1, self.STAGE_PUBLISHER_PAGE, createBlockStatus(blockReason), blockedUrl);
  finishJob(doi, blockReason);
}

// watchManualTab is an entry point function
async function watchManualTab(tabId, doi, pageNumber, clickedUrl) {
  const manualTabs = await readManualTabs();
  manualTabs[tabId] = createManualTab(doi, pageNumber, clickedUrl);
  await storeManualTabs(manualTabs);
  self.reportStatus(`Watching tab ${tabId} for a PDF found by hand for ${doi}`);
}

function readManualTabs() {
  return browser.storage.local.get(MANUAL_TABS_STORAGE_KEY)
    .then((storedValues) => storedValues[MANUAL_TABS_STORAGE_KEY] ?? {});
}

function createManualTab(doi, pageNumber, clickedUrl) {
  const manualPageLabel = createManualPageLabel(pageNumber);
  return { doi, clickedPageNumber: pageNumber, manualPageLabel, clickedUrl, pdfResponses: [] };
}

// a link in a row of a PDF found by hand continues in that row
function createManualPageLabel(pageNumber) {
  if (String(pageNumber).endsWith(MANUAL_PAGE_LABEL_SUFFIX)) {
    return pageNumber;
  } else {
    return pageNumber + MANUAL_PAGE_LABEL_SUFFIX;
  }
}

function storeManualTabs(manualTabs) {
  return browser.storage.local.set({ [MANUAL_TABS_STORAGE_KEY]: manualTabs });
}

// watchTabOpenedFromManualTab is an entry point function
// many publishers open their PDF in a new tab, which then belongs to the same table row
async function watchTabOpenedFromManualTab(createdTab) {
  const manualTabs = await readManualTabs();
  const openerManualTab = manualTabs[createdTab.openerTabId];
  if (openerManualTab !== undefined) {
    manualTabs[createdTab.id] = { ...openerManualTab, pdfResponses: [] };
    await storeManualTabs(manualTabs);
  }
}

// forgetManualTab is an entry point function
async function forgetManualTab(closedTabId) {
  const manualTabs = await readManualTabs();
  if (closedTabId in manualTabs) {
    delete manualTabs[closedTabId];
    await storeManualTabs(manualTabs);
  }
}

// forgetManualTabsAndDownloads is an entry point function
// Firefox numbers its tabs and downloads anew when it starts, so the stored ids no longer apply
async function forgetManualTabsAndDownloads() {
  await storeManualTabs({});
  await storeManualDownloads({});
}

// noticeManualTabResponse is an entry point function
function noticeManualTabResponse(responseDetails) {
  if (isPdfResponse(responseDetails)) {
    return noticeManualPdfResponse(responseDetails);
  } else {
    return Promise.resolve();
  }
}

async function noticeManualPdfResponse(responseDetails) {
  const manualTabs = await readManualTabs();
  const manualTab = manualTabs[responseDetails.tabId];
  if (manualTab !== undefined) {
    manualTab.pdfResponses.push(createPdfResponse(responseDetails));
    await storeManualTabs(manualTabs);
    recordManualPdfResponse(manualTab, responseDetails);
  }
}

function createPdfResponse(responseDetails) {
  return { pdfUrl: responseDetails.url, pdfFileName: readPdfFileName(responseDetails) };
}

function readPdfFileName(responseDetails) {
  const contentDisposition = readOriginalHeaderValue(responseDetails, "content-disposition");
  const fileNameMatch = contentDisposition.match(CONTENT_DISPOSITION_FILE_NAME_PATTERN);
  if (fileNameMatch !== null) {
    return fileNameMatch[1];
  } else {
    return new URL(responseDetails.url).pathname.split("/").pop();
  }
}

// Firefox shows a PDF that is not sent as an attachment, and the download of an attachment is recorded when it ends
function recordManualPdfResponse(manualTab, responseDetails) {
  if (!isAttachmentResponse(responseDetails)) {
    recordViewedManualPdf(manualTab, responseDetails.url);
  }
}

function recordViewedManualPdf(manualTab, pdfUrl) {
  startManualRow(manualTab);
  recordProgressStage(manualTab.doi, manualTab.manualPageLabel, self.STAGE_PDF_CAPTURE,
                      `${self.STATUS_SUCCESS}: viewed by hand`, pdfUrl);
  if (!isDownloadedByHand(manualTab)) {
    recordProgressStage(manualTab.doi, manualTab.manualPageLabel, self.STAGE_PDF_DOWNLOAD,
                        `${self.STATUS_PENDING}: viewed, not downloaded yet`, null);
  }
}

function isDownloadedByHand(manualTab) {
  const manualDownloadCells = self.readStageCells(manualTab.doi, manualTab.manualPageLabel, self.STAGE_PDF_DOWNLOAD);
  return manualDownloadCells?.stageStatus?.startsWith(self.STATUS_SUCCESS) ?? false;
}

// assignManualDownload is an entry point function
// the active tab can change before a download ends, so a download is assigned to its tab when it starts
async function assignManualDownload(downloadItem) {
  const manualTabs = await readManualTabs();
  const manualTab = await findManualDownloadTab(manualTabs, downloadItem);
  if (manualTab !== undefined) {
    await storeManualDownload(downloadItem.id, manualTab);
  }
}

function findManualDownloadTab(manualTabs, downloadItem) {
  const manualTabWithUrl = Object.values(manualTabs).find((manualTab) => hasPdfUrl(manualTab, downloadItem.url));
  if (manualTabWithUrl !== undefined) {
    return Promise.resolve(manualTabWithUrl);
  } else if (downloadItem.url.startsWith(PDF_VIEWER_DOWNLOAD_URL_START)) {
    return findActiveManualTab(manualTabs, downloadItem);
  } else {
    return Promise.resolve(undefined);
  }
}

function hasPdfUrl(manualTab, downloadUrl) {
  return manualTab.pdfResponses.some((pdfResponse) => pdfResponse.pdfUrl === downloadUrl);
}

// Firefox's PDF viewer saves a PDF from a blob: address without referrer, and the user saves it in the active tab
async function findActiveManualTab(manualTabs, downloadItem) {
  const [activeTab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  const activeManualTab = manualTabs[activeTab?.id];
  if (activeManualTab !== undefined) {
    return checkPdfFileName(activeManualTab, downloadItem);
  } else {
    return undefined;
  }
}

function checkPdfFileName(manualTab, downloadItem) {
  const fileName = readFileBasename(downloadItem.filename);
  if (hasPdfFileName(manualTab, fileName)) {
    return manualTab;
  } else {
    self.reportStatus(`Not recording ${fileName} for ${manualTab.doi}: it is not a PDF shown in the tab`);
    return undefined;
  }
}

// Firefox adds a number such as (1) to the name of a file that exists already
function hasPdfFileName(manualTab, fileName) {
  const originalFileName = fileName.replace(DUPLICATE_FILE_NAME_SUFFIX_PATTERN, "");
  return manualTab.pdfResponses.some((pdfResponse) => pdfResponse.pdfFileName === originalFileName);
}

async function storeManualDownload(downloadId, manualTab) {
  const manualDownloads = await readManualDownloads();
  manualDownloads[downloadId] = manualTab;
  await storeManualDownloads(manualDownloads);
}

// saveProgressCsv is an entry point function
async function saveProgressCsv() {
  const csvFilePath = createSessionFilePath(createCsvFileName(new Date()));
  const csvBlob = new Blob([self.renderProgressCsv()], { type: CSV_FILE_TYPE });
  await downloadAsFile(csvBlob, { filename: csvFilePath, saveAs: false, conflictAction: "uniquify" });
  self.reportStatus(`Saved the progress table to ${csvFilePath}`);
}

function createCsvFileName(saveDate) {
  const dateText = [saveDate.getFullYear(), saveDate.getMonth() + 1, saveDate.getDate()].map(formatTwoDigits).join("-");
  return `${CSV_FILE_NAME_PREFIX}${dateText}.csv`;
}

// Firefox does not allow colons in file names, so the parts of the time are not separated
function createSessionFolderName(startDate) {
  const dateText = [startDate.getFullYear(), startDate.getMonth() + 1, startDate.getDate()].map(formatTwoDigits).join("");
  const timeText = [startDate.getHours(), startDate.getMinutes(), startDate.getSeconds()].map(formatTwoDigits).join("");
  return `${SESSION_FOLDER_PREFIX}${dateText}-${timeText}`;
}

function formatTwoDigits(dateNumber) {
  return String(dateNumber).padStart(2, "0");
}

const exportedBackgroundFunctions = {
  armCapture, armCaptureAndNavigate, armCaptureOnly, checkPageRequest, isAttachmentResponse, isCapturingPdfInTab,
  isPaywallUrl, isPdfResponse, makePdfFilename, processDownloadChange, processIncomingPdfData, recordCapture,
  recordCaptureFailure, recordContentProgress, recordDownload, replaceSlashes, reportPdfDownloadFailure, sanitizeDoi,
  sendProgressUpdate, startJob, startPageLoadWatch, storeDetailsInSessionData,
  assignManualDownload, forgetManualTab, forgetManualTabsAndDownloads, noticeManualTabResponse, watchManualTab,
  watchTabOpenedFromManualTab, saveProgressCsv, changeAttachmentToInline, isPageResponse, finishJob, stopJobTimeLimit,
  startDoiList, stopDoiList,
};

/* istanbul ignore next */
if (typeof module !== "undefined") {
  module.exports = {
    CAPTURE_TIMEOUT_MS, PAGE_LOAD_TIMEOUT_MS, PAGE_LOAD_PENDING_REASON, OBJECT_URL_LIFETIME_MS, SESSION_FOLDER_NAME,
    JOB_TIME_LIMIT_MS, LIST_PAUSE_MS,
    createSessionFolderName, ...exportedBackgroundFunctions,
  };
}
/* istanbul ignore next */
if (typeof self !== "undefined") {
  Object.assign(self, exportedBackgroundFunctions);
}
