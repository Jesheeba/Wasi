---
{
  "title": "Cross-Origin-Opener-Policy and OAuth popups: fix a null opener",
  "description": "Cross-Origin-Opener-Policy same-origin cuts an OAuth popup off from your page. See why, the helmet fix, and how to confirm it with curl and DevTools.",
  "slug": "cross-origin-opener-policy-oauth-popup",
  "cluster": "integrations",
  "primary_keyword": "cross-origin-opener-policy oauth popup",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {"title": "MDN: Cross-Origin-Opener-Policy", "url": "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Opener-Policy"},
    {"title": "MDN: Window.opener", "url": "https://developer.mozilla.org/en-US/docs/Web/API/Window/opener"},
    {"title": "MDN: Cross-Origin-Embedder-Policy", "url": "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Embedder-Policy"},
    {"title": "MDN: Cross-Origin-Resource-Policy", "url": "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Resource-Policy"},
    {"title": "HTML Standard: browsing contexts and cross-origin opener policies", "url": "https://html.spec.whatwg.org/multipage/browsers.html"},
    {"title": "helmet README (default headers and options)", "url": "https://github.com/helmetjs/helmet"},
    {"title": "nginx: ngx_http_headers_module (add_header, always)", "url": "https://nginx.org/en/docs/http/ngx_http_headers_module.html"},
    {"title": "Meta: Embedded Signup implementation (message event listener)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "Why is window.opener null in my OAuth popup?", "a": "Most often the page that opened the popup sends Cross-Origin-Opener-Policy: same-origin. The browser then puts the cross-origin popup in a new browsing context group and severs the reference between the two windows."},
    {"q": "Which COOP value works with OAuth and payment popups?", "a": "same-origin-allow-popups. MDN describes it as the relaxed form of same-origin for pages that need to open and keep a reference to trusted cross-origin documents, such as an OAuth or payment service."},
    {"q": "Does helmet set Cross-Origin-Opener-Policy by default?", "a": "Yes. helmet's README lists Cross-Origin-Opener-Policy: same-origin among its default headers, so a plain app.use(helmet()) sets it on every response."},
    {"q": "Do COEP or CORP break OAuth popups?", "a": "Not directly. COEP controls which cross-origin subresources your page may load and CORP controls who may load your resources; neither governs window.open or the link between a page and its popup."}
  ]
}
---
If an OAuth or login popup finishes but your page never receives its `postMessage`, or `window.opener` is `null` inside the popup, check the `Cross-Origin-Opener-Policy` header on the page that opened it. A value of `same-origin` makes the browser place the cross-origin popup in a separate browsing context group and cut the link between the two windows. Set `same-origin-allow-popups` on the opener page instead.

> **Key takeaways**
> - COOP `same-origin` severs the reference between your page and a cross-origin popup, silently.
> - helmet sends `Cross-Origin-Opener-Policy: same-origin` by default, so `app.use(helmet())` is a common source.
> - `same-origin-allow-popups` is the value meant for OAuth and payment popups.
> - COEP and CORP control resource loading, not popups.

## What does the problem look like?

The popup itself behaves normally. The user signs in, picks an account, approves permissions and reaches the last screen. Back on your page, nothing happens:

- your `window.addEventListener('message', ...)` handler never fires;
- in the popup's DevTools console, `window.opener` returns `null`;
- nothing in either console points at the cause;
- it fails the same way for every user and every machine, because the cause is a header your server sends.

Flows that report back by `postMessage` are hit hardest. Meta's WhatsApp Embedded Signup is one: its implementation guide has the opener listen for `message` events from a Facebook origin with `type` `WA_EMBEDDED_SIGNUP`, including a `FINISH` event when the business completes the flow. If the opener is cut off, those events never arrive, even though the business did everything right in the popup.

## Why does COOP same-origin cause it?

MDN describes `Cross-Origin-Opener-Policy` as the header that decides whether a document opened with `Window.open()` joins the opener's browsing context group or a new one. When it is a new group, "any references between the new document and its opener are severed". MDN adds that a document opened into a new group "can't access it using `window.opener`".

With `same-origin`, your page only shares its group with same-origin documents. A popup on `facebook.com` or `accounts.google.com` is cross-origin, so the browser gives it a fresh group. The popup still loads and runs. It simply has no window to send messages back to. MDN's page on `window.opener` says it directly: a `Cross-Origin-Opener-Policy` of `same-origin` prevents setting `opener`, so the property stays `null`.

The four COOP values, as MDN lists them:

