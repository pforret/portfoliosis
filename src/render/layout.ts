import type { Photo, Event, Site } from '../types.ts';
import { ROUNDS, type Lock } from '../protect.ts';
import { SHEET, type Sheet } from '../sheet.ts';
import { titleCase } from '../text.ts';
import { paths, type Urls } from '../urls.ts';
import { markdown } from './format.ts';
import { html, raw, type Html } from './html.ts';

export type Context = {
  site: Site;
  urls: Urls;
  cssPath: string;
  scriptPaths: { gallery: string; banner: string; unlock: string };
  /** Folder with the files of PhotoSwipe. */
  lightbox: string;
  /** Folder with the flags of the countries on this site. */
  flags: string;
  /** Font files that every page needs at once. */
  preload: string[];
  /** SVG code of the icons, by the name used in site.yml. */
  icons: Map<string, string>;
  background: string;
  /** The social images with several photos, by the path of their page. */
  sheets: Map<string, Sheet>;
  favicon?: string;
  /** For the pages of a protected series: their content is encrypted with it. */
  lock?: Lock;
};

export type PageInfo = {
  path: string;
  /** Left out on the home page, which only shows the site title. */
  title?: string;
  /** For link previews, when `title` alone says too little there; the site title is added to it. */
  shareTitle?: string;
  description: string;
  image?: { event: Event; photo: Photo };
  /** The menu entry to mark as current. */
  section?: string;
  noindex?: boolean;
  /** The home page may need two. */
  script?: Script | Script[];
  /** For pages with a grid: photos below the first ones fade in when they arrive. */
  fade?: boolean;
  /** The id of an element that must be there before the first paint, so that a page transition finds it. */
  expect?: string;
  /** The page asks for a password; `lightbox` when there is a grid of photos behind it. */
  locked?: { lightbox: boolean };
};

export type Script = 'gallery' | 'banner' | 'photo' | 'unlock';

/**
 * After a reload in the lightbox, Back changes the address to that of the event without loading its page,
 * because the lightbox had made both history entries. The comparison leaves links such as #main alone.
 */
const PHOTO_SCRIPT = raw(`<script>{const{pathname}=location;addEventListener('popstate',()=>location.pathname!==pathname&&location.reload());addEventListener('keydown',({key,repeat,altKey,ctrlKey,metaKey,shiftKey})=>{const rel={ArrowLeft:'prev',ArrowRight:'next'}[key];if(rel&&!repeat&&!altKey&&!ctrlKey&&!metaKey&&!shiftKey&&!(window.visualViewport?.scale>1))document.querySelector('.pager [rel='+rel+']')?.click()})}</script>`);

/**
 * Marks photos as they arrive, for the fade in style.css; those that were there at once, such as cached ones,
 * do not fade. Inline, because a script file would start after the first photos. Load events do not bubble,
 * hence the capture. CSS only hides photos once this script has set data-fade.
 */
const FADE_SCRIPT = raw(`<script>{const start=performance.now(),show=({target})=>{if(target.tagName==='IMG')target.dataset.shown=performance.now()-start<150?'now':''};for(const type of ['load','error'])document.addEventListener(type,show,true);document.documentElement.dataset.fade=''}</script>`);

/**
 * Names the cover of an event on the page that is left and on the one that opens, so that the browser moves it
 * from one place to the other; without a name on both sides the pages only fade. An event page names its cover
 * only for pages above it, or the cover of one event would move into that of another. Names are set for one
 * transition, because the lightbox has its own. Inline, because pagereveal fires before a module would run.
 */
