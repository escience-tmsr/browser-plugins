// Report status of a DOI search in 1. extension icon badge;
// 2. web browser console; and 3. extension pages

const LOG_PREFIX = "[tmsr-doi-downloader]";
const STATUS_MESSAGE_TYPE = "status";
const BADGE_TEXT = "•";
const ERROR_COLOR = "red";
const NORMAL_COLOR = "green";

// reportStatus is an entry point function
function reportStatus(statusText, isError = false) {
  showStatusOnBadge(BADGE_TEXT, isError);
  writeStatusToConsole(statusText, isError);
  return sendStatusToExtensionPages(statusText, isError);
}

function showStatusOnBadge(badgeText, isError) {
  browser.browserAction.setBadgeText({ text: badgeText });
  browser.browserAction.setBadgeBackgroundColor({ color: chooseColor(isError) });
}

function chooseColor(isError) {
  return isError ? ERROR_COLOR : NORMAL_COLOR;
}

function writeStatusToConsole(statusText, isError) {
  const logToConsole = chooseConsoleMethod(isError);
  logToConsole(`${LOG_PREFIX} ${statusText}`);
}

function chooseConsoleMethod(isError) {
  return isError ? console.error : console.log;
}

// the status tab may be closed, so a missing receiver is ignored
function sendStatusToExtensionPages(statusText, isError) {
  return browser.runtime.sendMessage({ type: STATUS_MESSAGE_TYPE, text: statusText, isError }).catch(() => {});
}

/* exports for testing */
/* istanbul ignore next */
if (typeof module !== "undefined") {
  module.exports = { reportStatus, NORMAL_COLOR, BADGE_TEXT, ERROR_COLOR, LOG_PREFIX, STATUS_MESSAGE_TYPE };
}
