// Show the DOI download progress as an HTML table on one row per DOI and page visited

const STATUS_SUCCESS = "SUCCESS";
const STATUS_NOT_FOUND = "NOT_FOUND";
const STATUS_ACCESS_ERROR = "ACCESS_ERROR";
const STATUS_SKIPPED = "SKIPPED";
const STATUS_PENDING = "PENDING";

const STATUS_CSS_CLASSES = {
  [STATUS_SUCCESS]: "status-success",
  [STATUS_NOT_FOUND]: "status-failed",
  [STATUS_ACCESS_ERROR]: "status-failed",
  [STATUS_SKIPPED]: "status-skipped",
  [STATUS_PENDING]: "status-pending",
};
const STATUS_WORD_PATTERN = /^[A-Z_]+/;

const STAGE_PUBLISHER_PAGE = "publisherPage";
const STAGE_PDF_LINK = "pdfLink";
const STAGE_PDF_DOWNLOAD = "pdfDownload";

const STAGE_COLUMN_NAMES = {
  [STAGE_PUBLISHER_PAGE]: "publisher page access",
  [STAGE_PDF_LINK]: "pdf link search",
  [STAGE_PDF_DOWNLOAD]: "pdf download",
};
const STAGE_NAMES = Object.keys(STAGE_COLUMN_NAMES);

const COLUMN_NAMES = ["DOI", "attempt #", ...Object.values(STAGE_COLUMN_NAMES)];
const STATUS_RESULT_SEPARATOR = ": ";
const STATUS_WITH_EXPLANATION_PATTERN = /^([A-Z_]+): (.+)$/s;
const STAGE_SUMMARY_CLASS = "stage-summary";
const LINKABLE_ADDRESS_PATTERN = /^https?:\/\//i;
// new columns go at the end, so files and scripts that use the first two keep working
const CSV_COLUMN_NAMES = ["doi", "pdf path", "title", "authors", "year"];
const METADATA_FIELD_NAMES = ["title", "authors", "year"];
const CLICKED_LINK_MARK = "✓ ";

const progressTableRows = new Map();
const doiMetadataEntries = new Map();
const clickedLinkAddresses = new Set();

function recordStage(doi, pageNumber, stageName, stageStatus, stageResult) {
  if (STAGE_NAMES.includes(stageName)) {
    const row = findOrCreateRow(doi, pageNumber);
    row.stageStatuses[stageName] = stageStatus;
    row.stageResults[stageName] = stageResult;
  } else {
    throw new Error(`Unknown progress stage: ${stageName}`);
  }
}

function recordSavedPdfPath(doi, pageNumber, savedPdfPath) {
  findOrCreateRow(doi, pageNumber).savedPdfPath = savedPdfPath;
}

function recordDoiMetadata(doi, doiMetadata) {
  doiMetadataEntries.set(doi, doiMetadata);
}

// every link to the address gets a mark, also in the DOI's other rows
function recordClickedLink(linkAddress) {
  clickedLinkAddresses.add(normalizeAddress(linkAddress));
}

// a row of PDFs found by hand, such as "2 (by hand)", counts with the number its label starts with
function findLastPageNumber(doi) {
  const doiPageNumbers = [...progressTableRows.values()]
    .filter((row) => row.doi === doi)
    .map((row) => parseInt(String(row.pageNumber), 10));
  return Math.max(0, ...doiPageNumbers);
}

// returns null for a row that does not exist, without creating it
function readStageCells(doi, pageNumber, stageName) {
  const tableRow = progressTableRows.get(createRowKey(doi, pageNumber));
  if (tableRow !== undefined) {
    return { stageStatus: tableRow.stageStatuses[stageName], stageResult: tableRow.stageResults[stageName] };
  } else {
    return null;
  }
}

function renderProgressTableHtml() {
  const headerCells = COLUMN_NAMES.map((columnName) => `<th>${escapeHtml(columnName)}</th>`).join("");
  const bodyRows = [...progressTableRows.values()].map((row) => renderRowHtml(row)).join("");
  return `<table><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table>`;
}

