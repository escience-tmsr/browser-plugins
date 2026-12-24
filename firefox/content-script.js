// calls to functions preceded by self involve functions defined in src/content.functions.js
const INJECTION_LOG_TEXT = "[tmsr-doi-downloader] content-script injected on";
const TAB_ID_REQUEST_MESSAGE_TYPE = "what-is-my-tabid";
// the background stores the job only after the tab of the DOI page has been created
const JOB_START_DELAY_MS = 500;

// startContentScript is the main entry point, called from the last line
function startContentScript() {
  console.log(INJECTION_LOG_TEXT, window.location.href);
  return browser.runtime.sendMessage({ type: TAB_ID_REQUEST_MESSAGE_TYPE })
    .then(startStoredJobForTab)
    .catch((tabIdError) => self.reportStatus(`error getting tabId: ${tabIdError}`));
}

function startStoredJobForTab(tabIdResponse) {
  const pageTabId = tabIdResponse?.tabId ?? null;
  if (pageTabId !== null) {
    window.setTimeout(() => self.runStoredJob(pageTabId), JOB_START_DELAY_MS);
  } else {
    self.reportStatus("no tabId available, doing nothing");
  }
}

/* istanbul ignore next */
if (typeof module !== "undefined") {
  module.exports = { startContentScript, JOB_START_DELAY_MS };
} else {
  startContentScript();
}
