const {
  findElementByPhrase, followPdfLinkOrButton, runStoredJob, recordProgress, reportStatus,
  PROGRESS_STAGE_PAGE, PROGRESS_STAGE_PDF_LINK,
  LINK_FOUND, BUTTON_FOUND, NO_LINK_OR_BUTTON_FOUND, LINK_CAPTURE_ERROR,
  PAGE_SEARCH_SCHEDULED, PAGE_ALREADY_PROCESSED, NO_JOB_FOR_THIS_TAB,
  RECORD_PROGRESS_MESSAGE_TYPE, CAPTURE_LINK_MESSAGE_TYPE, ARM_CAPTURE_MESSAGE_TYPE,
} = require("../src/content.functions");

const JOB_DOI = "10.1234/doi";
const LINK_URL = "https://publisher.example/article.pdf";

// a comment before a check or a mock gives the path of calls from the tested function to the checked or mocked call
describe("runStoredJob", () => {
  const myTabId = 67;
  let job = {};

  beforeEach(() => {
    jest.clearAllMocks();
    job = {
      tabId: myTabId,
      doi: JOB_DOI,
      usedUrls: [],
    };
    global.browser = { storage: { local: {
      // readStoredJob
      get: jest.fn().mockResolvedValue({ job }),
      // runJob / processNewPage
      set: jest.fn().mockResolvedValue(),
    } } };
    self.reportStatus = jest.fn();
    // runJob / processNewPage / searchPage
    self.followPdfLinkOrButton = jest.fn();
    // runJob / processNewPage
    self.recordProgress = jest.fn().mockResolvedValue();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("reports the page it landed on", async () => {
    await runStoredJob(myTabId);
    // runJob
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Entered runJob"));
    // runJob / processNewPage
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Entered processNewPage"));
    expect(self.recordProgress).toHaveBeenCalledWith(PROGRESS_STAGE_PAGE, JOB_DOI, { url: location.href });
  });

  test("leaves the tab of a finished job alone", async () => {
    // readStoredJob
    browser.storage.local.get.mockResolvedValue({ job, finishedJobTabId: myTabId });
    const jobResult = await runStoredJob(myTabId);
    expect(jobResult).toBe(NO_JOB_FOR_THIS_TAB);
    // runJob
    expect(self.reportStatus).not.toHaveBeenCalledWith(expect.stringMatching("^Entered runJob"));
  });

  test("skips page if it is already processed", async () => {
    job.usedUrls.push(location.href);
    const jobResult = await runStoredJob(myTabId);
    expect(jobResult).toBe(PAGE_ALREADY_PROCESSED);
    // runJob
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Entered runJob"));
    expect(self.reportStatus).toHaveBeenCalledWith("Skipping: already processed this page.");
    // runJob / processNewPage
    expect(self.reportStatus).not.toHaveBeenCalledWith(expect.stringMatching("^Entered processNewPage"));
  });

  test("run successfully", async () => {
    const jobResult = await runStoredJob(myTabId);
    expect(jobResult).toBe(PAGE_SEARCH_SCHEDULED);
    // runJob
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Entered runJob"));
    // readStoredJob, runJob and runJob / processNewPage
    expect(self.reportStatus).toHaveBeenCalledTimes(3);
    // runJob / processNewPage
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Entered processNewPage"));
    expect(global.browser.storage.local.set).toHaveBeenCalledTimes(1);
  });

  test("ignores a job for another tab", async () => {
    const otherTabId = myTabId + 1;
    const jobResult = await runStoredJob(otherTabId);
    expect(jobResult).toBe(NO_JOB_FOR_THIS_TAB);
  });

  test("running job fails", async () => {
    jest.useFakeTimers();
    // runJob / processNewPage / searchPage
    self.followPdfLinkOrButton = jest.fn().mockImplementation(() => {
      throw new Error("error");
    });
    await runStoredJob(myTabId);
    jest.runAllTimers();
    // runJob / processNewPage / searchPage
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Entered searchPage"));
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Error while searching link"));
  });

  test("reports a search that fails after it has started", async () => {
    jest.useFakeTimers();
    // runJob / processNewPage / searchPage
    self.followPdfLinkOrButton = jest.fn().mockRejectedValue(new Error("page changed"));
    await runStoredJob(myTabId);
    await jest.runAllTimersAsync();
    // runJob / processNewPage / searchPage
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Entered searchPage"));
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Error while searching link: page changed"));
  });

  test("cannot read job variable", async () => {
    // readStoredJob
    global.browser.storage.local.get = jest.fn().mockRejectedValue(new Error("error"));
    const jobResult = await runStoredJob(myTabId);
    expect(jobResult).toBe(NO_JOB_FOR_THIS_TAB);
    // readStoredJob
    expect(self.reportStatus).toHaveBeenCalledWith("Entered readStoredJob");
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("Error reading job"));
  });
});

describe("reportStatus", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test("report status", () => {
    global.browser = { runtime: { sendMessage: jest.fn() } };
    jest.spyOn(console, "log").mockImplementation(() => {});
    const statusText = "statusText";
    reportStatus(statusText);
    expect(browser.runtime.sendMessage).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveBeenCalledTimes(1);
  });
});

