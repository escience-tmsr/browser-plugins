const DOI = "10.1000/example";
const FIRST_PAGE_NUMBER = 1;
const SECOND_PAGE_NUMBER = 2;
const PAGE_URL = "http://example.com";
const PUBLISHER_URL = "http://publisher.example";
const PDF_URL = "http://example.com/a.pdf";
const PDF_FILENAME = "10.1000_example.pdf";
const UNSAFE_DOI = "<script>doi</script>";
const UNSAFE_URL = "http://a?x=1&y=2";
const PAPER_METADATA = { title: "Applying GSAT to Non-Clausal Formulas", authors: "R. Sebastiani; A. Author", year: "1994" };

let progressTable;

beforeEach(() => {
  jest.resetModules();
  progressTable = require("../src/progress-table");
});

const {
  STATUS_SUCCESS,
  STATUS_NOT_FOUND,
  STATUS_ACCESS_ERROR,
  STATUS_SKIPPED,
  STATUS_PENDING,
  STAGE_PUBLISHER_PAGE,
  STAGE_PDF_LINK,
  STAGE_PDF_DOWNLOAD,
} = require("../src/progress-table");

function countBodyRows() {
  return progressTable.renderProgressTableHtml().match(/<tr data-/g).length;
}

// a comment before a check or a mock gives the path of calls from the tested function to the checked or mocked call
describe("recordStage", () => {
  test("reuses the row for the same doi and page number", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PDF_LINK, STATUS_SUCCESS, PDF_URL);
    // findOrCreateRow / createRowKey
    expect(countBodyRows()).toBe(1);
  });

  test("gives different pages of the same doi separate rows", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, "http://example.com/1");
    progressTable.recordStage(DOI, SECOND_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, "http://example.com/2");
    // findOrCreateRow / createRowKey
    expect(countBodyRows()).toBe(2);
  });

  test("gives the same page number of different dois separate rows", () => {
    progressTable.recordStage("10.1/a", FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, "http://a");
    progressTable.recordStage("10.1/b", FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, "http://b");
    // findOrCreateRow / createRowKey
    expect(countBodyRows()).toBe(2);
  });

  test("sets the status and result of the publisher page stage", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    const tableRow = progressTable.findOrCreateRow(DOI, FIRST_PAGE_NUMBER);
    expect(tableRow.stageStatuses[STAGE_PUBLISHER_PAGE]).toBe(STATUS_SUCCESS);
    expect(tableRow.stageResults[STAGE_PUBLISHER_PAGE]).toBe(PAGE_URL);
  });

  test("sets the status and result of the pdf link stage", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PDF_LINK, STATUS_SUCCESS, PDF_URL);
    const tableRow = progressTable.findOrCreateRow(DOI, FIRST_PAGE_NUMBER);
    expect(tableRow.stageStatuses[STAGE_PDF_LINK]).toBe(STATUS_SUCCESS);
    expect(tableRow.stageResults[STAGE_PDF_LINK]).toBe(PDF_URL);
  });

  test("sets the status and result of the pdf download stage", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PDF_DOWNLOAD, STATUS_SUCCESS, PDF_FILENAME);
    const tableRow = progressTable.findOrCreateRow(DOI, FIRST_PAGE_NUMBER);
    expect(tableRow.stageStatuses[STAGE_PDF_DOWNLOAD]).toBe(STATUS_SUCCESS);
    expect(tableRow.stageResults[STAGE_PDF_DOWNLOAD]).toBe(PDF_FILENAME);
  });

  test("a later call for the same stage overwrites the row's cells", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SKIPPED, "http://doi.org/" + DOI);
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PUBLISHER_URL);
    const tableRow = progressTable.findOrCreateRow(DOI, FIRST_PAGE_NUMBER);
    expect(tableRow.stageStatuses[STAGE_PUBLISHER_PAGE]).toBe(STATUS_SUCCESS);
    expect(tableRow.stageResults[STAGE_PUBLISHER_PAGE]).toBe(PUBLISHER_URL);
  });

  test("throws an error for an unknown stage", () => {
    expect(() => progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, "unknownStage", STATUS_SUCCESS, PAGE_URL)).toThrow("Unknown progress stage: unknownStage");
  });
});

