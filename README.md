# danaquinleyprojects

My personal site, plus a home for random projects.

Live at **(your-domain).com** — deployed on Cloudflare Pages.

## Structure

```
.
├── index.html         # homepage (project grid)
├── cancun-2026/       # static trip hub for Cancún 2026 (retired)
├── cocktail-bar/      # React + Vite app (TheCocktailDB + IBA classics)
├── gifts/             # React + Vite app: Christmas gift ideas & spending
├── public/            # files copied to the site root at build time
│   └── _redirects     # SPA fallback for cocktail-bar routes
├── build.js           # assembles dist/ for Cloudflare Pages
└── package.json
```

## Local development

The homepage and `cancun-2026/` are pure static files — open them in a browser.

The cocktail bar runs as a Vite dev server:

```bash
cd cocktail-bar
npm install
npm run dev
```

## Production build

To assemble the full site into `dist/`:

```bash
npm install            # one-time, from the repo root
npm run build
```

`build.js` does the orchestration: copies the homepage and the trip hub
in as-is, installs the cocktail-bar deps if needed, and builds it with the
`/cocktail-bar/` base path so all assets and routes resolve correctly.

## Deploying to Cloudflare Pages

Cloudflare Pages is configured to:

- **Build command:** `npm run build`
- **Build output directory:** `dist`
- **Root directory:** `/`

That's all it needs. Push to `main`, Cloudflare picks it up, runs the
build, and serves `dist/`.

## Adding a new project

1. Create a new folder at the repo root (e.g. `my-thing/`).
2. If it's static HTML, add a copy step in `build.js`.
3. If it's a Vite app, follow the cocktail-bar pattern — set `base` in
   its `vite.config.js`, pass `basename` to React Router, and add a
   `cpSync` block in `build.js`.
4. Add a card to `index.html`.

## Nightstand reading hub

`/nightstand/hub` is one list of books across devices (Wishlist, Owned · TBR,
Reading, Finished, DNF). It's stored in Workers KV under `ns:hub` and is the
only book store: the Shelf, Match, Roulette, Insights and Releases pages all
read from it (`LibraryContext` is a compatibility layer over `HubContext`).

- **Saving:** the app queues changes and sends them through `POST /api/hub/batch`
  about once a second, because KV allows roughly one write per second per key.
- **StoryGraph import** (`/nightstand/import`): new books land on the shelf
  matching their StoryGraph status and count as already synced everywhere.
  Books already in the hub only move forward (e.g. to Finished), never back.
- **Libby:** wishlist books show Sacramento Public Library ebook/audiobook
  availability and the hold wait. A daily cron (`triggers.crons` in
  `wrangler.jsonc`) re-checks the 40 stalest wishlist books.
- **Up next:** the first hub tab is your reading queue, in order. Tap
  "+ Up next" on any Owned · TBR or Wishlist book, reorder with ▲▼, and
  "Start reading" moves it to Reading (which drops it from the queue).
  Stored as `book.upNext` (rank 1…n).
- **TV / movie adaptations:** TBR, Wishlist and Up next books are looked up on
  Wikidata from the browser (films/series "based on" the book or its series),
  re-checked every two weeks, and saved as `book.screen`. Projects still in
  development are often missing there, so each book also takes a manual entry
  (`book.screenManual`), which wins. Sort a shelf by "Adaptation coming
  soonest" to read those first.
- **Paste a list** (`/nightstand/import`): paste kobo.com My Books pages as-is (each book is shelved by its Kobo status: Unread → Owned · TBR, Finished → Finished, Buy Now skipped), or a plain list, one book per line (e.g. Kobo's My
  Books page copied out of the browser). Each line is looked up for covers and
  ISBNs, then previewed before adding; Wishlist books move forward to Owned.
- **Sync checklist:** each book shows which services still need updating
  (Kobo wishlist, StoryGraph, Margins, Must Read). Tap a chip to open that
  service, then tap ✓ once it's done.
- **Auth:** API calls need `Authorization: Bearer <NS_TOKEN>`. Set it once with
  `npx wrangler secret put NS_TOKEN`.
- **Phone adds:** opening `/nightstand/hub?q=<title, ISBN, or link>` pre-runs a
  search. An iOS Shortcut in the Share Sheet can open that URL.

Local dev: put `NS_TOKEN=anything` in `.dev.vars` (gitignored), run
`npm run build && npx wrangler dev` from the repo root, then `npm run dev` in
`nightstand/`. Vite proxies `/api` to port 8787.

## Gift Ledger

`/gifts` is a React + Vite app for Christmas gifts: people or couples (grouped
as Family, Friends…), year-round ideas, what's bought for each season, and an
"On hand" pool of bought gifts with no one assigned yet. Spending per person is
compared against the group average (or an optional per-person budget).

It's private, using the same `NS_TOKEN` key as the Nightstand hub. Data is one
document in KV (`gifts:state`), saved through `/api/gifts/state` with a
revision check, like Base Camp.

## Retiring a project

Move its card from the `#projects` grid to the `#retired` grid in
`index.html` and bump both section counts. Leave the folder and build step
in place so old links keep working.