| Value | What it does | OAuth popups |
| --- | --- | --- |
| `unsafe-none` | Shares the group with any document. The default when no header is sent | Work, but no isolation |
| `same-origin-allow-popups` | Like `same-origin`, but popups opened with `Window.open()` stay in the group if they send `unsafe-none` | Work |
| `same-origin` | Shares the group only with same-origin documents using COOP | Cut off |
| `noopener-allow-popups` | The page itself always opens in a new group; used to isolate same-origin documents | Not the tool for this case |

## Where does the header come from?

Often from a security middleware you added for other reasons. helmet's README lists `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Resource-Policy: same-origin` among the headers it sets by default; `Cross-Origin-Embedder-Policy` is not set by default. If you add helmet and switch off only its Content Security Policy, COOP stays at `same-origin` without anyone having chosen it.

Hosting configurations can add the header too. Check every layer that serves your HTML: the app, a reverse proxy and a CDN rule.

## How do you fix it?

Set the opener page's COOP to `same-origin-allow-popups`. MDN describes it as the relaxation of `same-origin` for pages that need to "open and retain a reference to trusted cross-origin documents", giving OAuth and payment services as the example.

With helmet in Express:

```js
const helmet = require('helmet');

app.use(helmet({
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
}));
```

The option shape is the one in helmet's README. You keep the main protection `same-origin` gave you: according to MDN's table, a cross-origin page that opens yours still gets a separate browsing context group. Avoid `crossOriginOpenerPolicy: false` unless you have a reason: it drops the header altogether, which leaves you on the browser default, `unsafe-none`.

If nginx serves your pages:

```nginx
add_header Cross-Origin-Opener-Policy "same-origin-allow-popups" always;
```

The `always` flag adds the header to every response code, not only to the success and redirect codes nginx lists. Watch nginx inheritance: a `location` block that has any `add_header` of its own does not inherit this line from the `server` block, so put it in the block that serves your HTML.

COOP is read from the document the user navigates to, so the header must be on the HTML page that calls `window.open()` or the provider's login function, not only on your API responses. If a static host or CDN serves that HTML, set it there.

There is one condition you cannot set yourself. Under `same-origin-allow-popups`, MDN says a popup joins your page's group only if the popup's document has a COOP value of `unsafe-none`, which is also what no header means. If a page in the provider's flow sends `same-origin` or `same-origin-allow-popups`, the link breaks again, and only the provider can change that. If `window.opener` is still `null` after your fix, open the popup's own DevTools and read its response headers before changing anything else.

Fixing the header restores the channel, so keep checking `event.origin` in your message listener before you trust the data. Meta's sample code returns early unless the origin ends with `facebook.com`; comparing against the exact origins you expect, such as `https://www.facebook.com`, is stricter.

## How do you confirm the fix?

From a terminal, ask for the headers of the page that opens the popup:

```bash
curl -sI https://app.example.com/onboarding | grep -i '^cross-origin'
```

You want to see:

```
Cross-Origin-Opener-Policy: same-origin-allow-popups
Cross-Origin-Resource-Policy: same-origin
```

`-I` sends a HEAD request. If your server answers HEAD differently from GET, use `curl -s -D - -o /dev/null <url>` to see the headers of a real GET.

In the browser:

1. Open DevTools on your page, go to the Network tab and reload.
2. Click the first request, the document itself, and read **Response Headers**.
3. Start the login, then open DevTools inside the popup and type `window.opener`. It should no longer be `null`.

Reload the opener page after deploying. The HTML standard derives a document's opener policy from the response headers that loaded it, so a tab opened before the change still carries the old policy.

## What about COEP and CORP?

They sound related and they often arrive together, but neither one controls popups.

**Cross-Origin-Embedder-Policy** governs loading cross-origin subresources requested in `no-cors` mode, including iframes. MDN's page does not mention popups at all. It matters in one case: cross-origin isolation, which features such as `SharedArrayBuffer` need, requires COEP `require-corp` or `credentialless` together with COOP `same-origin`. A page that needs that isolation cannot also keep a reference to an OAuth popup, so run the login from a different page.

**Cross-Origin-Resource-Policy** tells browsers which sites may load your resources, such as images and scripts, through `no-cors` requests. helmet's default `same-origin` can stop another site from embedding your images, but MDN's page says nothing about windows or navigation, and it has no effect on `window.open()` or `postMessage`.

## How does Wasi set this header?

Wasi's onboarding opens Meta's Embedded Signup in a popup, so its Express server uses helmet with `crossOriginOpenerPolicy` set to `same-origin-allow-popups`, the same COOP setting as the snippet above. The flow is described for business owners in [how to get the WhatsApp Business API in India](/blog/get-whatsapp-business-api-india), and you can see it by [creating a Wasi account](/marketing/signup.html).

A popup that reports back is only half of a safe login flow. The other half, checking the `state` value and matching the redirect URI, is covered in [OAuth state parameter and redirect URI](/blog/oauth-state-parameter-redirect-uri).
