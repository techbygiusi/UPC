// Builds the live demo into website/dist/demo: the portal frontend of this repository, answered by the recorded
// sample data in website/demo/data.json instead of a backend. Run after build.mjs: node website/scripts/build-demo.mjs
// Needs the dependencies of frontend/ (npm install in frontend). SKIP_DEMO=1 leaves the demo out.
import { readFileSync, writeFileSync, existsSync, rmSync, cpSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, '..');
const root = join(site, '..');
const out = join(site, 'dist/demo');
if (process.env.SKIP_DEMO === '1') { console.log('demo: skipped'); process.exit(0); }
if (!existsSync(join(root, 'frontend/node_modules/vite'))) {
  console.error('demo: frontend/node_modules is missing. Run "npm install --legacy-peer-deps" in frontend first, or set SKIP_DEMO=1.');
  process.exit(1);
}
const require = createRequire(join(root, 'frontend/package.json'));
const { build } = await import(pathToFileURL(require.resolve('vite')).href);
const react = (await import(pathToFileURL(require.resolve('@vitejs/plugin-react')).href)).default;
const frontend = join(root, 'frontend');

// The frontend sources stay untouched. The few places that assume the portal runs at the root of its own host
// are adapted here while building.
const seen = { router: 0 };

function demoPaths() {
  return {
    name: 'upc-demo-paths',
    enforce: 'pre',
    transform(code, id) {
      if (!id.startsWith(join(frontend, 'src')) || !/\.(jsx?|mjs)$/.test(id.split('?')[0])) return null;
      let out = code;
      // the demo lives in a folder of the website
      if (id.endsWith('/App.jsx')) { out = out.replace('<BrowserRouter>', () => { seen.router += 1; return '<BrowserRouter basename={window.__DEMO_ROUTER}>'; }); }
      // full page loads become navigation inside the demo
      out = out.replace(/window\.location\.href\s*=(?!=)\s*([^;\n]+?)(?=;|\s*\}|\n)/g, 'window.__demoGo($1)');
      out = out.replace(/window\.location\.(assign|replace)\(/g, 'window.__demoGo(');
      // files from public/: relative to the demo folder (shim.js sets <base>)
      out = out.replace(/(['"`])\/brand\//g, '$1./brand/');
      return out === code ? null : { code: out, map: null };
    },
    buildEnd() { if (seen.router !== 1) this.error('demo: <BrowserRouter> not found in frontend/src/App.jsx, adapt website/scripts/build-demo.mjs'); },
    transformIndexHtml(html) {
      // sample data and shim first, then the app. No manifest: the demo is not an installable app.
      return html.replace(/\s*<link rel="manifest"[^>]*>/, '').replace('<title>UPC</title>', '<title>UPC live demo</title>\n    <meta name="robots" content="noindex" />')
        .replace(/(\s*)<script src="[^"]*theme-boot\.js[^"]*"><\/script>/, '$1<script src="./data.js"></script>$1<script src="./shim.js"></script>$&');
    }
  };
}

await build({
  configFile: false,
  root: frontend,
  base: './',
  plugins: [demoPaths(), react()],
  define: { 'process.env.REACT_APP_API_URL': JSON.stringify(''), 'process.env.PUBLIC_URL': JSON.stringify('.') },
  build: { outDir: out, emptyOutDir: true, assetsDir: 'static', sourcemap: false, chunkSizeWarningLimit: 2000 },
  logLevel: 'warn',
});

// screenshots of the help: light and dark are the same pictures, the demo keeps one set
for (const lang of readdirSync(join(out, 'help'))) {
  rmSync(join(out, 'help', lang, 'light'), { recursive: true, force: true });
}
for (const f of ['manifest.json', 'icon-192.png', 'icon-512.png']) rmSync(join(out, f), { force: true });

const VERSION = JSON.parse(readFileSync(join(root, 'portal-release.json'), 'utf8')).version;
// the sample data always shows the version of this build as installed and up to date, from this repository
const REPO = process.env.SITE_REPO || 'techbygiusi/UPC';
const data = readFileSync(join(site, 'demo/data.json'), 'utf8').replaceAll('{{VERSION}}', VERSION).replaceAll('{{REPO}}', REPO);
JSON.parse(data);
writeFileSync(join(out, 'data.js'), `window.__DEMO_API = ${data};\n`);
cpSync(join(site, 'demo/shim.js'), join(out, 'shim.js'));
const size = (d) => readdirSync(d).reduce((n, f) => { const s = statSync(join(d, f)); return n + (s.isDirectory() ? size(join(d, f)) : s.size); }, 0);
console.log(`demo: portal ${VERSION} with sample data written to dist/demo (${(size(out) / 1048576).toFixed(1)} MB)`);
