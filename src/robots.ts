import type { Config } from './types.ts';
import { paths, type Urls } from './urls.ts';

/**
 * Crawlers that collect for training AI models. Those for search and answers, such as OAI-SearchBot and
 * Claude-SearchBot, have other names, and Googlebot does not listen to Google-Extended.
 */
const TRAINING = ['GPTBot', 'ClaudeBot', 'Google-Extended', 'Applebot-Extended', 'CCBot', 'meta-externalagent'];

/** Undefined for a site below a path: crawlers only read robots.txt at the root of a host. */
export function robots({ aiTraining }: Config, urls: Urls): string | undefined {
  if (urls.prefix) return undefined;
  const blocked = `${TRAINING.map((name) => `User-agent: ${name}\n`).join('')}Disallow: /\n\n`;
  return `${aiTraining ? '' : blocked}User-agent: *
Allow: /

Sitemap: ${urls.absolute(paths.sitemap)}
`;
}
