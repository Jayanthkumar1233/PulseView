# Installing and publishing

## Make the package

```
npm run package
```

This builds the extension, checks it, and writes `release/pulseview-<version>.zip`. For a new version, change `version` in
both `package.json` and `public/manifest.json` first.

## Share it without the store

Send the zip. The other person extracts it, opens `chrome://extensions`, turns on **Developer mode**, chooses
**Load unpacked** and selects the extracted folder. The folder has to stay where it is.

## Chrome Web Store

1. Register at https://chrome.google.com/webstore/devconsole. There is a one-time fee.
2. Choose **New item** and upload the zip.
3. Fill in the listing with the text below, and add images from `docs/images` (1280 x 800).
4. Put `PRIVACY.md` at a public address and enter that address as the privacy policy.
5. Submit. Extensions that use `debugger` get a closer review, so expect it to take longer.

### Summary (up to 132 characters)

See which click caused each API request, and what changed in the response. For developers of web apps.

### Description

PulseView shows what your web app does with its API, organised by what the user did.

- Every click, form and key press, with the requests it caused. PulseView follows Chrome's call stacks, so it can prove the
  link instead of guessing from timing.
- A flow graph: which value of one response was used by the next request, and which chain decided the waiting time.
- Advice with evidence: requests that waited without needing to, one call per list item, data fetched again unchanged.
- Record again after changing your code, and see which actions behave differently.
- Copy a recording as a Playwright test, or an action as a bug report.
- What changed: fields added, deleted or modified since the last response.
- Failures in plain words, with the server's own message and where to look.
- API speed: which APIs are fast or slow, why, and an alert when one gets slower.
- Contract drift alerts: fields that vanished or changed type, also since an earlier recording.
- Waste found and explained: duplicates, N+1 calls and pointless polling.
- Graphs that filter the list, a health score, and time limits per endpoint.
- Edit and send again, mock or delay, and copy as cURL, fetch, Postman, HAR, OpenAPI or TypeScript.
- Works in DevTools or beside the page. Records GET, POST, PUT, PATCH and DELETE.
- Save a recording as a file, and a colleague can open it.
- A light recording, without the debugging bar, when method, status and time are enough.

Private by design: recordings stay on your computer with secrets hidden. Nothing is sent anywhere, unless you turn on
explanations by Claude and press Send.

### Single purpose

Show developers which user actions cause API requests in the tab they are inspecting, and what those requests return.

### Permission reasons

Use the table in `PRIVACY.md`. For **remote code**, answer no. For **data usage**, declare website content, web history
and user activity, and confirm they are not sold. They stay on the device, except the text a user chooses to send to
Anthropic with "Ask Claude to explain". Say so in the form.
