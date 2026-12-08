import { createRemoteJWKSet, jwtVerify } from 'jose';
import worker, { isAdminRoute } from './worker.mjs';

const keysByIssuer = new Map();
const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };

function openWorkspace(request, env, identity, email = '', name = '') {
  const trustedRequest = new Request(request);
  trustedRequest.headers.set('oai-authenticated-user-id', 'cloudflare:' + identity);
  if (email) trustedRequest.headers.set('oai-authenticated-user-email', String(email).slice(0, 160));
  else trustedRequest.headers.delete('oai-authenticated-user-email');
  if (name) trustedRequest.headers.set('oai-authenticated-user-name', String(name).slice(0, 120));
  else trustedRequest.headers.delete('oai-authenticated-user-name');
  return worker.fetch(trustedRequest, env);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const storeHost = String(env.KORE_STORE_HOST || '').trim().toLowerCase();
    const adminHost = String(env.KORE_ADMIN_HOST || '').trim().toLowerCase();
    if (storeHost || adminHost) {
      if (storeHost && url.hostname.toLowerCase() === storeHost) {
        if (isAdminRoute(url.pathname)) {
          return new Response('Não encontrado.', { status: 404, headers });
        }
        const publicRequest = new Request(request);
        publicRequest.headers.delete('oai-authenticated-user-id');
        publicRequest.headers.delete('oai-authenticated-user-email');
        publicRequest.headers.delete('oai-authenticated-user-name');
        return worker.fetch(publicRequest, env);
      }
      if (!adminHost || url.hostname.toLowerCase() !== adminHost) {
        return new Response('Não encontrado.', { status: 404, headers });
      }
      if (url.pathname === '/') return Response.redirect(new URL('/admin', url), 302);
    }

    const issuer = env.KORE_ACCESS_ISSUER;
    const audience = env.KORE_ACCESS_AUDIENCE;
    if (!issuer && !audience) {
      try {
        const identity = await ctx?.access?.getIdentity();
        if (identity?.email && typeof identity.user_uuid === 'string' && identity.user_uuid) {
          return openWorkspace(request, env, identity.user_uuid, identity.email, identity.name || '');
        }
      } catch (error) {
        console.error('Falha ao consultar identidade do Cloudflare Access', error.name);
        return new Response('O serviço de login está indisponível.', { status: 503, headers });
      }
      return new Response('Entre com sua conta pelo endereço protegido do KORE.', { status: 401, headers });
    }

    if (!issuer || !/^https:\/\/[a-z\d-]+\.cloudflareaccess\.com$/.test(issuer) || !audience) {
      return new Response('O acesso ao KORE ainda não foi configurado.', { status: 503, headers });
    }

    const token = request.headers.get('Cf-Access-Jwt-Assertion');
    if (token) {
      if (!keysByIssuer.has(issuer)) {
        keysByIssuer.set(issuer, createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer)));
      }
      let identity;
      let email = '';
      let name = '';
      try {
        const { payload } = await jwtVerify(token, keysByIssuer.get(issuer), {
          issuer,
          audience,
          algorithms: ['RS256'],
          requiredClaims: ['sub', 'exp'],
        });
        identity = payload.sub;
        email = typeof payload.email === 'string' ? payload.email : '';
        name = typeof payload.name === 'string' ? payload.name : '';
      } catch (error) {
        if (error.code === 'ERR_JWKS_TIMEOUT' || !error.code) {
          console.error('Falha ao verificar Cloudflare Access', error.name);
          return new Response('O serviço de login está indisponível.', { status: 503, headers });
        }
      }
      if (identity) {
        return openWorkspace(request, env, identity, email, name);
      }
    }

    return new Response('Entre com sua conta pelo endereço protegido do KORE.', { status: 401, headers });
  },
  async scheduled(event, env, ctx) {
    if (typeof worker.scheduled === 'function') {
      ctx?.waitUntil?.(worker.scheduled(event, env));
    }
  },
};
