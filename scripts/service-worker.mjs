// Stamps dist/sw.js with a hash of the build's assets, so each deploy that changes them installs a new service worker
// (which then clears out assets no saved page needs). The worker itself is public/sw.js.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const PLACEHOLDER = '__BUILD_VERSION__';

/** @returns {import('astro').AstroIntegration} */
export function serviceWorker() {
  return {
    name: 'chemputer:service-worker',
    hooks: {
      'astro:build:done': ({ dir, logger }) => {
        const dist = fileURLToPath(dir);
        const hash = createHash('sha256');
        // asset names carry content hashes; page HTML is fetched network-first, so names alone are enough
        for (const name of readdirSync(path.join(dist, '_astro')).sort()) hash.update(`${name}\n`);
        const version = hash.digest('hex').slice(0, 12);
        const file = path.join(dist, 'sw.js');
        const source = readFileSync(file, 'utf8');
        if (!source.includes(PLACEHOLDER)) throw new Error(`sw.js has no ${PLACEHOLDER} to stamp`);
        writeFileSync(file, source.replace(PLACEHOLDER, version));
        logger.info(`sw.js version ${version}`);
      },
    },
  };
}
