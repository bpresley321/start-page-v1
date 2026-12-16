# Start page

A personal start page: editable link groups, tasks, live weather for any city, and live headlines from RSS feeds.
No dependencies, no build step.

## What is in here
- `index.html` is the whole page. Links, groups, tasks, city and text size save in the browser (localStorage). Settings has a copy-and-paste backup.
- `api/news.js` fetches an allowed RSS feed and returns headlines. Feeds are listed in `lib/feeds.js` (NYT and Fort Worth Report). Add a feed by adding a line there, then a card name in `NEWS` in `index.html`.
- `api/weather.js` looks up a city with Open-Meteo (free, no key) and returns current conditions plus a 5-day forecast.
- `lib/` holds the RSS parser and weather helpers. `test/` has tests: `npm test`.

## Layout
Column 1 is icon links, tasks and weather. Column 2 is news (6 stories per feed). Column 3 is your link groups. Column 4 is spare. In Edit mode each group has a Column picker and an icons/list toggle.

## Header photo
The banner is a drawn mountain illustration. To use your own photo, add a file named `header.jpg` (a wide image, about 2000 px across) next to `index.html`. It replaces the illustration automatically.

## Deploy on Vercel (works from an iPad)
1. In Safari, sign in at vercel.com with GitHub.
2. Add New, then Project, then pick `start-page-v1`.
3. Leave every setting at its default and press Deploy.
4. Open the new address and use Share, then Add to Home Screen.

Every push to the main branch redeploys automatically.

## Sync across devices
`api/data.js` saves the page's data (links, groups, tasks, settings) in an Upstash Redis database so every device shows the same page.
- Vercel needs the Upstash Redis database connected to the project (it supplies `KV_REST_API_URL` and `KV_REST_API_TOKEN`, or the `UPSTASH_REDIS_REST_*` equivalents) and a passcode in an environment variable named `HOME_PASSWORD` (`SYNC_PASSCODE` also works). Redeploy after adding variables.
- On each device, open Settings, type the passcode, and tap Connect sync. It is remembered on that device.
- The newest change wins. A device that has never synced adopts what is already saved, so connect the device with your best links first.
- Without a passcode on a device, the page works as before, saving only in that browser.

## Weather tabs
The Weather card has one tab per city (up to 6). Tap a tab to switch, **+** to add a city (use `City, ST`), and in Edit mode tap **×** on a tab to remove it. The list syncs with everything else; each city's forecast is cached for 5 minutes.

## Google sign-in
Until the three settings below exist, the page uses the sync passcode as before. Once they're set (and the project redeployed), the page shows a "Sign in with Google" screen, only the emails in `ALLOWED_EMAILS` can get in, the passcode stops working, and sync uses the sign-in instead. A sign-in lasts 60 days per device.

