# Portfoliosis

![](assets/cover.jpg)

A static site generator for photography portfolios. Give it folders of photos, get a fast website
of plain files: nothing to hack, nothing to update.

- A page per event and per photo, with justified rows that never crop
- Small previews that load while you scroll, in the right size for each screen, and fade in over a
  blurred placeholder
- Lightbox with slideshow and transitions, a banner of new events, and an RSS feed
- Dates and keywords read from the photos
- A contact sheet of several photos when a page is shared on Facebook, LinkedIn, X or in a chat
- Overviews by tag, category, country and location, with flags
- A timeline of your cameras and lenses
- Dark or light, chosen per site

## Try it

You need [git](https://git-scm.com/) and [Node](https://nodejs.org/) 24 or newer (check with `node --version`).

```bash
git clone https://github.com/pforret/portfoliosis.git
cd portfoliosis
npm install
npm run demo
```

Open the address it shows. You see the site in [`example/`](example), with two series of
photos from Unsplash: countries and sports. Leave the command running and change something, such as `title` in
`example/site.yml`: the page in your browser reloads by itself. Ctrl+C stops it.

## Make your own site

Every site is a folder with a git repository of its own, that installs Portfoliosis with npm:

```bash
mkdir weddingphotos_com && cd weddingphotos_com
git init
npm install "github:pforret/portfoliosis#semver:^0.3.0"
npx portfoliosis init
```

`init` asks for the title and the public address, and offers to copy your first series of photos. It makes `site.yml`,
`content/` and a few files for git, npm and Cloudflare, and never replaces a file. npm may warn that Portfoliosis has an
install script: that is the one that compiles it.

Then, each time you have new photos:

1. Put them in `content/<year>/<name-of-series>/`, such as `content/2026/anna-and-tom/`. JPEG, PNG, TIFF and WebP all work,
   and the originals are never changed.
2. `npx portfoliosis index` writes an [`index.md`](#indexmd-of-a-series) for the series, with a line for each photo where
   you can type captions. Run it again after adding, deleting or renaming photos: it adds
   what is new, removes what is gone, and leaves the rest as it is.
3. `npx portfoliosis serve` shows the site on <http://localhost:4000/>. The first time it makes all images, and shows how far it is.
   Leave it running; the page follows every change.
4. `npx portfoliosis deploy` makes the website and pushes it, after you type `yes`.

**Your original photos are not in git**, and so not in the repository: make your own backup of them.

To update Portfoliosis, run `npm update`, and look at the site with `serve` before you deploy. While the version is below 1,
a new middle number (0.3 → 0.4) can need changes to your site; `npm update` does not take that step by itself.

## Commands

`npm` installs and updates Portfoliosis; `npx portfoliosis …` runs the version installed in this site.

```bash
npx portfoliosis init      # makes a new site, by asking questions
npx portfoliosis index     # makes the index.md of every series, or adds new and removes deleted photos
npx portfoliosis check     # lists photos that may be better removed
npx portfoliosis fix       # removes deleted photos from index.md, and makes all images again
npx portfoliosis serve     # shows the site, and follows every change
npx portfoliosis build     # makes the website in public/
npx portfoliosis push      # commits the site and pushes it, after you say yes
npx portfoliosis deploy    # build + push
```

They work in the folder of the site and in every folder inside it, or on another one: `npx portfoliosis build ~/sites/photos`.
Inside a series, `index` and `check` only do that series.

`index` removes photos that are no longer there from `index.md`, with their captions, and also a `cover:` that is gone. A
renamed photo counts as a deleted and a new one, so **its caption goes too**: rename it in `index.md` as well before you run
`index`, to keep the caption. In a series without any photo left, `index.md` stays as it is.

`fix` is for after you delete photos, or when an image looks wrong. It removes the photos that are no longer there from every
`index.md`, with their captions, and also a `cover:` that is gone. Then it builds the website with all images made again, so
on a large site it takes a while. It names every photo that it removes or makes, and never touches the photos themselves. It
also removes the page of `check --html`, which still shows deleted photos. In a series without any photo left, `index.md`
stays as it is. Inside a series, only that `index.md` is cleaned, but all images are made again.

With `--dry-run`, `index` and `fix` show what they would do, without changing anything:

```bash
npx portfoliosis index --dry-run
npx portfoliosis fix --dry-run     # or: npm run fix -- --dry-run
```

`check` helps you to select. It names the photos that may be too blurry, the blurriest of each
series first, and never changes or removes anything. It is advice: it does not know what a photo is about, so expect soft photos
that you want to keep, and blur that it misses, such as moving hands in a sharp photo. Grain does not count as sharpness.
Very dark, bright or flat photos are your choice: they are never named for that, and dark and flat ones not for blur either,
because it cannot be measured there. Set
`check: false` in `index.md` for a photo or a series that you want to keep, and it is not named again.

`--level` sets how blurry a photo must be to be named:

```bash
npx portfoliosis check                   # only the clearest cases, the same as --level worst
npx portfoliosis check --level medium    # also the medium ones
npx portfoliosis check --level mild      # also photos that are only a bit soft
```

Photos are measured once, so trying another level takes no time.

`npx portfoliosis check --html` shows them on a page instead of in a list, the blurriest first, with the
measured sharpness of each photo and the limit. It prints
the address to open in your browser. The page is in `.cache/`, is never published, and is replaced the next time.
Check the photos that you want to remove, and the page makes the command for it, to paste in a terminal: `rm` with all their files,
or another command that you type there. The page itself removes nothing.

Other options: `--config <file>` (default `site.yml`), `--out <folder>` (default `public`), `--port <number>` (default 4000, or
the next free one).

## Publish

`push` commits everything in the folder, with `public/`, and pushes it to the remote of your git repository. It first shows
what will be in the commit. It never forces a push, and stops when an original photo would go along. Set the remote once:

```bash
git remote add origin git@github.com:user/weddingphotos_com.git
```

After that your host publishes `public/` after every push. Nothing has to be built there.

**Cloudflare**: make a Worker from the repository. Leave the build command empty, use `npx wrangler deploy` as deploy command,
and set the build variable `SKIP_DEPENDENCY_INSTALL` to `1`. The settings are in `wrangler.jsonc`, made by `init`.

**Laravel Forge**: set the web directory to `/public`, and remove the build steps from the deploy script. Photo pages have
addresses without `.html`, so they **only work with these lines** in the nginx settings of the site:

```nginx
location / { try_files $uri $uri.html $uri/ =404; }
error_page 404 /404.html;
```

**GitHub Pages**: choose "GitHub Actions" as source in the settings of the repository, and add `.github/workflows/pages.yml`:

```yaml
on: { push: { branches: [main] } }
permissions: { contents: read, pages: write, id-token: write }
jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: github-pages
    steps:
      - uses: actions/checkout@v7
      - uses: actions/upload-pages-artifact@v5
        with: { path: public }
      - uses: actions/deploy-pages@v5
```

Every version of the website stays in git, so the repository grows with each photo you replace, and new `images` settings add
all photos again. GitHub advises at most 1 GB; the build warns from 800 MB, and above the 20000 files of Cloudflare's free plan.

## A site

```
weddingphotos_com/
  site.yml                      settings
  content/
    2026/anna-and-tom/          a series, at /2026/anna-and-tom/
      index.md                  optional
      IMG_20260512_181005.jpg ...
    about.md                    a page, at /about/
    static/                     favicon, logo: copied to the root as they are, metadata included
  public/                       the website, made by build
```

The folders are the URL, and `/photos/` shows all years. For a site with several kinds of work you can put a section above the
years: `content/portfolio/2026/anna-and-tom/` becomes `/portfolio/2026/anna-and-tom/`, with "Portfolio" in the menu.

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
  font:                        # default: Jost and EB Garamond, see below
    text: Nunito               # a Google Fonts name, or a .woff2 file in content/static/
    heading: Abril Fatface     # default: the same as text
  logo: logo.svg               # files in content/static/
  favicon: favicon.png
  css: extra.css               # your own style sheet, loaded last

nav:                           # default: all sections and pages
  - Photos: /portfolio/
  - About: /about/

footer: "© 2011-{year} Your Name · [Contact](/contact/)"       # Markdown

social:                        # any free Font Awesome icon, or an .svg file in content/static/
  - icon: fontawesome/brands/instagram
    link: https://www.instagram.com/example/

analytics:
  provider: google             # or simpleanalytics, which needs no property
  property: G-ABC1234567

head: |                        # your own HTML for every page, such as another analytics script
  <meta name="google-site-verification" content="...">

metadata: off                  # on shows camera, lens and exposure on the page of each photo
aiTraining: off                # on lets crawlers in that collect for training AI models, see below

inventory: [categories, tags, countries, locations]   # the overviews to make, or off; default: all that are used

gear: on                       # makes /gear/, a timeline of your cameras and lenses; default: off, see below

images:
  widths: [400, 800, 1600, 2400]
  quality: 80

slideshow:
  seconds: 5                   # time per photo, in the lightbox and the banner
  transition: morph            # morph, fade, black, blur or none
  banner: 5                    # number of newest events on the home page; 0 is no banner

watermark:                     # default: none
  text: "{year} example.com"   # keep the quotes; {year} of the photo, and {author}
  position: SouthEast          # or NorthWest, North, NorthEast, West, Center, East, SouthWest, South
  font: Nunito                 # a Google Fonts name; default: your theme.font.text, or a plain sans-serif
  italic: on                   # default: off; only for a font that has an italic
  size: 2.5                    # height of the text, in % of the long edge of the photo
  color: "#ffffff"
  shadow: "#000000"            # or none
  margin: 2                    # distance to the edge, in % of the long edge
  opacity: 90                  # in %
```

- **Spacing** is the room around the photos. `tight` fills the screen from edge to edge, with narrow gaps. `airy`
  has the same rows with wide margins and larger gaps. `single` shows the photos of an event, and the featured
  photos on the home page, one per screen; the covers of events stay in rows, as in `airy`.
- **Fonts** are downloaded from Google once, kept in `.cache/`, and published with the site, so
  visitors never connect to Google. Without `font`, headings are in Jost and text is in EB Garamond, so the first build
  of a site needs internet. `font: system` uses the fonts of the visitor's device instead, without any download; choose
  it, or fonts of your own, for a language such as Greek or Japanese, because Jost has no letters for it.
- **Labels** are the menu, dates, places and other small texts, in small spaced capitals. They use your `text` font, or Jost
  when you set no fonts. For normal letters, put this in your own style sheet (`css`):
  `:root { --label-case: none; --label-spacing: 0; --label-size: 0.9375rem; }`
- **Watermark** is a line of text on every published photo, in all sizes. Your own photos in `content/` are never changed.
  `{year}` is the year of the photo, or of the series for a photo without a date. The text is at least 12px high, and gets
  smaller when it would not fit. Set `watermark: false` in `index.md` to leave it out for a series or a photo. A change makes
  all photos again, so git keeps another copy of each, and visitors may see the old photos until their browser fetches new ones.
- **AI training**: `robots.txt` asks the crawlers of OpenAI, Anthropic, Google, Apple, Meta and Common Crawl that collect
  for training to stay away, unless you set `aiTraining: on`. It is a request, not a lock. Search engines and the answers of
  chatbots can still find, show and link to your site. At Google it also covers answers in its AI products outside Search; the AI
  answers in Google Search can only be turned off in Google Search Console.
- **Analytics** only runs on the address in `baseUrl`, so your own preview is not counted. Google
  Analytics sets cookies; there is no consent banner.

### index.md of a series

```yaml
---
title: Winter in the Alps            # default: the folder name
date: 2019-03-15                     # default: date of the first photo
location: Chamonix
country: France                      # with its flag; "location: Chamonix, France" does the same
category: Landscape                  # one
tags: [snow, hiking, black and white]
description: For search engines and link previews    # default: the text below, or else month, author, category, place and tags
cover: IMG_20190315_181005.jpg       # default: the first photo
sort: date                           # or name
draft: false
protected: false                     # true hides and encrypts the series; see "Series with a password"
watermark: false                     # default: true, when site.yml has a watermark
gear: false                          # default: true; leaves photos by someone else out of /gear/
photos:
  IMG_20190315_181005.jpg:
    title: Last light
    caption: The sun sets behind the ridge.
    alt: Snowy peaks in orange evening light
    date: 2019-03-15T18:10
    id: last-light                   # fixes the end of the URL
    hidden: false
    featured: true                   # show it on the home page
    watermark: true                  # wins over that of the series
    gear: true                       # wins over that of the series
    check: false                     # leave it out of "portfoliosis check"; also possible for the series
---
Text about the event, in Markdown.
```

What `index.md` says wins over the data in the photo, which wins over a date in the filename
(`IMG_20190315_181005.jpg`, `AB.20190315.1810.0042.jpg`). A stored description that is only a web
address is not used as a caption, and neither is a title that several photos of an event share.

### Series with a password

With `protected: true` in its `index.md` a series is only for people with its address and password. It is in no menu, overview, feed
or sitemap, and its pages and photos are encrypted in the website. `build`, `deploy`, `fix` and `serve` show what to send:

```
Protected series
  Anna and Tom
    address   https://photos.example.com/2026/anna-and-tom/
    password  k7f2-9xqm-4tbn-w3hd
    or both   https://photos.example.com/2026/anna-and-tom/#k7f2-9xqm-4tbn-w3hd
```

Portfoliosis makes the password from the address of the series and a secret in `.env`, which the first build makes.

- **Make a backup of `.env`**: git does not keep it. Without it the next build makes a new secret, with a warning, and all passwords change.
- Another name for the folder, year or section also changes the password; another domain does not.
- `protected: v2`, or another short text, gives one series a new password. Old versions in git still open with the old one.
- Keep the repository private: `index.md` is in it, with the title and captions.
- Everybody with the address can see that there is a private series, and how many photos it has. The name of the folder is in the address.
- A series that was public before stays in git and maybe in search engines.
- It needs JavaScript, and an address with `https://`. The browser remembers the password until the tab is closed.

### Tags, categories, countries and locations

As soon as one series has one of these, the site gets an overview of it, with a link in the footer: `/tags/`, `/categories/`, `/countries/`
or `/locations/`. It shows every name with the cover of its newest series. Every name has a page with its series, newest first, such as `/tags/snow/`, `/countries/france/` and
`/locations/france/chamonix/`. The page of a series links to them. To have an overview in the menu, add it to `nav` in `site.yml`: `- Places: /locations/`.

- Capitals and accents make no difference: `Snow` and `snow` are one tag. Other differences do, so choose between `USA` and `United States`.
- A country can be written in English, in the `lang` of the site, or as its code of two letters, such as `FR`. One that is not
  recognised gives a warning, and is shown without a flag.
- The last part of `location` counts as the country when it is one: `Chamonix, France`. **`Atlanta, Georgia` then is in the
  country Georgia**; add `country: USA` to prevent that.
- Do not write a `#` before a tag: YAML reads it as a comment.
- `inventory: [tags, countries]` in `site.yml` makes only those overviews, and `inventory: off` none. Use that too when a folder or page
  of your site already has such an address.

### Cameras and lenses

With `gear: on` in `site.yml` the site gets the page `/gear/`, with a link in the footer: every camera and lens in order of first use, with
the date of the first and last photo, links to those photos, the number of photos, and a block for each year that is stronger when you used it more.

Only published photos count, so not drafts, hidden photos and photos that are not on the site. The dates are those in the photos;
correct a wrong one with `date:` in `index.md`. `metadata:` has nothing to do with this page: photo pages stay as they are.

Many photos do not have the full name of the lens: they say `50mm`, or even the name of a lens of another brand. List your lenses, and they win:

```yaml
gear:
  lenses:                                      # with mm and f-number
    - Canon 50mm f/1.8
    - Sigma 50mm f/1.4
    - Sigma 24-70mm f/2.8
    - Canon 24-70mm f/2.8
  cameras:                                     # the name in the photos: the name to show, or off
    Canon EOS 5D Mark III: Canon 5D Mk3
    iPhone 4S: off
  names:                                       # the same for lenses, when the list is not enough
    24.0 - 70.0 mm: Sigma 24-70mm f/2.8
```

- A photo that only says `50mm` and was taken at f/1.4 cannot be from the f/1.8, so it counts for the Sigma. One that fits several of your lenses
  counts for none of them, and the build tells you.
- Lenses that are not in your list are shown too, with the best name in the photos, or else the widest aperture that was used: `30mm f/1.4`.
- `Sigma 50mm f/1.4` is every model of that lens. List both `Sigma 50mm f/1.4 EX DG HSM` and `Sigma 50mm f/1.4 DG HSM Art` to see them apart.
- A photo without any lens name counts for a lens when only one is possible, but never as its first or last photo. A camera with
  a fixed lens, such as a Fujifilm X100, is only in the list of cameras.
- Photos by someone else: set `gear: false` in the `index.md` of the series, or for one photo.

## Home page

The home page shows the banner of the newest events, the description of the site, and a cover for every event.

Mark your best photos with `featured: true` in the `index.md` of their event, and the home page shows those
instead of the covers: one grid of photos from all events, newest first, that opens in the lightbox. The events
stay in the menu and in the banner.

## Social images

When someone shares a page with several photos, Facebook, LinkedIn, X and most chat apps show a contact sheet of 1200x630
with 2 to 9 of them, never cropped, on the background colour of your site. For a series that is its cover and photos from the
rest of the series; for the home page your `featured` photos, or else the covers of the newest series. The page of one photo
shows that photo. The watermark is on them too.

These sites keep an image for days after they first see a page. To refresh it, enter the address in the
[Sharing Debugger](https://developers.facebook.com/tools/debug/) of Facebook or the
[Post Inspector](https://www.linkedin.com/post-inspector/) of LinkedIn.

## Lightbox and slideshow

A click on a photo opens it over the page. The address becomes that of the photo, so it can be shared; Back
returns to the event. The left and right arrow keys go to the previous and next photo, also on the page of a
photo. The play button, or the space bar, starts the slideshow; any key, click or swipe stops it.

The transition is used for the slideshow, the arrows and the banner:

- `morph`: the frame glides to the size and place of the next photo while they fade into each other
- `fade`: the photos fade into each other
- `black`: fades to black, and back
- `blur`: the photo blurs away while the next one becomes sharp

Visitors who asked their device for less motion get no effects, and neither do browsers from before
Chrome 111, Safari 18 and Firefox 144.

## From page to page

Pages fade into each other. The cover of an event, also in the banner, glides to its place among the photos of the event,
and back again, if that place is on the screen.

This works in Chrome and Edge 126, Safari 26.2 and Firefox 162, and later. Safari 18.2 to 26.1 only fades; older browsers
go to the next page at once, as do visitors who asked their device for less motion.

To turn it off, put this in the style sheet of your site (`theme.css` in `site.yml`):

```css
@view-transition { navigation: none; }
```

## Good to know

- **RSS**: `/feed.xml` has the 20 newest events, by the date of the event.
- **Search engines and chatbots**: `/sitemap.xml` lists all pages, `/robots.txt` points to it, and `/llms.txt` sums up the site
  for chatbots. What helps most is text: write a `description`, or a few sentences, in the `index.md` of each series. A
  `robots.txt` or `llms.txt` of your own in `content/static/` is used instead; `aiTraining` then does nothing. A site below a path, such
  as `https://user.github.io/repo/`, gets no `robots.txt`, because crawlers only read it at the root of a domain.

- **Photo URLs** such as `.../ag6u4` are made from the filename. Adding, removing or exporting photos
  again does not change them; renaming a file does, unless you set `id`.
- **Privacy**: published photos have no metadata at all, so no camera serial numbers either. With `metadata: on`
  the page of a photo shows its camera, lens and exposure as text. The originals are never published. Everything in `content/static/` is published as it is.
- **Size**: photos are published at 2400px at most.

## Develop

```bash
npm run demo             # shows example/, and follows changes to the code too
npm run typecheck
npm test                 # twice, in two time zones
npx playwright install chromium firefox webkit && npm run test:e2e
```

## Licence

[MIT](LICENSE). The photos in `assets/` and `example/` are not part of it: they are from
photographers of [Unsplash](https://unsplash.com/license), named in or below each photo.
