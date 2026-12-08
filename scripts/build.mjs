import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile, copyFile, cp } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

export function validCronExpression(expression) {
  const ranges = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
  const fields = String(expression || '').trim().split(/\s+/);
  if (fields.length !== 5) return false;
  return fields.every((field, index) => field.split(',').every(part => {
    const pieces = part.split('/');
    if (pieces.length > 2) return false;
    const [base, step] = pieces;
    if (step != null && (!/^\d+$/.test(step) || Number(step) < 1 || Number(step) > ranges[index][1] - ranges[index][0] + 1)) return false;
    if (base === '*') return true;
    const bounds = base.split('-').map(Number);
    if (bounds.length > 2 || bounds.some(value => !Number.isInteger(value) || value < ranges[index][0] || value > ranges[index][1])) return false;
    return bounds.length === 1 || bounds[0] <= bounds[1];
  }));
}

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

async function bundleStoreClient(publicDemo, schema) {
  const result = await build({
    absWorkingDir: root,
    entryPoints: ['client/storefront.jsx'],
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
  const [shell, storeShell, css, storefrontCss] = await Promise.all([
    readFile(new URL('../server/shell.html', import.meta.url), 'utf8'),
    readFile(new URL('../server/store-shell.html', import.meta.url), 'utf8'),
    readFile(new URL('../client/style.css', import.meta.url), 'utf8'),
    readFile(new URL('../client/store.css', import.meta.url), 'utf8'),
  ]);
  const fontModule = 'const decode = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)); export const font = decode(' +
    JSON.stringify(font.toString('base64')) + '); export const displayFont = decode(' + JSON.stringify(displayFont.toString('base64')) + ');';

  async function bundleWorkers(publicDemo, entryPoints) {
    const client = await bundleClient(publicDemo, schema);
    const storeClient = await bundleStoreClient(publicDemo, schema);
    const revision = createHash('sha256').update(client).update(css).update(storeClient).update(storefrontCss).digest('hex').slice(0, 12);
    const html = shell.replace(/(\/assets\/app\.(?:css|js))"/g, '$1?v=' + revision + '"');
    const storeHtml = storeShell.replace(/(\/assets\/(?:app\.css|store\.(?:css|js)))"/g, '$1?v=' + revision + '"');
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
        'virtual:store-html': 'export default ' + JSON.stringify(storeHtml),
        'virtual:store-css': 'export default ' + JSON.stringify(storefrontCss),
        'virtual:client': 'export default ' + JSON.stringify(client),
        'virtual:store-client': 'export default ' + JSON.stringify(storeClient),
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
  const imageBucket = process.env.KORE_IMAGES_BUCKET?.trim();
  const reconciliationCron = process.env.KORE_RECONCILIATION_CRON?.trim() || '*/15 * * * *';
  if (!publicDemo && !validCronExpression(reconciliationCron)) {
    throw new Error('KORE_RECONCILIATION_CRON deve conter uma expressão Cron de cinco campos.');
  }
  if (!publicDemo && databaseId && !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(databaseId)) {
    throw new Error('KORE_D1_DATABASE_ID deve ser o ID do banco D1 no Cloudflare.');
  }
  await writeFile(new URL('../dist/server/wrangler.json', import.meta.url), JSON.stringify({
    name: process.env.KORE_WORKER_NAME?.trim() || 'kore-supplyflow',
    main: publicDemo ? 'public-demo.js' : 'cloudflare.js',
    compatibility_date: '2025-10-01',
    ...(!publicDemo ? { triggers: { crons: [reconciliationCron] }, limits: { cpu_ms: 1000 } } : {}),
    d1_databases: publicDemo ? [] : [{
      binding: manifest.d1,
      database_name: process.env.KORE_D1_DATABASE_NAME?.trim() || 'supplyflow',
      database_id: databaseId || '00000000-0000-0000-0000-000000000000',
      migrations_dir: '../drizzle',
    }],
    ...(publicDemo || !imageBucket ? {} : { r2_buckets: [{ binding: 'PRODUCT_IMAGES', bucket_name: imageBucket }] }),
  }, null, 2));
  const deployDirectory = new URL('../.wrangler/deploy/', import.meta.url);
  await mkdir(deployDirectory, { recursive: true });
  await writeFile(new URL('config.json', deployDirectory), JSON.stringify({
    configPath: '../../dist/server/wrangler.json',
  }));
  console.log('KORE build concluído em dist/server/index.js');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await buildSite();
