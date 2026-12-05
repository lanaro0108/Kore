import { handleApi } from './api.mjs';
import html from 'virtual:html';
import css from '../client/style.css';
import storeHtml from 'virtual:store-html';
import storeCss from 'virtual:store-css';
import logo from '../client/kore.svg';
import partTiles from '../client/part-tiles.webp';
import client from 'virtual:client';
import storeClient from 'virtual:store-client';
import { displayFont, font } from 'virtual:font';
import { handleStoreApi, seoProductResponse, sitemapXml } from './store.mjs';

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

function storefrontShell(env, url, pathname = url.pathname, productJsonLd = '{}') {
  const origin = (env.KORE_STORE_ORIGIN || url.origin).replace(/\/$/, '');
  const title = pathname === '/politica-de-privacidade' ? 'Privacidade | KORE Motopeças' : 'KORE | Peças e acessórios para motocicletas';
  const description = 'Consulte o catálogo KORE, pesquise por peça e veja as aplicações cadastradas para motocicletas.';
  return storeHtml.replaceAll('%%TITLE%%', title).replaceAll('%%DESCRIPTION%%', description)
    .replaceAll('%%CANONICAL%%', origin + pathname).replaceAll('%%OG_IMAGE%%', '').replaceAll('%%PRODUCT_JSONLD%%', productJsonLd);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname.startsWith('/api/store/')) return handleStoreApi(request, env);
    if (!__KORE_PUBLIC_DEMO__ && ['/api/workspace', '/api/history', '/api/invoices', '/api/imports', '/api/product-image'].includes(pathname)) {
      return handleApi(request, env);
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    switch (pathname) {
      case '/assets/app.css': return asset(css, 'text/css; charset=utf-8');
      case '/assets/app.js': return asset(client, 'text/javascript; charset=utf-8');
      case '/assets/store.js': return asset(storeClient, 'text/javascript; charset=utf-8');
      case '/assets/store.css': return asset(storeCss, 'text/css; charset=utf-8');
      case '/assets/pecas-moto.webp': return asset(partTiles, 'image/webp');
      case '/assets/inter.woff2': return asset(font, 'font/woff2');
      case '/assets/display.woff2': return asset(displayFont, 'font/woff2');
      case '/favicon.ico':
      case '/assets/kore.svg': return asset(logo, 'image/svg+xml');
      case '/robots.txt': return new Response(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\nSitemap: ${(env.KORE_STORE_ORIGIN || url.origin).replace(/\/$/, '')}/sitemap.xml\n`, {
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
      });
      case '/sitemap.xml': return sitemapXml(env, env.KORE_STORE_ORIGIN || url.origin);
      case '/admin':
      case '/admin/':
        return new Response(request.method === 'HEAD' ? null : html, { headers: {
          ...pageHeaders, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'same-origin', 'X-Robots-Tag': 'noindex, nofollow',
        } });
      case '/':
      case '/politica-de-privacidade':
        return new Response(request.method === 'HEAD' ? null : storefrontShell(env, url), { headers: {
          ...pageHeaders, 'Cache-Control': 'public, max-age=60', 'Referrer-Policy': 'strict-origin-when-cross-origin',
        } });
      default: break;
    }

    if (/^\/admin\/[^/]+$/.test(pathname)) return new Response(request.method === 'HEAD' ? null : html, { headers: {
      ...pageHeaders, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'same-origin', 'X-Robots-Tag': 'noindex, nofollow',
    } });

    if (/^\/produto\/[^/]+$/.test(pathname)) {
      let slug;
      try { slug = decodeURIComponent(pathname.slice('/produto/'.length)); }
      catch { return new Response('Produto não encontrado.', { status: 404, headers: pageHeaders }); }
      const apiUrl = new URL('/api/store/products/' + encodeURIComponent(slug), url.origin);
      const productResponse = await handleStoreApi(new Request(apiUrl), env);
      if (!productResponse.ok) return new Response(request.method === 'HEAD' ? null : storefrontShell(env, url), {
        status: productResponse.status === 503 ? 503 : 404,
        headers: { ...pageHeaders, 'Cache-Control': 'public, max-age=30', 'Referrer-Policy': 'strict-origin-when-cross-origin' },
      });
      const product = await productResponse.json();
      const shell = seoProductResponse(product, storefrontShell(env, url, pathname, '%%PRODUCT_JSONLD%%'), env.KORE_STORE_ORIGIN || url.origin);
      return new Response(request.method === 'HEAD' ? null : shell, { headers: {
        ...pageHeaders, 'Cache-Control': 'public, max-age=60', 'Referrer-Policy': 'strict-origin-when-cross-origin',
      } });
    }
    return new Response('Página não encontrada.', { status: 404, headers: { 'X-Content-Type-Options': 'nosniff' } });
  },
};
