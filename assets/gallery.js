/*
 * Lightbox of an event page: addresses, caption, slideshow and transitions around PhotoSwipe.
 * Without this script every photo is a plain link to its own page.
 */
const gallery = document.querySelector('[data-gallery]');
const { lib, transition: effect } = gallery.dataset;
const links = [...gallery.querySelectorAll('a')];
const root = document.documentElement;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const { default: Lightbox } = await import(`${lib}photoswipe-lightbox.esm.min.js`);
const lightbox = new Lightbox({
  gallery,
  children: 'a',
  pswpModule: () => import(`${lib}photoswipe.esm.min.js`),
  bgOpacity: 1,
  paddingFn: (_viewport, _item, index) => ({ top: 0, left: 0, right: 0, bottom: hasText(index) ? 88 : 0 }),
});

const hasText = (index) => Boolean(links[index].dataset.title || links[index].dataset.caption);
const imageAt = (pswp, index) => pswp.contentLoader.getContentByIndex(pswp.getLoopedIndex(index))?.element;

/* Addresses. The address decides what is shown: sync() makes the lightbox match it. */

const eventTitle = document.title;
const heading = document.querySelector('h1').textContent;
const shownByAddress = () => links.findIndex((link) => link.pathname === location.pathname);

function sync() {
  const { pswp } = lightbox;
  const index = shownByAddress();
  if (index < 0) pswp?.close();
  else if (!pswp) lightbox.loadAndOpen(index, { gallery });
  else if (!pswp.isDestroying && pswp.currIndex !== index) pswp.goTo(index);
}
addEventListener('popstate', sync);
// The browser may bring back the page as it was left, with the lightbox still open.
addEventListener('pageshow', (event) => event.persisted && sync());

lightbox.on('beforeOpen', () => {
  if (shownByAddress() < 0) history.pushState(null, '', links[lightbox.pswp.options.index].href);
  animateSteps(lightbox.pswp);
});
lightbox.on('change', () => {
  const index = lightbox.pswp.currIndex;
  const { href, dataset } = links[index];
  if (href !== location.href) history.replaceState(null, '', href);
  document.title = dataset.title ? `${dataset.title} · ${eventTitle}` : `${heading} (${index + 1} / ${links.length})${eventTitle.slice(heading.length)}`;
});
lightbox.on('close', () => {
  stop();
  running?.skipTransition();
  document.title = eventTitle;
  if (shownByAddress() >= 0) history.back();
});
// Back or Forward may have been pressed while the lightbox was still opening or closing.
lightbox.on('openingAnimationEnd', sync);
lightbox.on('destroy', () => setTimeout(sync));

/* Transitions, for the arrows, the keys and the slideshow. Swiping does not use next() and prev(). */

let running;
let waiting = 0;
let queue = Promise.resolve();

const loaded = async (image) => {
  await image?.opened; // Only in a protected series.
  await image?.decode?.().catch(() => {});
};
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

function animateSteps(pswp) {
  for (const [name, step] of [['next', 1], ['prev', -1]]) {
    const go = pswp[name].bind(pswp);
    pswp[name] = () => {
      if (effect === 'none' || reducedMotion.matches || !document.startViewTransition) return go();
      running?.skipTransition();
      waiting++;
      queue = queue.then(() => animate(pswp, go, step)).catch(console.error).finally(() => waiting--);
    };
  }
}

async function animate(pswp, go, step) {
  if (waiting === 1) await Promise.race([loaded(imageAt(pswp, pswp.currIndex + step)), pause(400)]);
  if (pswp.isDestroying) return;
  const before = pswp.currSlide?.content.element;
  // More steps are waiting, so the visitor is in a hurry.
  if (waiting > 1 || !before) return go();

  let after;
  const names = effect === 'morph' ? ['photo', 'photo'] : ['photo-old', 'photo-new'];
  root.dataset.effect = effect;
  before.style.viewTransitionName = names[0];
  const transition = document.startViewTransition(() => {
    before.style.viewTransitionName = '';
    if (pswp.isDestroying) return;
    go();
    after = pswp.currSlide?.content.element;
    if (after) after.style.viewTransitionName = names[1];
  });
  running = transition;
  transition.ready.catch(() => {}); // Rejects when the transition is skipped.
  transition.finished.catch(() => {}).finally(() => {
    if (after) after.style.viewTransitionName = '';
    if (running !== transition) return;
    running = undefined;
    delete root.dataset.effect;
  });
  await transition.updateCallbackDone;
}

