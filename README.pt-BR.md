# Mock API

[![CI](https://github.com/leandro-jm/generative-mock-api/actions/workflows/ci.yml/badge.svg)](https://github.com/leandro-jm/generative-mock-api/actions/workflows/ci.yml)
[![Licença: Apache-2.0](https://img.shields.io/badge/licen%C3%A7a-Apache--2.0-blue.svg)](LICENSE)
![Node ≥ 24](https://img.shields.io/badge/node-%E2%89%A524-339933)

[English](README.md) · **Português**

APIs com dados fictícios seguindo **OpenAPI 3.1**, com autenticação, documentação Swagger e um painel para configurar tudo. Serve para testes, demos e protótipos de front.

- **3 módulos prontos**: RH Trabalhista, Filmes (com pôster e backdrop) e Livros (com capa). Dados coerentes, com CPF, CNPJ, PIS e ISBN válidos, gerados por semente.
- **Gerar com IA**: descreva um domínio ("clínica veterinária com tutores, pets e consultas") e a IA desenha recursos, campos, gráficos, diagramas e ações. O servidor gera os dados e publica CRUD, views e OpenAPI na hora. Funciona com Anthropic (Claude) ou qualquer API compatível com OpenAI (OpenAI, OpenRouter, Groq, Ollama).
- **7 views para o front**, com formato fixo em todo módulo: `table`, `card`, `form`, `plan` (ação com confirmação), `map` (GeoJSON), `chart` e `diagram`.
- **Swagger UI** por workspace em `/w/<handle>/docs` e spec em `/w/<handle>/openapi.json` / `.yaml` (tudo) ou `/w/<handle>/openapi/<módulo>.json`.
- **Configurações na tela**: tudo que seria variável de ambiente fica em Configurações e vale na hora (precedência: tela > env > padrão).
- **Contas com workspaces isolados**: cada conta tem o seu workspace (`/api/v1/w/<handle>/…`) com módulos, dados, planos, API keys e configurações próprios. O cadastro é fechado, por convite ou aberto (o admin decide), e cada usuário traz a própria chave de IA.
- **Deploy no Dokploy** com um único container e SQLite em volume.

## Rodar local

Pré-requisitos: Node 24+ e pnpm.

```bash
pnpm install
pnpm dev          # servidor em :4310 e painel (Vite) em :5173
```

Abra http://localhost:5173 e crie o admin (isso cria também o workspace dele). Em **Módulos**, instale os demos que quiser; em dev, adicione `http://localhost:5173` em **Origens do painel** só se for chamar a API de outra porta com cookie. Os dados ficam em `apps/server/data` (SQLite); para outro lugar, defina `DATA_DIR` num `.env` na raiz (veja `.env.example`).

Ou com Docker:

```bash
docker compose up --build   # http://localhost:4310
```

Testes: `pnpm test` (Vitest: cálculos, query, auth, CRUD, as 7 views, planos, OpenAPI válida, IA com provedor falso, isolamento entre workspaces, cadastro e convites, CSRF/CORS, proteção contra força bruta, cotas e a migração do banco). Tipos: `pnpm typecheck`.

## Contas e workspaces

Cada conta é dona de um **workspace**, identificado por um **handle** público. Tudo lá dentro fica isolado das outras contas: módulos (o mesmo slug pode existir em vários workspaces), registros, planos, API keys, documentação e as configurações do workspace.

- **Cadastro** (**Usuários** → *Cadastro de contas*, ou a env `AUTH_SIGNUP`): `closed` (padrão; só o admin cria contas), `invite` (links de uso único com validade, opcionalmente presos a um e-mail e a um papel) ou `open` (qualquer pessoa se cadastra em `/cadastro`). Não há envio de e-mail: a troca de senha esquecida é feita pelo admin.
- **Papéis**: `admin` administra a instância (usuários, convites, configurações, auditoria) e tem o próprio workspace, mas **não lê os workspaces dos outros**. `user` é dono do seu workspace. Acesso só de leitura é um scope de chave (`*:read`).
- **Credenciais presas ao workspace do dono**: API key, JWT ou sessão da tela de uma conta recebem `403` em outro workspace, inclusive de admins.
- **Acesso sem credencial** é por workspace (**Minha conta** → *Acesso ao workspace*): `off` (padrão), `read` ou `write`. Imagens geradas e documentação são privadas por padrão (as imagens mostram o título do registro); ligue *Imagens públicas* para usar em `<img>` fora do painel.
- **Demos** (RH, Filmes, Livros) são instalados sob demanda em cada workspace, cada um com a própria cópia dos dados.
- **Chaves de IA por usuário (BYOK)** em **Minha conta** → *IA generativa*, cifradas e presas ao usuário. A chave da instância só é usada por admins, a menos que **Compartilhar a chave da instância** esteja ligado. Usuários comuns só escolhem base URLs OpenAI-compatíveis de uma lista permitida (`AI_USER_BASE_URLS`), para o servidor não ser apontado para a rede interna.
- **Cotas** (Configurações → *Limites por conta*): módulos, registros e tamanho total dos dados por workspace, tamanho de um registro, API keys por usuário, gerações de IA por hora, escala máxima de dados e tamanho do corpo. Workspaces de admins ficam isentos por padrão.
- **Proteção do login**: 5 falhas de um e-mail vindas do mesmo IP bloqueiam esse par por 15 minutos (o dono ainda entra de outro lugar); 10× isso somando vários IPs bloqueia o e-mail. O reset de senha pelo admin desbloqueia. Trocar a senha invalida as sessões e os JWT de login emitidos antes.
- **Excluir a própria conta**: em **Minha conta** → *Excluir minha conta*, digite o handle e a senha. Workspace, módulos, dados, planos, API keys (e os tokens gerados por elas), sessões e configurações são apagados na hora. O único admin não pode excluir a própria conta.
- **Handles de workspaces excluídos ou renomeados ficam 30 dias em quarentena**, para ninguém herdar as URLs e os clientes de outra conta.
- **Auditoria** (só admins): cadastros, logins (inclusive falhas e bloqueios), convites, trocas e resets de senha, contas excluídas, API keys, configurações e instalação de módulos, com filtro por tipo de evento e busca por e-mail, IP ou handle. Os registros ficam 90 dias. Chamadas às APIs mockadas e o conteúdo dos workspaces não são registrados.

**Atualizando da 0.1**: no primeiro start o banco migra sozinho. Cada usuário ganha um workspace (handle a partir do e-mail), os módulos e dados que existiam vão para o workspace do admin mais antigo, `editor`/`viewer` viram `user`, e sessões e API keys continuam valendo. As URLs antigas `/api/v1/<módulo>/…` seguem respondendo pelo workspace desse admin, com header `Deprecation` (desligue com `LEGACY_ROUTES=false`); `/docs` e `/openapi.json` redirecionam para o workspace de quem chama.

## Usando as APIs

Cada workspace responde em `/api/v1/w/<handle>`. Crie uma chave em **API Keys** e envie no header, ou troque por um JWT:

```bash
curl -H "X-API-Key: mk_..." "http://localhost:4310/api/v1/w/meu-time/filmes/filmes?limit=5&sort=-ano"

curl -X POST http://localhost:4310/api/v1/auth/token \
  -H "content-type: application/json" -d '{"apiKey":"mk_..."}'
# → { "access_token": "...", "token_type": "Bearer", "expires_in": 3600, "workspace": { "handle": "meu-time", "url": "…/api/v1/w/meu-time" } }
```

Também aceita `{ "email", "password" }` de um usuário do painel. Chaves têm scopes: `*`, `*:read`, `<módulo>:read`, `<módulo>:write`, e só valem no workspace do dono. Um JWT gerado a partir de uma chave deixa de valer quando a chave é revogada. API keys e JWT servem só para as APIs mockadas; a API do painel (`/admin-api`) exige a sessão da tela.

Nos exemplos abaixo, `/api/v1/<módulo>` abrevia `/api/v1/w/<handle>/<módulo>`.

### Listagens

`GET /api/v1/<módulo>/<recurso>` aceita:

| Parâmetro | Exemplo |
| --- | --- |
| `page`, `limit` | `?page=2&limit=50` (total em `X-Total-Count`, links em `Link`) |
| `sort` | `?sort=-preco,titulo` |
| `q` | `?q=farol` (sem acento, sem diferenciar maiúsculas) |
| filtros | `?status=Ativo`, `?preco[gte]=50`, `?generos=Fantasia`, `?uf[in]=SP,RJ`, `?nome[like]=silva` |
| `fields` | `?fields=titulo,ano` |
| `expand` | `?expand=diretor_id,elenco_ids` (embute os registros referenciados) |

Erros seguem `application/problem+json` (RFC 9457), com `errors[]` por campo quando o corpo não segue o schema.

### Views

| View | Endpoint | Formato |
| --- | --- | --- |
| table | `GET …/<recurso>/_views/table` | colunas + página de dados com rótulos das referências |
| card | `GET …/<recurso>/_views/card[?id=]` | `{ title, subtitle, image, badges, description, fields }` |
| form | `GET …/<recurso>/_views/form?mode=create\|edit&id=` | JSON Schema + uiSchema (widgets, máscaras, opções, etapas) + valores iniciais |
| plan | `POST …/<módulo>/plans` → `POST …/plans/{id}/confirm` | impacto (excluir, alterar, desvincular, criar, com diff) + confirmação |
| map | `GET …/<recurso>/_views/map` | GeoJSON `FeatureCollection` (Point, LineString, Polygon) |
| chart | `GET …/<módulo>/_views/charts/<nome>` ou `…/<recurso>/_views/chart?groupBy=&metric=` | `{ type, labels, series[] }` |
| diagram | `GET …/<módulo>/_views/diagrams/<nome>` | `{ kind: tree\|graph\|flow, nodes, edges }` |

A **Galeria de views** do painel desenha cada uma delas a partir desses endpoints.

**Plan** é a ação que pede confirmação do usuário: nada muda até o `confirm`. Exclusões calculam a cascata pelas referências (cascade, unlink ou restrict, este último bloqueia). Há ações em lote (reajuste de preço ou salário com diff por registro) e ações do domínio (no RH: desligar colaborador, que calcula a rescisão, cria o S-2299, encerra benefícios e cancela escalas). Ações graves exigem uma frase (`EXCLUIR 12 REGISTROS`, `CONFIRMAR`). O confirm responde 409 se os dados mudaram depois do plano e 410 se ele expirou. Com **Exigir plano para excluir** ligado, um `DELETE` direto responde 428 trazendo o plano; repita com `X-Confirm-Plan: <id>`.

### Imagens

Pôsteres, backdrops, capas e fotos são desenhados pelo servidor, determinísticos por registro: `…/filmes/filmes/1/poster.svg`, `…/livros/livros/1/capa.png?w=300`. Por padrão exigem credencial (o painel manda a sessão); para usar em `<img>` fora dele, ligue *Imagens públicas* no workspace em Minha conta → Acesso ao workspace. As imagens mostram o título do registro: ligue só se os títulos puderem ser públicos.

### Simulação

Em qualquer chamada: `X-Mock-Delay: 1500` (atraso em ms) e `X-Mock-Status: 503` (força o erro). Em Minha conta → Comportamento do mock, por workspace: latência mínima e máxima, taxa de erro aleatória, tamanho de página e confirmação de exclusão. O limite de requisições por minuto (por credencial, ou por IP sem credencial) é configuração da instância.

## Módulos prontos

| Módulo | Recursos | Destaques |
| --- | --- | --- |
| **RH Trabalhista** (`/api/v1/rh`) | empresas, departamentos, cargos, postos-trabalho, colaboradores, escalas, marcações de ponto, rondas, holerites, férias, afastamentos, benefícios, rescisões, eventos eSocial | Organograma (tree), postos com cerca virtual (Polygon), ponto geolocalizado dentro ou fora da cerca, rondas (LineString), holerites com INSS e IRRF, turnover; cálculos em `POST /calculos/{inss,irrf,ferias,rescisao}`; planos: desligar colaborador, excluir departamento realocando pessoas, aprovar férias, reajuste salarial |
| **Filmes** (`/api/v1/filmes`) | gêneros, pessoas, filmes, avaliações, locações, cinemas | Pôster, backdrop e fotos gerados; títulos fictícios; locações de filmagem e cinemas no mapa; grafo elenco e direção; bilheteria por ano e gênero |
| **Livros** (`/api/v1/livros`) | editoras, autores, séries, livros, avaliações, livrarias, vendas | Capas geradas; ISBN-10/13 válidos (`GET /livros/isbn/{isbn}`); livrarias e bibliotecas no mapa; vendas por mês e canal; grafo autor, livro e editora; reajuste de preço em lote |

As tabelas de INSS e IRRF ficam em Configurações → RH Trabalhista. Os valores são ilustrativos e servem para teste, não para cálculos reais.

## Gerar com IA

1. Em **Minha conta → IA generativa**, escolha o provedor e informe a sua chave (fica cifrada e presa à sua conta). Use **Testar conexão** para conferir. O admin também pode definir uma chave da instância em Configurações, usada por admins ou compartilhada com todos.
   - **Anthropic**: modelo padrão `claude-opus-5-5`, com esforço configurável e fallback automático em caso de recusa.
   - **OpenAI-compatível**: base URL e modelo livres. Se o provedor não aceitar `json_schema`, desligue "Saída estruturada".
2. Em **Gerar com IA**, descreva o domínio. A prévia mostra os recursos, quais das 7 views o módulo cobre (com um botão para pedir à IA que cubra as que faltam), uma amostra de dados e a definição em JSON, que dá para editar.
3. **Refine** em linguagem natural quantas vezes quiser e clique em **Salvar e publicar**. Os endpoints entram no ar e na documentação na hora.

A IA só desenha a estrutura (campos, tipos, dicas de geração); os registros são gerados no servidor, então dá para pedir milhares sem custo extra. Se a definição vier incoerente (ex.: referência a um recurso que não existe), o servidor devolve os erros à IA e pede a correção uma vez antes de mostrar a prévia.

Também é possível criar ou editar um módulo colando o JSON da definição (botão **Definição** no módulo).

## Configurações

Só estas precisam ser variáveis de ambiente (existem antes de o app subir):

| Variável | Padrão | O quê |
| --- | --- | --- |
| `APP_SECRET` | gerado e salvo em `DATA_DIR/.app-secret` | Assina sessões e JWT e cifra os segredos guardados. **Defina em produção.** Trocar desloga todo mundo e invalida as chaves de IA salvas. |
| `PORT` | `4310` | Porta HTTP. |
| `DATA_DIR` | `./data` (no Docker, `/app/data`) | Onde ficam o SQLite e o segredo gerado. |
| `SETUP_TOKEN` | — | Se definido, o primeiro acesso exige este token. |
| `TRUST_PROXY` | redes privadas | Quais proxies podem definir `X-Forwarded-For/Proto/Host`. Padrão: `loopback,linklocal,uniquelocal` (Traefik/Docker em rede privada), então um cliente da internet não forja o IP nem o HTTPS. Aceita também IPs/CIDRs (inclua as faixas da Cloudflare se ela fizer proxy), número de saltos (`1`, modo antigo) ou `0` (nenhum: use se o app ficar exposto direto). |
| `LOG_LEVEL` | `info` | Nível do log. |

Todo o resto (nome do app, URL pública, CORS e origens do painel, modo de cadastro, regras de senha e de bloqueio, validade de JWT e sessão, cotas, rate limit, provedor, chave e modelo de IA, padrões de todo workspace como latência, paginação, idioma dos dados e tabelas de INSS/IRRF…) está em **Configurações** (só admins). Os valores de workspace são só padrões: cada conta pode sobrescrevê-los no próprio workspace em **Minha conta**. Cada item mostra de onde vem o valor (tela, env ou padrão). Qualquer um deles também aceita uma env como valor inicial (ex.: `PUBLIC_URL`, `ANTHROPIC_API_KEY`, `MOCK_LATENCY_MAX_MS`); o botão **Exportar .env** gera o arquivo com os nomes.

## Deploy com Docker

A imagem roda o servidor e serve o painel construído num único container. Monte um volume em `/app/data` e defina `APP_SECRET`:

```bash
docker build -t mock-api .
docker run -d -p 4310:4310 -v mock-api-data:/app/data \
  -e APP_SECRET="$(openssl rand -base64 48)" mock-api
```

## Deploy no Dokploy

O `docker-compose.dokploy.yml` sobe um único serviço com o SQLite no volume `appdata`. O Traefik do Dokploy cuida do domínio e do HTTPS; o app entra na rede `dokploy-network` para ser alcançado.

1. **Criar o serviço**: no projeto, *Create Service → Compose*. Em *Provider*, aponte para o repositório e o branch. Em *Compose Path*, use `./docker-compose.dokploy.yml`.
2. **Environment**:

   | Variável | Obrigatória | O quê |
   | --- | --- | --- |
   | `APP_SECRET` | sim | Gere com `openssl rand -base64 48`. |
   | `SETUP_TOKEN` | não | Protege a criação do primeiro admin. Recomendado se o domínio for público. |
   | `PUBLIC_URL` | não | `https://seu-dominio`. Pode ser definido depois, na tela. |
   | `TRUST_PROXY` | não | Vazio (padrão: redes privadas, cobre o Traefik). Com Cloudflare em modo proxy, inclua as faixas de IP dela. |
   | `AUTH_SIGNUP` | não | `closed` (padrão), `invite` ou `open`. Também muda pela tela. |
   | `ANTHROPIC_API_KEY`, `OPENAI_*`, `AI_PROVIDER` | não | Valores iniciais da IA; também configuráveis na tela. |

3. **Domains**: serviço `app`, porta `4310`, path `/`, HTTPS com Let's Encrypt.
4. **Deploy**. Abra o domínio e crie o admin (com o `SETUP_TOKEN`, se definido).

Funciona também como *Application* com build type *Dockerfile*: mesma env, porta 4310 e um volume montado em `/app/data`.

**Backup**: o banco é o arquivo `/app/data/mock-api.db` (modo WAL). Ligue o *Volume Backups* do Dokploy no volume `appdata` com destino S3. Os módulos prontos sempre podem ser recriados com **Resetar dados**; o que importa guardar são as contas, workspaces, chaves, configurações e módulos gerados.

## Estrutura

```
apps/server   Fastify + TypeScript (roda direto no Node 24, sem build), SQLite nativo (node:sqlite)
  src/engine    motor genérico: definições → CRUD, consulta, validação (ajv), views, planos
  src/modules   rh, filmes, livros (definição, seed, rotas e planos próprios)
  src/openapi   spec 3.1 montada das definições + Swagger UI
  src/ai        provedores (Anthropic, OpenAI-compatível), prompt, saída estruturada
  src/images    SVG de pôster, backdrop, capa e avatar; PNG via resvg
  src/settings  catálogo de configurações (escopos instância, workspace e usuário), precedência e criptografia
  src/workspaces  busca de workspaces e o escopo de cada um (store, registry, planos, configurações)
  src/auth      usuários, sessões, API keys, JWT, cadastro e convites, bloqueio de login, regras de senha
  src/security  regras de CSRF e CORS
apps/web      React + Vite + Tailwind + TanStack Query (painel), Leaflet, Recharts, React Flow
```

Todo módulo, pronto ou gerado, é um conjunto de definições de recurso (campos tipados + dicas de view). O mesmo motor tira dali o CRUD, a validação, as views e a OpenAPI. Por isso os módulos gerados por IA têm a mesma qualidade dos prontos sem código novo.

## Contribuindo

Contribuições são bem-vindas. Leia o [CONTRIBUTING.md](CONTRIBUTING.md) (em inglês) antes de abrir um PR e siga o [Código de Conduta](CODE_OF_CONDUCT.md). Problemas de segurança **não** vão em issue pública: veja o [SECURITY.md](SECURITY.md).

## Licença

[Apache License 2.0](LICENSE). Componentes de terceiros distribuídos no build estão listados no [NOTICE](NOTICE). Os dados gerados são fictícios; qualquer semelhança com pessoas, empresas ou obras reais é coincidência.
