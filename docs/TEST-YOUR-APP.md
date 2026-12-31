# Testing PulseView with your own full-stack app

1. Start your backend and frontend as usual.
2. Open the frontend, open PulseView, and choose **Reload page and record**.
3. Use the app. Go through this list:

| Do this | PulseView should show |
|---|---|
| Click something that loads data | The click, its GET, and "Link: proven" |
| Delete something | The DELETE, then the refresh |
| Choose **Light recording** and allow the site | Requests with status and time, and no debugging bar. If your API is on another host, add it in Settings first |
| Save or create something | The POST or PUT, then the refresh, and which values changed |
| Submit a form with a missing field | Which field stopped it, from the browser or the server |
| Sign in with a wrong password | 401 with the server's message, and no password anywhere |
| Stop the backend and click again | "Connection refused" and the port |
| Open an action with **Explain** | Which values one request passed to the next, and which chain decided the wait |
| Change your code, choose **Stop**, then **Record again**, and repeat the same clicks | Dashboard, "Compared with your last recording": what behaves differently |
| Press **Copy as test** in the Timeline | A Playwright test. Fill in what you typed, because PulseView never records it |
| Rename a field in a backend response and load it again | API tab: a breaking change |
| Double-click a save button | Dashboard: "was sent 2 times within a second" |
| Close the panel and open it again | The recording under **Saved recordings** |
| Open a request, choose **Mock or delay**, status 500, and use the page | How your page handles the failure |
| Use the page for a minute and open **Speed** | Your APIs from slow to fast, and where the time goes |
| Leave the page idle for a minute | Polling under Background, not under your last click |

If a link says "likely, by timing" after a reload, note the button and the library that sends the request.

## Spring Boot

Spring hides the reason for an error by default. For development, add this to `application.properties` (Spring Boot 4):

```properties
spring.web.error.include-message=always
spring.web.error.include-binding-errors=always
```

In Spring Boot 3 the names start with `server.error` instead of `spring.web.error`. Do not use these in production.

**CORS:** if the React dev server (5173 or 3000) and Spring (8080) use different ports, Spring must allow the frontend's
origin. When it does not, PulseView shows "blocked by CORS" and the origin to allow. With Spring Security, CORS has to be
enabled there too, or the preflight request is rejected first.

## A working example

`examples/fullstack` has a React app and a Spring Boot server that cause every situation above.

```
cd examples/fullstack/backend  && mvn package && java -jar target/shop.jar
cd examples/fullstack/frontend && npm install && npm run dev
```

Then open http://localhost:5173.