1. console.cloud.google.com → create a project → **Google Auth Platform** → Get started: app name, your email, Audience **External**. Under **Audience**, add your Gmail as a test user.
2. **Clients** → Create client → *Web application* → Authorized redirect URI: `https://YOUR-SITE/api/auth/callback` (Settings on the page shows the exact address). Copy the client ID and secret.
3. Vercel → project → Settings → Environment Variables: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAILS` (your Gmail). Then Deployments → Redeploy.

Only the `openid email` scopes are requested, so Google's app verification isn't needed. Moving to a new domain later: add its callback address as another redirect URI.

## Calendar
The Calendar card (top of column 4) shows the next 7 days from up to 9 calendars, only when you're signed in with Google.
In Google Calendar (on a computer): Settings → pick the calendar → **Integrate calendar** → copy the **Secret address in iCal format** (your own calendars) or **Public address in iCal format** (public ones). Then in Vercel add `CALENDAR_1`, `CALENDAR_2`, … with those addresses and redeploy. The card uses each calendar's own name; to use a different one, write `Name|address`.
Calendars are re-read every 10 minutes. Repeating events, cancellations and moved events are handled.

## Daily backups
The first save each day copies your page as it stood (start of that day) to a backup kept 31 days. Settings → Daily backups lists them; Restore replaces your page on every device. A restore first saves the current page as "Just before the last restore", so it can be undone.

## Purgatory snow report
The webcam card shows new snow, base, season total, lifts and trails, read from purgatory.ski's conditions page every 15 minutes (lib/snow.js). Off-season, or if the resort changes its page, the card says so and the Full report link still works.

## Storm risk badge
The Weather card shows the Storm Prediction Center's severe-weather outlook (today and tomorrow) for the open city tab, from SPC's categorical outlook GeoJSON (lib/storm.js). It refreshes with the weather; tapping it opens SPC's outlook page. US cities only.

## Monitoring tab
`#monitoring` shows a Conditions table from `/api/monitor` (lib/monitor.js), refreshed every 10 minutes and whenever the open weather city changes. The tab shows a count of yellow/red rows.
| Row | Source | Green / yellow / red |
| --- | --- | --- |
| NWS alerts (open weather city) | api.weather.gov active alerts | none / watch or advisory / warning |
| Storm risk (open weather city) | SPC Day 1–2 categorical outlook | ≤ Marginal / Slight / Enhanced+ |
| Lake Weatherford | waterdatafortexas.org (30-day CSV; page title as fallback) | ≥ 80% / 50–80% / < 50% |
| Air quality, DFW | Open-Meteo US AQI (model) | ≤ 50 / 51–100 / > 100, now or next 24 h |
| DFW airport | FAA NAS status (nasstatus.faa.gov) | no delays / arrival-departure delays or closure / ground stop or delay program |
| UV index (open weather city) | Open-Meteo forecast (today's max; tomorrow's after 5 PM) | max < 6 / 6–7 / 8+ |
| SPY | Yahoo Finance chart data (Stooq daily CSV as fallback), delayed | up or down < 1% / down 1–2.5% / down > 2.5% on the day |
| Pentagon Pizza Index ("Pizza" pill) | pizzint.watch `/api/dashboard-data` (their terms allow their API endpoints with reasonable rate limiting; page scraping is not allowed), `defcon_level` 1–5 | DOUGHCON 4–5 / 3 / 1–2; gray when PizzINT has no fresh data |

## Shopping watches
Monitoring tab → Shopping: paste a product link (optionally a target price). `/api/price` (signed-in only) reads the price from the page's schema.org Product data, then price meta tags, then Shopify's product JSON. Prices are re-checked every 3 hours while the page is open on any device; the list (with first, lowest and current price) syncs like your links. Green = at or below target, yellow = below the price when added, gray = out of stock or the store blocked the check. Home shows only the green/yellow ones.

