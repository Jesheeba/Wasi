# Independent review: login + Home concepts (2026-12-30)
**Recommendation: build B (Control room), with the fixes below.** It shows the waiting work fastest, keeps the dark green
sidebar the app already has, and its plain cards suit Chat, Contacts and Settings. A looks the most refined; C is the friendliest on a phone.

## Scores (out of 10)
| Criterion | A Calm | B Control | C Warm |
|---|---|---|---|
| Sees what needs them | 8 | 9 | 7 |
| Premium and distinctive | 9 | 8 | 6 |
| Legibility | 7 | 7 | 9 |
| Phone use | 7 | 8 | 8 |
| Login clarity | 9 | 7 | 7 |
| Extends to other pages | 6 | 9 | 5 |
| Effort and risk (10 = easy) | 6 | 7 | 4 |
| **Total / 70** | **52** | **55** | **46** |

The A-B gap is small and rests on "extends to other pages", which is judgement: no other page was drawn by anyone.

## A Calm
1. Reports start low: at 1440x900 the charts are cut; at 1366x700 only the tiles show. Page is 1,712px high (B: 900px).
2. Hairlines instead of cards, and a light sidebar. Most other pages use cards, so they need restyling or Home looks foreign.
3. The open page is marked by bolder text and a small leaf at the far edge of the sidebar, with no filled row. Easy to miss.
4. Forgot password is only a sample note (`login.html`, `#forgot` handler). Team mode still shows "Forgot password?", which
   today's team login card does not have.
5. Row actions ("Open", "See why") are plain text without an underline or border, so they look less clickable than B's and C's.

## B Control
1. Phone login shows "Waiting for a person ... Example" above the form. Without the desktop chat beside it, it reads like a
   status of your login. Remove it on phones.
2. No "all caught up" state is drawn (notes only), and `?state=clear` does not exist. A quiet day would leave a large dark
   band almost empty. Design it before building.
3. Text is small: 13px for most labels, 12px tags. Raise labels to 14px on phones and in the dark band.
4. The Home page "?" help button is gone (C drops it too). The chart cannot be read with arrow keys; `charts.js` can.
5. Shortened wording loses facts: the limit is Wasi's estimate, the last day's charges can change, the Wasi plan is not
   included. "175 could not be delivered" has no "See why" link. "See all 6 steps" is missing and three done steps share a line.
6. Secondary buttons in the band have a faint outline (#2A4738 on #0A1D14, 1.7:1). The text is readable; the button shape is not.
7. At 1024px "Open these chats" wraps to two lines.

## C Warm
1. Weak priority: "7 waiting" is the first and brightest leaf; "3 need a person" comes second, and the red card pulls the eye
   away from both. Three strong shapes compete.
2. Two equal leaves suggest 7 + 3 = 10 chats. In `renderHomeAttention` an unassigned chat that needs a person is counted in both.
3. Laptop login (1366x650) is 870px high: the sign-up line is at the bottom edge and team login is below it. On a 375x667 phone,
   the team "Log in" button is cut by the bottom of the screen.
4. Longest page: 1,982px desktop, 4,107px phone. Tiles have large empty middles.
5. Purple, blue, coral, mint, round shapes and a cartoon shop look more like a consumer app than a premium business tool.
6. Large radii, 16px type and two new fonts change every dense page (chat list, tables, settings). Highest risk.

## All three
- The counts overlap (see C2). Decide the rule: leave "needs a person" chats out of "waiting for someone to pick up".
- Not drawn by anyone: tour invite, setup-assistant card, renewal banner, load error, Agent view, Instagram-only account.

## Borrow for B
- From A: names of the people waiting; "Check them, or reset your password" in the login error; the page "?" button; the full
  notes under costs and limit; "Last 30 days" comparisons that say "than the 30 days before".
- From C: the phone bottom bar (hidden inside an open chat), larger body text, the drawn "all caught up" state, underlined links.

## Method
Viewed all 8 first-screen shots per concept (full-page Home in light only), the HTML and the Home code in `app.js`. Also rendered
1366, 1024 and 360px widths, the phone menu, 90 days, and the error, team, reset and caught-up states (light theme only).
