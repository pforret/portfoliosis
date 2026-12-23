import { fakeGoogle } from './google.ts';

/** Every site without its own fonts downloads the default ones; the tests must not depend on the internet for that. */
const real = globalThis.fetch;
const google = fakeGoogle();
globalThis.fetch = async (input, init) => {
  const { hostname, href } = new URL(input instanceof Request ? input.url : input);
  if (hostname === 'localhost' || hostname === '127.0.0.1') return real(input, init);
  if (/^fonts\.(googleapis|gstatic)\.com$/.test(hostname)) return google(href, init);
  throw new Error(`A test wants to connect to ${href}`);
};
