import { retryOrderMail } from './notifications.mjs';
import { handleApi } from './api.mjs';
import { handlePaymentWebhook, reconcilePayments } from './payments.mjs';
import { expireStaleReservations } from './stock.mjs';
import html from 'virtual:html';
import css from '../client/style.css';
import storeHtml from 'virtual:store-html';
import storeCss from 'virtual:store-css';
import logo from '../client/kore.svg';
import partTiles from '../client/part-tiles.webp';
import storeHero from '../client/store-hero.webp';
import client from 'virtual:client';
import storeClient from 'virtual:store-client';
import { displayFont, font } from 'virtual:font';
import { handleStoreApi, sitemapXml, escapeHtml, storeIndexable, storeOrigin, safePhone } from './store.mjs';

const assetHeaders = { 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' };
const pageHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

function asset(body, type) {
  return new Response(body, { headers: { ...assetHeaders, 'Content-Type': type } });
}

const adminApis = new Set([
  '/api/workspace', '/api/history', '/api/invoices', '/api/imports', '/api/product-image',
  '/api/orders', '/api/finance', '/api/shipments', '/api/org', '/api/privacy/protect-data',
]);

export function isAdminRoute(pathname) {
  return pathname === '/admin' || pathname.startsWith('/admin/') || adminApis.has(pathname);
}

const privateStorePages = new Set(['/carrinho', '/conta', '/checkout']);

function isPrivateStorePath(pathname) {
  return privateStorePages.has(pathname) || pathname.startsWith('/pedido/') || pathname.startsWith('/checkout/');
}

function storePage(request, env, product = null, status = 200) {
  const url = new URL(request.url);
  const origin = storeOrigin(env, url);
  const canonical = origin + url.pathname;
  const image = product?.imageUrl ? origin + product.imageUrl : '';
  const title = product ? product.name + ' | KORE Motopeças'
    : url.pathname === '/politica-de-privacidade' ? 'Privacidade | KORE Motopeças'
      : url.pathname === '/carrinho' ? 'Carrinho | KORE Motopeças'
        : url.pathname === '/conta' ? 'Minha Conta | KORE Motopeças'
          : url.pathname.startsWith('/checkout') ? 'Finalizar Pedido | KORE Motopeças'
            : url.pathname.startsWith('/pedido/') ? 'Acompanhar Pedido | KORE Motopeças'
              : 'KORE | Peças e acessórios para motocicletas';
  const description = product
    ? (product.descriptionShort || product.name + ' · Peça e acessório para motocicleta na KORE.').slice(0, 170)
    : 'Consulte o catálogo KORE, pesquise por peça e veja as aplicações cadastradas para motocicletas.';
  const indexable = !__KORE_PUBLIC_DEMO__ && storeIndexable(env) && status === 200 && !isPrivateStorePath(url.pathname);
  const productData = product && JSON.stringify({
    '@context': 'https://schema.org', '@type': 'Product', name: product.name, sku: product.sku,
    description: product.descriptionShort || product.description || product.name,
    ...(image ? { image } : {}),
    offers: {
      '@type': 'Offer', priceCurrency: 'BRL', price: (product.salePrice / 100).toFixed(2), url: canonical,
      ...(product.availability === 'own' ? { availability: 'https://schema.org/InStock' } : {}),
    },
  }).replace(/[<&>]/g, character => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
  const fields = {
    TITLE: escapeHtml(title), DESCRIPTION: escapeHtml(description), CANONICAL: escapeHtml(canonical),
    CONTACT: __KORE_PUBLIC_DEMO__ ? '' : safePhone(env.KORE_WHATSAPP_PHONE),
    OG_TYPE: product ? 'product' : 'website', ROBOTS: indexable ? 'index,follow' : 'noindex,nofollow',
    PRELOAD: url.pathname === '/' ? '<link rel="preload" as="image" href="/assets/store-hero.webp" fetchpriority="high">' : '',
    OG_IMAGE: image ? '<meta property="og:image" content="' + escapeHtml(image) + '">' : '',
    PRODUCT_CONTENT: product ? '<main><h1>' + escapeHtml(product.name) + '</h1><p>' +
      escapeHtml(product.description || product.descriptionShort) + '</p><p>SKU ' + escapeHtml(product.sku) +
      ' · ' + (product.salePrice/100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + '</p></main>' :
      url.pathname === '/' ? '<main><h1>Peças para a sua moto</h1><p>Consulte peças por nome, SKU ou código OEM e confira a aplicação cadastrada.</p></main>' : '',
    PRODUCT_JSONLD: productData ? '<script type="application/ld+json">' + productData + '</script>' : '',
  };
  const body = storeHtml.replace(/%%([A-Z_]+)%%/g, (_, field) => fields[field]);
  return new Response(request.method === 'HEAD' ? null : body, { status, headers: {
    ...pageHeaders, 'Cache-Control': 'no-store', 'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...(indexable ? {} : { 'X-Robots-Tag': 'noindex, nofollow' }),
  } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname.startsWith('/api/store/')) return handleStoreApi(request, env);
    if (!__KORE_PUBLIC_DEMO__ && pathname.startsWith('/api/webhooks/payments/')) {
      const provider = pathname.slice('/api/webhooks/payments/'.length);
      return handlePaymentWebhook(request, env, provider);
    }
    if (!__KORE_PUBLIC_DEMO__ && adminApis.has(pathname)) {
      return handleApi(request, env);
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    switch (pathname) {
      case '/assets/app.css': return asset(css, 'text/css; charset=utf-8');
      case '/assets/app.js': return asset(client, 'text/javascript; charset=utf-8');
      case '/assets/store.js': return asset(storeClient, 'text/javascript; charset=utf-8');
      case '/assets/store.css': return asset(storeCss, 'text/css; charset=utf-8');
      case '/assets/store-hero.webp': return asset(storeHero, 'image/webp');
      case '/assets/pecas-moto.webp': return asset(partTiles, 'image/webp');
      case '/assets/inter.woff2': return asset(font, 'font/woff2');
      case '/assets/display.woff2': return asset(displayFont, 'font/woff2');
      case '/favicon.ico':
      case '/assets/kore.svg': return asset(logo, 'image/svg+xml');
      case '/robots.txt': {
        const rules = !__KORE_PUBLIC_DEMO__ && storeIndexable(env)
          ? `Allow: /\nDisallow: /admin\nDisallow: /api/\nSitemap: ${storeOrigin(env, url)}/sitemap.xml\n`
          : 'Disallow: /\nDisallow: /admin\n';
        return new Response(request.method === 'HEAD' ? null : 'User-agent: *\n' + rules, {
          headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }
      case '/sitemap.xml':
        if (!__KORE_PUBLIC_DEMO__ && storeIndexable(env)) return sitemapXml(env, storeOrigin(env, url), request.method);
        break;
      case '/':
      case '/politica-de-privacidade':
      case '/carrinho':
      case '/conta':
      case '/checkout':
        return storePage(request, env);
      default: break;
    }

    if (pathname.startsWith('/pedido/') || pathname.startsWith('/checkout/pagamento/')) {
      return storePage(request, env);
    }

    if (pathname === '/admin/' || /^\/admin(?:\/[^/]+)?$/.test(pathname)) {
      const headers = { ...pageHeaders, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'same-origin', 'X-Robots-Tag': 'noindex, nofollow' };
      if (!__KORE_PUBLIC_DEMO__ && !request.headers.get('oai-authenticated-user-id')) {
        return new Response(request.method === 'HEAD' ? null : 'Entre com sua conta para abrir o painel.', { status: 401, headers });
      }
      return new Response(request.method === 'HEAD' ? null : html, { headers });
    }

    if (/^\/produto\/[^/]+$/.test(pathname)) {
      if (__KORE_PUBLIC_DEMO__) return storePage(request, env);
      const apiUrl = new URL('/api/store/products/' + pathname.slice('/produto/'.length), url.origin);
      const productResponse = await handleStoreApi(new Request(apiUrl), env);
      if (!productResponse.ok) return storePage(request, env, null, productResponse.status);
      return storePage(request, env, await productResponse.json());
    }
    return new Response('Página não encontrada.', { status: 404, headers: { 'X-Content-Type-Options': 'nosniff' } });
  },
  async scheduled(_event, env) {
    if (__KORE_PUBLIC_DEMO__ || !env?.DB || !env?.KORE_STORE_OWNER) return;
    try {
      await expireStaleReservations(env.DB, env.KORE_STORE_OWNER);
      await reconcilePayments(env.DB, env, env.KORE_STORE_OWNER);
      const now = new Date().toISOString();
      await env.DB.prepare(
        `DELETE FROM customer_sessions WHERE id IN (
          SELECT id FROM customer_sessions WHERE expires_at <= ? OR revoked_at IS NOT NULL LIMIT 200
        )`,
      ).bind(now).run();
      await env.DB.prepare(
        `DELETE FROM customer_tokens WHERE id IN (
          SELECT id FROM customer_tokens WHERE expires_at <= ? OR used_at IS NOT NULL LIMIT 200
        )`,
      ).bind(now).run();
    } catch (error) {
      console.error('KORE scheduled maintenance', error.name);
    }
    try { await retryOrderMail(env.DB, env, env.KORE_STORE_OWNER); }
    catch (error) { console.error('KORE scheduled email', error.name); }
  },
};