describe("recordProgress", () => {
  test("sends the stage, doi and details to the background", async () => {
    global.browser = { runtime: { sendMessage: jest.fn().mockResolvedValue() } };
    await recordProgress(PROGRESS_STAGE_PDF_LINK, JOB_DOI, { found: true, url: LINK_URL });
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith(
      { type: RECORD_PROGRESS_MESSAGE_TYPE, stage: PROGRESS_STAGE_PDF_LINK, doi: JOB_DOI, found: true, url: LINK_URL });
  });

  test("resolves when the background does not answer", async () => {
    global.browser = { runtime: { sendMessage: jest.fn().mockRejectedValue(new Error("error")) } };
    await expect(recordProgress(PROGRESS_STAGE_PAGE, JOB_DOI, { url: LINK_URL })).resolves.toBeUndefined();
  });

  test("resolves when messaging is not available", async () => {
    global.browser = {};
    await expect(recordProgress(PROGRESS_STAGE_PAGE, JOB_DOI, { url: LINK_URL })).resolves.toBeUndefined();
  });
});

describe("findElementByPhrase", () => {
  const titledLink = document.createElement("a");
  titledLink.title = "innerText.outerText";

  beforeEach(() => {
    jest.clearAllMocks();
    self.reportStatus = jest.fn();
    document.querySelectorAll = jest.fn().mockReturnValue([titledLink]);
  });

  test("search for non-matching phrases", () => {
    const searchPhrases = ["ABC", "def"];
    const foundElement = findElementByPhrase(searchPhrases);
    expect(foundElement).toBe(null);
    expect(document.querySelectorAll).toHaveBeenCalledTimes(1);
    // findElementContaining
    expect(self.reportStatus).toHaveBeenCalledTimes(searchPhrases.length * 2);
    searchPhrases.forEach((searchPhrase) => {
      expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching(searchPhrase.toLowerCase()));
    });
  });

  test("search for matching phrases", () => {
    const searchPhrases = ["innerText", "outerText"];
    const foundElement = findElementByPhrase(searchPhrases);
    expect(foundElement).not.toBe(null);
    // findElementContaining
    expect(self.reportStatus).toHaveBeenCalledTimes(2);
  });

  test("finds a link without a title by its text", () => {
    const linkWithoutTitle = document.createElement("a");
    linkWithoutTitle.textContent = "Download PDF";
    document.querySelectorAll = jest.fn().mockReturnValue([linkWithoutTitle]);
    const foundElement = findElementByPhrase(["download"]);
    expect(foundElement).toBe(linkWithoutTitle);
  });
});

