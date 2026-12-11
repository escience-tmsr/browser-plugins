// Decide with a site's robots.txt whether the extension may visit an address,
// following RFC 9309 for the "*" user agent (docs/robots_txt_plan.md)

const ROBOTS_TXT_PATH = "/robots.txt";
const WEB_PROTOCOLS = new Set(["http:", "https:"]);
const ALL_USER_AGENTS = "*";
const USER_AGENT_FIELD = "user-agent";
const ALLOW_FIELD = "allow";
const RULE_FIELDS = new Set([ALLOW_FIELD, "disallow"]);
const ROBOTS_FETCH_TIMEOUT_MS = 10000;
const ROBOTS_CACHE_LIFETIME_MS = 24 * 60 * 60 * 1000;
// a temporary server problem should not block a site for a day
const UNREACHABLE_ROBOTS_CACHE_LIFETIME_MS = 10 * 60 * 1000;
// RFC 9309 asks to parse at least 500 KiB, and a UTF-8 text has at least as many bytes as characters
const ROBOTS_TXT_PARSE_LIMIT = 500 * 1024;
const TOO_MANY_REQUESTS_STATUS = 429;
const HTML_PAGE_CONTENT_TYPE = "text/html";
const HTML_PAGE_START_PATTERN = /^\s*<(!doctype|html)/i;
const ROBOTS_BLOCK_REASON = "blocked by robots.txt";
const UNREACHABLE_ROBOTS_BLOCK_REASON = "robots.txt unreachable";
const HTML_PAGE_BLOCK_REASON = "robots.txt unreachable (HTML page received)";
const BYTE_ORDER_MARK_PATTERN = /^﻿/;
const LINE_BREAK_PATTERN = /\r\n|\r|\n/;
const COMMENT_PATTERN = /#.*/;
const PERCENT_ENCODED_OCTET_PATTERN = /%[0-9A-Fa-f]{2}/g;
const UNRESERVED_CHARACTER_PATTERN = /^[A-Za-z0-9\-._~]$/;
const NON_PRINTABLE_ASCII_PATTERN = /[^!-~]/gu;
const NON_FINAL_DOLLAR_PATTERN = /\$(?!$)/g;
const REGEXP_SPECIAL_CHARACTER_PATTERN = /[.*+?^${}()|[\]\\]/g;
// without a matching rule an address is allowed
const DEFAULT_ROBOTS_RULE = { allowsAccess: true, pathPattern: "" };

const robotsCacheEntries = new Map();

// checkRobotsAccess is an entry point function
async function checkRobotsAccess(url) {
  const pageUrl = new URL(url);
  if (isGovernedByRobotsTxt(pageUrl)) {
    const robotsVerdict = await readRobotsVerdict(pageUrl.origin);
    return decideAccess(robotsVerdict, pageUrl);
  } else {
    return allowAccess();
  }
}

function isGovernedByRobotsTxt(pageUrl) {
  return WEB_PROTOCOLS.has(pageUrl.protocol) && pageUrl.pathname !== ROBOTS_TXT_PATH;
}

function readRobotsVerdict(siteOrigin) {
  const cacheEntry = robotsCacheEntries.get(siteOrigin);
  if (isFreshCacheEntry(cacheEntry)) {
    return cacheEntry.robotsVerdict;
  } else {
    return fetchAndCacheRobotsVerdict(siteOrigin);
  }
}

// an entry without an expiry time is still being fetched, so the requests arriving meanwhile share it
function isFreshCacheEntry(cacheEntry) {
  return cacheEntry !== undefined && (cacheEntry.expiryTime === null || cacheEntry.expiryTime > Date.now());
}

function fetchAndCacheRobotsVerdict(siteOrigin) {
  const cacheEntry = { expiryTime: null, robotsVerdict: fetchRobotsVerdict(siteOrigin) };
  robotsCacheEntries.set(siteOrigin, cacheEntry);
  cacheEntry.robotsVerdict.then((robotsVerdict) => {
    cacheEntry.expiryTime = Date.now() + chooseCacheLifetime(robotsVerdict);
  });
  return cacheEntry.robotsVerdict;
}

function fetchRobotsVerdict(siteOrigin) {
  const abortController = new AbortController();
  const fetchTimeoutId = setTimeout(() => abortController.abort(), ROBOTS_FETCH_TIMEOUT_MS);
  return fetch(siteOrigin + ROBOTS_TXT_PATH, { signal: abortController.signal })
    .then(interpretRobotsResponse)
    .catch(() => createUnreachableVerdict(UNREACHABLE_ROBOTS_BLOCK_REASON))
    .finally(() => clearTimeout(fetchTimeoutId));
}

