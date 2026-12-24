// Fetch a paper's title, authors and year from the agency that registered its DOI, such as Crossref,
// which doi.org forwards a request for CSL JSON to

const METADATA_CONTENT_TYPE = "application/vnd.citationstyles.csl+json";
const METADATA_FETCH_TIMEOUT_MS = 30000;
const AUTHOR_NAME_SEPARATOR = "; ";
const WHITE_SPACE_PATTERN = /\s+/g;
const METADATA_TIMEOUT_REASON = `no answer within ${METADATA_FETCH_TIMEOUT_MS / 1000} seconds`;
// a request blocked by robots.txt fails like a request without a network
const METADATA_REQUEST_FAILED_REASON = "the request failed";
// a DOI whose agency offers no CSL JSON is forwarded to the publisher's web page
const METADATA_UNREADABLE_REASON = "the answer was not CSL JSON";

// fetchDoiMetadata is an entry point function
function fetchDoiMetadata(doiUrl) {
  const abortController = new AbortController();
  const fetchTimeoutId = setTimeout(() => abortController.abort(), METADATA_FETCH_TIMEOUT_MS);
  return fetch(doiUrl, { headers: { Accept: METADATA_CONTENT_TYPE }, signal: abortController.signal })
    .then(interpretMetadataResponse, () => createMetadataFailure(explainFailedRequest(abortController.signal)))
    .finally(() => clearTimeout(fetchTimeoutId));
}

function interpretMetadataResponse(metadataResponse) {
  if (metadataResponse.ok) {
    return metadataResponse.json().then(
      (cslItem) => createMetadataSuccess(readMetadataFields(cslItem)),
      () => createMetadataFailure(METADATA_UNREADABLE_REASON));
  } else {
    return createMetadataFailure(`the DOI registry answered with status ${metadataResponse.status}`);
  }
}

function explainFailedRequest(abortSignal) {
  return abortSignal.aborted ? METADATA_TIMEOUT_REASON : METADATA_REQUEST_FAILED_REASON;
}

function createMetadataSuccess(doiMetadata) {
  return { doiMetadata, failureReason: null };
}

function createMetadataFailure(failureReason) {
  return { doiMetadata: null, failureReason };
}

function readMetadataFields(cslItem) {
  return { title: readTitle(cslItem), authors: readAuthorNames(cslItem), year: readYear(cslItem) };
}

// some titles are spread over several lines
function readTitle(cslItem) {
  return String(cslItem.title ?? "").replace(WHITE_SPACE_PATTERN, " ").trim();
}

function readAuthorNames(cslItem) {
  return (cslItem.author ?? []).map(formatAuthorName).join(AUTHOR_NAME_SEPARATOR);
}

// an organization as author has a literal name instead of a given and a family name
function formatAuthorName(cslName) {
  return cslName.literal ?? [cslName.given, cslName.family].filter(Boolean).join(" ");
}

// the date of issue is the earliest of the print and online dates
function readYear(cslItem) {
  return String(cslItem.issued?.["date-parts"]?.[0]?.[0] ?? "");
}

const doiMetadataExports = { fetchDoiMetadata };

/* istanbul ignore next */
if (typeof module !== "undefined") {
  module.exports = { ...doiMetadataExports, METADATA_FETCH_TIMEOUT_MS };
}
/* istanbul ignore next */
if (typeof self !== "undefined") {
  Object.assign(self, doiMetadataExports);
}
