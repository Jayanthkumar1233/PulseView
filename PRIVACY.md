# PulseView privacy policy

Last updated: 31 December 2026

**PulseView sends nothing anywhere by itself.** It has no server, account, analytics, advertising or remote code.
There is one optional feature that sends data, described under "Explanations by Claude". It is off until you turn it on.

## What it reads

Only in the tab you choose, and only between pressing Record and Stop (or closing the panel):

- GET, POST, PUT, PATCH and DELETE requests: address, headers, body, response, status and timing.
- User actions: the kind of action, the name of the button or field, its position in the page, and the names of form
  fields. Typed values are not read from the page. If the page sends them in a request, they are part of that request.
- WebSocket addresses and messages.
- Uncaught page errors and address changes.

A **light recording** reads less: the method, address, status, time and content type of requests, and only from the sites you
allowed in Chrome's own question. You can take that access back in Settings.

To show which tab is being inspected, it also reads the title and address of the active tab while PulseView is open.

## Where it is kept

- **Recordings** are saved in this browser profile (IndexedDB), on your computer only, after hiding what is listed below.
  The latest 5,000 requests are kept, and older ones are deleted. Private windows are never saved.
  Delete one recording from the start page, the open one with Clear, or everything in Settings. There you can also turn
  saving off, and then a recording exists only until the panel closes.
- **Response shapes**, meaning field names and types without values, are saved to notice when an API changes.
- **Originals for "Edit and send again"**: the unmasked address, headers and body of the latest 1,000 requests stay in the
  panel's memory while recording, so that hidden values can be sent again. They are never shown, saved or exported.
- **Copies and files** (reports, tests, HAR, HTML, Postman, OpenAPI) are made only when you press their button. Hidden values stay hidden.
- **Recording files** are made only when you press **Save file**. They hold the recording as you see it: passwords and tokens
  are hidden, but names, addresses and other data in the bodies are not. Check who you send one to. A file you open is shown,
  not saved, and your own privacy settings are applied to it.
- **Settings** are saved in Chrome's local extension storage on your computer.

## Explanations by Claude (optional, off by default)

When you turn this on in Settings, a failed request gets the button "Ask Claude to explain". It first shows the exact text,
and sends it to Anthropic only when you press Send. The text has the method, the path without ids, host or query, the
result, function names, and the masked bodies. Email addresses and card numbers are always hidden in it. Headers are never
sent. You need your own Anthropic API key. It is kept until the browser closes, not on disk. Anthropic's terms and privacy
policy apply to what you send, and Anthropic keeps it for up to 30 days.

## Requests PulseView makes in your page

Only on your command: "Edit and send again" sends a real request with your sign-in, after a confirmation, and only to the
same server. "Mock or delay" changes answers in the recorded tab until you remove the rule or stop recording.

## What is hidden

Values of fields, headers and address parameters named like passwords, tokens, keys, secrets, cookies, sessions or card
numbers are replaced with `[hidden]` before they are shown or saved. In Settings you can:

- add your own field names,
- hide email addresses and card numbers anywhere,
- turn off recording of bodies,
- list sites that must never be recorded.

Hiding works by name and pattern, so it can miss sensitive data under an unusual name. Take care when sharing your
screen or a screenshot.

## Permissions

| Permission | Why |
|---|---|
| `debugger` | The only way for an extension to read response bodies and the call stacks that link a request to a click. Chrome shows a bar while it is in use. |
| `tabs` | To name the tab being inspected and notice when you switch. |
| `sidePanel` | To show PulseView beside the page. |
| `webRequest`, and access to sites you allow | For light recordings only. PulseView has access to no site until you start one, and Chrome then asks for that site. |
| `storage` | To remember your settings, and a Claude key until the browser closes. |
