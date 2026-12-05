# Registro de mudanças

## Fase 1 — revisão

- Loja redesenhada com o cabeçalho e a paleta do painel, banner ilustrativo de motopeças, seletor de compatibilidade e filtros que recolhem em telas pequenas.
- Galeria com foto principal preservada e até cinco fotos adicionais. O painel permite destacar itens, e o catálogo oferece seleção de destaques e ordenação por data de cadastro.
- Metadados e conteúdo inicial por produto, bloqueio de indexação até ativação e cache desabilitado para leituras sujeitas a despublicação.
- Repetição idempotente do cadastro de produtos com OEM e aplicações, proteção de identidade do host público e validação das operações de imagem.

## Fase 0/1 — catálogo público e gestão integrada

- Adicionadas visão de arquitetura, auditoria, modelo de dados, segurança, privacidade, integração, testes, roadmap e implantação.
- Adicionada migração aditiva para descrição, fabricante, OEM, compatibilidade por motocicleta/ano, imagem, publicação e estoque próprio.
- Adicionada loja pública responsiva com busca por nome/SKU/OEM, filtros por categoria, marca, moto, ano, faixa de preço e disponibilidade, paginação, páginas de produto, sitemap e metadados de compartilhamento.
- Adicionado fluxo administrativo para publicar produtos, manter compatibilidades e códigos, editar estoque próprio e gerenciar imagens raster privadas em R2 (ou arquivos locais no desenvolvimento).
- Adicionada disponibilidade cautelosa baseada no estoque próprio ou na cotação mais recente do fornecedor; dados de custo, fornecedor e quantidade do fornecedor ficam fora da API pública. Arquivo completo pode marcar uma peça ausente como indisponível.
- Importação CSV/XLSX passou a salvar colunas e associações de códigos por fornecedor para reaproveitar na próxima planilha.
- Hosts público e administrativo são separados na camada Cloudflare quando configurados.
- Não foram adicionados checkout, pagamento, conta de consumidor, envio automático de WhatsApp, ingestão automática de mensagem/anexo de fornecedor ou fluxo fiscal novo.
