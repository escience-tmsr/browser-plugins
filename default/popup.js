const START_BUTTON_ID = "startButtonId";
const START_JOB_MESSAGE_TYPE = "start-job";
const OPEN_STATUS_TABLE_BUTTON_ID = "openStatusTableId";
const DOI_INPUT_ID = "doiInputId";
const ERROR_COLOR = "red";
const ERROR_MISSING_DOI = "Please enter a DOI.";
const LOG_PREFIX = "[default-extension]";
const STATUS_LINE_ID = "statusLineId";
const ENTER_KEY = "Enter";

// called when popup opens, from bottom of file
function initPopup() {
  document.getElementById(START_BUTTON_ID).addEventListener("click", startJobFromPopup);
  document.getElementById(DOI_INPUT_ID).addEventListener("keydown", processDoiOnEnter);
  document.getElementById(OPEN_STATUS_TABLE_BUTTON_ID).addEventListener("click", openStatusTable);
}

async function startJobFromPopup() {
  const doi = readDoiInput();
  if (doi) {
    await requestJobStart(doi);
  } else {
    showError(ERROR_MISSING_DOI);
  }
}

function readDoiInput() {
  return document.getElementById(DOI_INPUT_ID).value.trim();
}

async function requestJobStart(doi) {
  try {
    await browser.runtime.sendMessage({ type: START_JOB_MESSAGE_TYPE, doi, caller: "requestJobStart" });
    closePopup();
  } catch (error) {
    showError(`Error starting job: ${error.message}`);
  }
}

function closePopup() {
  window.close();
}

function showError(errorText) {
  const statusLineElement = document.getElementById(STATUS_LINE_ID);
  statusLineElement.textContent = errorText;
  statusLineElement.style.color = ERROR_COLOR;
  console.error(`${LOG_PREFIX} ${errorText}`);
}

// while an input method is composing text, Enter confirms that text
function processDoiOnEnter(keyEvent) {
  if (keyEvent.key === ENTER_KEY && !keyEvent.isComposing) {
    keyEvent.preventDefault();
    document.getElementById(START_BUTTON_ID).click();
  }
}

async function openStatusTable() {
  try {
    await openOrFocusStatusTab(); // defined in src/status-view.js
    closePopup();
  } catch (error) {
    showError(`Error opening status table: ${error.message}`);
  }
}

/* istanbul ignore next */
if (typeof module !== "undefined") {
  module.exports = {
    initPopup, openStatusTable, startJobFromPopup,
    START_BUTTON_ID, START_JOB_MESSAGE_TYPE,
    OPEN_STATUS_TABLE_BUTTON_ID, DOI_INPUT_ID, ERROR_COLOR, ERROR_MISSING_DOI, LOG_PREFIX, STATUS_LINE_ID,
  };
}
/* istanbul ignore next */
if (typeof document !== "undefined" && document.getElementById(START_BUTTON_ID)) {
  initPopup();
}
