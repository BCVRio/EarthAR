// usage: node tools/placecheck/shot.cjs <out.png> "id=rivers&lat=..&lon=..&size=..&turn=..&span=.."   (dev server on :5173)
const { chromium } = require('playwright');
(async () => {
  const [out, query] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 900, height: 900 } });
  p.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
  await p.goto('http://localhost:5173/tools/placecheck/?' + query);
  await p.waitForFunction(() => document.title === 'ready', null, { timeout: 60000 });
  await p.waitForTimeout(300);
  await p.screenshot({ path: out });
  console.log(await p.evaluate(() => document.querySelector('#t').textContent));
  await b.close();
})();
