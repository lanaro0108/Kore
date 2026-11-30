import { createRemoteJWKSet, jwtVerify } from 'jose';
import worker from './worker.mjs';

const keysByIssuer = new Map();
const headers = { 'Cache-Control': 'no-store' };

export default {
  async fetch(request, env) {
    const issuer = env.KORE_ACCESS_ISSUER;
    const audience = env.KORE_ACCESS_AUDIENCE;
    if (!issuer || !/^https:\/\/[a-z\d-]+\.cloudflareaccess\.com$/.test(issuer) || !audience) {
      return new Response('O acesso ao KORE ainda não foi configurado.', { status: 503, headers });
    }

    const token = request.headers.get('Cf-Access-Jwt-Assertion');
    if (token) {
      if (!keysByIssuer.has(issuer)) {
        keysByIssuer.set(issuer, createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer)));
      }
      let identity;
      try {
        const { payload } = await jwtVerify(token, keysByIssuer.get(issuer), {
          issuer,
          audience,
          algorithms: ['RS256'],
          requiredClaims: ['sub', 'exp'],
        });
        identity = payload.sub;
      } catch (error) {
        if (error.code === 'ERR_JWKS_TIMEOUT' || !error.code) {
          console.error('Falha ao verificar Cloudflare Access', error.name);
          return new Response('O serviço de login está indisponível.', { status: 503, headers });
        }
      }
      if (identity) {
        const trustedRequest = new Request(request);
        trustedRequest.headers.set('oai-authenticated-user-id', 'cloudflare:' + identity);
        return worker.fetch(trustedRequest, env);
      }
    }

    return new Response('Entre com sua conta pelo endereço protegido do KORE.', { status: 401, headers });
  },
};