describe("findLastPageNumber", () => {
  test("is 0 for a doi without rows", () => {
    expect(progressTable.findLastPageNumber(DOI)).toBe(0);
  });

  test("is the highest page number of the doi's rows, counting rows of PDFs found by hand", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    progressTable.recordStage(DOI, "3 (by hand)", STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    progressTable.recordStage(DOI, SECOND_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    progressTable.recordStage("10.1/other", 7, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    expect(progressTable.findLastPageNumber(DOI)).toBe(3);
  });
});

describe("readStageCells", () => {
  test("returns the status and result of a row's stage", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    expect(progressTable.readStageCells(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE))
      .toEqual({ stageStatus: STATUS_SUCCESS, stageResult: PAGE_URL });
  });

  test("returns null for a row that does not exist, without creating it", () => {
    expect(progressTable.readStageCells(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE)).toBeNull();
    expect(progressTable.renderProgressTableHtml()).toContain("<tbody></tbody>");
  });
});

describe("renderProgressCsv", () => {
  const CSV_HEADER = '"doi","pdf path","title","authors","year"\n';
  const NO_METADATA = ',"","",""';
  const SAVED_PATH = `/home/user/Downloads/${PDF_FILENAME}`;
  const OTHER_SAVED_PATH = "/home/user/Downloads/other.pdf";

  test("renders only the header for an empty table", () => {
    expect(progressTable.renderProgressCsv()).toBe(CSV_HEADER);
  });

  test("renders a doi without a saved PDF with an empty path", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    expect(progressTable.renderProgressCsv()).toBe(`${CSV_HEADER}"${DOI}",""${NO_METADATA}\n`);
  });

  test("renders a doi once with the path of its saved PDF, whichever row saved it", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    progressTable.recordSavedPdfPath(DOI, SECOND_PAGE_NUMBER, SAVED_PATH);
    expect(progressTable.renderProgressCsv()).toBe(`${CSV_HEADER}"${DOI}","${SAVED_PATH}"${NO_METADATA}\n`);
  });

  test("renders a line for each different PDF saved for a doi", () => {
    progressTable.recordSavedPdfPath(DOI, FIRST_PAGE_NUMBER, SAVED_PATH);
    progressTable.recordSavedPdfPath(DOI, SECOND_PAGE_NUMBER, OTHER_SAVED_PATH);
    progressTable.recordSavedPdfPath(DOI, "1 (by hand)", SAVED_PATH);
    expect(progressTable.renderProgressCsv()).toBe(`${CSV_HEADER}"${DOI}","${SAVED_PATH}"${NO_METADATA}\n"${DOI}","${OTHER_SAVED_PATH}"${NO_METADATA}\n`);
  });

  test("renders the dois in the order of the table", () => {
    progressTable.recordStage("10.1/b", FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    progressTable.recordStage("10.1/a", FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    expect(progressTable.renderProgressCsv()).toBe(`${CSV_HEADER}"10.1/b",""${NO_METADATA}\n"10.1/a",""${NO_METADATA}\n`);
  });

  test("ends each line of a doi with its title, authors and year", () => {
    progressTable.recordSavedPdfPath(DOI, FIRST_PAGE_NUMBER, SAVED_PATH);
    progressTable.recordSavedPdfPath(DOI, SECOND_PAGE_NUMBER, OTHER_SAVED_PATH);
    progressTable.recordDoiMetadata(DOI, PAPER_METADATA);
    const metadataFields = '"Applying GSAT to Non-Clausal Formulas","R. Sebastiani; A. Author","1994"';
    // renderDoiCsvLines / readMetadataValues
    expect(progressTable.renderProgressCsv())
      .toBe(`${CSV_HEADER}"${DOI}","${SAVED_PATH}",${metadataFields}\n"${DOI}","${OTHER_SAVED_PATH}",${metadataFields}\n`);
  });

  test("doubles the quotes inside a field", () => {
    progressTable.recordSavedPdfPath(DOI, FIRST_PAGE_NUMBER, '/home/user/Downloads/a "quoted", name.pdf');
    expect(progressTable.renderProgressCsv()).toBe(`${CSV_HEADER}"${DOI}","/home/user/Downloads/a ""quoted"", name.pdf"${NO_METADATA}\n`);
  });
});

describe("countDoisWithSavedPdf", () => {
  test("counts each given DOI with a saved PDF once, also with more than one saved PDF", () => {
    const UNSAVED_DOI = "10.1000/unsaved";
    progressTable.recordSavedPdfPath(DOI, FIRST_PAGE_NUMBER, `/home/user/Downloads/${PDF_FILENAME}`);
    progressTable.recordSavedPdfPath(DOI, SECOND_PAGE_NUMBER, "/home/user/Downloads/other.pdf");
    progressTable.recordStage(UNSAVED_DOI, FIRST_PAGE_NUMBER, STAGE_PDF_LINK, STATUS_NOT_FOUND, null);
    expect(progressTable.countDoisWithSavedPdf([DOI, UNSAVED_DOI])).toBe(1);
  });
});

describe("reorganizeProgressTable", () => {
  function readRowOrder() {
    const tableRows = new DOMParser().parseFromString(progressTable.renderProgressTableHtml(), "text/html")
      .querySelectorAll("tbody tr");
    return [...tableRows].map((tableRow) => `${tableRow.dataset.doi}#${tableRow.dataset.pageNumber}`);
  }

  function recordPage(doi, pageNumber) {
    progressTable.recordStage(doi, pageNumber, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
  }

  test("moves each doi's later rows up to its first row, keeping their order", () => {
    recordPage("10.1/a", FIRST_PAGE_NUMBER);
    recordPage("10.1/b", FIRST_PAGE_NUMBER);
    recordPage("10.1/a", SECOND_PAGE_NUMBER);
    recordPage("10.1/b", SECOND_PAGE_NUMBER);
    recordPage("10.1/a", "2 (by hand)");
    progressTable.reorganizeProgressTable();
    // collectDois / collectDoiRows / replaceRows
    expect(readRowOrder()).toEqual(["10.1/a#1", "10.1/a#2", "10.1/a#2 (by hand)", "10.1/b#1", "10.1/b#2"]);
  });

  test("moves the dois without a saved PDF below those with one, keeping their order", () => {
    recordPage("10.1/a", FIRST_PAGE_NUMBER);
    recordPage("10.1/b", FIRST_PAGE_NUMBER);
    recordPage("10.1/c", FIRST_PAGE_NUMBER);
    recordPage("10.1/d", FIRST_PAGE_NUMBER);
    progressTable.recordSavedPdfPath("10.1/b", FIRST_PAGE_NUMBER, "/home/user/Downloads/b.pdf");
    progressTable.recordSavedPdfPath("10.1/d", FIRST_PAGE_NUMBER, "/home/user/Downloads/d.pdf");
    progressTable.reorganizeProgressTable();
    // hasSavedPdf
    expect(readRowOrder()).toEqual(["10.1/b#1", "10.1/d#1", "10.1/a#1", "10.1/c#1"]);
  });

  test("counts a PDF saved in a later row for the whole doi", () => {
    recordPage("10.1/a", FIRST_PAGE_NUMBER);
    recordPage("10.1/b", FIRST_PAGE_NUMBER);
    progressTable.recordSavedPdfPath("10.1/b", "1 (by hand)", "/home/user/Downloads/b.pdf");
    progressTable.reorganizeProgressTable();
    // hasSavedPdf
    expect(readRowOrder()).toEqual(["10.1/b#1", "10.1/b#1 (by hand)", "10.1/a#1"]);
  });

  test("keeps the cells of the moved rows", () => {
    recordPage("10.1/a", FIRST_PAGE_NUMBER);
    recordPage("10.1/b", FIRST_PAGE_NUMBER);
    progressTable.recordSavedPdfPath("10.1/b", FIRST_PAGE_NUMBER, "/home/user/Downloads/b.pdf");
    progressTable.reorganizeProgressTable();
    expect(progressTable.readStageCells("10.1/b", FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE))
      .toEqual({ stageStatus: STATUS_SUCCESS, stageResult: PAGE_URL });
    // renderProgressCsv / collectSavedPdfPaths
    expect(progressTable.renderProgressCsv()).toContain('"10.1/b","/home/user/Downloads/b.pdf"');
  });

  test("adds rows recorded later at the end, until the table is reorganized again", () => {
    recordPage("10.1/a", FIRST_PAGE_NUMBER);
    recordPage("10.1/b", FIRST_PAGE_NUMBER);
    progressTable.recordSavedPdfPath("10.1/b", FIRST_PAGE_NUMBER, "/home/user/Downloads/b.pdf");
    progressTable.reorganizeProgressTable();
    recordPage("10.1/b", SECOND_PAGE_NUMBER);
    // findOrCreateRow
    expect(readRowOrder()).toEqual(["10.1/b#1", "10.1/a#1", "10.1/b#2"]);
  });
});

describe("the metadata tooltip of the DOI cell", () => {
  function readDoiCell() {
    return new DOMParser().parseFromString(progressTable.renderProgressTableHtml(), "text/html").querySelector("tbody td");
  }

  test("shows the title, authors and year on lines of their own", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    progressTable.recordDoiMetadata(DOI, PAPER_METADATA);
    // renderRowHtml / renderDoiCell
    expect(readDoiCell().title).toBe("Applying GSAT to Non-Clausal Formulas\nR. Sebastiani; A. Author\n1994");
    expect(readDoiCell().textContent).toBe(DOI);
  });

  test("leaves out empty fields", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    progressTable.recordDoiMetadata(DOI, { title: "A title", authors: "", year: "1994" });
    // renderRowHtml / renderDoiCell
    expect(readDoiCell().title).toBe("A title\n1994");
  });

  test("shows no tooltip for a doi without metadata", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    // renderRowHtml / renderDoiCell
    expect(readDoiCell().hasAttribute("title")).toBe(false);
  });

  test("shows no tooltip for metadata with only empty fields", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    progressTable.recordDoiMetadata(DOI, { title: "", authors: "", year: "" });
    // renderRowHtml / renderDoiCell
    expect(readDoiCell().hasAttribute("title")).toBe(false);
  });

  test("escapes the metadata", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    progressTable.recordDoiMetadata(DOI, { title: '<i>A</i> "title"', authors: "", year: "" });
    // renderRowHtml / renderDoiCell / escapeHtml
    expect(progressTable.renderProgressTableHtml()).toContain('title="&lt;i&gt;A&lt;/i&gt; &quot;title&quot;"');
  });
});

