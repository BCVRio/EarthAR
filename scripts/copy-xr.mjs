// Copies the 8th Wall engine binary (only the parts used for world tracking) from
// node_modules into public/external/xr so it is served from our own origin.
// The files are redistributed unmodified, with their licence, as that licence requires.
import { cpSync, mkdirSync, existsSync } from 'node:fs';

const from = 'node_modules/@8thwall/engine-binary/dist';
const to = 'public/external/xr';
if (!existsSync(from)) { console.warn('[copy-xr] engine not installed; iPhone world tracking will be unavailable'); process.exit(0); }
mkdirSync(`${to}/resources`, { recursive: true });
for (const f of ['xr.js', 'xr-slam.js', 'LICENSE', 'resources/powered-by.svg']) cpSync(`${from}/${f}`, `${to}/${f}`);
console.log('[copy-xr] 8th Wall engine copied to', to);
