# Respect robots.txt in the TMSR browser extension: A Plan

The `default` browser extension visits web sites on the user's behalf: it opens the DOI
page, follows the publisher's redirect, follows a PDF link or clicks a download button,
and captures the PDF. It never checks the sites' `robots.txt` files. The `doi-downloader`
project does (`doi_downloader/lib.py`, `robot_access_allowed`), following the policy
"Do not access contents from a website when its configuration file robots.txt prohibits
bot access". This plan adds the same policy to the extension.

This is the second version of the plan. The first version (branch `robots_txt_plan`,
PR #13) was implemented for the v3.0 pre-release, but its code was never merged (see
`docs/release_3_0_differences.md`). This version keeps its decisions and the results of
its Firefox tests, and describes the new code in terms of the refactored files and in the
Clean Code style of the other files: descriptive names, small functions with verb-first
names, if/else with the normal case first, and minimal comments.

This document is step 1: a plan only, without any code.

## 1. Decisions

Taken by the maintainer for the first version, kept here:

1. **Follow RFC 9309** (the Robots Exclusion Protocol) where it differs from
   `doi-downloader`, in particular for a robots.txt that cannot be fetched (section 4).
2. **Check the `*` user-agent group**, as `doi-downloader` does. The extension has no
   product token of its own.
3. **Write our own parser** instead of using a library: the extension has no build step
   and no runtime dependencies, and the RFC's matching rules fit in a small file that can
   be tested completely.

Taken by the maintainer for this version:

4. **An HTML page received instead of a robots.txt counts as unreachable** (section 4).
   In the first version's tests, curl got an HTML page with status 200 instead of
   ScienceDirect's robots.txt (Firefox got the real file). A 403 from a bot filter is
   still treated as RFC 9309 says: no rules, everything allowed.

## 2. How doi-downloader does it, and what changes

`robot_access_allowed(url)` fetches `<scheme>://<host>/robots.txt` (10 s timeout, cached
for the whole run), parses it with Python's `urllib.robotparser` and asks
`can_fetch("*", url)`. It is called before each page or PDF request and for every
redirect.

| Aspect                         | doi-downloader                           | extension (this plan)                                  |
|--------------------------------|------------------------------------------|--------------------------------------------------------|
| where the check happens        | before each request and each redirect    | one `webRequest.onBeforeRequest` guard for every page request in the job's tab (section 3) |
| robots.txt 2xx                 | parse and check                          | parse and check                                        |
| robots.txt 4xx (e.g. 404)      | allowed                                  | allowed                                                |
| robots.txt 5xx, 429, network error, timeout | allowed                     | **disallowed** (RFC 9309, decision 1)                  |
| rule matching                  | first matching rule in file order; no `*`/`$` wildcards | longest matching rule wins, `Allow` wins a tie, `*` and `$` supported |
| user-agent group               | `*`                                      | `*`                                                    |
| cache                          | whole run, no expiry                     | per origin, 24 hours, in memory (section 4)            |

Because of the matching rules the two projects can give different answers. Example: with
`Disallow: /` followed by `Allow: /pdf/`, Python's parser disallows `/pdf/x.pdf` (the
first rule matches) and RFC 9309 allows it (the `Allow` rule is longer). The tests will
include this case.

## 3. Where to check: one guard for all page requests

The extension reaches a page in four ways, and the check has to cover all of them:

1. `startJob` opens `https://doi.org/<DOI>` in a new tab (`openDoiPageInBackgroundTab`).
2. The server redirects: doi.org to the publisher, and often further inside the
   publisher's site.
3. `armCaptureAndNavigate` follows a PDF link.
4. `clickButton` (content script) clicks a button; the page decides where that goes, so
   the extension never sees the address beforehand.

Checking before opening or navigating a tab would miss 2 and 4. Instead,
`registerBackgroundListeners` in `background-listeners.js` adds a blocking
`webRequest.onBeforeRequest` listener, `handleRequestStart`:

- It only acts on `main_frame` requests in the job's tab. A PDF opened in the tab is a
  `main_frame` request too, including one the server sends as a download.
- It reads the job's tab id from `browser.storage.local` (the `job` that `storeJobForTab`
  stores), so it keeps working after Firefox unloaded and reloaded the non-persistent
  background script.
