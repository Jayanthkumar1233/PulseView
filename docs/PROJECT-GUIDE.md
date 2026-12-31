# PulseView: the complete guide

Read this from top to bottom and you will know what PulseView is, how it works, how it was built and how to explain it to
someone else. Technical words are explained in [section 11](#11-words-used-here).

This guide describes version 1.5.0, last updated on 31 December 2026.

1. [What it is, in one minute](#1-what-it-is-in-one-minute)
2. [The problem it solves](#2-the-problem-it-solves)
3. [Install it and try it](#3-install-it-and-try-it)
4. [A tour of the screens](#4-a-tour-of-the-screens)
5. [How it works inside](#5-how-it-works-inside)
6. [What we built, phase by phase](#6-what-we-built-phase-by-phase)
7. [Hard problems and how they were solved](#7-hard-problems-and-how-they-were-solved)
8. [How it is tested](#8-how-it-is-tested)
9. [Interviews: demo and questions](#9-interviews-demo-and-questions)
10. [Versions, and how to release the next one](#10-versions-and-how-to-release-the-next-one)
11. [Words used here](#11-words-used-here)

---

## 1. What it is, in one minute

PulseView is a Chrome extension for developers of web apps. You press record and use your website. PulseView shows
**which click caused which API requests**, how those requests depend on each other, which are slow and why, and what
changed in the answers.

The short version to remember:

> Chrome's Network tab shows a list of requests. PulseView shows the story behind them: this click sent these requests,
> this one needed a value from that one, and this one made the user wait.

It is built with Manifest V3, React 19 and Vite. It has no server: everything happens on your computer.

## 2. The problem it solves

One click on a modern page can send ten requests, while timers send others in the background. The Network tab mixes them
all together. A developer then has to guess:

| Question | How PulseView answers |
|---|---|
| Which click sent this request? | It follows the code's call stack back to the click and says **proven** or **likely** |
| Why was this one sent so late? | It finds the value it was waiting for, or shows that it waited for nothing |
| Which APIs are slow, and why? | It splits the time into connecting, server and download |
| Did the backend change its answer? | It remembers the fields of each response and warns when one disappears or changes type |
| Are we sending needless requests? | It finds duplicates, one call per list item, and polling that never brings news |

## 3. Install it and try it

The quick way, without building: download the zip from the
[latest release](https://github.com/Jayanthkumar1233/PulseView/releases/latest), extract it, and choose that folder in step 2.

1. In the project folder run `npm install`, then `npm run build`. This creates the `dist` folder.
2. Open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and choose `dist`. Not the project
   folder: Chrome would say the extension is missing or invalid.
3. Click the PulseView icon and **Open beside the page**, or press F12 and choose the PulseView tab.
4. Press **Open a sample** to look around, or **Reload page and record** to record the page you are on.

After changing the code: build again, then press the reload icon on the extension's card and reopen the panel.

### Normal or light recording?

| | Normal | Light |
|---|---|---|
| Chrome API | `chrome.debugger` | `chrome.webRequest` |
| Method, address, status, time | Yes | Yes |
| Clicks, and which requests they caused | Yes | No |
| Headers, bodies, send again, mocks | Yes | No |
| Debugging bar | Shown | Not shown |
| Access | Works at once | Chrome asks you to allow the site first |

Use the normal one unless the bar is in the way. If your API is on another host than the page, add that host in **Settings**
under **Light recording** before you start.

### Practice pages

For practice pages run `npm run demo` and open http://localhost:4173. The most useful ones:

| Page | Shows |
|---|---|
| `/shop` | A needless wait, and a "new version" switch for comparing two recordings |
| `/waste` | Duplicates, N+1, polling, an API that changes, GraphQL and a WebSocket |
| `/speed` | APIs of known speed, and a button that makes one slower |

## 4. A tour of the screens

- **Pulse chart** (always visible): the last 60 seconds. Each stem is a request, and a taller stem took longer. Numbers mark
  your actions.
- **Timeline:** one card per action, with its requests, failures and changed values. **Explain** opens the full story and
  the flow graph.
- **Requests:** every request in a list you can filter. Select one to see headers, bodies and timing, copy it, send it again,
  or mock its answer.
- **Speed:** each API marked slow, OK or fast, where its time goes, and alerts when one gets slower.
- **Graphs:** traffic over time, results, a waterfall and a map of the traffic. Selecting something filters the list too.
- **API:** contract drift, all endpoints with your own time limits, and exports to TypeScript, OpenAPI and Postman.
- **Dashboard:** a health score with the reason for every lost point, advice, and comparison with an earlier recording.

**Sharing:** the **Save file** button writes the whole recording to a file. A colleague opens it on the start
page with **Open the file**. Passwords and tokens are hidden in the file, but other data is not, so check who you send it to.

**Saving:** recordings are saved on your computer about once a second. The latest 5,000 requests are kept, over all
recordings together. Find them under **Saved recordings** on the start page.

## 5. How it works inside

### The parts

```
 Your web page                PulseView panel
+--------------+   events   +---------------------------------------------+
| hook.js      | ---------> | recorder.js   listens to Chrome             |
| marks each   |            |      |                                      |
| click        |   Chrome   |      v                                      |
|              |  DevTools  | session.js    who caused what               |
| your code    |  Protocol  |      |                                      |
| sends        | ---------> |      +--> flow.js, waste.js   dependencies  |
| requests     |            |      +--> speed.js, stats.js  timing        |
+--------------+            |      +--> api.js              differences   |
                            |      +--> store.js            saving        |
                            |      v                                      |
                            | React screens                               |
                            +---------------------------------------------+
```

The logic is in `src/core` and does not use React, so it can be tested on its own. The screens are in `src/panel`.
`src/background.js` is small: it allows one recorder per tab and stops recording when the panel closes.

### What happens when you click, step by step

1. **Recording starts.** `recorder.js` connects to the tab with `chrome.debugger`. This is the same protocol DevTools
   uses, and the reason Chrome shows a debugging bar.
2. **The hook goes in first.** Before the page's own scripts run, `hook.js` wraps `addEventListener`.
3. **You click.** The hook gives the click a random id of eight characters, such as `3a7f01c2`. It never reads what you type.
4. **The id is written into the call stack.** The page's click handler is run inside eight nested functions, one per
   character: `__pv_3` calls `__pv_a`, which calls `__pv_7`, and so on.
5. **The page sends a request,** perhaps after an `await` or a timer. Chrome remembers the stack across those steps and
   reports it with the request.
6. **PulseView reads the names back.** `readStack` in `session.js` finds the eight functions and has the id: this request
   belongs to that click. That is the **proven** label.
7. **When there is no proof,** a request within 2 seconds of an action is labelled **likely**. Everything else is
   **background**.
8. **Secrets are hidden,** the request is analysed, shown and saved.

Step 4 is the central idea. Most tools compare times: "a request came shortly after a click, so the click caused it".
That goes wrong when a timer happens to fire just then. A call stack does not have that problem.

### How the other answers are found

- **Flow:** if order `8123` appears in the answer of `POST /orders` and later in the address `/orders/8123`, the value was
  passed on. Small numbers such as `7` only count when the field names agree too, because they could be coincidence.
- **Needless waits:** a request that started right after another one finished, but uses nothing from its answer, could
  perhaps have been sent at the same time. PulseView says "if", because the page may have had a reason.
- **Speed:** an API is judged by its median response, so one unlucky call does not make it slow. "Got slower" needs at least
  6 calls and a clear difference.
- **Contract drift:** the names and types of the fields are remembered per method, route and status. Missing or retyped
  fields are breaking, new ones are not.

### How a light recording works

`light.js` listens to Chrome's `webRequest` events: a request began, its headers came, it was redirected, it finished or it
failed. From these it knows the method, address, status and time. Of the headers it reads only the content type. It hands
the requests to the same `session.js`, so the list, Speed and Graphs work as usual. There is no call stack, so nothing can
be proven, and PulseView does not guess: it shows no clicks at all.

Chrome lets it see only the sites you allowed. You can take that back in Settings.

### How the charts are made

No chart library is used, neither Chart.js nor D3.js.

| Chart | Made with | File |
|---|---|---|
| Pulse chart, the last 60 seconds | Canvas, because it moves all the time | `src/panel/pulse-chart.js` |
| Columns, waterfall, latency, traffic map | HTML and CSS, so each bar can be a real button | `src/panel/Graphs.jsx` |
| Lines of the flow graph, ring of the health score | SVG | `src/panel/Flow.jsx`, `src/panel/Dashboard.jsx` |

The numbers behind them come from `src/core/stats.js`. Durations use one logarithmic scale, from 10 ms to 10 s, so that fast
and slow requests both stay visible.

### Privacy

- Passwords, tokens, cookies and similar fields are replaced by `[hidden]` before anything is shown or saved.
- PulseView sends nothing away by itself. The only feature that can is "Ask Claude to explain", which is off by default,
  shows the exact text first and sends it only when you press Send.
- Files and copies are made only when you press their button. What you do with them is up to you.
- The full statement is in [PRIVACY.md](../PRIVACY.md).

## 6. What we built, phase by phase

Phases 1 and 2 were built together. From then on each phase was tested and merged into `main` with its own tag. To see the project as it was, for example,
after phase 5: `git checkout phase-5`, and `git switch main` to return.

| Phase | What was added | Why |
|---|---|---|
| **1. Foundation** | Manifest V3 extension, React, popup, DevTools panel, side panel, detecting the active tab | Something that opens in the right place |
| **2. Capture** | GET, POST and PUT with status, time, headers and bodies, also from iframes and workers. Filters | The raw data |
| **3. Data** | Reading JSON, comparing responses, grouping by resource | Show what changed, not two walls of text |
| **4. Dashboard** | Averages, median, slow APIs, failures, charts | The overview |
| **5. Actions** | Timeline, an explanation per action, page errors, blocked forms | The story behind the requests |
| **6. Release 1.0** | Privacy settings, tests with a real React and Spring Boot app, packaging | Ready for others to use |
| **7. Flow, 1.1** | Flow graph, needless waits, comparing recordings, Playwright export | The part that makes it stand out |
| **8. Workbench, 1.2** | Saved recordings, graphs, contract drift, waste, send again, mocks, exports, shortcuts | Useful in daily work |
| **9. Speed, 1.3** | Slow, OK and fast APIs, the reason, and alerts on change | Answers "which API is slow?" at once |
| **10. Design, 1.4** | Cards, new fonts and icons, light and dark themes | Clear and pleasant to use |
| **11. Sharing and light mode, 1.5** | DELETE and PATCH, recordings as files, light recordings without the debugging bar | Covers real APIs, teamwork, and pages where the bar is in the way |

### Where the important code is

| File | Job |
|---|---|
| `src/core/hook.js` | Runs in the page, marks actions in the call stack |
| `src/core/recorder.js` | Talks to Chrome, records, mocks and sends again |
| `src/core/light.js` | Light recordings, with `chrome.webRequest` |
| `src/core/file.js` | Recording files: writes them, and checks every field when opening one |
| `src/core/session.js` | Links requests to actions |
| `src/core/flow.js` | Values passed on, waits and advice |
| `src/core/waste.js` | Duplicates and polling |
| `src/core/speed.js` | Fast, slow, and what changed |
| `src/core/api.js` | JSON, differences, hiding secrets |
| `src/core/store.js` | Saving in IndexedDB |
| `src/panel/App.jsx` | The frame of the interface and the tabs |

If you read only three files, read `hook.js`, `session.js` and `flow.js`.

## 7. Hard problems and how they were solved

These make good interview stories, because each has a problem, a cause and a fix.

**1. Proving the cause across `await`.** After an `await`, the click handler is long gone. Chrome keeps "async stack traces",
but there was no place to put an id in them. Function names are part of a stack, so the id is spelled in function names.
Fixed functions are used instead of `eval`, so it also works on sites with a strict security policy (CSP).

**2. The build broke the trace.** Build tools shorten function names to save space, which would erase the id. The build
therefore keeps names (`minify: false`), and packaging stops if they are missing.

**3. A timer was blamed on a click.** A background poll that fired just after a click was shown as "likely" caused by it.
Chrome's stack says when code runs from `setInterval`, so repeating timers that no action started are never guessed.

**4. The panel froze.** When one action caused thousands of requests, the analysis compared each with all the others. With
a simulated slow processor the Dashboard froze for 13 seconds. Limiting that comparison to an action's first 150 requests
fixed it, and a unit test now guards it.

**5. Scrolling 5,000 rows.** Drawing them all is slow, so only the rows in view exist, about 40 at a time.

**6. One new item looked like a hundred changes.** Adding an item at the top of a list shifts every position. Items are now
matched by their id instead.

## 8. How it is tested

- **57 unit tests** check the logic: `npm test`.
- **Browser tests** start a real Chrome with the extension, click on practice pages and check what the panel shows:
  `npm run e2e`. They cover privacy too, by looking for secrets that must not appear.
- **A speed test** records 5,000 requests and measures the panel and the page.
- **A full-stack test** runs a real React app with a real Spring Boot server: `npm run test:fullstack`.

### Limits to be honest about

- HEAD and OPTIONS requests are not recorded.
- A light recording cannot see clicks, bodies or headers, or requests to hosts you did not allow.
- Some ways of scheduling code break the proof. Those links say "likely".
- Recording slows the page. In the speed test, a click that sends 20 requests took about 50 to 120 ms longer, in six runs
  on one computer.
- Speed is measured in your own browser. It is not a load test.
- "Ask Claude to explain" was tested with a simulated answer, not with the real service.

## 9. Interviews: demo and questions

### A demo of two minutes

Before you start: `npm run demo`, open http://localhost:4173/shop, and open PulseView beside it.

1. Press **Reload page and record**, then **Place order** on the page. "One click, and these are all the requests behind it."
2. Press **Explain**. "The id from this answer is used in the next request. The thick line decided how long the user waited."
3. Open **Dashboard**. "This request waited for nothing. Sending both together would save this much time."
4. Open http://localhost:4173/speed, record, press **Use the shop**, **New release**, and **Use the shop** again. Open
   **Speed**. "It noticed that this API became slower."

No internet or server? **Open a sample** shows every screen.

### Questions you may get

**How is it different from the Network tab?** The Network tab lists requests. PulseView groups them by the user's action,
and shows dependencies, waits and changes.

**Are there similar extensions?** Yes. Some link clicks to requests by timing, and others find slow or duplicate requests. I
have not found one that labels its links as proven from the call stack and also follows values between requests. (Do not
say "first" or "only": nobody can check every extension.)

**Why `chrome.debugger` and not `webRequest`?** `webRequest` gives neither response bodies nor call stacks, and
`devtools.network` works only while DevTools is open. The price is the debugging bar. For when that is in the way, there is a
light recording that does use `webRequest`.

**Did you use Chart.js or D3.js?** No. The charts are written by hand with Canvas, SVG, HTML and CSS. They are tested with 5,000
requests, and the graphs share one selection with the list. A library would make the extension bigger without adding
anything it needs. [Section 5](#how-the-charts-are-made) says which chart uses what.

**Why not use `webRequest` for everything?** The proof would be gone. It cannot say which click caused a request, and that is
the main point of PulseView.

**What if someone sends you a harmful recording file?** Nothing in it is trusted. Each field is checked and rebuilt, unknown
ones are left out, and secrets are hidden again. It is only shown, never run.

**Why wrap `addEventListener`?** It is the one place where every handler passes, whatever framework is used.

**What about React, which handles events itself?** React also registers its listeners with `addEventListener`. Its
scheduler moves work to later through message channels, so the hook follows those too. This was tested with a real React app.

**How do you protect passwords?** They are hidden by field name before anything is shown or saved, and a browser test
searches for secrets that must not appear.

**Where is the data?** In IndexedDB on the user's computer, limited to 5,000 requests.

**What would you do next?** Good answers: support Firefox, open HAR files from other tools, or follow clicks in light recordings.

**Did you use AI?** Say yes. The project was built with Claude Code, and the commits say so. Explain what you decided: the
idea, the phases, what to accept and what to change. Then show that you understand the code, starting with section 5.

## 10. Versions, and how to release the next one

### Where things stand

| Version | Phase | On GitHub |
|---|---|---|
| 1.4.0 | 10 | Release `v1.4.0` with a zip |
| 1.5.0 | 11 | Release `v1.5.0` with a zip, the latest |

Earlier versions have only their phase tag. All phases so far are merged into `main`. The code and the releases are at
https://github.com/Jayanthkumar1233/PulseView.

**Changed in 1.5.0:** PATCH and DELETE are recorded, recordings can be saved as files, there is a light recording, and
requests are no longer called duplicates when their bodies were not recorded. It added the `webRequest` permission.

### Steps for the next version

The example is phase 12, version 1.6.0. Replace the numbers with yours.

1. Start a branch: `git switch -c phase-12`. Make the change and commit it.
2. Change the version in `package.json` and `public/manifest.json`. They must be the same, or packaging stops. Then run
   `npm install`, which updates `package-lock.json`, and commit.
3. Update this guide and the README.
4. Test: `npm test`, `npm run e2e` and `npm run test:fullstack`.
5. Merge: `git switch main`, then `git merge --ff-only phase-12`.
6. Tag: `git tag phase-12` and `git tag v1.6.0`.
7. Push: `git push origin main refs/tags/phase-12 refs/tags/v1.6.0`.
8. Package: `npm run package` writes `release/pulseview-1.6.0.zip`.
9. Release: `gh release create v1.6.0 release/pulseview-1.6.0.zip --verify-tag --title "PulseView 1.6.0" --generate-notes`.

**If Git says "src refspec phase-12 matches more than one":** the branch and the tag have the same name. Write the tag's full
name, `refs/tags/phase-12`, as in step 7.

**To update your installed copy:** if you loaded `dist`, build and press the reload icon on the extension's card. If you
loaded an extracted zip, replace the files in that same folder and press reload. Do not remove the extension first: that
also deletes its saved recordings and settings.

To publish in the Chrome Web Store, see [PUBLISHING.md](PUBLISHING.md).

## 11. Words used here

| Word | Meaning |
|---|---|
| API request | A message from the page to a server, asking for data or sending some |
| GET, POST, PUT, PATCH, DELETE | Read, create, replace, change a part, and delete |
| Status | The result of a request: 2xx worked, 4xx the request was wrong, 5xx the server failed |
| Endpoint | One address of an API, such as `GET /orders/:id`. `:id` stands for any id |
| Call stack | The list of functions that led to the code running now |
| `await` | Lets code wait for an answer without blocking the page |
| Manifest V3 | The current rules and format for Chrome extensions |
| Chrome DevTools Protocol | The way DevTools and tools like this one talk to Chrome |
| `chrome.debugger` | Lets an extension use that protocol. Chrome shows a bar while it is in use |
| `chrome.webRequest` | Tells an extension about requests, but not their answers' content |
| Side panel | The area beside the page where an extension can show its interface |
| Median (p50) | The middle value: half of the calls were faster |
| p95 | 95% of the calls were at least this fast |
| N+1 | One request for a list, then one more for each of its items |
| Polling | Asking again and again whether something is new |
| Contract drift | The API's answer no longer has the fields it had before |
| Mock | A made-up answer, used in place of the server's |
| IndexedDB | A database inside the browser |
| HAR | A standard file format for recorded requests |
| Canvas, SVG | Two ways to draw in a web page: as pixels, or as shapes |
| Tag, release | A name for one commit, and a page on GitHub with a download for it |
| CSP | Rules a website sets about which scripts may run |