function interpretRobotsResponse(robotsResponse) {
  if (robotsResponse.ok) {
    return robotsResponse.text().then((robotsTxt) => interpretRobotsTxt(robotsTxt, readContentType(robotsResponse)));
  } else if (isUnavailableStatus(robotsResponse.status)) {
    return createReachableVerdict([]);
  } else {
    return createUnreachableVerdict(UNREACHABLE_ROBOTS_BLOCK_REASON);
  }
}

function readContentType(robotsResponse) {
  return robotsResponse.headers.get("content-type") ?? "";
}

// bot filters sometimes send an HTML page instead of the robots.txt, which would parse as having no rules
function interpretRobotsTxt(robotsTxt, contentType) {
  if (!isHtmlPage(robotsTxt, contentType)) {
    return createReachableVerdict(parseRobotsTxt(cutToParseLimit(robotsTxt)));
  } else {
    return createUnreachableVerdict(HTML_PAGE_BLOCK_REASON);
  }
}

function isHtmlPage(robotsTxt, contentType) {
  return contentType.includes(HTML_PAGE_CONTENT_TYPE) && HTML_PAGE_START_PATTERN.test(robotsTxt);
}

// a rule cut in half could block more than the whole rule, so an incomplete last line is dropped
function cutToParseLimit(robotsTxt) {
  if (robotsTxt.length <= ROBOTS_TXT_PARSE_LIMIT) {
    return robotsTxt;
  } else {
    const textWithinLimit = robotsTxt.slice(0, ROBOTS_TXT_PARSE_LIMIT);
    return textWithinLimit.slice(0, findEndOfLastLine(textWithinLimit));
  }
}

function findEndOfLastLine(robotsTxtPart) {
  return Math.max(robotsTxtPart.lastIndexOf("\n"), robotsTxtPart.lastIndexOf("\r")) + 1;
}

function parseRobotsTxt(robotsTxt) {
  const robotsGroups = collectRobotsGroups(splitIntoRobotsLines(robotsTxt));
  return robotsGroups
    .filter(isGroupForAllUserAgents)
    .flatMap((robotsGroup) => robotsGroup.ruleLines)
    .filter(hasPathPattern)
    .map(createRobotsRule);
}

function splitIntoRobotsLines(robotsTxt) {
  return robotsTxt
    .replace(BYTE_ORDER_MARK_PATTERN, "")
    .split(LINE_BREAK_PATTERN)
    .map((textLine) => textLine.replace(COMMENT_PATTERN, ""))
    .filter((contentLine) => contentLine.includes(":"))
    .map(readRobotsLine);
}

function readRobotsLine(contentLine) {
  const separatorIndex = contentLine.indexOf(":");
  return {
    fieldName: contentLine.slice(0, separatorIndex).trim().toLowerCase(),
    fieldValue: contentLine.slice(separatorIndex + 1).trim(),
  };
}

function collectRobotsGroups(robotsLines) {
  const robotsGroups = [];
  for (const robotsLine of robotsLines) {
    if (robotsLine.fieldName === USER_AGENT_FIELD) {
      addUserAgent(robotsGroups, robotsLine.fieldValue);
    } else if (RULE_FIELDS.has(robotsLine.fieldName)) {
      addRuleLine(robotsGroups, robotsLine);
    }
  }
  return robotsGroups;
}

// consecutive User-agent lines share a group, and a User-agent line after rule lines starts a new one
function addUserAgent(robotsGroups, userAgent) {
  const currentGroup = robotsGroups.at(-1);
  if (currentGroup !== undefined && currentGroup.ruleLines.length === 0) {
    currentGroup.userAgents.push(userAgent);
  } else {
    robotsGroups.push({ userAgents: [userAgent], ruleLines: [] });
  }
}

// rule lines before the first User-agent line belong to no group and are ignored
function addRuleLine(robotsGroups, ruleLine) {
  robotsGroups.at(-1)?.ruleLines.push(ruleLine);
}

function isGroupForAllUserAgents(robotsGroup) {
  return robotsGroup.userAgents.includes(ALL_USER_AGENTS);
}

// an empty Disallow line is not a rule
function hasPathPattern(ruleLine) {
  return ruleLine.fieldValue !== "";
}

function createRobotsRule(ruleLine) {
  return { allowsAccess: ruleLine.fieldName === ALLOW_FIELD, pathPattern: normalizePattern(ruleLine.fieldValue) };
}

