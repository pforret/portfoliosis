# Portfoliosis

![](assets/cover.jpg)

A static site generator for photography portfolios. Give it folders of photos, get a fast website
of plain files: nothing to hack, nothing to update.

- A page per event and per photo, with justified rows that never crop
- Small previews that load while you scroll, in the right size for each screen, and fade in over a
  blurred placeholder
- Lightbox with slideshow and transitions, a banner of new events, and an RSS feed
- Dates and keywords read from the photos
- Dark or light, chosen per site

## Try it

You need [git](https://git-scm.com/) and [Node](https://nodejs.org/) 24 or newer (check with `node --version`).

```bash
git clone https://github.com/pforret/portfoliosis.git
cd portfoliosis
npm install
npm run demo
```

Open <http://localhost:4000/portfoliosis-example/>. You see the site in [`example/`](example), with two series of
photos from Unsplash: countries and sports. Leave the command running and change something, such as `title` in
`example/site.yml`: the page in your browser reloads by itself. Ctrl+C stops it.

## Use your own photos

1. Make a folder for your site, outside `portfoliosis/`, with a folder for your first series. The path must be
   `content/`, a section, a year and a name:

   ```bash
   mkdir -p ~/sites/photos/content/portfolio/2026/iceland
   ```

2. Copy your photos into that last folder. JPEG, PNG, TIFF and WebP all work, and the originals are never changed.

3. Make the file `~/sites/photos/site.yml` with at least these two lines:

   ```yaml
   title: My Photos
   baseUrl: https://photos.example.com/
   ```

   `baseUrl` is the address where the site will be published; if you do not know it yet, keep this one.

4. Look at the result, from the `portfoliosis/` folder:

   ```bash
   npm run demo -- ~/sites/photos
   ```

   Open <http://localhost:4000/>. Add series, texts and settings while it runs; the page keeps up.

5. Make the website itself, in `~/sites/photos/dist/`:

   ```bash
   node src/cli.ts build ~/sites/photos
   ```

   Publish that folder [on GitHub Pages](#publish-on-github-pages) with one command, or on another web host. The host must
   show `/iceland/ag6u4.html` at the address `/iceland/ag6u4`. Cloudflare does; on nginx use
   `try_files $uri $uri.html $uri/ =404;`.

Next: give a series a title, a cover and captions with an [`index.md`](#indexmd-of-an-event), choose colours and fonts
in [`site.yml`](#siteyml), and pick the best photos for the [home page](#home-page). The files in `example/` show how.

To update Portfoliosis, run `git pull` and `npm install` in its folder. Your site is a separate folder, so it stays as it is.

## Commands

```bash
node src/cli.ts build <site-folder>     # makes the website in <site-folder>/dist
node src/cli.ts serve <site-folder>     # shows the last build on http://localhost:4000
node src/cli.ts deploy <site-folder>    # publishes it on GitHub Pages, after you say yes
npm run demo -- <site-folder>           # builds, shows, and does both again after every change
```

Options: `--config <file>` (default `site.yml`), `--out <folder>` (default `dist`), `--port <number>`.

## A site

```
photos/
  site.yml                                 settings
  content/portfolio/2019/winter-in-the-alps/
    index.md                               optional
    IMG_20190315_181005.jpg ...
  pages/about.md                           becomes /about/
  static/                                  favicon, logo: copied unchanged, metadata included
```

The folders are the URL: `/portfolio/2019/winter-in-the-alps/`. Put `dist/` and `.cache/`
in the `.gitignore` of the site.

### site.yml

Everything about the site is in this one file. Only `title` and `baseUrl` are required.

```yaml
title: Example Photos
baseUrl: https://photos.example.com/       # may have a path: https://user.github.io/repo/
description: Mountains in every season
author: Your Name
lang: en

theme:
  scheme: dark                 # or light
  spacing: tight               # tight, airy or single, see below
  colors:                      # keep the quotes: YAML reads a bare # as a comment
    accent: "#e0785a"          # also: background, text, quiet, line
  font:
    text: Nunito               # a Google Fonts name, or a .woff2 file in static/
    heading: Abril Fatface     # default: the same as text
  logo: logo.svg               # files in static/
  favicon: favicon.png
  css: extra.css               # your own style sheet, loaded last

nav:                           # default: all sections and pages
  - Photos: /portfolio/
  - About: /about/

footer: "© 2011-{year} Your Name · [Contact](/contact/)"       # Markdown

social:                        # any free Font Awesome icon, or an .svg file in static/
  - icon: fontawesome/brands/instagram
    link: https://www.instagram.com/example/

analytics:
  provider: google             # or simpleanalytics, which needs no property
  property: G-ABC1234567

head: |                        # your own HTML for every page, such as another analytics script
  <meta name="google-site-verification" content="...">

images:
  widths: [400, 800, 1600, 2400]
  quality: 80

slideshow:
  seconds: 5                   # time per photo, in the lightbox and the banner
  transition: morph            # morph, fade, black, blur or none
  banner: 5                    # number of newest events on the home page; 0 is no banner

deploy:
  repo: git@github.com:user/repo.git
  branch: gh-pages             # default
```

- **Spacing** is the room around the photos. `tight` fills the screen from edge to edge, with narrow gaps. `airy`
  has the same rows with wide margins and larger gaps. `single` shows the photos of an event, and the featured
  photos on the home page, one per screen; the covers of events stay in rows, as in `airy`.
- **Fonts** are downloaded from Google once, kept in `.cache/`, and published with the site, so
  visitors never connect to Google. Without `font`, the fonts of the visitor's device are used.
- **Analytics** only runs on the address in `baseUrl`, so your own preview is not counted. Google
  Analytics sets cookies; there is no consent banner.

### index.md of an event

```yaml
---
title: Winter in the Alps            # default: the folder name
date: 2019-03-15                     # default: date of the first photo
location: Chamonix, France
description: For search engines and link previews
cover: IMG_20190315_181005.jpg       # default: the first photo
sort: date                           # or name
draft: false
photos:
  IMG_20190315_181005.jpg:
    title: Last light
    caption: The sun sets behind the ridge.
    alt: Snowy peaks in orange evening light
    date: 2019-03-15T18:10
    id: last-light                   # fixes the end of the URL
    hidden: false
    featured: true                   # show it on the home page
---
Text about the event, in Markdown.
```

What `index.md` says wins over the data in the photo, which wins over a date in the filename
(`IMG_20190315_181005.jpg`, `AB.20190315.1810.0042.jpg`). A stored description that is only a web
address is not used as a caption, and neither is a title that several photos of an event share.

## Home page

The home page shows the banner of the newest events, the description of the site, and a cover for every event.

Mark your best photos with `featured: true` in the `index.md` of their event, and the home page shows those
instead of the covers: one grid of photos from all events, newest first, that opens in the lightbox. The events
stay in the menu and in the banner.

## Lightbox and slideshow

A click on a photo opens it over the page. The address becomes that of the photo, so it can be shared; Back
returns to the event. The play button, or the space bar, starts the slideshow; any key, click or swipe stops it.

The transition is used for the slideshow, the arrows and the banner:

- `morph`: the frame glides to the size and place of the next photo while they fade into each other
- `fade`: the photos fade into each other
- `black`: fades to black, and back
- `blur`: the photo blurs away while the next one becomes sharp

Visitors who asked their device for less motion get no effects, and neither do browsers from before
Chrome 111, Safari 18 and Firefox 144.

## Publish on GitHub Pages

1. Make a repository on GitHub, and put its address under `deploy` in `site.yml`.
2. Run `node src/cli.ts deploy ~/sites/photos`. It builds the site, shows what will change, and publishes
   after you type `yes`. Only `dist/` is published, never your original photos.
3. The first time, in the settings of the repository, choose Pages → Deploy from a branch → `gh-pages`, `/ (root)`.

- Set your own domain in the settings on GitHub **and** in `baseUrl`. If they differ, deploy stops.
- Deploy only uses a branch that is new or that it made itself, so it cannot overwrite something else.
- Every deploy is kept as a commit, so you can go back to an earlier one. Photos you replace therefore stay in
  the repository, and it grows; new `images` settings add all photos again. GitHub advises at most 1 GB. To start
  afresh, set another `branch`, deploy, choose that branch on GitHub, and delete the old one there.

## Good to know

- **RSS**: `/feed.xml` has the 20 newest events, by the date of the event.

- **Photo URLs** such as `.../ag6u4` are made from the filename. Adding, removing or exporting photos
  again does not change them; renaming a file does, unless you set `id`.
- **Privacy**: published photos have no metadata at all, so no camera serial numbers either. The
  originals are never published. Everything in `static/` is published as it is.
- **Size**: photos are published at 2400px at most. GitHub Pages allows 1 GB per site; the build warns
  from 800 MB.

## Develop

```bash
npm run typecheck
npm test                 # twice, in two time zones
npx playwright install chromium firefox webkit && npm run test:e2e
```

## Licence

[MIT](LICENSE). The photos in `assets/` and `example/` are not part of it: they are from
photographers of [Unsplash](https://unsplash.com/license), named in or below each photo.