describe("the color of the DOI cell", () => {
  function readDoiCells() {
    const tableDocument = new DOMParser().parseFromString(progressTable.renderProgressTableHtml(), "text/html");
    return [...tableDocument.querySelectorAll("tbody tr")].map((tableRow) => tableRow.querySelector("td"));
  }

  test("is green on every row of a doi with a saved PDF, also on the rows before the one that saved it", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    progressTable.recordStage(DOI, SECOND_PAGE_NUMBER, STAGE_PDF_DOWNLOAD, STATUS_SUCCESS, PDF_FILENAME);
    progressTable.recordSavedPdfPath(DOI, SECOND_PAGE_NUMBER, `/home/user/Downloads/${PDF_FILENAME}`);
    // renderRowHtml / renderDoiCell / chooseDoiClass / hasSavedPdf
    expect(readDoiCells().map((doiCell) => doiCell.className)).toEqual(["status-success", "status-success"]);
  });

  test("is green for a doi skipped because its PDF was saved before", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PDF_DOWNLOAD, `${STATUS_SKIPPED}: already saved`, PDF_FILENAME);
    progressTable.recordSavedPdfPath(DOI, FIRST_PAGE_NUMBER, `/home/user/Downloads/${PDF_FILENAME}`);
    // renderRowHtml / renderDoiCell / chooseDoiClass / hasSavedPdf
    expect(readDoiCells()[0].className).toBe("status-success");
  });

  test("stays white for a doi without a saved PDF, and does not take the color of another doi", () => {
    progressTable.recordStage("10.1/a", FIRST_PAGE_NUMBER, STAGE_PDF_DOWNLOAD, STATUS_SUCCESS, PDF_FILENAME);
    progressTable.recordSavedPdfPath("10.1/a", FIRST_PAGE_NUMBER, `/home/user/Downloads/${PDF_FILENAME}`);
    progressTable.recordStage("10.1/b", FIRST_PAGE_NUMBER, STAGE_PDF_LINK, STATUS_NOT_FOUND, PAGE_URL);
    // renderRowHtml / renderDoiCell / chooseDoiClass / renderClassAttribute
    expect(readDoiCells()[1].hasAttribute("class")).toBe(false);
  });

  test("keeps the metadata tooltip of a green cell", () => {
    progressTable.recordSavedPdfPath(DOI, FIRST_PAGE_NUMBER, `/home/user/Downloads/${PDF_FILENAME}`);
    progressTable.recordDoiMetadata(DOI, PAPER_METADATA);
    // renderRowHtml / renderDoiCell / renderMetadataTitleAttribute
    expect(readDoiCells()[0].title).toBe("Applying GSAT to Non-Clausal Formulas\nR. Sebastiani; A. Author\n1994");
    expect(readDoiCells()[0].className).toBe("status-success");
  });
});

