/*
 * Rotating banner of the home page. Without this script only the first event shows.
 * No View Transitions here: they cover the whole page, which would block scrolling and links.
 */
const banner = document.querySelector('[data-banner]');
const slides = [...banner.querySelectorAll('.slide')];
const button = banner.querySelector('button');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

let current = 0;
let playing = !reducedMotion.matches;
let timer;

const resting = () => document.hidden || banner.matches(':hover') || banner.querySelector('a:focus-visible');

function show(index) {
  slides.forEach((slide, i) => {
    slide.classList.toggle('leaving', i === current && i !== index);
    slide.classList.toggle('current', i === index);
    slide.inert = i !== index;
  });
  current = index;
}

function schedule() {
  clearTimeout(timer);
  if (playing) timer = setTimeout(advance, banner.dataset.seconds * 1000);
}

async function advance() {
  const next = (current + 1) % slides.length;
  const image = slides[next].querySelector('img');
  image.loading = 'eager';
  await image.decode().catch(() => {});
  slides[next].hidden = false;
  if (playing && !resting()) show(next);
  schedule();
}

function setPlaying(value) {
  playing = value;
  button.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  button.classList.toggle('is-playing', playing);
  schedule();
}

button.addEventListener('click', () => setPlaying(!playing));
reducedMotion.addEventListener('change', () => reducedMotion.matches && setPlaying(false));
button.hidden = false;
if (document.readyState === 'complete') setPlaying(playing);
else addEventListener('load', () => setPlaying(playing));
