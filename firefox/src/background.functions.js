const CAPTURE_TIMEOUT_MS = 15000;
const PAGE_LOAD_TIMEOUT_MS = 30000;
const PAGE_LOAD_PENDING_REASON = "waiting for the page to load";
const OBJECT_URL_LIFETIME_MS = 30000;
const SESSION_FOLDER_PREFIX = "tmsr-";
const CSV_FILE_NAME_PREFIX = "doi-progress-";
// characters that Firefox does not allow in file and folder names, besides the / between folders
const REFUSED_FOLDER_NAME_CHARACTERS = /[<>:"\\|?*\u0000-\u001f]/;
const CSV_FILE_TYPE = "text/csv";
const ATTACHMENT_DISPOSITION_PATTERN = /^\s*attachment/i;
const JOB_TIME_LIMIT_MS = 2 * 60 * 1000;
const TIME_LIMIT_REASON = "time limit reached";
const FINISHED_JOB_TAB_ID_KEY = "finishedJobTabId";
// gentler on publishers when several DOIs of a list come from the same website
const LIST_PAUSE_MS = 5000;
// a skipped DOI has not contacted any website
const SKIPPED_DOI_PAUSE_MS = 0;
const ALREADY_SAVED_REASON = "already saved";
const PDF_ARRIVING_REASON = "PDF arriving";
const VIEWED_BY_HAND_REASON = "viewed by hand";
const DOI_RESOLVER_URL = "https://doi.org/";
const MAX_DOI_LENGTH = 100;
// DOIs may contain any visible character, such as the brackets in 10.1016/S1090-5138(97)00014-7
const INVISIBLE_CHARACTERS_PATTERN = /[\s\p{C}]+/gu;
// a DOI consists of a prefix starting with 10. and a suffix, separated by a slash
const DOI_SYNTAX_PATTERN = /^10\.[^/]+\/./;
// slashes would create subfolders, and the other characters are not allowed in Windows file names
const UNSAFE_FILENAME_CHARACTERS_PATTERN = /[/\\<>:"|?*]+/g;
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
const MANUAL_PAGE_LABEL_SUFFIX = " (by hand)";
// shows in the session folder which PDFs were found by hand
const MANUAL_PDF_FILE_NAME_END = "-by-hand.pdf";

// the background script starts with the extension, so this is the folder of the session's downloads
const SESSION_FOLDER_NAME = createSessionFolderName(new Date());

// global variables captureSession, jobPageCounter, pageLoadTimeoutId, runningJobDoi, jobTimeLimitId, runningDoiList,
// reportedDoiList, listPauseTimeoutId, manualPdfCopies, repeatedManualPdfUrls, probedFileUrls, manualPageLabels and
// chosenDownloadFolder
// are declared in background-listeners.js
// EMPTY_TAB_URL, DOI_LIST_BUSY_STATE, DOI_LIST_FINISHED_STATE and DOI_LIST_STOPPED_STATE are defined in
// src/status-view.js, loaded via manifest.json
// browser, clearTimeout, setTimeout, Blob and URL are provided by the environment
// calls to functions preceded by self involve functions defined in other files

// startJob is an entry point function
function startJob(doi) {
  self.reportStatus("Entering startJob");
  const normalizedDoi = sanitizeDoi(doi);
  if (isValidDoi(normalizedDoi)) {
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
    .replace(INVISIBLE_CHARACTERS_PATTERN, "_")
    .slice(0, MAX_DOI_LENGTH);
}

function isValidDoi(normalizedDoi) {
  return DOI_SYNTAX_PATTERN.test(normalizedDoi);
}

// characters such as # and ? in older DOIs would otherwise end the path of the doi.org address
function makeDoiUrl(doi) {
  return DOI_RESOLVER_URL + doi.split("/").map(encodeURIComponent).join("/");
}

function startJobForDoi(normalizedDoi) {
  const doiUrl = makeDoiUrl(normalizedDoi);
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
  const stageNames = [self.STAGE_PUBLISHER_PAGE, self.STAGE_PDF_LINK, self.STAGE_PDF_DOWNLOAD];
  return stageNames.find((stageName) => isUnfinishedStage(self.readStageCells(doi, rowNumber, stageName)));
}

function isUnfinishedStage(stageCells) {
  return !stageCells?.stageStatus || stageCells.stageStatus.startsWith(self.STATUS_PENDING);
}

// finishJob is an entry point function
// one DOI can send two end signals, such as "no link found" on a page reached by a link, and then the link's capture timeout
function finishJob(doi, outcome) {
  if (runningJobDoi !== null && doi === runningJobDoi) {
    runningJobDoi = null;
    stopJobTimeLimit();
    self.reportStatus(`DOI finished: ${outcome}`);
    requestDoiMetadata(doi);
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
    startNextListDoi(LIST_PAUSE_MS);
  }
}

// the user may have closed the tab already
function closeTab(tabId) {
  return browser.tabs.remove(tabId).catch(() => {});
}

function startNextListDoi(pauseMs) {
  runningDoiList.currentIndex++;
  if (runningDoiList.currentIndex < runningDoiList.dois.length) {
    recordDoiListState(DOI_LIST_BUSY_STATE);
    listPauseTimeoutId = setTimeout(startCurrentListDoi, pauseMs);
  } else {
    recordDoiListState(DOI_LIST_FINISHED_STATE);
    self.reportStatus(`Finished processing ${countDois(runningDoiList.dois.length)}`);
    runningDoiList = null;
  }
}

// the simple view shows the last list, also after it has finished or was stopped, with the time it took
function recordDoiListState(listState) {
  reportedDoiList = {
    dois: runningDoiList.dois, finishedCount: runningDoiList.currentIndex, listState,
    startTime: runningDoiList.startTime, endTime: chooseListEndTime(listState),
  };
  sendProgressUpdate();
}

// the simple view counts the time of a busy list up by itself
function chooseListEndTime(listState) {
  if (listState === DOI_LIST_BUSY_STATE) {
    return null;
  } else {
    return Date.now();
  }
}

// resumeDoiList is an entry point function
// a new list or a single DOI replaces a stopped list, which can then no longer be continued
function resumeDoiList() {
  if (reportedDoiList?.listState === DOI_LIST_STOPPED_STATE) {
    return resumeStoppedDoiList();
  } else {
    return Promise.resolve();
  }
}

// the DOI that was stopped starts again, and the time goes on from the time at the stop, without the pause
function resumeStoppedDoiList() {
  const stoppedListDuration = reportedDoiList.endTime - reportedDoiList.startTime;
  runningDoiList = {
    dois: reportedDoiList.dois, currentIndex: reportedDoiList.finishedCount, startTime: Date.now() - stoppedListDuration,
  };
  self.reportStatus(`Continuing after ${runningDoiList.currentIndex} of ${countDois(runningDoiList.dois.length)}`);
  recordDoiListState(DOI_LIST_BUSY_STATE);
  return startCurrentListDoi();
}

// a PDF of the list downloaded by hand after the list has ended adds the time until then to the list's time
function extendDoiListTime(doi) {
  if (isDoiOfEndedList(doi)) {
    reportedDoiList.endTime = Date.now();
  }
}

function isDoiOfEndedList(doi) {
  return reportedDoiList !== null && reportedDoiList.listState !== DOI_LIST_BUSY_STATE
    && reportedDoiList.dois.includes(doi);
}

// summarizeDoiList is an entry point function
// a PDF downloaded by hand later also counts for its DOI in the list
function summarizeDoiList() {
  if (reportedDoiList !== null) {
    const finishedDois = reportedDoiList.dois.slice(0, reportedDoiList.finishedCount);
    return {
      doiCount: reportedDoiList.dois.length,
      finishedCount: reportedDoiList.finishedCount,
      pdfCount: self.countDoisWithSavedPdf(finishedDois),
      listState: reportedDoiList.listState,
      startTime: reportedDoiList.startTime,
      endTime: reportedDoiList.endTime,
    };
  } else {
    return null;
  }
}

function startCurrentListDoi() {
  const currentDoi = runningDoiList.dois[runningDoiList.currentIndex];
  self.reportStatus(`DOI ${runningDoiList.currentIndex + 1} of ${runningDoiList.dois.length}: ${currentDoi}`);
  return startUnsavedDoi(currentDoi);
}

// the list may be stopped or replaced while the download folder is probed
async function startUnsavedDoi(doi) {
  const searchedDoiList = runningDoiList;
  const savedPdfPath = await findSavedPdf(doi);
  if (runningDoiList === searchedDoiList) {
    return startOrSkipDoi(doi, savedPdfPath);
  }
}

function startOrSkipDoi(doi, savedPdfPath) {
  if (savedPdfPath === undefined) {
    return startJobForDoi(doi);
  } else {
    return skipSavedDoi(doi, savedPdfPath);
  }
}

// Firefox forgets the extension's own downloads when it restarts, so the download folder itself is probed
async function findSavedPdf(doi) {
  const pdfFilePaths = [makePdfFilename(doi), makeManualPdfFilename(doi)].map(createDownloadFilePath);
  const takenFilePaths = await Promise.all(pdfFilePaths.map(probeFilePath));
  return takenFilePaths.find((takenFilePath) => takenFilePath !== null);
}

// Firefox saves an empty probe file under another name, such as with (1), when the name is taken;
// a probe that fails counts as a free name, so the DOI is processed
async function probeFilePath(filePath) {
  const probeUrl = URL.createObjectURL(new Blob([]));
  probedFileUrls.add(probeUrl);
  try {
    const probeOptions = { url: probeUrl, filename: filePath, conflictAction: "uniquify", saveAs: false };
    const probeId = await browser.downloads.download(probeOptions);
    const [probeItem] = await browser.downloads.search({ id: probeId });
    await removeProbe(probeId);
    return isSavedAs(probeItem, filePath) ? null : createTakenFilePath(probeItem.filename, filePath);
  } catch {
    return null;
  } finally {
    probedFileUrls.delete(probeUrl);
    URL.revokeObjectURL(probeUrl);
  }
}

// the probe is removed from the folder and from the list of downloads
async function removeProbe(probeId) {
  await waitForDownloadEnd(probeId);
  await browser.downloads.removeFile(probeId).catch(() => {});
  await browser.downloads.erase({ id: probeId });
}

// the listener is added before the state is read, so an end in between is not missed
function waitForDownloadEnd(downloadId) {
  return new Promise((resolve) => {
    function stopWaitingAtEnd(downloadDelta) {
      if (downloadDelta.id === downloadId && isFinishedDownload(downloadDelta)) {
        browser.downloads.onChanged.removeListener(stopWaitingAtEnd);
        resolve();
      }
    }
    browser.downloads.onChanged.addListener(stopWaitingAtEnd);
    browser.downloads.search({ id: downloadId })
      .then(([downloadItem]) => stopWaitingAtEnd(createStateDelta(downloadItem)));
  });
}

function createStateDelta(downloadItem) {
  return { id: downloadItem.id, state: { current: downloadItem.state } };
}

// the probe's folder holds the file that took the name
function createTakenFilePath(probeFilePath, takenFilePath) {
  const folderEnd = Math.max(probeFilePath.lastIndexOf("/"), probeFilePath.lastIndexOf("\\"));
  return probeFilePath.slice(0, folderEnd + 1) + readFileBasename(takenFilePath);
}

// Windows separates folders with a backslash
function isSavedAs(downloadItem, filePath) {
  return downloadItem.filename.replaceAll("\\", "/").endsWith(`/${filePath}`);
}

// a row after the DOI's earlier rows keeps them as they are
function skipSavedDoi(doi, savedPdfPath) {
  const savedFileName = readFileBasename(savedPdfPath);
  const rowNumber = self.findLastPageNumber(doi) + 1;
  self.reportStatus(`Skipped ${doi}: ${ALREADY_SAVED_REASON} as ${readDownloadFolder()}/${savedFileName}`);
  const skippedStatus = `${self.STATUS_SKIPPED}: ${ALREADY_SAVED_REASON}`;
  self.recordSavedPdfPath(doi, rowNumber, savedPdfPath);
  recordProgressStage(doi, rowNumber, self.STAGE_PDF_DOWNLOAD, skippedStatus, savedFileName);
  requestDoiMetadata(doi);
  startNextListDoi(SKIPPED_DOI_PAUSE_MS);
}

// asked when a DOI has finished: Firefox holds back a robots.txt request for which both the DOI's page and
// the metadata request to the same address are waiting; the next DOI does not wait for the metadata
function requestDoiMetadata(doi) {
  return self.fetchDoiMetadata(makeDoiUrl(doi)).then((metadataResult) => recordMetadataResult(doi, metadataResult));
}

function recordMetadataResult(doi, metadataResult) {
  if (metadataResult.failureReason === null) {
    self.recordDoiMetadata(doi, metadataResult.doiMetadata);
    sendProgressUpdate();
  } else {
    self.reportStatus(`No metadata for ${doi}: ${metadataResult.failureReason}`, true);
  }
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
  const validDois = listedDois.map(sanitizeDoi).filter(isValidDoi);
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
  runningDoiList = { dois: uniqueDois, currentIndex: 0, startTime: Date.now() };
  recordDoiListState(DOI_LIST_BUSY_STATE);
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
  recordDoiListState(DOI_LIST_STOPPED_STATE);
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
  const progressMessage = {
    type: PROGRESS_UPDATE_MESSAGE_TYPE, html: self.renderProgressTableHtml(), doiList: summarizeDoiList(),
  };
  browser.runtime.sendMessage(progressMessage).catch(() => {});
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

// a PDF that a page loads by itself is not saved, so its pending cell is closed as well
function recordStoppedCapture(previousSession) {
  if (isUnfinishedStage(self.readStageCells(previousSession.doi, previousSession.pageNumber, self.STAGE_PDF_DOWNLOAD))) {
    recordCapture(previousSession, `${self.STATUS_SKIPPED}: capture stopped by new capture on page ${jobPageCounter + 1}`,
                  readArrivedPdfUrl(previousSession) ?? readSessionUrl(previousSession));
  }
}

// recordArrivingPdf is an entry point function
// the PDF's address stays in the pdf download cell until the PDF is saved, and also when saving it fails
function recordArrivingPdf(arrivingSession, pdfUrl) {
  recordCapture(arrivingSession, `${self.STATUS_PENDING}: ${PDF_ARRIVING_REASON}`, pdfUrl);
}

function recordCapture(recordedSession, stageStatus, targetUrl) {
  recordProgressStage(recordedSession.doi, recordedSession.pageNumber, self.STAGE_PDF_DOWNLOAD, stageStatus, targetUrl);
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
  const responseHeaders = responseDetails.responseHeaders || [];
  const matchingHeader = responseHeaders.find((responseHeader) => responseHeader.name.toLowerCase() === headerName);
  return (matchingHeader?.value || "").toLowerCase();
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
  collectPdfData(responseDetails,
                 (responseFilter, pdfChunks) => savePdfChunks(pdfCaptureSession, responseFilter, pdfChunks, pdfFilename),
                 (responseFilter) => failBrokenTransfer(pdfCaptureSession, responseFilter));
}

// the PDF's data passes through to the tab, while a copy of it is collected
function collectPdfData(responseDetails, saveCollectedChunks, failTransfer) {
  const responseFilter = browser.webRequest.filterResponseData(responseDetails.requestId);
  const pdfChunks = [];
  responseFilter.ondata = (dataEvent) => {
    responseFilter.write(dataEvent.data);
    pdfChunks.push(dataEvent.data);
  };
  responseFilter.onstop = () => saveCollectedChunks(responseFilter, pdfChunks);
  responseFilter.onerror = () => failTransfer(responseFilter);
}

function makePdfFilename(doi) {
  return `${replaceUnsafeFilenameCharacters(sanitizeDoi(doi))}.pdf`;
}

function replaceUnsafeFilenameCharacters(doi) {
  return doi.replace(UNSAFE_FILENAME_CHARACTERS_PATTERN, "_");
}

async function savePdfChunks(pdfCaptureSession, responseFilter, pdfChunks, pdfFilename) {
  try {
    responseFilter.disconnect();
    const pdfBlob = new Blob(pdfChunks, { type: PDF_CONTENT_TYPE });
    await downloadAsFile(pdfBlob, { filename: createDownloadFilePath(pdfFilename), saveAs: false });
  } catch (error) {
    failPdfDownload(pdfCaptureSession, `Saving PDF failed: ${error.message}`);
  }
}

function createDownloadFilePath(fileName) {
  return `${readDownloadFolder()}/${fileName}`;
}

// readDownloadFolder is an entry point function
function readDownloadFolder() {
  return chosenDownloadFolder ?? SESSION_FOLDER_NAME;
}

function downloadAsFile(fileBlob, downloadOptions) {
  return downloadObjectUrl(URL.createObjectURL(fileBlob), downloadOptions);
}

async function downloadObjectUrl(fileObjectUrl, downloadOptions) {
  await browser.downloads.download({ url: fileObjectUrl, ...downloadOptions });
  setTimeout(() => URL.revokeObjectURL(fileObjectUrl), OBJECT_URL_LIFETIME_MS);
}

function failPdfDownload(pdfCaptureSession, failureReason) {
  recordDownload(pdfCaptureSession, `${self.STATUS_ACCESS_ERROR}: ${failureReason}`, readArrivedPdfUrl(pdfCaptureSession));
  reportPdfDownloadFailure(failureReason);
  if (isCurrentCaptureSession(pdfCaptureSession)) {
    finishJob(pdfCaptureSession.doi, "PDF download failed");
    endCaptureSession();
  }
}

function recordDownload(recordedSession, stageStatus, downloadResult) {
  recordProgressStage(recordedSession.doi, recordedSession.pageNumber, self.STAGE_PDF_DOWNLOAD, stageStatus,
                      downloadResult);
}

function readArrivedPdfUrl(recordedRow) {
  return self.readStageCells(recordedRow.doi, recordedRow.pageNumber, self.STAGE_PDF_DOWNLOAD)?.stageResult ?? null;
}

function isCurrentCaptureSession(candidateSession) {
  return captureSession === candidateSession;
}

function failBrokenTransfer(pdfCaptureSession, responseFilter) {
  if (isCurrentCaptureSession(pdfCaptureSession)) {
    failPdfDownload(pdfCaptureSession, `PDF transfer stopped: ${responseFilter.error}`);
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

// isCaptureDownload accepts any PDF while a capture is armed, so copies of PDFs found by hand are checked first
function recordFinishedDownload(downloadDelta, downloadItem) {
  const manualCopyKey = findManualPdfCopyKey(downloadItem);
  if (manualCopyKey !== undefined) {
    recordManualDownloadOutcome(takeManualPdfCopy(manualCopyKey), downloadDelta, downloadItem);
  } else if (isArmedCaptureDownload(downloadItem)) {
    recordDownloadOutcome(captureSession, downloadDelta, downloadItem);
    finishJob(captureSession.doi, readDownloadOutcome(downloadDelta));
    endCaptureSession();
  }
}

// an empty file that probes the download folder is never a captured PDF
function isArmedCaptureDownload(downloadItem) {
  return downloadItem !== undefined && captureSession !== null && !probedFileUrls.has(downloadItem.url)
    && isCaptureDownload(captureSession, downloadItem);
}

function readDownloadOutcome(downloadDelta) {
  if (downloadDelta.state.current === COMPLETE_DOWNLOAD_STATE) {
    return "PDF saved";
  } else {
    return "PDF download interrupted";
  }
}

// a copy is known by its address, and a repeated download by its number, as Firefox's own copy has the same address
function findManualPdfCopyKey(downloadItem) {
  return [downloadItem?.url, downloadItem?.id].find((copyKey) => manualPdfCopies.has(copyKey));
}

function takeManualPdfCopy(copyKey) {
  const manualTab = manualPdfCopies.get(copyKey);
  manualPdfCopies.delete(copyKey);
  return manualTab;
}

function recordManualDownloadOutcome(manualTab, downloadDelta, downloadItem) {
  const manualRow = createManualRow(manualTab);
  if (downloadDelta.state.current === COMPLETE_DOWNLOAD_STATE) {
    recordCompletedManualDownload(manualRow, downloadItem);
  } else {
    recordInterruptedDownload(manualRow, downloadDelta, downloadItem);
  }
}

// the saved PDF is recorded before the row, whose progress update colors the DOI's cells green
function recordCompletedManualDownload(manualRow, downloadItem) {
  const fileName = readFileBasename(downloadItem.filename);
  self.reportStatus(`📥 PDF downloaded by hand for ${manualRow.doi}: ${fileName}`);
  self.recordSavedPdfPath(manualRow.doi, manualRow.pageNumber, downloadItem.filename);
  extendDoiListTime(manualRow.doi);
  recordDownload(manualRow, `${self.STATUS_SUCCESS}: downloaded by hand`, fileName);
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
  self.recordSavedPdfPath(finishedSession.doi, finishedSession.pageNumber, downloadItem.filename);
  recordDownload(finishedSession, self.STATUS_SUCCESS, readFileBasename(downloadItem.filename));
}

function readFileBasename(filePath) {
  return filePath.split(/[\\/]/).pop();
}

function recordInterruptedDownload(finishedSession, downloadDelta, downloadItem) {
  const interruptReason = `Download interrupted (${readInterruptReason(downloadDelta, downloadItem)})`;
  recordDownload(finishedSession, `${self.STATUS_ACCESS_ERROR}: ${interruptReason}`, readArrivedPdfUrl(finishedSession));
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
    recordProgressStage(doi, jobPageCounter + 1, self.STAGE_PDF_DOWNLOAD, createBlockStatus(blockReason),
                        requestDetails.url);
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

// checkBackgroundRequest is an entry point function
// a redirect is a request of its own, so each address on the way is checked;
// checkRobotsAccess lets robots.txt files themselves through
async function checkBackgroundRequest(requestDetails) {
  if (isOwnBackgroundRequest(requestDetails)) {
    return checkBackgroundRequestAccess(requestDetails.url);
  } else {
    return {};
  }
}

// the listener only receives requests without a tab, which other extensions and Firefox itself make too
function isOwnBackgroundRequest(requestDetails) {
  return (requestDetails.originUrl ?? "").startsWith(browser.runtime.getURL(""));
}

async function checkBackgroundRequestAccess(requestUrl) {
  const accessDecision = await self.checkRobotsAccess(requestUrl);
  if (accessDecision.accessAllowed) {
    return {};
  } else {
    self.reportStatus(`🚫 Not fetching ${requestUrl}: ${accessDecision.blockReason}`, true);
    return { cancel: true };
  }
}

// watchManualTab is an entry point function
async function watchManualTab(tabId, doi, pageNumber, clickedUrl) {
  const manualTabs = await readManualTabs();
  manualTabs[tabId] = createManualTab(doi, pageNumber, clickedUrl);
  await storeManualTabs(manualTabs);
  self.reportStatus(`Watching tab ${tabId} for a PDF found by hand for ${doi}`);
  self.recordClickedLink(clickedUrl);
  sendProgressUpdate();
}

function readManualTabs() {
  return browser.storage.local.get(MANUAL_TABS_STORAGE_KEY)
    .then((storedValues) => storedValues[MANUAL_TABS_STORAGE_KEY] ?? {});
}

function createManualTab(doi, pageNumber, clickedUrl) {
  const manualPageLabel = chooseManualPageLabel(doi, pageNumber);
  return { doi, clickedPageNumber: pageNumber, manualPageLabel, clickedUrl };
}

// a link in a row of a PDF found by hand continues in that row
function chooseManualPageLabel(doi, pageNumber) {
  if (String(pageNumber).endsWith(MANUAL_PAGE_LABEL_SUFFIX)) {
    return pageNumber;
  } else {
    return findOrCreateManualPageLabel(doi, pageNumber);
  }
}

// the links of one row lead to one row of PDFs found by hand, numbered after the DOI's last row
function findOrCreateManualPageLabel(doi, pageNumber) {
  const clickedRowKey = `${doi}#${pageNumber}`;
  const knownPageLabel = manualPageLabels.get(clickedRowKey);
  if (knownPageLabel !== undefined) {
    return knownPageLabel;
  } else {
    return createNextManualPageLabel(doi, clickedRowKey);
  }
}

function createNextManualPageLabel(doi, clickedRowKey) {
  const nextPageLabel = `${self.findLastPageNumber(doi) + 1}${MANUAL_PAGE_LABEL_SUFFIX}`;
  manualPageLabels.set(clickedRowKey, nextPageLabel);
  return nextPageLabel;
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
    manualTabs[createdTab.id] = openerManualTab;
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

// forgetAllManualTabs is an entry point function
// Firefox numbers its tabs anew when it starts, so the stored tab ids no longer apply
function forgetAllManualTabs() {
  return storeManualTabs({});
}

// noticeManualTabResponse is an entry point function
function noticeManualTabResponse(responseDetails) {
  if (isPdfResponse(responseDetails)) {
    return noticeManualPdfResponse(responseDetails);
  }
}

async function noticeManualPdfResponse(responseDetails) {
  const manualTabs = await readManualTabs();
  const manualTab = manualTabs[responseDetails.tabId];
  if (manualTab !== undefined) {
    return copyManualPdf(manualTab, responseDetails);
  }
}

// the user's own request passes through to the tab, and the extension saves a copy in the session folder;
// a forced download is shown in the tab instead, as Firefox would save it in a folder the extension cannot choose
function copyManualPdf(manualTab, responseDetails) {
  startManualRow(manualTab);
  recordViewedManualPdf(manualTab, responseDetails.url);
  collectPdfData(responseDetails,
                 (responseFilter, pdfChunks) => saveManualPdfCopy(manualTab, responseFilter, pdfChunks),
                 (responseFilter) => handleBrokenManualTransfer(manualTab, responseDetails.url, responseFilter.error));
  if (isAttachmentResponse(responseDetails)) {
    return { responseHeaders: changeAttachmentToInline(responseDetails.responseHeaders) };
  }
}

// a copy saved before from the same row keeps its success, which a stopped transfer of the same PDF relies on
function recordViewedManualPdf(manualTab, pdfUrl) {
  if (!isManualPdfCopySaved(manualTab)) {
    recordProgressStage(manualTab.doi, manualTab.manualPageLabel, self.STAGE_PDF_DOWNLOAD,
                        `${self.STATUS_PENDING}: ${VIEWED_BY_HAND_REASON}`, pdfUrl);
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

// the copy's address tells its download apart from that of a job which is running at the same time
async function saveManualPdfCopy(manualTab, responseFilter, pdfChunks) {
  responseFilter.disconnect();
  const copyUrl = URL.createObjectURL(new Blob(pdfChunks, { type: PDF_CONTENT_TYPE }));
  manualPdfCopies.set(copyUrl, manualTab);
  try {
    const copyFilePath = createDownloadFilePath(makeManualPdfFilename(manualTab.doi));
    await downloadObjectUrl(copyUrl, { filename: copyFilePath, saveAs: false });
  } catch (error) {
    manualPdfCopies.delete(copyUrl);
    failManualPdfCopy(manualTab, `Saving PDF failed: ${error.message}`);
  }
}

function makeManualPdfFilename(doi) {
  return `${replaceUnsafeFilenameCharacters(sanitizeDoi(doi))}${MANUAL_PDF_FILE_NAME_END}`;
}

// a link that asks the browser to save the PDF, such as Springer's download button, hands the transfer over to
// Firefox's own download in Downloads, which the extension cannot copy; the PDF may have passed by before
function handleBrokenManualTransfer(manualTab, pdfUrl, transferError) {
  const transferFailure = `PDF transfer stopped: ${transferError}`;
  if (hasManualPdfCopy(manualTab)) {
    self.reportStatus(`${transferFailure}, but the PDF for ${manualTab.doi} was already copied`);
  } else if (repeatedManualPdfUrls.has(pdfUrl)) {
    failManualPdfCopy(manualTab, transferFailure);
  } else {
    return repeatManualPdfDownload(manualTab, pdfUrl, transferFailure);
  }
}

function hasManualPdfCopy(manualTab) {
  return isManualPdfCopySaved(manualTab) || isManualPdfCopyBeingSaved(manualTab);
}

function isManualPdfCopySaved(manualTab) {
  const downloadCells = self.readStageCells(manualTab.doi, manualTab.manualPageLabel, self.STAGE_PDF_DOWNLOAD);
  return downloadCells?.stageStatus?.startsWith(self.STATUS_SUCCESS) ?? false;
}

function isManualPdfCopyBeingSaved(manualTab) {
  return [...manualPdfCopies.values()].some((copyTab) => isSameManualRow(copyTab, manualTab));
}

function isSameManualRow(copyTab, manualTab) {
  return copyTab.doi === manualTab.doi && copyTab.manualPageLabel === manualTab.manualPageLabel;
}

// the extension downloads the address only once, and only when robots.txt allows it
async function repeatManualPdfDownload(manualTab, pdfUrl, transferFailure) {
  repeatedManualPdfUrls.add(pdfUrl);
  const accessDecision = await self.checkRobotsAccess(pdfUrl);
  if (accessDecision.accessAllowed) {
    self.reportStatus(`${transferFailure}; downloading ${pdfUrl} again for ${manualTab.doi}`);
    return downloadManualPdfAgain(manualTab, pdfUrl);
  } else {
    offerManualPdfRepeat(manualTab, pdfUrl, accessDecision.blockReason);
  }
}

async function downloadManualPdfAgain(manualTab, pdfUrl) {
  const copyFilePath = createDownloadFilePath(makeManualPdfFilename(manualTab.doi));
  try {
    const downloadId = await browser.downloads.download({ url: pdfUrl, filename: copyFilePath, saveAs: false });
    manualPdfCopies.set(downloadId, manualTab);
  } catch (error) {
    failManualPdfCopy(manualTab, `Downloading the PDF again failed: ${error.message}`);
  }
}

// the PDF's address becomes a link in the table, which opens the PDF in a tab, where it can be copied
function offerManualPdfRepeat(manualTab, pdfUrl, blockReason) {
  const failureStatus = `${self.STATUS_ACCESS_ERROR}: not downloaded again, ${blockReason}`;
  recordDownload(createManualRow(manualTab), failureStatus, pdfUrl);
  self.reportStatus(`🚫 Not downloading ${pdfUrl} again for ${manualTab.doi}: ${blockReason}; ` +
                    "open it from the table to save it by hand", true);
}

function failManualPdfCopy(manualTab, failureReason) {
  const failureStatus = `${self.STATUS_ACCESS_ERROR}: ${failureReason}`;
  const manualRow = createManualRow(manualTab);
  recordDownload(manualRow, failureStatus, readArrivedPdfUrl(manualRow));
  reportPdfDownloadFailure(failureReason);
}

function createManualRow(manualTab) {
  return { doi: manualTab.doi, pageNumber: manualTab.manualPageLabel };
}

// saveProgressCsv is an entry point function
async function saveProgressCsv() {
  const csvFilePath = createDownloadFilePath(createCsvFileName());
  const csvBlob = new Blob([self.renderProgressCsv()], { type: CSV_FILE_TYPE });
  await downloadAsFile(csvBlob, { filename: csvFilePath, saveAs: false, conflictAction: "uniquify" });
  self.reportStatus(`Saved the progress table to ${csvFilePath}`);
}

// the folder's name in the file's name tells the CSVs of different folders apart
function createCsvFileName() {
  return `${CSV_FILE_NAME_PREFIX}${readDownloadFolder().replaceAll("/", "_")}.csv`;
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

// chooseDownloadFolder is an entry point function
// an empty name brings back the session's own folder; a new session starts with its own folder again
function chooseDownloadFolder(requestedFolderName) {
  const folderName = requestedFolderName.trim();
  const folderNameAccepted = isValidFolderName(folderName);
  if (folderNameAccepted) {
    chosenDownloadFolder = folderName || null;
    self.reportStatus(`Saving files in Downloads/${readDownloadFolder()}`);
  } else {
    self.reportStatus(`Cannot save files in Downloads/${folderName}: use folder names separated by /, without . or .. ` +
                      "and without the characters < > : \" \\ | ? *", true);
  }
  return { downloadFolder: readDownloadFolder(), folderNameAccepted };
}

function isValidFolderName(folderName) {
  return folderName === "" || folderName.split("/").every(isValidFolderNamePart);
}

function isValidFolderNamePart(folderNamePart) {
  return folderNamePart.trim() !== "" && folderNamePart !== "." && folderNamePart !== ".."
    && !REFUSED_FOLDER_NAME_CHARACTERS.test(folderNamePart);
}

const exportedBackgroundFunctions = {
  armCapture, armCaptureAndNavigate, armCaptureOnly, checkBackgroundRequest, checkPageRequest, isAttachmentResponse, isCapturingPdfInTab,
  isPaywallUrl, isPdfResponse, makePdfFilename, processDownloadChange, processIncomingPdfData, recordArrivingPdf,
  recordCapture, recordCaptureFailure, recordContentProgress, recordDownload, replaceUnsafeFilenameCharacters,
  reportPdfDownloadFailure, sanitizeDoi, sendProgressUpdate, startJob, startPageLoadWatch, storeDetailsInSessionData,
  forgetAllManualTabs, forgetManualTab, noticeManualTabResponse, watchManualTab,
  watchTabOpenedFromManualTab, saveProgressCsv, changeAttachmentToInline, isPageResponse, finishJob, stopJobTimeLimit,
  startDoiList, stopDoiList, resumeDoiList, readDownloadFolder, chooseDownloadFolder, makeDoiUrl, summarizeDoiList,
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
