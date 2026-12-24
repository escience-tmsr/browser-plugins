const { startContentScript, JOB_START_DELAY_MS } = require("../content-script");

const PAGE_TAB_ID = 67;

beforeEach(() => {
  jest.useFakeTimers();
  global.browser = { runtime: { sendMessage: jest.fn().mockResolvedValue({ tabId: PAGE_TAB_ID }) } };
  self.reportStatus = jest.fn();
  self.runStoredJob = jest.fn();
  jest.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

// a comment before a check or a mock gives the path of calls from the tested function to the checked or mocked call
describe("startContentScript", () => {
  test("logs the page it was injected on", async () => {
    await startContentScript();
    expect(console.log).toHaveBeenCalledWith("[tmsr-doi-downloader] content-script injected on", window.location.href);
  });

  test("asks the background for the id of its tab", async () => {
    await startContentScript();
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: "what-is-my-tabid" });
  });

  test("runs the stored job for its tab after a delay", async () => {
    await startContentScript();
    // startStoredJobForTab
    expect(self.runStoredJob).not.toHaveBeenCalled();
    jest.advanceTimersByTime(JOB_START_DELAY_MS);
    // startStoredJobForTab
    expect(self.runStoredJob).toHaveBeenCalledWith(PAGE_TAB_ID);
  });

  test("reports a missing tab id and runs no job", async () => {
    browser.runtime.sendMessage.mockResolvedValue({ tabId: null });
    await startContentScript();
    jest.runAllTimers();
    // startStoredJobForTab
    expect(self.reportStatus).toHaveBeenCalledWith("no tabId available, doing nothing");
    expect(self.runStoredJob).not.toHaveBeenCalled();
  });

  test("reports a missing answer like a missing tab id", async () => {
    browser.runtime.sendMessage.mockResolvedValue(undefined);
    await startContentScript();
    // startStoredJobForTab
    expect(self.reportStatus).toHaveBeenCalledWith("no tabId available, doing nothing");
  });

  test("reports a failed tab id request and runs no job", async () => {
    browser.runtime.sendMessage.mockRejectedValue(new Error("no receiver"));
    await startContentScript();
    jest.runAllTimers();
    expect(self.reportStatus).toHaveBeenCalledWith("error getting tabId: Error: no receiver");
    // startStoredJobForTab
    expect(self.runStoredJob).not.toHaveBeenCalled();
  });
});
