# Mock API

[![CI](https://github.com/leandro-jm/generative-mock-api/actions/workflows/ci.yml/badge.svg)](https://github.com/leandro-jm/generative-mock-api/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
![Node ≥ 24](https://img.shields.io/badge/node-%E2%89%A524-339933)

**English** · [Português](README.pt-BR.md)

Fake-data APIs that follow **OpenAPI 3.1**, with authentication, Swagger docs and a web panel to configure everything. Built for tests, demos and front-end prototypes.

> The web panel and the generated sample data are in Brazilian Portuguese (pt-BR). Panel labels are quoted below in Portuguese, with a translation the first time they appear.

- **3 ready-made modules**: HR/labor (RH Trabalhista), Movies (Filmes, with posters and backdrops) and Books (Livros, with covers). Consistent, seeded data with valid Brazilian documents (CPF, CNPJ, PIS) and ISBNs.
- **Generate with AI**: describe a domain ("veterinary clinic with owners, pets and appointments") and the AI designs resources, fields, charts, diagrams and actions. The server generates the data and publishes CRUD, views and OpenAPI right away. Works with Anthropic (Claude) or any OpenAI-compatible API (OpenAI, OpenRouter, Groq, Ollama).
- **7 views for the front end**, with the same shape in every module: `table`, `card`, `form`, `plan` (action with confirmation), `map` (GeoJSON), `chart` and `diagram`.
- **Swagger UI** per workspace at `/w/<handle>/docs`, and the spec at `/w/<handle>/openapi.json` / `.yaml` (everything) or `/w/<handle>/openapi/<module>.json`.
- **Settings in the panel**: everything that would be an environment variable lives in **Configurações** (Settings) and applies immediately (precedence: panel > env > default).
- **Accounts with isolated workspaces**: each account gets its own workspace (`/api/v1/w/<handle>/…`) with its own modules, data, plans, API keys and settings. Sign-up is closed, invite-only or open (the admin decides), and each user brings their own AI key.
- **Single-container deploy** (Docker, Dokploy) with SQLite on a volume.

## Run locally

Requirements: Node 24+ and pnpm (`corepack enable`).

```bash
pnpm install
pnpm dev          # server on :4310 and panel (Vite) on :5173
```

Open http://localhost:5173 and create the admin (that also creates the admin's workspace). In **Módulos** (modules), install the demos you want; in dev, add `http://localhost:5173` to **Origens do painel** (panel origins) only if you call the API from another port with cookies. Data lives in `apps/server/data` (SQLite); to put it elsewhere, set `DATA_DIR` in a `.env` at the repo root (see `.env.example`).

Or with Docker:

```bash
docker compose up --build   # http://localhost:4310
```

Tests: `pnpm test` (Vitest: calculations, query, auth, CRUD, the 7 views, plans, valid OpenAPI, AI with a fake provider, workspace isolation, sign-up and invites, CSRF/CORS, brute-force protection, quotas and the database migration). Types: `pnpm typecheck`.

## Accounts and workspaces

Every account owns one **workspace**, identified by a public **handle**. Everything inside it is isolated from other accounts: modules (the same slug can exist in several workspaces), records, plans, API keys, docs and the workspace settings.

- **Sign-up** (**Usuários** → *Cadastro de contas*, or the `AUTH_SIGNUP` env): `closed` (default; only the admin creates accounts), `invite` (single-use links that expire, optionally locked to an email and a role) or `open` (anyone signs up at `/cadastro`). There is no email delivery: password resets are done by the admin.
- **Roles**: `admin` manages the instance (users, invites, instance settings, audit log) and has its own workspace, but **cannot read other workspaces**. `user` owns its workspace. Read-only access is a key scope (`*:read`).
- **Credentials are bound to the workspace of their owner**: an API key, a JWT or a panel session of one account gets `403` on another workspace, admins included.
- **Anonymous access** is per workspace (**Minha conta** → *Acesso ao workspace*): `off` (default), `read` or `write`. Generated images and docs are private by default (images show the record's title); turn on *Imagens públicas* to use images in `<img>` outside the panel.
- **Demos** (RH, Filmes, Livros) are installed on demand in each workspace, each with its own copy of the data.
- **AI keys are per user (BYOK)** in **Minha conta** → *IA generativa*, stored encrypted and bound to the user. The instance key is used only by admins, unless **Compartilhar a chave da instância** (share the instance key) is on. Regular users can only pick OpenAI-compatible base URLs from an allowlist (`AI_USER_BASE_URLS`), so the server cannot be pointed at the internal network.
- **Quotas** (Configurações → *Limites por conta*): modules, records and total data size per workspace, size of one record, API keys per user, AI generations per hour, maximum data scale and request body size. Admin workspaces are exempt by default.
- **Login protection**: 5 failures for an email from one IP lock that pair for 15 minutes (the owner can still log in from elsewhere); 10× that across many IPs locks the email. An admin password reset unlocks it. A password change invalidates sessions and login JWTs issued before it.
- **Deleting your own account**: in **Minha conta** → *Excluir minha conta*, type the handle and your password. The workspace, modules, data, plans, API keys (and tokens issued from them), sessions and settings are deleted at once. The only admin cannot delete their own account.
- **Handles of deleted or renamed workspaces are quarantined for 30 days**, so nobody inherits another account's URLs and clients.
- **Audit log** (**Auditoria**, admins only): sign-ups, logins including failures and lockouts, invites, password changes and resets, deleted accounts, API keys, settings and module installs, with filters by event type and search by email, IP or handle. Entries are kept for 90 days. Calls to the mocked APIs and workspace content are not logged.

**Upgrading from 0.1**: on first start the database migrates automatically. Every user gets a workspace (handle from the email), existing modules and data move to the oldest admin's workspace, `editor`/`viewer` become `user`, and sessions and API keys keep working. The old URLs `/api/v1/<module>/…` keep answering for that admin's workspace with a `Deprecation` header (turn off with `LEGACY_ROUTES=false`); `/docs` and `/openapi.json` redirect to the caller's workspace.

## Using the APIs

Every workspace answers at `/api/v1/w/<handle>`. Create a key in **API Keys** and send it in a header, or exchange it for a JWT:

```bash
curl -H "X-API-Key: mk_..." "http://localhost:4310/api/v1/w/my-team/filmes/filmes?limit=5&sort=-ano"

curl -X POST http://localhost:4310/api/v1/auth/token \
  -H "content-type: application/json" -d '{"apiKey":"mk_..."}'
# → { "access_token": "...", "token_type": "Bearer", "expires_in": 3600, "workspace": { "handle": "my-team", "url": "…/api/v1/w/my-team" } }
```

`{ "email", "password" }` of a panel user also works. Keys have scopes: `*`, `*:read`, `<module>:read`, `<module>:write`, and only work in the owner's workspace. A JWT created from a key stops working when the key is revoked. API keys and JWTs are for the mocked APIs only; the panel API (`/admin-api`) requires a panel session.

In the examples below, `/api/v1/<module>` is short for `/api/v1/w/<handle>/<module>`.

### Listing

`GET /api/v1/<module>/<resource>` accepts:

| Parameter | Example |
| --- | --- |
| `page`, `limit` | `?page=2&limit=50` (total in `X-Total-Count`, links in `Link`) |
| `sort` | `?sort=-preco,titulo` |
| `q` | `?q=farol` (accent- and case-insensitive) |
| filters | `?status=Ativo`, `?preco[gte]=50`, `?generos=Fantasia`, `?uf[in]=SP,RJ`, `?nome[like]=silva` |
| `fields` | `?fields=titulo,ano` |
| `expand` | `?expand=diretor_id,elenco_ids` (embeds the referenced records) |

Errors follow `application/problem+json` (RFC 9457), with per-field `errors[]` when the body does not match the schema.

### Views

| View | Endpoint | Shape |
| --- | --- | --- |
| table | `GET …/<resource>/_views/table` | columns + a page of data with reference labels |
| card | `GET …/<resource>/_views/card[?id=]` | `{ title, subtitle, image, badges, description, fields }` |
| form | `GET …/<resource>/_views/form?mode=create\|edit&id=` | JSON Schema + uiSchema (widgets, masks, options, steps) + initial values |
| plan | `POST …/<module>/plans` → `POST …/plans/{id}/confirm` | impact (delete, update, unlink, create, with diff) + confirmation |
| map | `GET …/<resource>/_views/map` | GeoJSON `FeatureCollection` (Point, LineString, Polygon) |
| chart | `GET …/<module>/_views/charts/<name>` or `…/<resource>/_views/chart?groupBy=&metric=` | `{ type, labels, series[] }` |
| diagram | `GET …/<module>/_views/diagrams/<name>` | `{ kind: tree\|graph\|flow, nodes, edges }` |

The panel's **Galeria de views** (view gallery) renders each of them from these endpoints.

**Plan** is the action that asks the user to confirm: nothing changes until `confirm`. Deletes compute the cascade through references (cascade, unlink or restrict; restrict blocks). There are batch actions (price or salary adjustment with a per-record diff) and domain actions (in HR: dismissing an employee, which computes the severance, creates the eSocial S-2299 event, ends benefits and cancels shifts). Serious actions require a phrase (`EXCLUIR 12 REGISTROS`, `CONFIRMAR`). Confirm answers 409 if the data changed after the plan and 410 if it expired. With **Exigir plano para excluir** (require a plan to delete) on, a direct `DELETE` answers 428 with the plan; repeat it with `X-Confirm-Plan: <id>`.

### Images

Posters, backdrops, covers and photos are drawn by the server, deterministic per record: `…/filmes/filmes/1/poster.svg`, `…/livros/livros/1/capa.png?w=300`. By default they require a credential (the panel sends its session); to use them in `<img>` elsewhere, turn on *Imagens públicas* per workspace in Minha conta → Acesso ao workspace. Images show the record's title, so only do that if the titles can be public.

### Simulation

On any call: `X-Mock-Delay: 1500` (delay in ms) and `X-Mock-Status: 503` (forces the error). In Minha conta → Comportamento do mock (mock behavior), per workspace: minimum and maximum latency, random error rate, page sizes and delete confirmation. The requests-per-minute limit (per credential, or per IP without one) is an instance setting.

## Ready-made modules

| Module | Resources | Highlights |
| --- | --- | --- |
| **RH Trabalhista** (`/api/v1/rh`) | companies, departments, positions, work sites, employees, shifts, time punches, patrols, payslips, vacations, leaves, benefits, terminations, eSocial events | Org chart (tree), work sites with geofences (Polygon), geolocated time punches inside or outside the fence, patrols (LineString), payslips with INSS and IRRF, turnover; calculations at `POST /calculos/{inss,irrf,ferias,rescisao}`; plans: dismiss employee, delete department reallocating people, approve vacation, salary adjustment |
| **Filmes** (`/api/v1/filmes`) | genres, people, movies, reviews, rentals, theaters | Generated posters, backdrops and photos; fictional titles; filming locations and theaters on the map; cast and director graph; box office by year and genre |
| **Livros** (`/api/v1/livros`) | publishers, authors, series, books, reviews, bookstores, sales | Generated covers; valid ISBN-10/13 (`GET /livros/isbn/{isbn}`); bookstores and libraries on the map; sales by month and channel; author, book and publisher graph; batch price adjustment |

Resource and field names are in Portuguese (`colaboradores`, `filmes`, `livros`, …). The INSS and IRRF tables live in Configurações → RH Trabalhista. The values are illustrative and meant for testing, not for real payroll calculations.

## Generate with AI

1. In **Minha conta → IA generativa** (generative AI), choose the provider and enter your key (stored encrypted and bound to your account). Use **Testar conexão** (test connection) to check it. The admin can also set an instance key in Configurações, used by admins or shared with everyone.
   - **Anthropic**: default model `claude-opus-5-5`, with configurable effort and automatic fallback on refusal.
   - **OpenAI-compatible**: free base URL and model. If the provider does not accept `json_schema`, turn off "Saída estruturada" (structured output).
2. In **Gerar com IA** (generate with AI), describe the domain. The preview shows the resources, which of the 7 views the module covers (with a button asking the AI to cover the missing ones), a data sample and the JSON definition, which you can edit.
3. **Refine** in natural language as many times as you like and click **Salvar e publicar** (save and publish). The endpoints go live and into the docs immediately.

The AI only designs the structure (fields, types, generation hints); records are generated on the server, so you can ask for thousands at no extra cost. If the definition comes back inconsistent (for example, a reference to a resource that does not exist), the server sends the errors back to the AI and asks for one fix before showing the preview.

You can also create or edit a module by pasting its JSON definition (**Definição** button on the module).

## Configuration

Only these need to be environment variables (they exist before the app starts):

| Variable | Default | What |
| --- | --- | --- |
| `APP_SECRET` | generated and saved in `DATA_DIR/.app-secret` | Signs sessions and JWTs and encrypts stored secrets. **Set it in production.** Changing it logs everyone out and invalidates saved AI keys. |
| `PORT` | `4310` | HTTP port. |
| `DATA_DIR` | `./data` (in Docker, `/app/data`) | Where the SQLite database and the generated secret live. |
| `SETUP_TOKEN` | — | If set, first access requires this token. |
| `TRUST_PROXY` | private networks | Which proxies may set `X-Forwarded-For/Proto/Host`. Default: `loopback,linklocal,uniquelocal` (Traefik/Docker on a private network), so a client on the internet cannot spoof its IP or HTTPS. Also accepts IPs/CIDRs (add Cloudflare ranges if it proxies), a hop count (`1`, legacy) or `0` (none: use this if the app is exposed directly). |
| `LOG_LEVEL` | `info` | Log level. |

Everything else (app name, public URL, CORS and panel origins, sign-up mode, password and lockout rules, JWT and session lifetime, quotas, rate limit, AI provider, key and model, defaults for every workspace such as latency, pagination, data locale and INSS/IRRF tables…) is in **Configurações** (admins only). Workspace-level values are only defaults: each account can override them for its own workspace in **Minha conta**. Each item shows where its value comes from (panel, env or default). Any of them also accepts an env var as an initial value (for example `PUBLIC_URL`, `ANTHROPIC_API_KEY`, `MOCK_LATENCY_MAX_MS`); the **Exportar .env** button generates the file with the names.

## Deploy

### Docker

The image runs the server and serves the built panel from a single container. Mount a volume at `/app/data` and set `APP_SECRET`:

```bash
docker build -t mock-api .
docker run -d -p 4310:4310 -v mock-api-data:/app/data \
  -e APP_SECRET="$(openssl rand -base64 48)" mock-api
```

### Dokploy

`docker-compose.dokploy.yml` runs a single service with SQLite on the `appdata` volume. Dokploy's Traefik handles the domain and HTTPS; the app joins the `dokploy-network` network so it can be reached.

1. **Create the service**: in the project, *Create Service → Compose*. Under *Provider*, point to the repository and branch. Under *Compose Path*, use `./docker-compose.dokploy.yml`.
2. **Environment**:

   | Variable | Required | What |
   | --- | --- | --- |
   | `APP_SECRET` | yes | Generate with `openssl rand -base64 48`. |
   | `SETUP_TOKEN` | no | Protects the creation of the first admin. Recommended if the domain is public. |
   | `PUBLIC_URL` | no | `https://your-domain`. Can be set later in the panel. |
   | `TRUST_PROXY` | no | Empty (default: private networks, which covers Traefik). With Cloudflare in proxy mode, add its IP ranges. |
   | `AUTH_SIGNUP` | no | `closed` (default), `invite` or `open`. Also changeable in the panel. |
   | `ANTHROPIC_API_KEY`, `OPENAI_*`, `AI_PROVIDER` | no | Initial AI values; also configurable in the panel. |

3. **Domains**: service `app`, port `4310`, path `/`, HTTPS with Let's Encrypt.
4. **Deploy**. Open the domain and create the admin (with the `SETUP_TOKEN`, if set).

It also works as an *Application* with build type *Dockerfile*: same env, port 4310 and a volume mounted at `/app/data`.

**Backup**: the database is the file `/app/data/mock-api.db` (WAL mode). Turn on Dokploy's *Volume Backups* for the `appdata` volume with an S3 destination. The ready-made modules can always be recreated with **Resetar dados** (reset data); what matters to keep is accounts, workspaces, keys, settings and generated modules.

## Project structure

```
apps/server   Fastify + TypeScript (runs directly on Node 24, no build step), native SQLite (node:sqlite)
  src/engine    generic engine: definitions → CRUD, query, validation (ajv), views, plans
  src/modules   rh, filmes, livros (definition, seed, custom routes and plans)
  src/openapi   OpenAPI 3.1 spec built from the definitions + Swagger UI
  src/ai        providers (Anthropic, OpenAI-compatible), prompt, structured output
  src/images    SVG posters, backdrops, covers and avatars; PNG via resvg
  src/settings  settings catalog (instance, workspace and user scopes), precedence and encryption
  src/workspaces  workspace lookup and the per-workspace scope (store, registry, plans, settings)
  src/auth      users, sessions, API keys, JWT, sign-up and invites, login lockout, password policy
  src/security  CSRF and CORS rules
apps/web      React + Vite + Tailwind + TanStack Query (panel), Leaflet, Recharts, React Flow
```

Every module, ready-made or generated, is a set of resource definitions (typed fields + view hints). The same engine derives CRUD, validation, views and OpenAPI from them. That is why AI-generated modules have the same quality as the ready-made ones without new code.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request and follow the [Code of Conduct](CODE_OF_CONDUCT.md). Security issues must **not** be reported in public issues: see [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE). Third-party components distributed in the build are listed in [NOTICE](NOTICE). Generated data is fictitious; any resemblance to real people, companies or works is coincidental.
