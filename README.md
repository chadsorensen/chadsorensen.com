# chadsorensen.com

Portfolio site for Chad Sorensen, a frontend developer based in Portland, Oregon.

Built with Vue 3 (`<script setup>` + TypeScript) and Vite. No runtime dependencies beyond Vue.

## Development

Requires Node 22.12+ (see `.nvmrc`).

```sh
npm install
npm run dev        # local dev server at http://localhost:5173
npm run build      # type-check and build to dist/
npm run preview    # serve the production build locally
```

## Project structure

```
api/shopper.ts             Vercel function backing /shopper (Upstash Redis)
shared/shopper.ts          types + validation shared by the API and the page
shopper/index.html         /shopper entry (second Vite page)
src/shopper/               Shopper app: ShopperApp.vue, useShopperList.ts, api.ts
api/dibs.ts                Vercel function backing /dibs (Upstash Redis)
shared/dibs.ts             types + validation shared by the API and the page
dibs/index.html            /dibs entry (third Vite page)
src/dibs/                  Dibs app: DibsApp.vue, useDibs.ts, api.ts
api/mise.ts                Vercel function backing /mise (Upstash Redis)
shared/mise.ts             recipe types, validation, scaling and parsing
mise/index.html            /mise entry
src/mise/                  Mise app: MiseApp.vue, RecipeView.vue, RecipeForm.vue, useMise.ts, api.ts
scripts/seed-dibs.mjs      one-time import of starter lists (data file is gitignored)
api/_preview.ts            finds a product photo from a gift link (og:image / JSON-LD)
scripts/fill-dibs-images.mjs  backfills photos for gifts that don't have one
src/
  App.vue                  page layout
  components/              one component per section + SiteNav
  composables/             useActiveSection (nav highlighting), useInView (reveal on scroll)
  data/works.ts            portfolio entries — edit this to add/remove projects
  assets/img/              project and profile images
  styles/main.css          tokens, base styles, shared reveal animations
```

### Adding a project

1. Drop a square image (500×500 or larger) in `src/assets/img/`.
2. Import it at the top of `src/data/works.ts` and add an entry to the `works` array.

## Shopper (/shopper)

A shared grocery list. Items are stored in Upstash Redis via `api/shopper.ts` and
protected by a passphrase; the page polls every 5s so everyone sees the same list.

### One-time setup (Vercel dashboard)

1. **Storage → Create → Upstash for Redis** (free tier) and connect it to this project.
   This adds the `KV_REST_API_URL` / `KV_REST_API_TOKEN` env vars automatically.
2. **Settings → Environment Variables**: add `SHOPPER_PASSPHRASE` (Production + Preview).
3. Redeploy.

### Local development

`npm run dev` serves the pages but not the API. To run both:

```sh
npx vercel link
npx vercel env pull .env.local
npx vercel dev
```

## Dibs (/dibs)

Shared family gift lists. Each list (one per person + occasion) holds gift ideas
with product links. Family members open it with a passphrase, enter their name,
and tap **Dibs** to claim a gift, then **Mark bought** once it's ordered, so no
one doubles up. Same sync model as Shopper: optimistic updates, 5s polling,
data in two Redis hashes (`dibs:lists`, `dibs:items`).

Product photos: when a gift is added or its link changes, the API tries to
read the store's preview image. Big retailers (Amazon, Walmart, URBN) often
block server requests, so anyone can paste a photo link by hand in the edit
form; hand-pasted photos are never replaced automatically. To backfill photos
from your own machine (home connections get blocked less):
`node --env-file=.env.seed scripts/fill-dibs-images.mjs` (Node 23.6+).

### One-time setup

1. Uses the same Upstash Redis store as Shopper (no new storage needed).
2. **Settings → Environment Variables**: add `DIBS_PASSPHRASE` (Production + Preview).
3. Redeploy.
4. Optional, load the starter lists:
   `npx vercel env pull .env.local && node --env-file=.env.local scripts/seed-dibs.mjs`

## Boxing Day Bowl-a-thon (/boxing-day-bowl-a-thon/)

Public sign-up sheet for the 42nd Annual Boxing Day Bowl-a-thon (Sat Dec 26, 2026,
Milwaukie Bowl). Plain HTML/CSS/JS page (no Vue): `boxing-day-bowl-a-thon/`.
The only image is `assets/header.webp` (title + ball art); everything else is live
text, CSS and inline SVG.

Guests enter name(s) and party size. No passphrase. Sign-ups live in one Redis
hash (`bowlathon:2026:signups`) keyed by the lowercased name, so signing up again
with the same name updates that party's size. Entries saved from a browser get an
Edit pill there; any name in the list can be tapped to rename, change size, or remove (after a confirm dialog). Abuse guards: honeypot field,
15 posts per IP per 10 minutes, 400-row cap. The page polls every 20s.

- `api/bowlathon.ts`: Vercel function (`GET` list; `POST { names, party, from? }` saves/renames, `POST { op: 'remove', names }` removes)
- `shared/bowlathon.ts`: types + validation
- Uses the same Upstash Redis store as Shopper and Dibs (no new env vars).
- To remove an entry, delete its field from the hash in the Upstash console.

## Mise (/mise/)

The family recipe box, built for a phone propped up in the kitchen. Search by
name or ingredient, filter by tags, scale servings (amounts print as kitchen
fractions), tick off ingredients and steps as you go, and keep the screen awake
while cooking. Same sync model as Shopper and Dibs, with a version counter so
polls skip the download when nothing changed.

- `api/mise.ts`: Vercel function (`GET ?since=N` state, `POST { op, ... }` add/update/remove)
- `shared/mise.ts`: recipe types, validation, quantity parsing and scaling, ingredient text parsing
- `src/mise/`: MiseApp.vue (list, unlock, router), routes.ts (clean URLs), RecipeView.vue (cook view), RecipeForm.vue, useMise.ts, api.ts
- URLs: `/mise/<recipe-slug>`, `/mise/<slug>/edit`, `/mise/plan`, `/mise/new`, and `/mise/r/<id>` (always works; redirects to the slug). Slugs come from titles, so a rename changes the URL. `vercel.json` rewrites `/mise/*` paths without a file extension to `/mise/index.html`; a small plugin in vite.config.ts does the same for `vite dev`/`preview`. Old `#/…` links redirect.
- Data: Redis hashes `mise:recipes` and `mise:plan` plus a `mise:version` counter, in the same Upstash store

Meal plan (`/mise/plan`): put recipes on the next 7 days (from a recipe's **Plan it** or the plan page).
**Shop for the week** / **Shop for this** combines and scales the ingredients, starts pantry staples
unticked, rounds whole items up, and writes the rest straight into Shopper's `shopper:items` hash
(skipping anything already on the list). Plan entries older than 21 days are dropped.

Two passphrases give two roles: editors can add and change recipes, viewers can
only read. Ingredients are typed one per line ("1 1/2 cups flour, sifted"); a line
ending in ":" starts a section.

### One-time setup

1. Uses the same Upstash Redis store as Shopper (no new storage needed).
2. **Settings → Environment Variables**: add `MISE_EDIT_PASSPHRASE` and `MISE_VIEW_PASSPHRASE` (Production + Preview).
3. Redeploy.
4. Optional, load recipes from `scripts/mise-seed.jsonl` (gitignored; skips titles already there).
   It goes through the live API, since Vercel won't export the Upstash secrets:
   `MISE_EDIT_PASSPHRASE='…' node scripts/seed-mise.mjs`

## Deployment

Hosted on Vercel, which detects Vite automatically (build command `npm run build`, output `dist`).
Pushes to `master` deploy to production; other branches get preview URLs.