function findOrCreateRow(doi, pageNumber) {
  const rowKey = createRowKey(doi, pageNumber);
  if (!progressTableRows.has(rowKey)) {
    progressTableRows.set(rowKey, createEmptyRow(doi, pageNumber));
  }
  return progressTableRows.get(rowKey);
}

function createRowKey(doi, pageNumber) {
  return `${doi}#${pageNumber}`;
}

function createEmptyRow(doi, pageNumber) {
  return {
    doi, pageNumber, stageStatuses: createEmptyStageValues(), stageResults: createEmptyStageValues(), savedPdfPath: null,
  };
}

function createEmptyStageValues() {
  return Object.fromEntries(STAGE_NAMES.map((stageName) => [stageName, null]));
}

function renderRowHtml(row) {
  const stageCells = STAGE_NAMES.map((stageName) => renderStageCell(row.stageStatuses[stageName], row.stageResults[stageName]));
  const rowCells = [renderDoiCell(row.doi), renderCell(String(row.pageNumber)), ...stageCells].join("");
  return `<tr ${renderRowAttributes(row)}>${rowCells}</tr>`;
}

// the status tab reads the row of a clicked link from these attributes
function renderRowAttributes(row) {
  return `data-doi="${escapeHtml(row.doi)}" data-page-number="${escapeHtml(String(row.pageNumber))}"`;
}

// every row of a DOI with a saved PDF gets a green DOI cell, also the rows before the one that saved it
function renderDoiCell(doi) {
  const classAttribute = renderClassAttribute(chooseDoiClass(doi));
  return `<td${classAttribute}${renderMetadataTitleAttribute(doi)}>${escapeHtml(doi)}</td>`;
}

function chooseDoiClass(doi) {
  return hasSavedPdf(collectDoiRows(doi)) ? STATUS_CSS_CLASSES[STATUS_SUCCESS] : null;
}

// the tooltip shows the paper's title, authors and year on lines of their own
function renderMetadataTitleAttribute(doi) {
  const metadataLines = readMetadataValues(doi).filter((metadataValue) => metadataValue !== "");
  return metadataLines.length > 0 ? ` title="${escapeHtml(metadataLines.join("\n"))}"` : "";
}

// a DOI without metadata, such as one whose request failed, gets empty values
function readMetadataValues(doi) {
  const doiMetadata = doiMetadataEntries.get(doi);
  return METADATA_FIELD_NAMES.map((fieldName) => doiMetadata?.[fieldName] ?? "");
}

function renderCell(cellText) {
  return `<td>${escapeHtml(cellText)}</td>`;
}

function renderStageCell(stageStatus, stageResult) {
  const statusText = putExplanationInBrackets(stageStatus) ?? "";
  const resultText = stageResult ?? "";
  if (statusText || resultText) {
    return renderFilledStageCell(stageStatus, addSeparator(statusText, resultText), resultText);
  } else {
    return "<td></td>";
  }
}

function putExplanationInBrackets(stageStatus) {
  return stageStatus?.replace(STATUS_WITH_EXPLANATION_PATTERN, "$1 ($2)");
}

function addSeparator(statusText, resultText) {
  return statusText && resultText ? statusText + STATUS_RESULT_SEPARATOR : statusText;
}

function renderFilledStageCell(stageStatus, statusPart, resultText) {
  const classAttribute = renderClassAttribute(chooseStatusClass(stageStatus));
  const titleAttribute = ` title="${escapeHtml(statusPart + resultText)}"`;
  const summaryHtml = escapeHtml(statusPart) + renderResult(resultText);
  return `<td${classAttribute}${titleAttribute}><div class="${STAGE_SUMMARY_CLASS}">${summaryHtml}</div></td>`;
}

function chooseStatusClass(stageStatus) {
  const statusWord = stageStatus?.match(STATUS_WORD_PATTERN)?.[0];
  return STATUS_CSS_CLASSES[statusWord] ?? null;
}

function renderClassAttribute(cssClass) {
  return cssClass ? ` class="${cssClass}"` : "";
}

// only web addresses become links, so no other kind of address, such as javascript:, can run
function renderResult(resultText) {
  if (LINKABLE_ADDRESS_PATTERN.test(resultText)) {
    return renderClickedLinkMark(resultText) + renderLink(resultText);
  } else {
    return escapeHtml(resultText);
  }
}