// The buttons are part of the running transition, and such elements get no clicks from the browser.
addEventListener('click', (event) => {
  if (!running || !event.isTrusted || event.target.closest?.('.pswp')) return;
  const button = [...lightbox.pswp.element.querySelectorAll('.pswp__button')].find((item) => {
    const { left, right, top, bottom } = item.getBoundingClientRect();
    return event.clientX >= left && event.clientX < right && event.clientY >= top && event.clientY < bottom;
  });
  if (!button) return;
  event.preventDefault();
  if (button !== playButton) stop();
  running.skipTransition();
  button.click();
}, true);

/* Slideshow */

let playButton;
let playing = false;
let timer;

function schedule() {
  clearTimeout(timer);
  if (!playing) return;
  timer = setTimeout(async () => {
    const { pswp } = lightbox;
    const from = pswp.currIndex;
    await loaded(imageAt(pswp, from + 1));
    if (playing && !pswp.isDestroying && pswp.currIndex === from) pswp.next();
  }, gallery.dataset.seconds * 1000);
}

function setPlaying(value) {
  playing = value;
  schedule();
  if (!playButton) return;
  const label = playing ? 'Pause slideshow' : 'Play slideshow';
  playButton.title = label;
  playButton.setAttribute('aria-label', label);
  playButton.classList.toggle('is-playing', playing);
  // A screen reader should not read every caption of a slideshow aloud.
  lightbox.pswp?.element?.querySelector('.pswp__caption')?.setAttribute('aria-live', playing ? 'off' : 'polite');
}
const stop = () => playing && setPlaying(false);

lightbox.on('change', schedule);
lightbox.on('pointerDown', ({ originalEvent }) => {
  if (!originalEvent.target.closest('.pswp__button--play')) stop();
});
lightbox.on('keydown', (event) => {
  const { key, target } = event.originalEvent;
  if (['Tab', 'Shift', 'Control', 'Alt', 'Meta'].includes(key)) return;
  if (key === ' ' && links.length > 1 && !target.closest('button, a')) {
    event.originalEvent.preventDefault();
    setPlaying(!playing);
  } else if (!target.closest('.pswp__button--play') || !['Enter', ' '].includes(key)) stop();
});
document.addEventListener('visibilitychange', () => document.hidden && stop());

/* Buttons and caption */

const icon = (paths) => `<svg aria-hidden="true" class="pswp__icn" viewBox="0 0 32 32" width="32" height="32">${paths}</svg>`;

lightbox.on('uiRegister', () => {
  const { ui } = lightbox.pswp;
  if (links.length > 1) {
    ui.registerElement({
      name: 'play',
      order: 6,
      isButton: true,
      title: 'Play slideshow',
      html: icon('<path class="play" d="M10 6v20l16-10z"/><path class="pause" d="M9 6h5v20H9zM18 6h5v20h-5z"/>'),
      onInit: (element) => {
        playButton = element;
      },
      onClick: () => setPlaying(!playing),
    });
  }
  ui.registerElement({
    name: 'details',
    order: 7,
    isButton: true,
    tagName: 'a',
    title: 'Photo details',
    html: icon('<path d="M16 4a12 12 0 1 0 0 24 12 12 0 0 0 0-24zm0 2.5a9.5 9.5 0 1 1 0 19 9.5 9.5 0 0 1 0-19zM14.5 14.5h3V22h-3zM14.5 10h3v3h-3z"/>'),
    onInit: (element, pswp) => pswp.on('change', () => {
      element.href = links[pswp.currIndex].href;
    }),
  });
  ui.registerElement({
    name: 'caption',
    order: 9,
    appendTo: 'root',
    onInit: (element, pswp) => {
      element.setAttribute('aria-live', 'polite');
      pswp.on('change', () => {
        const { title, caption } = links[pswp.currIndex].dataset;
        element.replaceChildren(...[['strong', title], ['span', caption]].filter(([, text]) => text).map(([tag, text]) => {
          const line = document.createElement(tag);
          line.textContent = text;
          return line;
        }));
      });
    },
  });
});

/* In a protected series the files are encrypted, and unlock.js opens them. */

function openPhoto(content, width) {
  const { element: image, data } = content;
  // A photo that was zoomed in stays sharp.
  if (!image || width <= (image.asked ?? 0)) return;
  image.asked = width;
  image.opened = gallery.openPhoto(data.srcset, width).then(async (url) => {
    if (image.asked !== width || image.src === url) return;
    image.src = url;
    await image.decode().catch(() => {});
    if (content.state === 'loading') content.onLoaded();
  }).catch(() => content.state === 'loading' && content.onError());
}

if (gallery.openPhoto) {
  lightbox.on('contentLoadImage', (event) => {
    event.preventDefault();
    const { content } = event;
    content.state = 'loading';
    content.element.alt = content.data.alt ?? '';
    openPhoto(content, content.displayedImageWidth);
  });
  lightbox.on('imageSizeChange', ({ content, width }) => content.state === 'loaded' && openPhoto(content, width));
}

lightbox.init();
gallery.dataset.ready = '';
