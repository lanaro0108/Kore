import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile, copyFile, cp } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

async function bundleClient(publicDemo, schema) {
  const result = await build({
    absWorkingDir: root,
    entryPoints: ['client/main.jsx'],
    jsx: 'automatic',
    bundle: true,
    minify: true,
    write: false,
    define: { 'process.env.NODE_ENV': '"production"', __KORE_PUBLIC_DEMO__: String(publicDemo) },
    external: ['node:*'],
    target: ['chrome100', 'safari15'],
    plugins: [virtualModules({ 'virtual:demo-schema': 'export default ' + JSON.stringify(schema) })],
  });
  return result.outputFiles[0].text;
}

function virtualModules(sources) {
  return {
    name: 'inline-site-assets',
    setup(builder) {
      builder.onResolve({ filter: /^virtual:/ }, args => ({ path: args.path, namespace: 'site-asset' }));
      builder.onLoad({ filter: /.*/, namespace: 'site-asset' }, args => ({ contents: sources[args.path], loader: 'js' }));
    },
  };
}

export async function buildSite() {
  const migrationDirectory = new URL('../drizzle/', import.meta.url);
  const filenames = (await readdir(migrationDirectory)).filter(name => name.endsWith('.sql')).sort();
  const schema = (await Promise.all(filenames.map(name => readFile(new URL(name, migrationDirectory), 'utf8')))).join('\n');
  const font = await readFile(new URL('../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', import.meta.url));
  const displayFont = await readFile(new URL('../node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2', import.meta.url));
  const [shell, css] = await Promise.all([
    readFile(new URL('../server/shell.html', import.meta.url), 'utf8'),
    readFile(new URL('../client/style.css', import.meta.url), 'utf8'),
  ]);
  const fontModule = 'const decode = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)); export const font = decode(' +
    JSON.stringify(font.toString('base64')) + '); export const displayFont = decode(' + JSON.stringify(displayFont.toString('base64')) + ');';

  async function bundleWorkers(publicDemo, entryPoints) {
    const client = await bundleClient(publicDemo, schema);
    const revision = createHash('sha256').update(client).update(css).digest('hex').slice(0, 12);
    const html = shell.replace(/(\/assets\/app\.(?:css|js))"/g, '$1?v=' + revision + '"');
    await build({
      absWorkingDir: root,
      entryPoints,
      outdir: 'dist/server',
      bundle: true,
      format: 'esm',
      platform: 'neutral',
      target: 'es2022',
      minify: true,
      define: { __KORE_PUBLIC_DEMO__: String(publicDemo) },
      loader: { '.html': 'text', '.css': 'text', '.svg': 'text', '.webp': 'binary' },
      plugins: [virtualModules({
        'virtual:html': 'export default ' + JSON.stringify(html),
        'virtual:client': 'export default ' + JSON.stringify(client),
        'virtual:font': fontModule,
      })],
    });
  }

  await bundleWorkers(false, { index: 'server/worker.mjs', cloudflare: 'server/cloudflare.mjs' });
  await bundleWorkers(true, { 'public-demo': 'server/worker.mjs' });
  await mkdir(new URL('../dist/.openai/', import.meta.url), { recursive: true });
  await copyFile(new URL('../.openai/hosting.json', import.meta.url), new URL('../dist/.openai/hosting.json', import.meta.url));
  await cp(new URL('../drizzle/', import.meta.url), new URL('../dist/drizzle/', import.meta.url), { recursive: true });
  const manifest = JSON.parse(await readFile(new URL('../.openai/hosting.json', import.meta.url), 'utf8'));
  const publicDemo = process.env.KORE_PUBLIC_DEMO !== '0';
  const databaseId = process.env.KORE_D1_DATABASE_ID?.trim();
  if (!publicDemo && databaseId && !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(databaseId)) {
    throw new Error('KORE_D1_DATABASE_ID deve ser o ID do banco D1 no Cloudflare.');
  }
  await writeFile(new URL('../dist/server/wrangler.json', import.meta.url), JSON.stringify({
    name: process.env.KORE_WORKER_NAME?.trim() || 'kore-supplyflow',
    main: publicDemo ? 'public-demo.js' : 'cloudflare.js',
    compatibility_date: '2025-10-01',
    d1_databases: publicDemo ? [] : [{
      binding: manifest.d1,
      database_name: process.env.KORE_D1_DATABASE_NAME?.trim() || 'supplyflow',
      database_id: databaseId || '00000000-0000-0000-0000-000000000000',
      migrations_dir: '../drizzle',
    }],
  }, null, 2));
  const deployDirectory = new URL('../.wrangler/deploy/', import.meta.url);
  await mkdir(deployDirectory, { recursive: true });
  await writeFile(new URL('config.json', deployDirectory), JSON.stringify({
    configPath: '../../dist/server/wrangler.json',
  }));
  console.log('KORE build concluído em dist/server/index.js');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await buildSite();