function renderClickedLinkMark(webAddress) {
  return clickedLinkAddresses.has(normalizeAddress(webAddress)) ? CLICKED_LINK_MARK : "";
}

// the status tab sends the address as the browser reads it from the link, which can add details such as a slash
function normalizeAddress(webAddress) {
  return URL.canParse(webAddress) ? new URL(webAddress).href : webAddress;
}

// a new tab keeps the status tab in place, and noopener keeps the opened page out of the status tab
function renderLink(webAddress) {
  const escapedAddress = escapeHtml(webAddress);
  return `<a href="${escapedAddress}" target="_blank" rel="noopener noreferrer">${escapedAddress}</a>`;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// one line per DOI with the path of its saved PDF, empty without one, and a line for each other saved PDF;
// each line ends with the DOI's title, authors and year
function renderProgressCsv() {
  const csvLines = [renderCsvLine(CSV_COLUMN_NAMES), ...collectDois().flatMap(renderDoiCsvLines)];
  return csvLines.map((csvLine) => csvLine + "\n").join("");
}

function collectDois() {
  return [...new Set([...progressTableRows.values()].map((row) => row.doi))];
}

function renderDoiCsvLines(doi) {
  const savedPdfPaths = collectSavedPdfPaths(doi);
  const metadataValues = readMetadataValues(doi);
  if (savedPdfPaths.length > 0) {
    return savedPdfPaths.map((savedPdfPath) => renderCsvLine([doi, savedPdfPath, ...metadataValues]));
  } else {
    return [renderCsvLine([doi, "", ...metadataValues])];
  }
}

function collectSavedPdfPaths(doi) {
  const doiRows = [...progressTableRows.values()].filter((row) => row.doi === doi && row.savedPdfPath !== null);
  return [...new Set(doiRows.map((row) => row.savedPdfPath))];
}

// quoted fields keep commas and quotes in DOIs and paths apart from the separators
function renderCsvLine(csvFields) {
  return csvFields.map((csvField) => `"${csvField.replaceAll('"', '""')}"`).join(",");
}

// each DOI's rows move up to its first row, and the DOIs without a saved PDF move to the end, both keeping their order
function reorganizeProgressTable() {
  const doiRowBlocks = collectDois().map(collectDoiRows);
  const blocksWithPdf = doiRowBlocks.filter(hasSavedPdf);
  const blocksWithoutPdf = doiRowBlocks.filter((doiRows) => !hasSavedPdf(doiRows));
  replaceRows([...blocksWithPdf, ...blocksWithoutPdf].flat());
}

function collectDoiRows(doi) {
  return [...progressTableRows.values()].filter((row) => row.doi === doi);
}

// a DOI skipped because its PDF was saved before has a saved PDF too
function countDoisWithSavedPdf(dois) {
  return dois.filter((doi) => hasSavedPdf(collectDoiRows(doi))).length;
}

function hasSavedPdf(doiRows) {
  return doiRows.some((row) => row.savedPdfPath !== null);
}

// the table shows its rows in the order they were added
function replaceRows(orderedRows) {
  progressTableRows.clear();
  for (const row of orderedRows) {
    progressTableRows.set(createRowKey(row.doi, row.pageNumber), row);
  }
}

const exported = {
  STATUS_SUCCESS,
  STATUS_NOT_FOUND,
  STATUS_ACCESS_ERROR,
  STATUS_SKIPPED,
  STATUS_PENDING,
  STAGE_PUBLISHER_PAGE,
  STAGE_PDF_LINK,
  STAGE_PDF_DOWNLOAD,
  countDoisWithSavedPdf,
  findLastPageNumber,
  recordClickedLink,
  recordDoiMetadata,
  readStageCells,
  recordSavedPdfPath,
  recordStage,
  reorganizeProgressTable,
  renderProgressCsv,
  renderProgressTableHtml,
};

/* istanbul ignore next */
if (typeof module !== "undefined") {
  module.exports = { ...exported, findOrCreateRow };
}
/* istanbul ignore next */
if (typeof self !== "undefined") {
  Object.assign(self, exported);
}