## Header photo
Settings → Header photo: **NASA picture of the day** (default) or **Mountains** (header.jpg). `/api/apod` returns the newest Astronomy Picture of the Day image from the past week (video days and NASA's "NASA Science" stand-in entries are skipped; if the API has none, it reads the classic apod.nasa.gov/apod/apYYMMDD.html pages), cached 2 hours; `?debug=1` shows what NASA sent; the title and credit link to NASA's page. Set `NASA_API_KEY` in Vercel (free at api.nasa.gov) to avoid the shared DEMO_KEY limits. If NASA can't be reached, the mountain photo stays.

## Function count
Vercel's Hobby plan allows 12 serverless functions per deployment. Sign-in is one function (`api/auth.js`, with `vercel.json` rewriting `/api/auth/login|callback|me|logout` to it; the handlers live in `lib/handlers/`). Put new server code in an existing function or `lib/` where possible. Current count: **11** (`apod`, `auth`, `calendar`, `data`, `monitor`, `news`, `price`, `rides`, `snow`, `sports`, `weather`). Folded-in extras: cycling → `/api/sports?cycling=1`, Unsplash → `/api/apod?source=unsplash`, packages → `/api/price?pkgs=`, Strava week totals → `/api/rides` (`strava-week`).

### Unsplash option
Settings → Header photo → **Unsplash photo of the day**, with your own search words (default "mountains landscape"). One landscape photo per search per day, cropped by Unsplash to banner shape; the caption credits the photographer and Unsplash and links to the photo (their attribution rules), and the page reports the use to Unsplash as their guidelines ask. Needs `UNSPLASH_ACCESS_KEY` in Vercel (free: unsplash.com/developers → New Application → Access Key). Served by the same function as the NASA picture (`/api/apod?source=unsplash`), so it doesn't add a function.

## Cycling card
Column 4, between Calendar and Sports. Men's road racing from Wikipedia (free, no key): the season pages "<year> UCI World Tour" (dates + podium) and "<year> UCI ProSeries" (dates + winner) for the next 4 races, and each finished race's own page for its final standings (top 10 on most pages; up to 30 read when listed), from which riders marked (USA) are shown. Served by `/api/sports?cycling=1` (lib/cycling.js), cached 3 hours. ProCyclingStats-based Apify scrapers were tried and are blocked (HTTP 403), so they are not used.

## Rides tab (Frenwind)
The third tab, **Rides**, holds Frenwind: it ranks routes by how kind the wind is on each day and at each start time.
- `frenwind/index.html` is the whole page (its own styles and script). The start page loads it in a frame the first time you open the tab, so Home and Monitoring are untouched. It also works on its own at `/frenwind/`.
- `api/rides.js` is one function for everything Frenwind needs from the server (the free plan allows 12 functions, so Strava sign-in will be added here as more actions, not as new files). `?action=wind&city=Fort Worth, TX` returns 7 days of hourly wind, sunrise and sunset from Open-Meteo.
- Routes: made-up samples, and your Strava ride history (GPX upload was removed for now).
- The city is remembered in that browser. No ride data is stored on the server.

### Strava (Rides tab)
Add two Vercel environment variables, then redeploy: `STRAVA_CLIENT_ID` and `STRAVA_CLIENT_SECRET` (from strava.com/settings/api).
The app's Authorization Callback Domain must be the site's domain (no https://, no path). Tokens are stored server-side in Redis; the
page only receives grouped route summaries. Actions live in `api/rides.js` (`strava-login`, `-callback`, `-status`, `-rides`, `-route`, `-disconnect`).

## This week row (Home, top of column 4)
Two half-width boxes. **This week**: rides and runs since Monday 00:00 Central with miles, from `/api/rides?action=strava-week` (a read-only action added next to Frenwind's Strava actions; it reuses Frenwind's stored Strava connection, counts private activities too, cached 15 minutes). **Tasks done**: tasks checked off since Monday, from `doneLog` in the synced data (unchecking removes the count; deleting a checked task keeps it).

## Goals card (Home, column 1 under Tasks)
Aspirational goals, one line each, saved and synced with the rest of the page (`goals` in the saved data).
- **Steps** goals show a ladder of dots (default: Idea → Built → Shared → First user → First $). Tap the next dot to fill it; tap the last filled dot to undo.
- **Dollars** / **Number** goals show a bar toward a target. Tap the amount to type a new total.
- The small "12d" is days since the goal last moved. A goal with a "why" line shows it when you tap its name.
- When a goal is complete a **Mark done** button appears; done goals leave the list and are counted in the header. In Edit mode you can add, rename, change the type or steps, set the target, reorder, reopen or delete goals.

The second box in the This week row is **Top goal**: the first open goal on the Goals card (reorder in Edit mode to change it), with its dots or bar. Tasks done now sits as the third line of the This week box.

## Packages (Monitoring tab; Home pill only when something is happening)
Paste a UPS, FedEx or USPS tracking number (optional label) on the Monitoring tab. Statuses come from Track123 (free up to 50 shipments/month) through `/api/price?pkgs=…` (signed-in only, folded into the price function to stay under Vercel's 12-function limit) and are cached in Redis for 2 hours (`startpage:pkg:<no>`; registration remembered in `startpage:pkgreg:<no>`).
- Home shows a pill in the Shopping sticker row only when a package is **out for delivery**, **ready for pickup**, has a **problem** (orange), or was **delivered today** (faded). Several at once combine ("📦 2 out for delivery").
- Delivered packages drop off the list the next day. Tap a package to open the carrier's tracking page.
- **Rename** next to each package lets you change its name (Enter or Save to keep it, Esc to cancel; leave it blank to go back to the carrier + last digits).
- Setup: create a Track123 account, copy the API key (Developers › API) into Vercel as `TRACK123_API_KEY`, redeploy. `/api/price?pkgs=<number>&debug=1` shows Track123's raw reply.

## Working on this repo (notes for Claude chats)
- **Always `git pull` first**, and only one chat changes the repo at a time. Run `npm test` before pushing; keep this README current.
- **Two chats share the repo.** The Frenwind chat owns the Rides tab: `frenwind/`, `api/rides.js`, `lib/handlers/rides-*.js`, `lib/strava.js`, `lib/polyline.js`, `lib/redis.js` (it merges through PR branches). Main-page chats handle everything else; the read-only `strava-week` step in `rides-strava.js` was added from the main-page side.
- **Stay at or under 12 functions** (see Function count).
- **Layout:** fit as much as possible on one screen without scrolling; four columns on Home (weather/pills/snow/tasks/goals · news · links · this-week/calendar/cycling/sports). Ben mostly uses an iPad.
- **When asked for ideas or a mockup first, don't build** until told to.
- **Data sources:** use official APIs and feeds; never work around bot blocking or a site's terms (no proxies or disguised traffic). This ruled out REI, ProCyclingStats and RV Trader scraping.
- **Saved data:** page state in Redis `startpage:state` (+ daily `startpage:backup:YYYY-MM-DD`), packages cache `startpage:pkg:*`/`startpage:pkgreg:*`, Frenwind keys `frenwind:*`. Local migration flags `m1`–`m8` in the saved state.

### Vercel environment variables
| Variable | Used for |
|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAILS` (or `ALLOWED_EMAIL`) | Google sign-in and calendar |
| `SESSION_SECRET` | optional; signs the sign-in cookie (derived from the client secret if unset) |
| `APP_URL` | optional; forces the site address used for sign-in redirects. **If set, update it when moving to a custom domain** (or remove it so the visited address is used). |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`) | Upstash Redis: sync, backups, caches |
| `SYNC_PASSCODE`, `HOME_PASSWORD` | older passcode sync / page lock |
| `NASA_API_KEY`, `UNSPLASH_ACCESS_KEY` | header photo |
| `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` | Rides tab and This week row |
| `TRACK123_API_KEY` | Packages |

### Ideas on hold
- **Custom domain:** for.fun turned out to be registry-premium (~$2,500). Candidates: a `.app` (≈$14/yr renewal at Cloudflare) or `.fun` (≈$30/yr) such as type2, itsall, sidequests, mostly. Setup: add the domain in Vercel → Settings → Domains; DNS record at the registrar (on Cloudflare, set it to **DNS only**); add `https://<domain>/api/auth/callback` to the Google OAuth client; check `APP_URL`; Strava's callback domain (Frenwind chat).
- **Raspberry Pi tunnel (revisit late December):** one Cloudflare Tunnel (needs a domain on Cloudflare) or Tailscale Funnel to a Pi running PiAware and go2rtc. Vercel fetches with a service token/secret and the page shows a planes card or pill and camera stills. Tapo cameras must be plug-in models (battery ones lack RTSP). Never expose RTSP directly.
- **Morning brief:** a Claude scheduled task reading Gmail/Calendar, linked from the page (Gmail on the site itself is restricted by Google).
- **RV listings (Winnebago Solis 59PX, Airstream Rangeline):** use RV Trader's own saved-search alerts; scraping is blocked.
- **Goals:** top-goal box is live; Stripe/Gumroad auto-fill for income goals if a product starts selling.
