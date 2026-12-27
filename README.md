# CNI NOTÍCIAS — Plataforma V2 (implantação em nuvem, sem Docker local)

Esta versão preserva o portal HTML como `public/index.html` e acrescenta uma API Cloudflare Worker + banco D1.
Ela foi desenhada para evitar instalação de Docker, Node.js ou permissões administrativas no computador do usuário.

## O que está incluído
- Portal visual CNI NOTÍCIAS preservado.
- API: estado do serviço, fontes, coleta RSS/Atom, fila editorial e feed público.
- Banco D1 com tabelas de fontes e matérias.
- Coleta agendada a cada 5 minutos por Cron Trigger.
- Painel administrativo em `/admin.html`.
- Aprovação humana: somente matérias aprovadas entram em `/api/feed`.
- Deduplicação pelo endereço da matéria.

## O que ainda exige configuração na conta Cloudflare
1. Criar um banco D1 chamado `cni-noticias-db`.
2. Executar `schema.sql` no banco D1.
3. Copiar o ID do banco para `wrangler.toml` no lugar de `COLE_AQUI_O_ID_DO_BANCO_D1`.
4. Publicar o Worker com os arquivos deste pacote e o diretório `public`.
5. Criar um secret `ADMIN_TOKEN` forte no ambiente do Worker.
6. Associar o domínio ao projeto, se desejar usar o domínio próprio.

## Endpoints
- `GET /api/health` — saúde da API.
- `GET /api/sources` — fontes cadastradas.
- `POST /api/sources` — cadastrar fonte (token administrativo).
- `POST /api/ingest` — executar coleta manual (token administrativo).
- `GET /api/editorial/queue` — matérias pendentes (token administrativo).
- `POST /api/articles/{id}/approve` — aprovar (token administrativo).
- `POST /api/articles/{id}/reject` — rejeitar (token administrativo).
- `GET /api/feed` — feed público, somente aprovadas.

## Segurança e limites desta versão
- O token administrativo deve ser mantido em segredo; não o coloque no HTML público nem o envie em mensagens.
- O painel guarda o token apenas na sessão atual do navegador.
- A coleta guarda título, link e resumo fornecido pelo feed; não copia o texto integral de reportagens de terceiros.
- RSS/Atom varia entre editores. Feeds que usem formatos incomuns podem precisar de ajuste.
- CORS está aberto para facilitar a primeira validação. Antes de produção, restringir ao domínio oficial.
- Ainda não há integração com IA, tradução, publicação em redes sociais, uploads de mídia, analytics, contas de usuários ou workflow avançado de correções.
- Não publicar automaticamente notícias urgentes sem revisão humana. O sistema deixa tudo pendente até aprovação.
- O HTML preservado pode conter chamadas e dados editoriais de protótipo; confira e atualize conteúdo, direitos de imagem, anúncios e domínio antes de anunciar o portal como operacional.

## Arquivos
- `public/index.html` — portal existente preservado.
- `public/admin.html` — painel administrativo inicial.
- `src/worker.js` — API e agendamento de coleta.
- `schema.sql` — estrutura do banco D1.
- `wrangler.toml` — configuração de implantação.

Esta é uma base pronta para configuração e implantação, não uma plataforma já publicada. A conta Cloudflare, o banco D1, o token e o domínio precisam ser configurados pelo titular.
