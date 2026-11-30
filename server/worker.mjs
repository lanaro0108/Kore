import { handleApi } from './api.mjs';
import html from 'virtual:html';
import css from '../client/style.css';
import logo from '../client/kore.svg';
import partTiles from '../client/part-tiles.webp';
import client from 'virtual:client';
import { displayFont, font } from 'virtual:font';

const assetHeaders = { 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' };

function asset(body, type) {
  return new Response(body, { headers: { ...assetHeaders, 'Content-Type': type } });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!__KORE_PUBLIC_DEMO__ && ['/api/workspace', '/api/history', '/api/invoices', '/api/imports'].includes(pathname)) {
      return handleApi(request, env);
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
    switch (pathname) {
      case '/assets/app.css': return asset(css, 'text/css; charset=utf-8');
      case '/assets/app.js': return asset(client, 'text/javascript; charset=utf-8');
      case '/assets/pecas-moto.webp': return asset(partTiles, 'image/webp');
      case '/assets/inter.woff2': return asset(font, 'font/woff2');
      case '/assets/display.woff2': return asset(displayFont, 'font/woff2');
      case '/favicon.ico':
      case '/assets/kore.svg': return asset(logo, 'image/svg+xml');
      case '/':
        return new Response(request.method === 'HEAD' ? null : html, { headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'private, no-cache',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'same-origin',
          'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'",
        } });
      default: return new Response('Página não encontrada.', { status: 404 });
    }
  },
};