const COVER_SCRIPT = raw(`<script>{const onScreen=(frame)=>{const{top,bottom}=frame.getBoundingClientRect();return bottom>0&&top<innerHeight&&frame.checkVisibility({visibilityProperty:true})},depth=(path)=>path.split('/').length,name=({viewTransition:transition},address)=>{if(!transition)return;for(const step of ['ready','updateCallbackDone','finished'])transition[step].catch(()=>{});if(!address||document.querySelector('.pswp'))return;const{pathname}=new URL(address),frame=[...document.querySelectorAll('.slide>.frame,.covers .frame,[data-cover] .frame')].find((item)=>(item.closest('[data-cover]')?depth(pathname)<depth(location.pathname):item.parentElement.pathname===pathname)&&onScreen(item));if(!frame)return;frame.style.viewTransitionName='cover';transition.finished.catch(()=>{}).then(()=>{frame.style.viewTransitionName=''})};addEventListener('pageswap',(event)=>name(event,event.activation?.entry?.url));addEventListener('pagereveal',(event)=>name(event,window.navigation?.activation?.from?.url))}</script>`);

/** Only counts visits to the real address, so not those to the preview on the owner's computer. */
function analytics({ site, urls }: Context): Html | undefined {
  const settings = site.config.analytics;
  if (!settings) return undefined;
  const load = (src: string) => `var s=document.createElement('script');s.async=true;s.src='${src}';document.head.append(s);`;
  const code =
    settings.provider === 'google'
      ? `window.dataLayer=[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','${settings.property}');${load(`https://www.googletagmanager.com/gtag/js?id=${settings.property}`)}`
      : load('https://scripts.simpleanalyticscdn.com/latest.js');
  return raw(`<script>if(location.hostname==='${urls.host}'){${code}}</script>`);
}

/** Takes the password out of the address, for unlock.js. Inline and before everything else, so that analytics never see it. */
const LINK_SCRIPT = raw(`<script>{const found=()=>/^#(\\w{4}-?){4}$/.test(location.hash);if(found()){window.linkPassword=location.hash.slice(1);history.replaceState(history.state,'',location.pathname+location.search)}addEventListener('hashchange',()=>found()&&location.reload())}</script>`);

/** The page that everybody may see: it says nothing about the series, and has the real page encrypted in it. */
function lockedPage(context: Context, lock: Lock, page: PageInfo, title: string, main: Html): string {
  const { urls, scriptPaths } = context;
  const scripts = [page.script ?? []].flat();
  const content = lock.seal(page.path, JSON.stringify({ title, main: String(main) })).toString('base64');
  const { lock: _, ...open } = context;
  return layout(
    open,
    {
      path: page.path,
      title: 'Private',
      description: '',
      noindex: true,
      locked: { lightbox: scripts.includes('gallery') },
      script: [...scripts.filter((script) => script === 'photo'), 'unlock'],
      ...(page.fade && { fade: true }),
    },
    html`<noscript><div class="heading"><h1>This series is private</h1><p>Opening it needs JavaScript, which is off in this browser.</p></div></noscript>
<div class="heading locked" data-locked data-series="${lock.series}" data-rounds="${ROUNDS}" data-store="portfoliosis:${urls.path(lock.series)}" data-gallery="${urls.path(scriptPaths.gallery)}" hidden>
<h1>This series is private</h1>
<p data-insecure hidden>It can only be opened at an address that starts with https://</p>
<form hidden><label for="password">Password</label>
<div><input id="password" name="password" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" aria-describedby="wrong" required><button>Open</button></div>
<p id="wrong" role="alert"></p></form>
<script type="text/plain" data-content>${content}</script>
</div>`,
  );
}

