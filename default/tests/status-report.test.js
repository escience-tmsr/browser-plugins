const { reportStatus, BADGE_TEXT, ERROR_COLOR, LOG_PREFIX, NORMAL_COLOR } = require("../src/status-report");

const STATUS_TEXT = "Opened DOI page";
const ERROR_TEXT = "Could not start job";
const LOGGED_STATUS_TEXT = `${LOG_PREFIX} ${STATUS_TEXT}`;
const LOGGED_ERROR_TEXT = `${LOG_PREFIX} ${ERROR_TEXT}`;

function mockExtensionEnvironment() {
  global.browser = {
    runtime: { sendMessage: jest.fn().mockResolvedValue(undefined) },
    browserAction: { setBadgeText: jest.fn(), setBadgeBackgroundColor: jest.fn() },
  };
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
}

beforeEach(() => {
  mockExtensionEnvironment();
});

afterEach(() => {
  jest.restoreAllMocks();
});

// a comment before a check or a mock gives the path of calls from the tested function to the checked or mocked call
describe("reportStatus", () => {
  test("logs a status, sends it and shows a green badge", () => {
    reportStatus(STATUS_TEXT);
    // showStatusOnBadge
    expect(browser.browserAction.setBadgeText).toHaveBeenCalledWith({ text: BADGE_TEXT });
    // showStatusOnBadge / chooseColor
    expect(browser.browserAction.setBadgeBackgroundColor).toHaveBeenCalledWith({ color: NORMAL_COLOR });
    // writeStatusToConsole / chooseConsoleMethod
    expect(console.log).toHaveBeenCalledWith(LOGGED_STATUS_TEXT);
    expect(console.error).not.toHaveBeenCalled();
    // sendStatusToExtensionPages
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: "status", text: STATUS_TEXT, isError: false });
  });

  test("logs an error as an error, sends it as an error and shows a red badge", () => {
    reportStatus(ERROR_TEXT, true);
    // showStatusOnBadge / chooseColor
    expect(browser.browserAction.setBadgeBackgroundColor).toHaveBeenCalledWith({ color: ERROR_COLOR });
    // writeStatusToConsole / chooseConsoleMethod
    expect(console.error).toHaveBeenCalledWith(LOGGED_ERROR_TEXT);
    expect(console.log).not.toHaveBeenCalled();
    // sendStatusToExtensionPages
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: "status", text: ERROR_TEXT, isError: true });
  });

  test("does not fail when nobody receives the message", async () => {
    // sendStatusToExtensionPages
    browser.runtime.sendMessage.mockRejectedValue(new Error("no receiver"));
    await expect(reportStatus(STATUS_TEXT)).resolves.toBeUndefined();
  });
});
