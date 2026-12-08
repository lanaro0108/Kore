# Segurança

Este documento descreve controles no código, não uma certificação ou garantia de segurança absoluta.

## Identidade e autorização

- Em Cloudflare, `server/cloudflare.mjs` valida assertions JWT do Access com `jose` quando issuer/audience são definidos; a integração Workers pode obter identidade pelo contexto Access. Hostnames permitem separar loja pública e painel.
- O adaptador elimina headers internos enviados pela loja pública. No `npm run dev`, uma identidade local sintética é adicionada apenas pelo servidor local; não exponha esse modo na rede de produção.
- Rotas administrativas validam permissões RBAC no backend, escopam registros pelo workspace e registram auditoria para ações relevantes. A identidade de administrador não vem do formulário.
- Consumidores usam cookie HttpOnly, Secure em HTTPS, SameSite=Lax, expiração, revogação e token CSRF nas mutações; consultas de pedido verificam o proprietário.
- A política Cloudflare Access precisa exigir MFA e restringir e-mails/grupos autorizados. O código não configura a política da conta.

## Senhas e sessões

Novas senhas usam PBKDF2-HMAC-SHA256 com salt aleatório individual e 600.000 iterações. O formato tem versão; contas antigas com 100.000 iterações são verificadas e atualizadas após login válido. Há limite de 8–128 caracteres (máximo 512 bytes), rate limiting, mensagens de login não enumeráveis e revogação de sessões na redefinição de senha.

Benchmark local observado com Node.js 26 nesta máquina: derivação PBKDF2 de 100.000 iterações ~27 ms, 210.000 ~43 ms e 600.000 ~132 ms. Isso não mede Cloudflare Workers. A configuração comercial inclui limite de CPU de 1.000 ms; valide no plano e runtime Cloudflare escolhidos.

Referência: [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html), que recomenda pelo menos 600.000 iterações para PBKDF2-HMAC-SHA256 quando PBKDF2 é necessário.

## Criptografia e segredos

AES-GCM com nonce aleatório de 96 bits, tag autenticada, AAD por campo/registro e prefixo de versão protege nomes, CPF, telefone, endereços, snapshots e rascunhos fiscais definidos em [DATABASE.md](DATABASE.md). Chaves são armazenadas fora do D1 em `KORE_DATA_KEYS`; em produção, dados pessoais legados sem proteção falham de forma fechada. Configure a chave antes de gravar/ler dados comerciais e conclua a migração incremental.

Não criptografa `customers.email` e `orders.customer_email`, que continuam necessários para login/comunicação. Segredos de pagamento, Access, Focus e e-mail ficam em secrets do Worker. Não copie chaves para Git ou para o mesmo backup do D1.

## Pagamentos, webhooks e notificações

- Mercado Pago valida HMAC, timestamp e identificador, consulta o pagamento autenticado e confere referência, valor e moeda.
- Asaas valida o token de webhook e consulta a cobrança autenticada. Divergências ficam para revisão.
- Locks e chaves de idempotência reduzem duplicidade de cobrança e eventos. Conciliação consulta pagamentos pendentes/processing; não expira apenas pelo relógio local.
- Notificações persistem prévia constante sem conteúdo, destinatário mascarado, assunto saneado e erro genérico. A linha idempotente é reivindicada antes do envio. O corpo com token existe somente em memória durante o envio. Retentativas dependem de reinvocação após backoff; não há garantia de entrega exatamente uma vez.
- O evento fiscal não conserva payload remoto bruto; mensagens persistidas são genéricas.

## Logs e resposta a falhas

Erros de integração persistidos não incluem exceção externa bruta. Não adicione logs de senha, cookies, CPF, token, payload de cartão, endereço ou conteúdo fiscal. Use `docs/INCIDENT_RESPONSE.md` em caso de chave perdida, webhook divergente ou exposição suspeita.

## Verificação

`npm run check` cobre casos automatizados listados em [TESTING.md](TESTING.md). Cloudflare Access/MFA, políticas de retenção, firewall, limites de conta, monitoramento remoto, sandbox dos provedores e recuperação de backup ainda precisam de validação externa. Controles técnicos não equivalem a conformidade jurídica.
