/*
 * Opens a page of a protected series: gets the key from the link, this tab or the form, decrypts the page and its
 * photos, and starts the lightbox. The encryption is that of src/protect.ts.
 */
const locked = document.querySelector('[data-locked]');
const { series, rounds, store, gallery: galleryScript } = locked.dataset;
const form = locked.querySelector('form');
const message = locked.querySelector('[role=alert]');
const sealed = Uint8Array.from(atob(locked.querySelector('[data-content]').textContent), (char) => char.charCodeAt(0));
const subtle = globalThis.crypto?.subtle;

/* The key */

const read = (text) => text.toLowerCase().replace(/[\s-]/g, '').replace(/o/g, '0').replace(/[il]/g, '1');

async function derive(password) {
  const bytes = new TextEncoder();
  const material = await subtle.importKey('raw', bytes.encode(read(password)), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes.encode(series), iterations: Number(rounds) }, material, 256));
}

/** Decrypts with this key; rejects when it is not the right one. */
async function opener(bytes) {
  const key = await subtle.importKey('raw', bytes, 'AES-GCM', false, ['decrypt']);
  const decrypt = (data) => subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12) }, key, data.subarray(12));
  return { decrypt, page: JSON.parse(new TextDecoder().decode(await decrypt(sealed))) };
}

// Storage may be blocked by the browser; then every page asks again.
function remembered() {
  try {
    const text = sessionStorage.getItem(store);
    return text && Uint8Array.from(text.split(','), Number);
  } catch {
    return undefined;
  }
}
function remember(bytes) {
  try {
    if (bytes) sessionStorage.setItem(store, bytes.join());
    else sessionStorage.removeItem(store);
  } catch {}
}

async function tryPassword(password) {
  const bytes = await derive(password);
  const opened = await opener(bytes).catch(() => undefined);
  if (opened) remember(bytes);
  return opened;
}

/* The photos */

/** The smallest size that is sharp at this width, or else the largest. */
function choose(srcset, width) {
  const sizes = srcset.split(', ').map((part) => part.split(' ')).map(([url, size]) => ({ url, width: parseInt(size, 10) }));
  return (sizes.find((size) => size.width >= width * devicePixelRatio) ?? sizes.at(-1)).url;
}

function photoOpener(decrypt) {
  const opened = new Map();
  const load = async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return URL.createObjectURL(new Blob([await decrypt(new Uint8Array(await response.arrayBuffer()))], { type: 'image/webp' }));
  };
  return (srcset, width) => {
    const url = choose(srcset, width);
    if (!opened.has(url)) {
      opened.set(url, load(url).catch((error) => {
        opened.delete(url);
        throw error;
      }));
    }
    return opened.get(url);
  };
}

function show({ decrypt, page }, focus) {
  const main = document.querySelector('main');
  const openPhoto = photoOpener(decrypt);
  document.title = page.title;
  main.innerHTML = page.main;
  if (focus) {
    const heading = main.querySelector('h1');
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      openPhoto(target.dataset.srcset, target.clientWidth).then((url) => {
        // The empty picture that kept its place has set this; without it the photo fades in.
        delete target.dataset.shown;
        target.src = url;
      }, console.error);
    }
  }, { rootMargin: '600px' });
  for (const image of main.querySelectorAll('img[data-srcset]')) observer.observe(image);
  const gallery = main.querySelector('[data-gallery]');
  if (gallery) {
    gallery.openPhoto = openPhoto;
    return import(galleryScript);
  }
}

/* The form */

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button');
  if (button.disabled) return;
  button.disabled = true;
  message.textContent = '';
  const opened = await tryPassword(form.elements.password.value);
  button.disabled = false;
  if (opened) return show(opened, true);
  message.textContent = 'This password is not right.';
  form.elements.password.select();
});

function ask(text = '') {
  locked.hidden = false;
  form.hidden = false;
  message.textContent = text;
}

if (!subtle) {
  locked.hidden = false;
  locked.querySelector('[data-insecure]').hidden = false;
} else if (window.linkPassword) {
  const opened = await tryPassword(window.linkPassword);
  if (opened) await show(opened);
  else ask('The password in this link is not right.');
} else {
  const bytes = remembered();
  const opened = bytes && (await opener(bytes).catch(() => remember()));
  if (opened) await show(opened);
  else ask();
}