- It asks `checkRobotsAccess(url)` (section 4) and returns `{ cancel: true }` if access is
  not allowed. Firefox lets a blocking listener return a Promise, so the listener can wait
  for the robots.txt fetch.
- Everything else passes untouched: other tabs, and the images, scripts and style sheets
  a page loads. robots.txt governs which pages a bot requests, not what those pages load.

Two details:

- **The first request.** `browser.tabs.create({ url })` sends the doi.org request before
  the extension knows the new tab's id, so the guard would not recognise it.
  `openDoiPageInBackgroundTab` will create the tab on `about:blank`, store the job with
  its tab id, and only then navigate the tab to the DOI address with
  `browser.tabs.update`. Content scripts are not injected into `about:blank`, so nothing
  else changes.
- **Redirects.** Firefox calls `onBeforeRequest` again for each redirect target. This was
  confirmed in the Firefox tests of the first version (2026-09-28): an HTTP 302 from an
  allowed address to a disallowed one was blocked.

The extension's own robots.txt requests come from the background script, with tab id
-1, so the guard never sees them and cannot call itself.

## 4. Fetching, caching and parsing robots.txt (`src/robots-txt.js`)

`checkRobotsAccess(url)` returns a Promise of `{ accessAllowed, blockReason }`:

1. Build `<scheme>://<host>[:port]/robots.txt` from the address. The robots.txt address
   itself is always allowed (RFC 9309).
2. Look up the origin in the cache; if there is no entry younger than 24 hours, fetch the
   file with `fetch()`, with a timeout of 10 seconds (`AbortController`). The manifest's
   `<all_urls>` permission lets the background script fetch from any site. `fetch`
   follows redirects itself, which covers the RFC's "at least five redirects".
3. Interpret the result:
   - **2xx**: parse at most the first 500 KiB of the body (the RFC's minimum parsing
     limit), and check the address against the `*` group. Exception: an answer that is
     clearly an HTML page (content type `text/html` and a body starting with
     `<!DOCTYPE` or `<html`, ignoring case and leading white space) counts as
     unreachable, with block reason `robots.txt unreachable (HTML page received)`.
     Bot filters sometimes send such a page instead of the robots.txt, and parsing it
     would find no rules and allow everything. A real robots.txt with another content
     type is still parsed.
   - **4xx other than 429**: the file is "unavailable": everything is allowed.
   - **5xx, 429, network error or timeout**: the file is "unreachable": everything is
     disallowed, with block reason `robots.txt unreachable`. RFC 9309 names 5xx and
     network errors; treating 429 ("Too Many Requests") the same way is our choice,
     because it says the server wants fewer requests, not that there are no rules.
4. Cache the parsed rules (or the "allow all" or "disallow all" outcome) per origin, in
   memory. An unloaded background script loses the cache, which only means fetching the
   file again. An unreachable robots.txt is cached for 10 minutes only, so a temporary
   server problem does not block a site for a day.

The parser follows RFC 9309:

- Lines are `key: value`; keys are case-insensitive; `#` starts a comment; unknown keys
  (`Sitemap`, `Crawl-delay`, ...) are ignored.
- A group is one or more `User-agent` lines followed by `Allow` and `Disallow` rules. Only
  groups naming `*` apply; several such groups are combined. Without a `*` group,
  everything is allowed.
- A rule matches when its pattern matches the start of the address's path plus query.
  `*` matches any sequence of characters, a final `$` anchors the end. Patterns and paths
  are compared in percent-encoded form, so `/ä` and `/%C3%A4` are equal.
- The longest matching pattern wins; if an `Allow` and a `Disallow` pattern of the same
  length both match, `Allow` wins; without a matching rule the address is allowed. An
  empty `Disallow:` allows everything.

## 5. What happens when a request is blocked

As found in the Firefox tests of the first version:

- **The tab.** When the extension started the request (the DOI page, a followed link), it
  is cancelled before anything loads. When a page started it by itself (a script or a
  meta refresh, such as linkinghub.elsevier.com forwarding to ScienceDirect), Firefox
  stays on that page.
- **The status log** gets a line like
  `🚫 Not visiting https://example.org/x.pdf: blocked by robots.txt`.
