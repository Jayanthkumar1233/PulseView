# PulseView

**One click. Every request behind it, explained.** A Chrome extension for developers of web apps.

**[Download the latest version](https://github.com/Jayanthkumar1233/PulseView/releases/latest)** · [See it in two minutes](#see-it-in-two-minutes) · Needs Chrome 125 or newer

![The flow of one click: requests, the values passed between them, and what decided the wait](docs/images/flow.png)

## What makes it different

Other tools link clicks to requests too, usually by timing: whatever is sent within a second of a click is counted as caused by it.
PulseView answers harder questions, and says how sure it is.

| Question | How PulseView answers |
|---|---|
| Did this click really cause this request? | It follows Chrome's call stack back through `await`, timers and React's scheduler, and labels each link **proven** or **likely**. |
| Why was this request sent only now? | It finds values of earlier responses in later requests: `GET /orders/8123` uses `id` from `POST /orders`. |
| Did the user have to wait that long? | It marks the chain that decided the wait, and points out requests that waited for an answer they did not use, with the time that could be saved. |
| Did my change break something? | Record again, repeat the clicks, and see requests that are new, gone, failing, slower or answering in another shape. |
| Which APIs are fast, which are slow, and why? | It sorts them by their typical response, splits each into queue, server and download time, and says when one got slower while you work. |
| Did the API change under me? | It remembers the fields of every response per method, route and status, and alerts when one is **gone or changed type**, also since an earlier recording. |
| Which requests are waste? | It finds duplicates, N+1 calls and polling whose answer never changes, and says what to do instead. |
| Can I keep this as a test? | It writes a Playwright test that repeats the clicks and expects the requests they were proven to cause. |

![APIs sorted from slow to fast, with an alert for one that got slower](docs/images/speed.png)

![A failed request beside the list, in the light theme](docs/images/requests.png)

![Graphs that filter the request list](docs/images/graphs.png)

To look around without a website, choose **Open a sample** on the start page.

## New in 1.5.0

- **PATCH and DELETE** are recorded, along with GET, POST and PUT.
- **Recording files:** save a recording and open it in another PulseView.
- **Light recording:** no debugging bar, for when you only need the method, address, status and time.

## How it works

```mermaid
flowchart LR
  subgraph Page
    H[hook.js<br>names each action in the call stack]
  end
  subgraph Panel["Panel (DevTools or side panel)"]
    R[recorder.js<br>Chrome DevTools Protocol] --> S[session.js<br>who caused what]
    S --> F[flow.js<br>values, waits, advice]
    S --> C[repeat.js<br>compare two runs]
    S --> D[api.js<br>JSON and contract drift]
    F --> W[waste.js, health.js<br>waste and score]
    S <--> I[(IndexedDB<br>masked, latest 5,000)]
    W & C & D --> U[React interface]
    F --> E[export.js, share.js, schema.js<br>Playwright, HTML, HAR, OpenAPI]
  end
  L[light.js<br>chrome.webRequest] -. light recording .-> S
  H -- stack traces --> R
```

- **Manifest V3, React 19, Vite.** No server and no analytics. Runtime dependencies are React and, only for the optional
  explanations, Anthropic's SDK.
- **Charts without a library.** They are written by hand with Canvas, SVG, HTML and CSS, not Chart.js or D3.js.
- **Private by design.** Recordings stay on your computer unless you share them or turn on the optional explanations by
  Claude. Secrets are hidden before anything is saved.
- **Tested in a real Chrome**, against its own labs and a React + Spring Boot app, with 5,000 requests for speed.

- [The complete guide](docs/PROJECT-GUIDE.md): how it works and how it was built, step by step
- [Test it with your own app](docs/TEST-YOUR-APP.md), including Spring Boot
- [Install and publish](docs/PUBLISHING.md)
- [Privacy policy](PRIVACY.md)

## See it in two minutes

1. Get the extension folder: extract `pulseview-<version>.zip` from the
   [latest release](https://github.com/Jayanthkumar1233/PulseView/releases/latest), or build it as described under Set up.
2. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select the folder.
3. Click the PulseView icon, **Open beside the page**, then **Open a sample**. Every screen is filled with example data, and
   nothing is recorded. To record for real, open any website and choose **Reload page and record**.

## Set up

1. `npm install`, then `npm run build`. This creates the `dist` folder.
2. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**, and select `dist`.

While developing, run `npm run dev` to rebuild on every save. Then press the reload icon on the extension's card, and
close and reopen DevTools.

## Open it

- **DevTools:** press F12 and choose the PulseView tab. It stays on the tab DevTools belongs to.
- **Beside the page:** click the PulseView icon, then **Open beside the page**. It follows the active tab.

## Choose how to record

| | Normal recording | Light recording |
|---|---|---|
| Start it with | **Reload page and record** | **Light recording** |
| Method, address, status, time | Yes | Yes |
| Clicks, and which requests they caused | Yes | No |
| Headers and bodies | Yes | No |
| Edit and send again, mock or delay | Yes | No |
| Chrome's debugging bar | Shown | Not shown |
| Access | Works at once | Chrome asks you to allow the site first |

A light recording sees requests to the page's own host. If your API is on another host, add it in **Settings** under
**Light recording** before you start.

## Try it on the demo pages

Run `npm run demo` and open http://localhost:4173 for a page to try it on. http://localhost:4173/lab has harder cases:
a slow request, a server error, a redirect, a large upload, a worker and a cross-origin iframe. http://localhost:4173/data
has JSON that changes between calls, http://localhost:4173/traffic makes a mix of fast, slow and failing requests, and
http://localhost:4173/actions has forms, crashes and chained requests. Start with http://localhost:4173/shop: it has a needless
wait, and a "new version" switch for comparing two recordings. http://localhost:4173/speed has APIs of known speed, and a
button that makes one slower. Then try http://localhost:4173/waste: every kind of waste, an API
that changes at the press of a button, GraphQL and a WebSocket.

## What it shows

- **Pulse chart:** the last 60 seconds. Taller stems took longer. Numbers mark user actions.
- **Timeline:** every click, form, key press and page load in order, with the requests each one caused and the values that
  changed. **Explain** tells it step by step, including page errors, blocked forms and address changes.
- **Flow:** inside an action, its requests as a tree. A solid line means a value was passed on, a dashed line only means
  "sent right after", and the thick chain decided how long the user waited.
- **What could be better:** needless waits, N+1 calls (5 or more to one route from one action), duplicates within a
  second, and steady polling whose answer never changes.
- **Save file:** the whole recording, for a colleague to open in their PulseView with **Open the file**. Passwords and
  tokens stay hidden, but other data does not, so check who you send it to. A file is checked and masked again when opened.
- **Light recording:** no debugging bar. It shows only the method, address, status and time of requests to the sites you allow.
- **Compared with your last recording:** what the same actions do differently after **Record again**.
- **Take it with you:** a Playwright test, or one action as Markdown, a web page or a HAR file. Hidden values stay hidden.
- **Requests:** URL, method, status, duration and cause, filtered by text, method, status, speed or domain. In a wide window a
  request opens beside the list. Copy it as cURL, fetch or Postman, **edit and send it again**, or **mock or delay** its endpoint.
- **Speed:** every API as slow, OK or fast, with limits you choose. The bar shows where the time went, **What changed** lists APIs
  that got slower or faster, and one API can be followed call by call. Copy the result as Markdown.
- **Graphs:** requests and results over time, a waterfall, p50 and p95 per endpoint, and where the traffic goes. Click or drag
  to select: the list and all graphs always show the same selection.
- **API:** contract drift, every endpoint with a time limit you can set, WebSocket messages, and drafts of TypeScript types,
  an OpenAPI document and a Postman collection.
- **Compare:** inside a request, pick any earlier call to the same endpoint and see the added, deleted and modified fields
  of its response or payload.
- **Dashboard:** a health score with the reason for every lost point, comparison with any saved recording, a summary in words, average response time, requests over time, response times, results, failed requests,
  slow APIs, the longest waits per user action, and response fields that appeared, vanished or changed type.

Press **Ctrl+K** for all commands. Single keys: **1** to **6** for the tabs, **/** to filter, **P** to pause, **Esc** to go back.
The toolbar button shows how many requests failed. The pin in the header chooses between staying on one tab and following you.

## How a request is linked to an action

| Label | Meaning |
|---|---|
| Proven | The request's call stack leads back to the action, through `await`, timers and XHR callbacks. |
| Likely | An estimate: it started within 2 seconds of the action, but the stack does not confirm it. Never used for repeating timers. |
| Page load | It was sent while the page was loading. |
| Background | No action leads to it, for example polling. |

`src/core/hook.js` runs event listeners inside functions whose names spell an action id. Chrome keeps those names in its
async stack traces, and `src/core/session.js` reads them back.

Page errors are linked the same way. Address changes, and errors without a usable stack, go to the action within the last
second, or to the one whose response arrived just before. Form explanations use field names only, never what was typed.

## Why not `chrome.webRequest` or `chrome.devtools.network`?

| | `devtools.network` | `webRequest` | `chrome.debugger` |
|---|---|---|---|
| Method, status, time | Yes | Yes | Yes |
| Response bodies | Yes | No | Yes |
| Works without DevTools open | No | Yes | Yes |
| Live call stacks, which prove the cause | No | No | Yes |
| No debugging bar | Yes | Yes | No |

A normal recording uses `chrome.debugger`, because the proof and the response comparison depend on it. A light recording
(`src/core/light.js`) uses `chrome.webRequest`, for when the bar is in the way.

## How the flow is worked out

- A value counts as passed on when it is unusual enough (4 or more digits, or a longer code), or when the names agree, such
  as `products[].id` and `/products/7`. A value the earlier request had been given itself does not count.
- "Waited" advice is only given for a GET that started within 50 ms after another GET, when that answer was JSON, fully
  visible, and nothing from it is in the later request. The page may still have needed it for a decision, so it says "if".
- The time saved is worked out by moving that request, and everything after it, earlier.
- The same action is recognised by its element and name, ignoring numbers in the name.

## How JSON is compared

- A response is compared with the last one that had the same input: the same URL and, for anything but GET, the same payload.
- List items are matched by `id`, `_id`, `uuid`, `key` or `slug` when every item has a unique one. Otherwise by position,
  after skipping what is equal at both ends.
- Whole numbers of any size are compared exactly.
- "By resource" groups `/api/v2/cart` with `/api/v2/cart/items/7`, using the first meaningful part of the path.
- "In between" lists writes to the same resource between two reads. That is a hint, not proof of the cause.

## How the dashboard counts

- Averages use every request that got a complete response, including 4xx and 5xx. Requests that broke off, are still
  running, or are event streams are left out.
- An API is slow when its average reaches the limit you choose (1 s at first).
- "Longest waits" runs from the action until its requests are done, and stops at the first pause of over 3 s.
- It covers what the panel holds: the latest 5,000 requests since recording started or was cleared.

## How speed is judged

- By the median response, so one slow call does not decide it. Slow calls of a fast API are mentioned separately.
- A limit set for an endpoint in the API tab counts instead of "Slow from".
- "Slower" compares the latest third of the calls (3 to 10) with the earlier ones. It needs 6 calls, half as much time again,
  at least 50 ms, and more than the API's usual ups and downs.
- Page loads, cached answers, and answers mocked or delayed by PulseView do not count.
- Times are measured in your browser, for your use. They include the network, and are no load test.

## Limits

- GET, POST, PUT, PATCH and DELETE are recorded. HEAD and OPTIONS are not.
- Requests made by service workers are not recorded. Iframes and web workers are.
- Some ways of scheduling work, such as `IntersectionObserver` or messages from other windows, break the proof, so those
  links are "Likely". React, React Query, React Router and Axios are tested and are followed.
- Chrome shows a debugging bar while recording. That is required for reading responses and stacks. A light recording has no
  bar, but no clicks, bodies, headers or proof either.
- Secrets are hidden by field name (password, token and similar). Hide more in Settings. See [PRIVACY.md](PRIVACY.md).
- Recording slows the page a little. In six runs of the load test on one computer, a click that sends 20
  requests took about 50 to 120 ms longer.
- A tab is recorded by one panel at a time. Starting in a second panel stops the first.
- Comparisons list at most 200 changes. Response bodies are kept up to about 60 million characters in total, then the
  oldest are dropped.
- The latest 5,000 requests are saved over all recordings, about once a second. **Stop** saves everything; closing the panel
  while recording can lose the last second. Bodies over 200,000 characters are not saved with them.
- "Edit and send again" and "Mock or delay" work for fetch and XHR requests, while recording. A request from an iframe is sent
  again from the main page.
- Types and OpenAPI documents are drafts: they only know the traffic that was seen.

## Look

Three planes (canvas, card, raised) and ink carry the interface. Colour is kept for data: one per method, one per kind of
result, always with a word beside it. Colours are set in `src/shared/base.css` for both themes. Geist and Geist Mono are
bundled under the SIL Open Font License, so no font is loaded from the internet.

## Files

| Path | Purpose |
|---|---|
| `public/manifest.json` | Manifest V3 |
| `src/popup/` | Toolbar popup (React) |
| `src/devtools.js` | Adds the DevTools tab |
| `src/panel/` | Main interface (React), used by both DevTools and the side panel |
| `src/shared/useInspectedTab.js` | Works out which tab is being inspected |
| `src/background.js` | Allows one recorder per tab, and cleans up when a panel closes |
| `src/core/` | Capture, attribution, comparison and wording. No React |
| `src/core/recorder.js` | Normal recordings, with `chrome.debugger` |
| `src/core/light.js` | Light recordings, with `chrome.webRequest` |
| `src/core/file.js` | Saves recordings as files, and checks the ones you open |
| `src/panel/pulse-chart.js`, `src/panel/Graphs.jsx` | The live chart and the Graphs tab |
| `demo/`, `examples/fullstack/` | Pages to try it on, and the React and Spring Boot app used in tests |
| `tests/` | Logic tests, and tests in a real Chrome |

Keep `minify: false` in `vite.config.js`: tracing depends on function names.

## Tests

| Command | Checks |
|---|---|
| `npm test` | The logic |
| `npm run e2e` | The built extension in your Chrome: capture, data, dashboard, actions, flow, saving and API features, speed of APIs, privacy, files and light recordings, speed, popup and DevTools. Opens a window for a few seconds |
| `npm run test:fullstack` | A real React app with a real Spring Boot server. Needs Java 21, Maven, and ports 5173 and 8080 free |
| `npm run package` | Builds and checks `release/pulseview-<version>.zip` |
