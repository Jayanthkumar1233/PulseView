# PulseView privacy policy

Last updated: 30 December 2026

**PulseView sends nothing anywhere.** It has no server, account, analytics, advertising or remote code.

## What it reads

Only in the tab you choose, and only between pressing Record and Stop (or closing the panel):

- GET, POST and PUT requests: address, headers, body, response, status and timing.
- User actions: the kind of action, the name of the button or field, its position in the page, and the names of form
  fields. Typed values are not read from the page. If the page sends them in a request, they are part of that request.
- Uncaught page errors and address changes.

To show which tab is being inspected, it also reads the title and address of the active tab while PulseView is open.

## Where it is kept

- **Recordings** exist only in the memory of the open panel. Closing the panel deletes them.
  When you record the same site again, the recording before it is kept in memory too, to compare the two. Clear deletes both.
- **Copies:** "Copy report" and "Copy test" put text on your clipboard only when you press them. Hidden values stay hidden.
- **Settings** are saved in Chrome's local extension storage on your computer.

## What is hidden

Values of fields, headers and address parameters named like passwords, tokens, keys, secrets, cookies, sessions or card
numbers are replaced with `[hidden]` before they are stored in the panel. In Settings you can:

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
| `storage` | To remember your settings. |
