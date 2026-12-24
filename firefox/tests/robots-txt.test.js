const SITE_ORIGIN = "https://publisher.example";
const ROBOTS_TXT_URL = `${SITE_ORIGIN}/robots.txt`;
const ARTICLE_URL = `${SITE_ORIGIN}/article/1`;
const PDF_URL = `${SITE_ORIGIN}/pdf/1.pdf`;
const PLAIN_TEXT_CONTENT_TYPE = "text/plain";
const HTML_CONTENT_TYPE = "text/html; charset=utf-8";
const DISALLOW_PDF_ROBOTS_TXT = "User-agent: *\nDisallow: /pdf/\n";
const HTML_PAGE = "\n  <!DOCTYPE html><html><body>Checking your browser</body></html>";

let robotsTxt;

function createRobotsResponse(httpStatus, responseText, contentType) {
  return {
    ok: httpStatus >= 200 && httpStatus < 300,
    status: httpStatus,
    headers: { get: () => contentType },
    text: () => Promise.resolve(responseText),
  };
}

function mockRobotsTxt(robotsTxtText, contentType = PLAIN_TEXT_CONTENT_TYPE) {
  // readRobotsVerdict / fetchAndCacheRobotsVerdict / fetchRobotsVerdict
  global.fetch = jest.fn().mockResolvedValue(createRobotsResponse(200, robotsTxtText, contentType));
}

function mockRobotsStatus(httpStatus) {
  // readRobotsVerdict / fetchAndCacheRobotsVerdict / fetchRobotsVerdict
  global.fetch = jest.fn().mockResolvedValue(createRobotsResponse(httpStatus, "", PLAIN_TEXT_CONTENT_TYPE));
}

function mockFetchWaitingForAbort() {
  // readRobotsVerdict / fetchAndCacheRobotsVerdict / fetchRobotsVerdict
  global.fetch = jest.fn((robotsTxtUrl, fetchOptions) => new Promise((resolve, reject) => {
    fetchOptions.signal.addEventListener("abort", () => reject(new Error("aborted")));
  }));
}

// a fresh module has an empty robots.txt cache
function loadRobotsTxtModule() {
  jest.resetModules();
  return require("../src/robots-txt");
}

function isAllowedBy(robotsTxtText, url) {
  robotsTxt = loadRobotsTxtModule();
  mockRobotsTxt(robotsTxtText);
  return robotsTxt.checkRobotsAccess(url).then((accessDecision) => accessDecision.accessAllowed);
}

beforeEach(() => {
  robotsTxt = loadRobotsTxtModule();
});

afterEach(() => {
  jest.useRealTimers();
  delete global.fetch;
});