describe("the mark of a clicked link", () => {
  function readStageSummaries() {
    const tableDocument = new DOMParser().parseFromString(progressTable.renderProgressTableHtml(), "text/html");
    return [...tableDocument.querySelectorAll(".stage-summary")].map((stageSummary) => stageSummary.textContent);
  }

  test("puts a check mark left of a clicked link", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_ACCESS_ERROR, PDF_URL);
    progressTable.recordClickedLink(PDF_URL);
    // renderRowHtml / renderStageCell / renderFilledStageCell / renderResult / renderClickedLinkMark
    expect(readStageSummaries()).toEqual([`${STATUS_ACCESS_ERROR}: ✓ ${PDF_URL}`]);
  });

  test("marks every link to the clicked address, also in the DOI's other rows, and no other links", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PDF_LINK, STATUS_SUCCESS, PDF_URL);
    progressTable.recordStage(DOI, SECOND_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PDF_URL);
    progressTable.recordClickedLink(PDF_URL);
    // renderRowHtml / renderStageCell / renderFilledStageCell / renderResult / renderClickedLinkMark
    expect(readStageSummaries()).toEqual([
      `${STATUS_SUCCESS}: ${PAGE_URL}`, `${STATUS_SUCCESS}: ✓ ${PDF_URL}`, `${STATUS_SUCCESS}: ✓ ${PDF_URL}`,
    ]);
  });

  test("recognizes the address as the browser reads it from the link, with a slash added", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_ACCESS_ERROR, PAGE_URL);
    // the link's address "http://example.com", as the status tab sends it
    progressTable.recordClickedLink("http://example.com/");
    // renderRowHtml / renderStageCell / renderFilledStageCell / renderResult / renderClickedLinkMark / normalizeAddress
    expect(readStageSummaries()).toEqual([`${STATUS_ACCESS_ERROR}: ✓ ${PAGE_URL}`]);
  });

  test("keeps the check mark out of the cell's tooltip", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_ACCESS_ERROR, PDF_URL);
    progressTable.recordClickedLink(PDF_URL);
    // renderRowHtml / renderStageCell / renderFilledStageCell
    expect(progressTable.renderProgressTableHtml()).toContain(`title="${STATUS_ACCESS_ERROR}: ${PDF_URL}"`);
  });

  test("leaves a cell with an address that cannot be read unmarked", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_ACCESS_ERROR, "http://");
    progressTable.recordClickedLink(PDF_URL);
    // renderRowHtml / renderStageCell / renderFilledStageCell / renderResult / renderClickedLinkMark / normalizeAddress
    expect(readStageSummaries()).toEqual([`${STATUS_ACCESS_ERROR}: http://`]);
  });
});