describe("followPdfLinkOrButton", () => {
  const job = { phrase: "abc", doi: JOB_DOI };
  const myTabId = 0;

  beforeEach(() => {
    jest.clearAllMocks();
    // handleFoundElement / recordProgress, requestLinkCapture and clickButton, and reportMissingElement / recordProgress
    global.browser = { runtime: { sendMessage: jest.fn().mockResolvedValue() } };
    // handleFoundElement / recordProgress and reportMissingElement / recordProgress
    self.recordProgress = recordProgress;
    self.reportStatus = jest.fn();
  });

  function sentMessageTypes() {
    return browser.runtime.sendMessage.mock.calls.map(([sentMessage]) => sentMessage.type);
  }

  test("a found link is recorded with its url", async () => {
    const pdfLink = document.createElement("a");
    pdfLink.href = LINK_URL;
    self.findElementByPhrase = jest.fn().mockReturnValue(pdfLink);
    await followPdfLinkOrButton(job, myTabId);
    // handleFoundElement
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Entered handleFoundElement"));
    // handleFoundElement / recordProgress
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith(
      { type: RECORD_PROGRESS_MESSAGE_TYPE, stage: PROGRESS_STAGE_PDF_LINK, doi: JOB_DOI, found: true, url: LINK_URL });
    // handleFoundElement / recordProgress and handleFoundElement / requestLinkCapture
    expect(sentMessageTypes()).toEqual([RECORD_PROGRESS_MESSAGE_TYPE, CAPTURE_LINK_MESSAGE_TYPE]);
  });

  // the capture, for this tab only, does not register opening the PDF in another tab
  test("a found button is recorded without a url", async () => {
    self.findElementByPhrase = jest.fn().mockReturnValue(document.createElement("button"));
    await followPdfLinkOrButton(job, myTabId);
    // handleFoundElement
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Entered handleFoundElement"));
    // handleFoundElement / recordProgress
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith(
      { type: RECORD_PROGRESS_MESSAGE_TYPE, stage: PROGRESS_STAGE_PDF_LINK, doi: JOB_DOI, found: true, url: null });
    // handleFoundElement / clickButton
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Entered clickButton"));
    // handleFoundElement / recordProgress and handleFoundElement / clickButton
    expect(sentMessageTypes()).toEqual([RECORD_PROGRESS_MESSAGE_TYPE, ARM_CAPTURE_MESSAGE_TYPE]);
  });

  test("a missing link is recorded as not found", async () => {
    self.findElementByPhrase = jest.fn().mockReturnValue(null);
    await followPdfLinkOrButton(job, myTabId);
    // reportMissingElement
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Entered reportMissingElement"));
    // reportMissingElement / recordProgress
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith(
      { type: RECORD_PROGRESS_MESSAGE_TYPE, stage: PROGRESS_STAGE_PDF_LINK, doi: JOB_DOI, found: false, url: null });
  });

  test("detect phrase in hyperlink: success", async () => {
    const pdfLink = document.createElement("a");
    pdfLink.innerText = "innerText";
    pdfLink.href = "href";
    self.findElementByPhrase = jest.fn().mockReturnValue(pdfLink);
    const searchResult = await followPdfLinkOrButton(job, myTabId);
    expect(searchResult).toBe(LINK_FOUND);
    // followPdfLinkOrButton itself, handleFoundElement and handleFoundElement / requestLinkCapture
    expect(self.reportStatus).toHaveBeenCalledTimes(3);
  });

  test("detect phrase in hyperlink: error", async () => {
    const pdfLink = document.createElement("a");
    pdfLink.innerText = "innerText";
    pdfLink.href = "href";
    self.findElementByPhrase = jest.fn().mockReturnValue(pdfLink);
    // handleFoundElement / recordProgress and handleFoundElement / requestLinkCapture
    browser.runtime.sendMessage = jest.fn().mockRejectedValue(new Error("error"));
    const searchResult = await followPdfLinkOrButton(job, myTabId);
    expect(searchResult).toBe(LINK_CAPTURE_ERROR);
    // handleFoundElement / requestLinkCapture
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Entered requestLinkCapture"));
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Error asking add-on to capture PDF"));
    // followPdfLinkOrButton itself, handleFoundElement and handleFoundElement / requestLinkCapture
    expect(self.reportStatus).toHaveBeenCalledTimes(4);
  });

  test("detect phrase in button: success", async () => {
    const pdfButton = document.createElement("button");
    self.findElementByPhrase = jest.fn().mockReturnValue(pdfButton);
    const searchResult = await followPdfLinkOrButton(job, myTabId);
    expect(searchResult).toBe(BUTTON_FOUND);
    // handleFoundElement / clickButton
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Entered clickButton"));
  });

  test("detect phrase in button: error", async () => {
    const pdfButton = document.createElement("button");
    // handleFoundElement / clickButton
    pdfButton.click = jest.fn().mockImplementation(() => {
      throw new Error("error");
    });
    self.findElementByPhrase = jest.fn().mockReturnValue(pdfButton);
    await followPdfLinkOrButton(job, myTabId);
    // handleFoundElement / clickButton
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Entered clickButton"));
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Failed clicking element"));
  });

  test("phrase not found in hyperlink or button", async () => {
    self.findElementByPhrase = jest.fn().mockReturnValue(null);
    const searchResult = await followPdfLinkOrButton(job, myTabId);
    expect(searchResult).toBe(NO_LINK_OR_BUTTON_FOUND);
    // reportMissingElement
    expect(self.reportStatus).toHaveBeenCalledWith(expect.stringMatching("^Entered reportMissingElement"));
  });
});
