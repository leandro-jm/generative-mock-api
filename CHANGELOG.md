# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html). All packages share one version.

## [Unreleased]

### Added
- Open source release under the Apache License 2.0: `LICENSE`, `NOTICE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, issue and pull request templates, Dependabot and a CI workflow (typecheck, tests, panel build and Docker image build).
- README in English, with the Portuguese version kept as `README.pt-BR.md`, and a plain `docker run` deploy section.
- Login screen with an animated mini landing page: a terminal that types real `curl` calls and streams the JSON response, animated previews of the 7 views, the "how it works with AI" steps and a feature list. Respects `prefers-reduced-motion`.
- Theme selector (System / Light / Dark) in the sidebar, the mobile header, the login and the setup screens. The choice is stored in the browser and applied before the first paint.

- **Accounts with isolated workspaces.** Every account owns a workspace with a public handle; modules, records, plans, API keys, docs and workspace settings are isolated per workspace, and the mocked APIs answer at `/api/v1/w/<handle>/…`.
- Self-service sign-up controlled by the admin (`auth.signup`: closed, invite or open) and single-use, expiring invites (optionally locked to an email and a role). Pages `/cadastro` and `/convite/<token>`.
- **Minha conta** (My account) page: profile and password, workspace URL, per-workspace settings (anonymous access, public images and docs, mock behaviour, data) and per-user AI keys (bring your own key, encrypted and bound to the user).
- Ready-made modules are now demos installed on demand per workspace (`GET /admin-api/builtins`, `POST /admin-api/modules/install`); each workspace gets its own copy of the data and can remove it.
- Per-account quotas: modules, records and total data size per workspace, size of one record, API keys per user, AI generations per hour, maximum data scale and request body size (admins exempt by default).
- Handles of deleted or renamed workspaces are quarantined for 30 days.
- Audit log of security events (sign-up, login, lockout, invites, password changes and resets, deleted accounts, API keys, settings), with an **Auditoria** page for admins: filter by event type, search by email, IP or handle, and load older entries. API: `GET /admin-api/audit?action=&q=&before=&limit=`.
- Users can delete their own account in **Minha conta** (`DELETE /admin-api/me` with the password and the typed handle). Everything in the workspace goes with it, and the handle is quarantined for 30 days. The only admin cannot delete their own account.
- Settings `general.panelOrigins`, `auth.signup`, `auth.inviteTtlHours`, `auth.minPasswordLength`, `auth.loginMaxFailures`, `auth.lockoutMinutes`, `workspace.publicAccess`, `limits.*`, `ai.shareInstanceKey`, `ai.userBaseUrls` and `compat.legacyRoutes`.

### Changed
- **Breaking:** roles are now `admin` and `user`. Existing `editor` and `viewer` accounts become `user` with their own empty workspace; read-only access is an API key scope (`*:read`).
- **Breaking:** `auth.required` (`AUTH_REQUIRED`) is replaced by `workspace.publicAccess` per workspace. The migration keeps the old behaviour for the oldest admin's workspace.
- **Breaking:** generated images are private by default (`auth.publicImages` defaults to off, per workspace), because they render the record's title. The migration keeps them public for the oldest admin's workspace.
- **Breaking:** the docs move to `/w/<handle>/docs` and `/w/<handle>/openapi.json`, private by default (`auth.publicDocs` now defaults to off). `/docs` and `/openapi.json` redirect to the caller's workspace.
- The old routes `/api/v1/<module>/…` keep working for the oldest admin's workspace, with `Deprecation` and `Link: rel="successor-version"` headers (`compat.legacyRoutes`, on by default). The instance catalog `GET /api/v1` no longer lists modules.
- `TRUST_PROXY` now defaults to trusting only proxies on private networks and accepts IPs/CIDRs. A hop count still works.
- Database migration v2 (automatic): creates a workspace per user, moves existing modules, records and plans to the oldest admin's workspace and keeps sessions and API keys.
- Panel restyled with a dark-first, neutral (zinc) theme with a monochrome accent: semantic theme tokens replace the slate/indigo palette, the Geist Sans and Geist Mono fonts are bundled, and charts, maps and diagrams follow the active theme.
- Monochrome favicon and logo.

### Security
- Brute force on `POST /api/v1/auth/token` was not rate limited in practice: the limiter keyed on the `X-API-Key` header, so a new random header gave a new bucket. The route now has its own per-IP limit, and the mocked APIs' limiter keys on the validated credential.
- Login lockout after repeated failures (panel and `/auth/token`): per email and IP, plus a higher per-email limit across IPs against distributed attacks; identical response for unknown emails; an admin password reset unlocks. Checking the current password (to change it or to delete the account) counts toward the same lockout, so a stolen session cannot be used to guess it. Password changes invalidate login JWTs issued before them. Login runs scrypt even for unknown emails, so timing does not reveal which emails have accounts.
- CSRF protection for cookie-authenticated requests (Sec-Fetch-Site, then Origin/Referer), including login, sign-up and setup.
- CORS no longer echoes any origin with credentials: panel origins get credentials, origins in `general.corsOrigins` get CORS without credentials, and `/admin-api` is never exposed to other origins.
- API keys and JWTs no longer work on the panel API (`/admin-api`); a narrowly scoped key could previously manage users if its owner was an admin.
- JWTs created from an API key stop working when the key is revoked or expires.
- Session rotation on login, sign-up, setup and password change; `__Host-` cookie prefix over HTTPS. With the old default `TRUST_PROXY=1`, Fastify ignored `X-Forwarded-Proto`, so the session cookie was never marked `Secure` behind Traefik.
- Password policy (configurable minimum length, maximum length, common passwords, no email or handle inside).
- Invite tokens are redacted from request logs; over HTTPS only the `__Host-` session cookie is accepted; first setup is checked inside the transaction (no double admin).
- Users can only choose AI base URLs from an allowlist, so they cannot point the server at the internal network (SSRF); the instance OpenAI key is never sent to a base URL chosen by a user.

## 0.1.0 - 2026-10-30

### Added
- Fake-data APIs that follow OpenAPI 3.1, with CRUD, filters, sorting, pagination, `fields` and `expand`, and `application/problem+json` errors.
- Ready-made modules: RH Trabalhista, Filmes and Livros, with seeded, consistent data and generated images.
- Seven views with a fixed shape in every module: `table`, `card`, `form`, `plan` (confirmation flow), `map`, `chart` and `diagram`.
- Module generation with AI (Anthropic or any OpenAI-compatible API), with preview, refinement and automatic repair of inconsistent definitions.
- Swagger UI, API keys with scopes, JWT exchange, panel users with roles, settings managed in the panel, mock latency, error rate and rate limit.
- Single-container Docker image and a Dokploy compose file.
