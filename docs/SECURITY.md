# Segurança

## Controles atuais

- O host público não encaminha API ou shell administrativo. O host administrativo exige Cloudflare Access e o Worker substitui o header interno de identidade após validar a identidade do runtime/JWT.
- Owner é sempre usado em consultas e mutações; SQL usa prepared statements. A API pública tem endpoints somente leitura e seleciona apenas produtos ativos/publicados.
- API pública não retorna custos, fornecedores, owner nem quantidade do fornecedor. As imagens R2 não são públicas por bucket; o Worker só entrega imagens referenciadas por produto publicado.
- Upload aceita JPEG/PNG/WebP por assinatura e MIME, nome gerado pelo servidor e até 3 MB. A interface reduz para WebP quando possível. SVG, HTML e arquivos executáveis não são aceitos. A resposta usa `nosniff` e `Content-Disposition: inline`.
- Respostas administrativas e de identidade são `no-store`; catálogo, detalhes e fotos usam `no-store` para que despublicação e remoção se reflitam na próxima requisição. Os assets estáticos do frontend ainda têm cache público.
- CSP, `X-Frame-Options`, `Permissions-Policy` e `Referrer-Policy` são enviados nas páginas. Não há CORS aberto.
- O catálogo comercial aceita somente owner live. Demonstração e homologação têm bloqueio de indexação por padrão. Alterações de imagens verificam o origin quando presente e o vínculo produto/owner antes de acessar o bucket.
- Campos são limitados no backend, valores são centavos, faixas de ano validadas e alterações de fitment/loja são preparadas antes do batch.

## Configuração de produção exigida

1. Configure Access apenas no hostname administrativo, com allowlist de pessoas e MFA obrigatório. Não use `robots.txt` como controle de acesso.
2. Configure `KORE_ADMIN_HOST` e `KORE_STORE_HOST` exatamente com os hostnames da conta. Faça testes anônimos no host público e sem sessão no administrativo.
3. Configure HTTPS no domínio, HSTS no Cloudflare depois de validar subdomínios e WAF/rate limit de borda para upload e APIs.
4. Mantenha bucket R2 privado e permissões do Worker no mínimo necessário. Não coloque token Focus NFe, segredo de webhook ou credenciais em build público.
5. Faça deploy primeiro em homologação, aplique migrations apenas no D1 pretendido e mantenha export/backup recuperável.
6. Restrinja quem pode editar preço, estoque próprio, compatibilidade e publicação. A aplicação ainda não implementa RBAC ou log de auditoria geral.

## Limitações/riscos remanescentes

- O backend administrativo depende de Cloudflare Access e não tem perfis por função nem revogação interna de sessão. Operações administrativas são autorizadas no backend por identidade e owner.
- Não há rate limit local, Turnstile, alertas de abuso ou logs de auditoria persistentes. Configure controles da borda e monitoração antes do tráfego comercial.
- O processamento de imagem é limitado a validação de cabeçalho/assinatura e redução no browser. Não existe serviço de antivírus nem re-encoding confiável no Worker; mantenha o bucket inacessível diretamente e aceite somente formatos raster.
- O serviço comercial não coleta conta/CPF/endereço nem processa pagamento nesta fase. O clique no WhatsApp abre o cliente externo; mensagens enviadas ficam sujeitas à política do provedor e do negócio.
- A suíte não substitui revisão de segurança independente. Não declare o sistema invulnerável ou automaticamente conforme à LGPD.