describe("renderProgressTableHtml", () => {
  test("renders a table with a header row and no data rows when empty", () => {
    const tableHtml = progressTable.renderProgressTableHtml();
    expect(tableHtml).toContain("<table>");
    expect(tableHtml).toContain("<thead>");
    expect(tableHtml).toContain("<tbody></tbody>");
    expect(tableHtml).toContain(
      "<thead><tr><th>DOI</th><th>attempt #</th><th>publisher page access</th><th>pdf link search</th>" +
      "<th>pdf download</th></tr></thead>");
  });

  test("renders one row per recorded (doi, page) pair", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, "http://example.com/1");
    progressTable.recordStage(DOI, SECOND_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, "http://example.com/2");
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml
    expect(tableHtml.match(/<tr data-/g)).toHaveLength(2);
  });

  test("gives each row its doi and page number, for the status tab", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml / renderRowAttributes
    expect(tableHtml).toContain(`<tr data-doi="${DOI}" data-page-number="${FIRST_PAGE_NUMBER}">`);
  });

  test("escapes the doi in the row attributes", () => {
    progressTable.recordStage(UNSAFE_DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml / renderRowAttributes
    expect(tableHtml).toContain('data-doi="&lt;script&gt;doi&lt;/script&gt;"');
  });

  test("includes the recorded doi, page number, and result values", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml / renderCell
    expect(tableHtml).toContain(DOI);
    expect(tableHtml).toContain(`>${FIRST_PAGE_NUMBER}<`);
    // renderRowHtml / renderStageCell / renderFilledStageCell
    expect(tableHtml).toContain(PAGE_URL);
  });

  test("escapes doi, result, and status values", () => {
    progressTable.recordStage(UNSAFE_DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, UNSAFE_URL);
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml / renderCell / escapeHtml
    expect(tableHtml).not.toContain(UNSAFE_DOI);
    expect(tableHtml).toContain("&lt;script&gt;doi&lt;/script&gt;");
    // renderRowHtml / renderStageCell / renderFilledStageCell / escapeHtml
    expect(tableHtml).toContain("http://a?x=1&amp;y=2");
  });

  test("shows a stage's status before its result, separated by a colon", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PDF_DOWNLOAD, STATUS_SUCCESS, PDF_FILENAME);
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml / renderStageCell / addSeparator
    expect(tableHtml).toContain(`<div class="stage-summary">${STATUS_SUCCESS}: ${PDF_FILENAME}</div>`);
  });

  test("puts a stage's whole text in a tooltip, for text cut off in the table", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, UNSAFE_URL);
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml / renderStageCell / renderFilledStageCell
    expect(tableHtml).toContain(`<td class="status-success" title="${STATUS_SUCCESS}: http://a?x=1&amp;y=2">`);
  });

  test("shows a status's explanation between brackets", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PDF_DOWNLOAD, `${STATUS_ACCESS_ERROR}: download cancelled`, PDF_FILENAME);
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml / renderStageCell / putExplanationInBrackets
    expect(tableHtml).toContain(`<div class="stage-summary">${STATUS_ACCESS_ERROR} (download cancelled): ${PDF_FILENAME}</div>`);
  });

  test("makes a web address a link that opens in a new tab", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml / renderStageCell / renderFilledStageCell / renderResult / renderLink
    expect(tableHtml).toContain(
      `<div class="stage-summary">${STATUS_SUCCESS}: <a href="${PAGE_URL}" target="_blank" rel="noopener noreferrer">${PAGE_URL}</a></div>`);
  });

  test("escapes the address of a link", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, UNSAFE_URL);
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml / renderStageCell / renderFilledStageCell / renderResult / renderLink
    expect(tableHtml).toContain('<a href="http://a?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">http://a?x=1&amp;y=2</a>');
  });

  test("keeps a result that is not a web address as text, so that no other kind of address can run", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, "javascript:alert(1)");
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml / renderStageCell / renderFilledStageCell / renderResult
    expect(tableHtml).toContain(`<div class="stage-summary">${STATUS_SUCCESS}: javascript:alert(1)</div>`);
    expect(tableHtml).not.toContain("<a ");
  });

  test("shows only the status when a stage has no result", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PDF_LINK, STATUS_NOT_FOUND, null);
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml / renderStageCell / addSeparator
    expect(tableHtml).toContain(`<div class="stage-summary">${STATUS_NOT_FOUND}</div>`);
  });

  test("does not color a stage without a known status", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PDF_DOWNLOAD, null, PDF_FILENAME);
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml / renderStageCell / renderFilledStageCell / renderClassAttribute
    expect(tableHtml).toContain(`<td title="${PDF_FILENAME}"><div class="stage-summary">${PDF_FILENAME}</div></td>`);
  });

  test("leaves unset cells (e.g. download) blank and uncolored", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml / renderStageCell
    expect(tableHtml).not.toContain("status-failed");
    expect(tableHtml).not.toContain("status-skipped");
    expect(tableHtml).toContain("<td></td><td></td></tr>");
  });

  test("colors a STATUS_SUCCESS status and its result cell status-success", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SUCCESS, PAGE_URL);
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml / renderStageCell / renderFilledStageCell / chooseStatusClass
    expect(tableHtml.match(/class="status-success"/g).length).toBe(1);
  });

  test("colors NOT_FOUND and ACCESS_ERROR (with a reason suffix) as status-failed", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PDF_LINK, STATUS_NOT_FOUND, null);
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PDF_DOWNLOAD, `${STATUS_ACCESS_ERROR}: blocked by robots.txt`,
                              PDF_URL);
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml / renderStageCell / putExplanationInBrackets
    expect(tableHtml).toContain(STATUS_NOT_FOUND);
    expect(tableHtml).toContain(`${STATUS_ACCESS_ERROR} (blocked by robots.txt): ${PDF_URL}`);
    // renderRowHtml / renderStageCell / renderFilledStageCell / chooseStatusClass
    expect(tableHtml.match(/class="status-failed"/g).length).toBe(2);
  });

  test("colors SKIPPED status-skipped", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, STATUS_SKIPPED, "http://doi.org/" + DOI);
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml / renderStageCell / renderFilledStageCell / chooseStatusClass
    expect(tableHtml.match(/class="status-skipped"/g).length).toBe(1);
  });

  test("colors PENDING (with a reason suffix) status-pending", () => {
    progressTable.recordStage(DOI, FIRST_PAGE_NUMBER, STAGE_PUBLISHER_PAGE, `${STATUS_PENDING}: waiting for the page to load`, "http://doi.org/" + DOI);
    const tableHtml = progressTable.renderProgressTableHtml();
    // renderRowHtml / renderStageCell / renderFilledStageCell / chooseStatusClass
    expect(tableHtml.match(/class="status-pending"/g).length).toBe(1);
    expect(tableHtml).not.toContain("status-skipped");
  });
});