export function layout(context: Context, page: PageInfo, main: Html): string {
  const { site, urls, cssPath, scriptPaths, lightbox, favicon, icons, preload, background } = context;
  const { config } = site;
  const { theme } = config;
  const title = page.title ? `${page.title} · ${config.title}` : config.title;
  if (context.lock) return lockedPage(context, context.lock, page, title, main);
  const nav = config.nav ?? [
    ...site.sections.map((section) => ({ title: section.title, url: paths.section(section) })),
    ...site.pages.map((item) => ({ title: item.title, url: paths.page(item.slug) })),
  ];
  const browse = [
    ...site.inventory.map(({ kind }) => ({ title: titleCase(kind), path: paths.inventory(kind) })),
    ...(site.gear ? [{ title: 'Gear', path: paths.gear }] : []),
  ];
  const href = (url: string) => (url.startsWith('/') ? urls.path(url) : url);
  const sheet = context.sheets.get(page.path);
  const preview = page.image?.photo.images?.preview;
  const social = sheet
    ? { path: paths.sheet(sheet.hash), ...SHEET }
    : page.image && preview && { path: paths.preview(page.image.event, page.image.photo), width: preview.width, height: preview.height };
  const scripts = [page.script ?? []].flat();

  return `<!doctype html>\n${html`<html lang="${config.lang}" data-scheme="${theme.scheme}"${theme.spacing !== 'tight' && html` data-spacing="${theme.spacing}"`}>
<head>
<meta charset="utf-8">
${page.locked && html`${LINK_SCRIPT}
`}<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${page.description && html`<meta name="description" content="${page.description}">`}
<meta name="color-scheme" content="${theme.scheme}">
<meta name="theme-color" content="${background}">
${page.noindex ? html`<meta name="robots" content="noindex">` : html`<link rel="canonical" href="${urls.absolute(page.path)}">`}
<link rel="alternate" type="application/rss+xml" title="${config.title}" href="${urls.path(paths.feed)}">
${preload.map((file) => html`<link rel="preload" href="${urls.path(file)}" as="font" type="font/woff2" crossorigin>
`)}${(scripts.includes('gallery') || page.locked?.lightbox) && html`<link rel="stylesheet" href="${urls.path(`${lightbox}photoswipe.css`)}">
`}<link rel="stylesheet" href="${urls.path(cssPath)}">
${theme.css && html`<link rel="stylesheet" href="${urls.path(theme.css)}">`}
${favicon && html`<link rel="icon" href="${urls.path(favicon)}">`}
${favicon?.endsWith('.png') && html`<link rel="apple-touch-icon" href="${urls.path(favicon)}">`}
<meta property="og:site_name" content="${config.title}">
<meta property="og:title" content="${page.title ? `${page.shareTitle ?? page.title} · ${config.title}` : config.title}">
<meta property="og:type" content="website">
<meta property="og:url" content="${urls.absolute(page.path)}">
${page.description && html`<meta property="og:description" content="${page.description}">`}
${social && html`<meta property="og:image" content="${urls.absolute(social.path)}">
<meta property="og:image:width" content="${social.width}">
<meta property="og:image:height" content="${social.height}">
<meta name="twitter:card" content="summary_large_image">`}
${page.expect && html`<link rel="expect" href="#${page.expect}" blocking="render">`}
${COVER_SCRIPT}
${page.fade && FADE_SCRIPT}
${scripts.map((script, i) => html`${i > 0 && raw('\n')}${script === 'photo' ? PHOTO_SCRIPT : html`<script type="module" src="${urls.path(scriptPaths[script])}"></script>`}`)}
${analytics(context)}
${raw(config.head)}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="site">
<a class="brand" href="${urls.path(paths.home)}">${theme.logo ? html`<img src="${urls.path(theme.logo)}" alt="${config.title}">` : config.title}</a>
<nav aria-label="Main">${nav.map((item) => html`<a href="${href(item.url)}"${raw(item.url === page.section ? ' aria-current="true"' : '')}>${item.title}</a>`)}</nav>
</header>
<main id="main">
${main}
</main>
<footer class="site">
<p>${markdown(config.footer.replaceAll('{year}', String(new Date().getFullYear())), urls, { inline: true })}</p>
${browse.length > 0 && html`<nav aria-label="Browse">${browse.map(({ title: name, path }) => html`<a href="${urls.path(path)}"${raw(path === page.section ? ' aria-current="true"' : '')}>${name}</a>`)}</nav>
`}${config.social.length > 0 && html`<ul class="social">${config.social.map((item) => {
  const icon = item.icon && icons.get(item.icon);
  return html`<li><a href="${href(item.link)}" rel="me">${icon ? html`${raw(icon)}<span class="hidden">${item.name}</span>` : item.name}</a></li>`;
})}</ul>`}
</footer>
</body>
</html>
`}`;
}
