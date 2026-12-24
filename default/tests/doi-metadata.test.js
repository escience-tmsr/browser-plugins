const { fetchDoiMetadata, METADATA_FETCH_TIMEOUT_MS } = require("../src/doi-metadata");

const DOI_URL = "https://doi.org/10.1613/jair.49";
// the relevant part of the CSL JSON that Crossref sends for 10.1613/jair.49
const JAIR_CSL_ITEM = {
  title: "Applying GSATto Non-Clausal Formulas",
  author: [{ given: "R.", family: "Sebastiani", sequence: "first" }],
  issued: { "date-parts": [[1994, 6, 1]] },
};

function createMetadataResponse(httpStatus, readJson) {
  return { ok: httpStatus >= 200 && httpStatus < 300, status: httpStatus, json: readJson };
}

function mockCslItem(cslItem) {
  global.fetch = jest.fn().mockResolvedValue(createMetadataResponse(200, () => Promise.resolve(cslItem)));
}

afterEach(() => {
  jest.useRealTimers();
});

// a comment before a check or a mock gives the path of calls from the tested function to the checked or mocked call
describe("fetchDoiMetadata", () => {
  test("asks the DOI's address for CSL JSON", async () => {
    mockCslItem(JAIR_CSL_ITEM);
    await fetchDoiMetadata(DOI_URL);
    expect(fetch).toHaveBeenCalledWith(DOI_URL, expect.objectContaining({
      headers: { Accept: "application/vnd.citationstyles.csl+json" },
    }));
  });

  test("reads the title, authors and year", async () => {
    mockCslItem(JAIR_CSL_ITEM);
    await expect(fetchDoiMetadata(DOI_URL)).resolves.toEqual({
      doiMetadata: { title: "Applying GSATto Non-Clausal Formulas", authors: "R. Sebastiani", year: "1994" },
      failureReason: null,
    });
  });

  test("separates authors with a semicolon, and uses the literal name of an organization", async () => {
    mockCslItem({ author: [{ given: "R.", family: "Sebastiani" }, { family: "Kautz" }, { literal: "The GSAT Group" }] });
    const metadataResult = await fetchDoiMetadata(DOI_URL);
    // interpretMetadataResponse / readMetadataFields / readAuthorNames / formatAuthorName
    expect(metadataResult.doiMetadata.authors).toBe("R. Sebastiani; Kautz; The GSAT Group");
  });

  test("puts a title spread over several lines on one line", async () => {
    mockCslItem({ title: "  Applying GSAT\n    to Non-Clausal Formulas " });
    const metadataResult = await fetchDoiMetadata(DOI_URL);
    // interpretMetadataResponse / readMetadataFields / readTitle
    expect(metadataResult.doiMetadata.title).toBe("Applying GSAT to Non-Clausal Formulas");
  });

  test("gives empty values for missing fields", async () => {
    mockCslItem({ issued: { "date-parts": [[null]] } });
    await expect(fetchDoiMetadata(DOI_URL)).resolves.toEqual({
      doiMetadata: { title: "", authors: "", year: "" },
      failureReason: null,
    });
  });

  test("reports the status of an unsuccessful answer, such as for an unknown DOI", async () => {
    global.fetch = jest.fn().mockResolvedValue(createMetadataResponse(404, () => Promise.reject(new Error("unused"))));
    await expect(fetchDoiMetadata(DOI_URL)).resolves.toEqual({
      doiMetadata: null,
      failureReason: "the DOI registry answered with status 404",
    });
  });

  test("reports an answer that is not JSON, such as a publisher's web page", async () => {
    global.fetch = jest.fn().mockResolvedValue(createMetadataResponse(200, () => Promise.reject(new SyntaxError("not JSON"))));
    const metadataResult = await fetchDoiMetadata(DOI_URL);
    // interpretMetadataResponse
    expect(metadataResult.failureReason).toBe("the answer was not CSL JSON");
  });

  test("reports a failed request, such as one blocked by robots.txt", async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError("NetworkError when attempting to fetch resource."));
    const metadataResult = await fetchDoiMetadata(DOI_URL);
    // explainFailedRequest
    expect(metadataResult.failureReason).toBe("the request failed");
  });

  test("gives up on a request without an answer within 30 seconds", async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn((doiUrl, fetchOptions) => new Promise((resolve, reject) => {
      fetchOptions.signal.addEventListener("abort", () => reject(new Error("aborted")));
    }));
    const metadataResult = fetchDoiMetadata(DOI_URL);
    jest.advanceTimersByTime(METADATA_FETCH_TIMEOUT_MS);
    // explainFailedRequest
    await expect(metadataResult).resolves.toEqual({ doiMetadata: null, failureReason: "no answer within 30 seconds" });
  });
});
