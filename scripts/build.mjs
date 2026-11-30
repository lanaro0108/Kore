import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, copyFile, cp } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

export async function buildSite() {
  const clientBuild = await build({
    absWorkingDir: root,
    entryPoints: ['client/main.jsx'],
    jsx: 'automatic',
    bundle: true,
    minify: true,
    write: false,
    define: { 'process.env.NODE_ENV': '"production"' },
    target: ['chrome100', 'safari15'],
  });
  const font = await readFile(new URL('../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', import.meta.url));
  const displayFont = await readFile(new URL('../node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2', import.meta.url));
  const [shell, css] = await Promise.all([
    readFile(new URL('../server/shell.html', import.meta.url), 'utf8'),
    readFile(new URL('../client/style.css', import.meta.url), 'utf8'),
  ]);
  const revision = createHash('sha256').update(clientBuild.outputFiles[0].contents).update(css).digest('hex').slice(0, 12);
  const html = shell.replace(/(\/assets\/app\.(?:css|js))"/g, '$1?v=' + revision + '"');
  const sources = {
    'virtual:html': 'export default ' + JSON.stringify(html),
    'virtual:client': 'export default ' + JSON.stringify(clientBuild.outputFiles[0].text),
    'virtual:font': 'const decode = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)); export const font = decode(' +
      JSON.stringify(font.toString('base64')) + '); export const displayFont = decode(' + JSON.stringify(displayFont.toString('base64')) + ');',
  };

  await mkdir(new URL('../dist/server/', import.meta.url), { recursive: true });
  await build({
    absWorkingDir: root,
    entryPoints: ['server/worker.mjs'],
    outfile: 'dist/server/index.js',
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    minify: true,
    loader: { '.html': 'text', '.css': 'text', '.svg': 'text', '.webp': 'binary' },
    plugins: [{
      name: 'inline-site-assets',
      setup(builder) {
        builder.onResolve({ filter: /^virtual:/ }, args => ({ path: args.path, namespace: 'site-asset' }));
        builder.onLoad({ filter: /.*/, namespace: 'site-asset' }, args => ({ contents: sources[args.path], loader: 'js' }));
      },
    }],
  });
  await mkdir(new URL('../dist/.openai/', import.meta.url), { recursive: true });
  await copyFile(new URL('../.openai/hosting.json', import.meta.url), new URL('../dist/.openai/hosting.json', import.meta.url));
  await cp(new URL('../drizzle/', import.meta.url), new URL('../dist/drizzle/', import.meta.url), { recursive: true });
  const manifest = JSON.parse(await readFile(new URL('../.openai/hosting.json', import.meta.url), 'utf8'));
  await writeFile(new URL('../dist/server/wrangler.json', import.meta.url), JSON.stringify({
    name: 'kore-supplyflow',
    main: 'index.js',
    compatibility_date: '2025-10-01',
    d1_databases: [{
      binding: manifest.d1,
      database_name: 'supplyflow',
      database_id: '00000000-0000-0000-0000-000000000000',
      migrations_dir: '../drizzle',
    }],
  }, null, 2));
  console.log('KORE build concluído em dist/server/index.js');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await buildSite();