// only a final $ anchors a pattern at the end of the path
function normalizePattern(patternText) {
  return normalizeCharacters(patternText).replace(NON_FINAL_DOLLAR_PATTERN, "%24");
}

function normalizeCharacters(pathText) {
  return pathText
    .replace(PERCENT_ENCODED_OCTET_PATTERN, normalizePercentEncoding)
    .replace(NON_PRINTABLE_ASCII_PATTERN, encodeURIComponent);
}

// unreserved characters may be written as they are or percent-encoded (RFC 3986)
function normalizePercentEncoding(encodedOctet) {
  const decodedCharacter = String.fromCharCode(parseInt(encodedOctet.slice(1), 16));
  if (UNRESERVED_CHARACTER_PATTERN.test(decodedCharacter)) {
    return decodedCharacter;
  } else {
    return encodedOctet.toUpperCase();
  }
}

function createReachableVerdict(robotsRules) {
  return { robotsRules, unreachableReason: null };
}

function createUnreachableVerdict(unreachableReason) {
  return { robotsRules: [], unreachableReason };
}

function isUnavailableStatus(httpStatus) {
  return httpStatus >= 400 && httpStatus < 500 && httpStatus !== TOO_MANY_REQUESTS_STATUS;
}

function chooseCacheLifetime(robotsVerdict) {
  if (robotsVerdict.unreachableReason === null) {
    return ROBOTS_CACHE_LIFETIME_MS;
  } else {
    return UNREACHABLE_ROBOTS_CACHE_LIFETIME_MS;
  }
}

function decideAccess(robotsVerdict, pageUrl) {
  if (robotsVerdict.unreachableReason === null) {
    return decideAccessByRules(robotsVerdict.robotsRules, pageUrl);
  } else {
    return denyAccess(robotsVerdict.unreachableReason);
  }
}

function decideAccessByRules(robotsRules, pageUrl) {
  if (isAllowedByRules(robotsRules, pageUrl)) {
    return allowAccess();
  } else {
    return denyAccess(ROBOTS_BLOCK_REASON);
  }
}

function isAllowedByRules(robotsRules, pageUrl) {
  const pathToMatch = normalizePath(pageUrl.pathname + pageUrl.search);
  return robotsRules
    .filter((robotsRule) => matchesPattern(robotsRule.pathPattern, pathToMatch))
    .reduce(chooseDecidingRule, DEFAULT_ROBOTS_RULE)
    .allowsAccess;
}

// a * or $ in a path is a character, not a wildcard or an anchor
function normalizePath(pathText) {
  return normalizeCharacters(pathText).replaceAll("*", "%2A").replaceAll("$", "%24");
}

function matchesPattern(pathPattern, pathToMatch) {
  return convertPatternToRegExp(pathPattern).test(pathToMatch);
}

function convertPatternToRegExp(pathPattern) {
  const escapedPattern = pathPattern.replace(REGEXP_SPECIAL_CHARACTER_PATTERN, "\\$&");
  return new RegExp("^" + escapedPattern.replaceAll("\\*", ".*").replace(/\\\$$/, "$"));
}

// the longest pattern decides, and an Allow rule wins a tie
function chooseDecidingRule(decidingRule, matchingRule) {
  if (outranksRule(matchingRule, decidingRule)) {
    return matchingRule;
  } else {
    return decidingRule;
  }
}

function outranksRule(matchingRule, decidingRule) {
  const lengthDifference = matchingRule.pathPattern.length - decidingRule.pathPattern.length;
  return lengthDifference > 0 || (lengthDifference === 0 && matchingRule.allowsAccess);
}

function allowAccess() {
  return { accessAllowed: true, blockReason: null };
}

function denyAccess(blockReason) {
  return { accessAllowed: false, blockReason };
}

const robotsTxtExports = { checkRobotsAccess };

/* istanbul ignore next */
if (typeof module !== "undefined") {
  module.exports = {
    ...robotsTxtExports,
    ROBOTS_FETCH_TIMEOUT_MS,
    ROBOTS_CACHE_LIFETIME_MS,
    UNREACHABLE_ROBOTS_CACHE_LIFETIME_MS,
    ROBOTS_TXT_PARSE_LIMIT,
    ROBOTS_BLOCK_REASON,
    UNREACHABLE_ROBOTS_BLOCK_REASON,
    HTML_PAGE_BLOCK_REASON,
  };
}
/* istanbul ignore next */
if (typeof self !== "undefined") {
  Object.assign(self, robotsTxtExports);
}