// a comment before a check or a mock gives the path of calls from the tested function to the checked or mocked call
describe("checkRobotsAccess", () => {
  describe("addresses", () => {
    test("allows an address that no rule matches", async () => {
      mockRobotsTxt(DISALLOW_PDF_ROBOTS_TXT);
      await expect(robotsTxt.checkRobotsAccess(ARTICLE_URL)).resolves.toEqual({ accessAllowed: true, blockReason: null });
    });

    test("blocks an address that a Disallow rule matches", async () => {
      mockRobotsTxt(DISALLOW_PDF_ROBOTS_TXT);
      await expect(robotsTxt.checkRobotsAccess(PDF_URL)).resolves.toEqual({ accessAllowed: false, blockReason: robotsTxt.ROBOTS_BLOCK_REASON });
    });

    test("fetches the robots.txt of the address's origin", async () => {
      mockRobotsTxt(DISALLOW_PDF_ROBOTS_TXT);
      await robotsTxt.checkRobotsAccess("http://publisher.example:8080/article/1?page=2");
      // readRobotsVerdict / fetchAndCacheRobotsVerdict / fetchRobotsVerdict
      expect(fetch).toHaveBeenCalledWith("http://publisher.example:8080/robots.txt", expect.anything());
    });

    test("allows the robots.txt address itself without fetching it", async () => {
      mockRobotsTxt("User-agent: *\nDisallow: /\n");
      await expect(robotsTxt.checkRobotsAccess(ROBOTS_TXT_URL)).resolves.toEqual({ accessAllowed: true, blockReason: null });
      // readRobotsVerdict / fetchAndCacheRobotsVerdict / fetchRobotsVerdict
      expect(fetch).not.toHaveBeenCalled();
    });

    test("allows an address that is not http or https without fetching a robots.txt", async () => {
      mockRobotsTxt("User-agent: *\nDisallow: /\n");
      await expect(robotsTxt.checkRobotsAccess("about:blank")).resolves.toEqual({ accessAllowed: true, blockReason: null });
      // readRobotsVerdict / fetchAndCacheRobotsVerdict / fetchRobotsVerdict
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  describe("groups", () => {
    test("uses only the rules of the * group", async () => {
      const otherAgentRobotsTxt = "User-agent: otherbot\nDisallow: /article/\n\nUser-agent: *\nDisallow: /pdf/\n";
      await expect(isAllowedBy(otherAgentRobotsTxt, ARTICLE_URL)).resolves.toBe(true);
      await expect(isAllowedBy(otherAgentRobotsTxt, PDF_URL)).resolves.toBe(false);
    });

    test("allows everything without a * group", async () => {
      await expect(isAllowedBy("User-agent: otherbot\nDisallow: /\n", PDF_URL)).resolves.toBe(true);
    });

    test("combines several * groups", async () => {
      const twoGroupsRobotsTxt = "User-agent: *\nDisallow: /article/\n\nUser-agent: *\nDisallow: /pdf/\n";
      await expect(isAllowedBy(twoGroupsRobotsTxt, ARTICLE_URL)).resolves.toBe(false);
      await expect(isAllowedBy(twoGroupsRobotsTxt, PDF_URL)).resolves.toBe(false);
    });

    test("lets consecutive User-agent lines share a group", async () => {
      await expect(isAllowedBy("User-agent: otherbot\nUser-agent: *\nDisallow: /pdf/\n", PDF_URL)).resolves.toBe(false);
    });

    test("starts a new group at a User-agent line after rule lines, even after an empty Disallow line", async () => {
      await expect(isAllowedBy("User-agent: *\nDisallow:\nUser-agent: otherbot\nDisallow: /\n", PDF_URL)).resolves.toBe(true);
    });

    test("ignores rule lines before the first User-agent line", async () => {
      await expect(isAllowedBy("Disallow: /pdf/\nUser-agent: *\nDisallow: /article/\n", PDF_URL)).resolves.toBe(true);
    });
  });

  describe("lines", () => {
    test("reads field names in any case, and ignores comments, unknown fields and lines without a colon", async () => {
      const untidyRobotsTxt = "# robots.txt\nUSER-AGENT: * # everyone\nSitemap: https://publisher.example/sitemap.xml\n" +
        "Crawl-delay: 5\nno colon here\nDISALLOW: /pdf/ # PDFs\n";
      await expect(isAllowedBy(untidyRobotsTxt, PDF_URL)).resolves.toBe(false);
    });

    test("reads Windows and old Mac line breaks and a byte order mark", async () => {
      await expect(isAllowedBy("﻿User-agent: *\r\nDisallow: /article/\rDisallow: /pdf/", PDF_URL)).resolves.toBe(false);
      await expect(isAllowedBy("﻿User-agent: *\r\nDisallow: /article/\rDisallow: /pdf/", ARTICLE_URL)).resolves.toBe(false);
    });

    test("treats an empty Disallow line as no rule", async () => {
      await expect(isAllowedBy("User-agent: *\nDisallow:\n", PDF_URL)).resolves.toBe(true);
    });
  });

  describe("matching", () => {
    test("matches a pattern against the start of the path plus query", async () => {
      await expect(isAllowedBy("User-agent: *\nDisallow: /article/1?page=\n", `${ARTICLE_URL}?page=2`)).resolves.toBe(false);
      await expect(isAllowedBy("User-agent: *\nDisallow: /article/1?page=\n", ARTICLE_URL)).resolves.toBe(true);
    });

    test("matches case-sensitively", async () => {
      await expect(isAllowedBy("User-agent: *\nDisallow: /PDF/\n", PDF_URL)).resolves.toBe(true);
    });

    test("lets a * in a pattern match any characters", async () => {
      await expect(isAllowedBy("User-agent: *\nDisallow: /*.pdf\n", PDF_URL)).resolves.toBe(false);
      await expect(isAllowedBy("User-agent: *\nDisallow: /*.pdf\n", ARTICLE_URL)).resolves.toBe(true);
    });

    test("lets a final $ anchor a pattern at the end of the path", async () => {
      await expect(isAllowedBy("User-agent: *\nDisallow: /pdf/1.pdf$\n", PDF_URL)).resolves.toBe(false);
      await expect(isAllowedBy("User-agent: *\nDisallow: /pdf/1.pdf$\n", `${PDF_URL}?download=1`)).resolves.toBe(true);
    });

    test("treats a $ inside a pattern as a character", async () => {
      await expect(isAllowedBy("User-agent: *\nDisallow: /a$b\n", `${SITE_ORIGIN}/a$b/c`)).resolves.toBe(false);
      await expect(isAllowedBy("User-agent: *\nDisallow: /a$b\n", `${SITE_ORIGIN}/a`)).resolves.toBe(true);
    });

    test("treats a * in an address as a character", async () => {
      await expect(isAllowedBy("User-agent: *\nDisallow: /a%2Ab\n", `${SITE_ORIGIN}/a*b`)).resolves.toBe(false);
    });

    test("treats regular expression characters in a pattern as characters", async () => {
      await expect(isAllowedBy("User-agent: *\nDisallow: /a.b\n", `${SITE_ORIGIN}/axb`)).resolves.toBe(true);
      await expect(isAllowedBy("User-agent: *\nDisallow: /a.b\n", `${SITE_ORIGIN}/a.b`)).resolves.toBe(false);
    });

    test("compares patterns and addresses in percent-encoded form", async () => {
      await expect(isAllowedBy("User-agent: *\nDisallow: /ä\n", `${SITE_ORIGIN}/%C3%A4`)).resolves.toBe(false);
      await expect(isAllowedBy("User-agent: *\nDisallow: /%c3%a4\n", `${SITE_ORIGIN}/ä`)).resolves.toBe(false);
      await expect(isAllowedBy("User-agent: *\nDisallow: /%7Euser\n", `${SITE_ORIGIN}/~user`)).resolves.toBe(false);
    });
  });

  describe("deciding rule", () => {
    test("lets the longest matching rule decide", async () => {
      await expect(isAllowedBy("User-agent: *\nDisallow: /pdf/\nAllow: /pdf/1\n", PDF_URL)).resolves.toBe(true);
      await expect(isAllowedBy("User-agent: *\nAllow: /pdf/\nDisallow: /pdf/1\n", PDF_URL)).resolves.toBe(false);
    });

    test("lets an Allow rule win a tie", async () => {
      await expect(isAllowedBy("User-agent: *\nDisallow: /pdf/\nAllow: /pdf/\n", PDF_URL)).resolves.toBe(true);
      await expect(isAllowedBy("User-agent: *\nAllow: /pdf/\nDisallow: /pdf/\n", PDF_URL)).resolves.toBe(true);
    });

    // Python's urllib.robotparser, used by doi-downloader, lets the first rule decide and disallows this address
    test("allows an address that a longer Allow rule matches after Disallow: /", async () => {
      await expect(isAllowedBy("User-agent: *\nDisallow: /\nAllow: /pdf/\n", PDF_URL)).resolves.toBe(true);
    });
  });

  describe("robots.txt answers", () => {
    test("allows everything when the robots.txt is unavailable (4xx)", async () => {
      mockRobotsStatus(404);
      await expect(robotsTxt.checkRobotsAccess(PDF_URL)).resolves.toEqual({ accessAllowed: true, blockReason: null });
    });

    test("blocks everything when the server fails (5xx)", async () => {
      mockRobotsStatus(500);
      await expect(robotsTxt.checkRobotsAccess(PDF_URL)).resolves.toEqual({ accessAllowed: false, blockReason: robotsTxt.UNREACHABLE_ROBOTS_BLOCK_REASON });
    });

    test("blocks everything when the server asks for fewer requests (429)", async () => {
      mockRobotsStatus(429);
      await expect(robotsTxt.checkRobotsAccess(PDF_URL)).resolves.toEqual({ accessAllowed: false, blockReason: robotsTxt.UNREACHABLE_ROBOTS_BLOCK_REASON });
    });

    test("blocks everything after a network error", async () => {
      // readRobotsVerdict / fetchAndCacheRobotsVerdict / fetchRobotsVerdict
      global.fetch = jest.fn().mockRejectedValue(new TypeError("NetworkError when attempting to fetch resource."));
      await expect(robotsTxt.checkRobotsAccess(PDF_URL)).resolves.toEqual({ accessAllowed: false, blockReason: robotsTxt.UNREACHABLE_ROBOTS_BLOCK_REASON });
    });

    test("blocks everything when the robots.txt does not arrive in time", async () => {
      jest.useFakeTimers();
      mockFetchWaitingForAbort();
      const accessDecision = robotsTxt.checkRobotsAccess(PDF_URL);
      jest.advanceTimersByTime(robotsTxt.ROBOTS_FETCH_TIMEOUT_MS);
      await expect(accessDecision).resolves.toEqual({ accessAllowed: false, blockReason: robotsTxt.UNREACHABLE_ROBOTS_BLOCK_REASON });
    });

    test("blocks everything when an HTML page arrives instead of the robots.txt", async () => {
      mockRobotsTxt(HTML_PAGE, HTML_CONTENT_TYPE);
      await expect(robotsTxt.checkRobotsAccess(ARTICLE_URL)).resolves.toEqual({ accessAllowed: false, blockReason: robotsTxt.HTML_PAGE_BLOCK_REASON });
    });

    test("parses a robots.txt that arrives with the HTML content type", async () => {
      mockRobotsTxt(DISALLOW_PDF_ROBOTS_TXT, HTML_CONTENT_TYPE);
      await expect(robotsTxt.checkRobotsAccess(ARTICLE_URL)).resolves.toEqual({ accessAllowed: true, blockReason: null });
    });

    test("parses a robots.txt without a content type", async () => {
      mockRobotsTxt(DISALLOW_PDF_ROBOTS_TXT, null);
      await expect(robotsTxt.checkRobotsAccess(PDF_URL)).resolves.toEqual({ accessAllowed: false, blockReason: robotsTxt.ROBOTS_BLOCK_REASON });
    });

    test("parses only the complete lines within the parse limit", async () => {
      const paddingComment = `#${"x".repeat(robotsTxt.ROBOTS_TXT_PARSE_LIMIT - 30)}\n`;
      const longRobotsTxt = `User-agent: *\n${paddingComment}Disallow: /article/\nDisallow: /pdf/\n`;
      await expect(isAllowedBy(longRobotsTxt, ARTICLE_URL)).resolves.toBe(true);
      await expect(isAllowedBy(longRobotsTxt, PDF_URL)).resolves.toBe(true);
    });
  });

  describe("cache", () => {
    test("fetches a site's robots.txt once for several addresses", async () => {
      mockRobotsTxt(DISALLOW_PDF_ROBOTS_TXT);
      await robotsTxt.checkRobotsAccess(ARTICLE_URL);
      await robotsTxt.checkRobotsAccess(PDF_URL);
      // readRobotsVerdict / fetchAndCacheRobotsVerdict / fetchRobotsVerdict
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    test("shares a robots.txt that is still being fetched", async () => {
      mockRobotsTxt(DISALLOW_PDF_ROBOTS_TXT);
      await Promise.all([robotsTxt.checkRobotsAccess(ARTICLE_URL), robotsTxt.checkRobotsAccess(PDF_URL)]);
      // readRobotsVerdict / fetchAndCacheRobotsVerdict / fetchRobotsVerdict
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    test("fetches the robots.txt of each site", async () => {
      mockRobotsTxt(DISALLOW_PDF_ROBOTS_TXT);
      await robotsTxt.checkRobotsAccess(ARTICLE_URL);
      await robotsTxt.checkRobotsAccess("https://other.example/article/1");
      // readRobotsVerdict / fetchAndCacheRobotsVerdict / fetchRobotsVerdict
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    test("fetches a robots.txt again after its cache lifetime", async () => {
      jest.useFakeTimers();
      mockRobotsTxt(DISALLOW_PDF_ROBOTS_TXT);
      await robotsTxt.checkRobotsAccess(ARTICLE_URL);
      jest.advanceTimersByTime(robotsTxt.ROBOTS_CACHE_LIFETIME_MS - 1);
      await robotsTxt.checkRobotsAccess(ARTICLE_URL);
      // readRobotsVerdict / fetchAndCacheRobotsVerdict / fetchRobotsVerdict
      expect(fetch).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(1);
      await robotsTxt.checkRobotsAccess(ARTICLE_URL);
      // readRobotsVerdict / fetchAndCacheRobotsVerdict / fetchRobotsVerdict
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    test("fetches an unreachable robots.txt again after a shorter cache lifetime", async () => {
      jest.useFakeTimers();
      mockRobotsStatus(500);
      await robotsTxt.checkRobotsAccess(ARTICLE_URL);
      jest.advanceTimersByTime(robotsTxt.UNREACHABLE_ROBOTS_CACHE_LIFETIME_MS - 1);
      await robotsTxt.checkRobotsAccess(ARTICLE_URL);
      // readRobotsVerdict / fetchAndCacheRobotsVerdict / fetchRobotsVerdict
      expect(fetch).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(1);
      await robotsTxt.checkRobotsAccess(ARTICLE_URL);
      // readRobotsVerdict / fetchAndCacheRobotsVerdict / fetchRobotsVerdict
      expect(fetch).toHaveBeenCalledTimes(2);
    });
  });
});