- **The progress table** gets `ACCESS_ERROR: blocked by robots.txt` (or
  `robots.txt unreachable`) with the blocked address as result, through
  `recordProgressStage`:
  - **a capture is armed** (a followed link or a clicked button): in the capture stage of
    the capture's row, with `recordCaptureFailure`; the capture's timeout is cleared
    and the capture ends with `endCaptureSession`;
  - **a page started the request** (the request has an `originUrl`): in the capture stage
    of that page's row. The page stays in the tab and its content script reports it as
    loaded, before or after the block, so the page stage is left to that report. (The
    first version wrote these blocks in the page stage, where the page's own report
    overwrote them.)
  - **otherwise** (the DOI page, its redirects, or an address typed in the tab): in the
    page stage of the current row while it is waiting for its page, after
    `cancelPageLoadTimeout`, so the timeout does not overwrite the block with "page did
    not load"; if not, in the page stage of a new row.
- **The job** ends when the extension's own request was blocked: no page loads, so no
  link is searched. When a page's request was blocked, the content script goes on with
  that page as usual.

## 6. Files to change (existing)

- `default/manifest.json`: add `src/robots-txt.js` to `background.scripts`, before
  `src/background.functions.js`. The permissions it needs are already there.
- `default/background-listeners.js`: register the `onBeforeRequest` guard.
- `default/src/background.functions.js`: the guard's work (find the job's tab, ask
  `checkRobotsAccess`, record the block); `openDoiPageInBackgroundTab` opens
  `about:blank` first.
- `default/tests/background-listeners.test.js`, `default/tests/background.test.js`: tests
  for the guard, the recording of blocks and the new order in `startJob`.

The README and `aidecl.yaml` are updated in their own PRs after the code (section 8).

## 7. New files

- `default/src/robots-txt.js`: the parser, the matcher, `checkRobotsAccess` and the
  cache. Its top-level names must differ from those of the other background scripts,
  which share one global scope: the first version failed in Firefox because it declared
  a constant `exported` that `progress.js` also declared.
- `default/tests/robots-txt.test.js`: tests of the parser and matcher (the RFC 9309
  examples, wildcards, ties, percent-encoding, several `*` groups, no `*` group, the
  doi-downloader difference of section 2), and of fetching and caching with a mocked
  `fetch` (200, an HTML page with status 200, 404, 429, 500, network error, timeout,
  cache expiry).

## 8. Suggested breakup into reviewable steps

One PR per step, each built on the previous one, starting from the `integration` branch.

1. **This plan.**
2. `src/robots-txt.js` with its tests: parsing, matching, fetching and caching. Not used
   by anything yet.
3. The guard and the recording of blocks (sections 3 and 5): `background-listeners.js`,
   `background.functions.js`, `manifest.json` and their tests. Manual Firefox tests: a
   site whose robots.txt disallows the PDF (ScienceDirect, DOI
   10.1016/j.artint.2021.103535), a redirect into a disallowed path, a button that leads
   to a disallowed address, and a job that still starts at doi.org (section 9).
4. `default/README.md`: the robots.txt check, including that the extension skips sites
   whose robots.txt server fails.
5. `aidecl.yaml`.

## 9. doi.org's own robots.txt

Every job starts at `https://doi.org/<DOI>`, so a robots.txt on doi.org disallowing `*`
would stop the extension altogether. Checked on 2026-09-28: `https://doi.org/robots.txt`
redirects (301) to `https://www.doi.org/robots.txt`, which returns 404. By RFC 9309 the
file is "unavailable" and everything on doi.org is allowed.

## 10. Open questions

- **Blocked page.** Keep Firefox's page for a cancelled request, or show an extension page
  that names the blocking rule? The latter needs a `web_accessible_resources` entry.
- **The job's tab after the job.** The stored job is never removed, so its tab stays
  watched after the job has ended: its pages are checked against robots.txt and blocks
  are recorded under the old DOI. Marking a job as finished would stop that, but it is a
  change outside this plan.
- **Frames.** If the extension ever follows PDFs inside an `<iframe>` or `<embed>`,
  `sub_frame` and `object` requests need the same check.
- **A product token.** If the extension gets its own user-agent name, the parser must
  prefer a group naming it over the `*` group (RFC 9309).
- **Politeness.** `Crawl-delay` and waiting between requests to the same site are a
  separate follow-up.
