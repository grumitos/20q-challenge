# 20Q Challenge

Ranking de SoloQ para el grupo del 20Q Challenge: rango, winrate, KDA, campeones,
racha, dúo habitual y partida en vivo, en LAS/LA2.

Es una app [vinext](https://github.com/cloudflare/vinext) (Next.js sobre Vite):
Cloudflare Pages sirve el frontend estático (`npm run build:pages`) y el Worker
`20q-api` (`deploy/cf-worker/`) hace de proxy hacia la API Bun en `instabox-2`,
que corre junto al tracker sobre SQLite local.

## Prerequisitos

- Node.js `>=22.13.0`
- Una API key del [Riot Developer Portal](https://developer.riotgames.com/)

## Desarrollo

```bash
npm install
npm run dev
```

Pon la key en `.env.local` (ver `.env.example`); sin ella la app sirve el snapshot
de demostración de `lib/leaderboard.ts` en lugar de datos reales.

## Arquitectura

| Pieza | Qué hace |
|---|---|
| `app/` | Frontend estático; `page.tsx` consulta la API pública (`20q-api.yasmiau.com` en Pages) |
| `deploy/cf-worker/` | Worker `20q-api`: solo permite `/healthz` y `/api/leaderboard`, añade `x-origin-token` y reenvía a la API |
| `vps/api-server.ts` | API Bun de solo lectura en `127.0.0.1:8200`, sobre SQLite local |
| `vps/tracker-runner.ts` | Proceso oneshot en `instabox-2`: tracker temporal, analíticas y refresco |
| `lib/riot-client.ts` | Refresco completo del leaderboard. `RIOT_PLAYERS` es el roster |
| `lib/lp-tracker.ts` | Tracker temporal: observa el rango cada minuto para deducir el cambio de PL por partida |
| `lib/lp-reconciliation.ts` | Empareja partidas con observaciones de rango para atribuir el delta de PL |
| `db/` | Esquema/migraciones SQLite compatibles con el adaptador D1 existente |
| `worker/index.ts`, `cron-worker/` | Rutas cron/D1 y worker de cron legacy; solo desarrollo local, no se despliegan en producción |

### Por qué el PL se deduce

Riot no expone el cambio de PL por partida. El tracker guarda una observación de
rango cada minuto y `lp-reconciliation` compara las dos que rodean a una partida.
De ahí que un despliegue nuevo empiece sin histórico de PL: sólo se acumula hacia
adelante.

## Despliegue

Pages conserva la URL pública y solo sirve archivos estáticos. El tráfico de
datos va a `20q-api.yasmiau.com`: el Worker `20q-api` (`deploy/cf-worker/`) solo
atiende `/healthz` y `/api/leaderboard`, añade `x-origin-token` y reenvía a
`instabox-2`; Caddy (`deploy/site.caddy`) acepta únicamente los rangos de
Cloudflare y pasa a la API Bun en `127.0.0.1:8200`, que lee SQLite local. El
tracker (`vps/tracker-runner.ts`) corre por timer systemd en `instabox-2`
(`deploy/units.toml`), y `deploy/backup.sh` respalda la base cada noche:

```
Pages estático ──GET /api/leaderboard──► Worker 20q-api ──► Caddy ──► Bun API :8200 ──► SQLite
systemd timer (instabox-2) ──────────────────────────────► vps/tracker-runner.ts ──► Riot + SQLite
```

En producción Cloudflare solo sirve los archivos estáticos de Pages y ejecuta el
Worker proxy `20q-api`; no ejecuta cron ni lógica D1. Las rutas cron/D1 de
`worker/index.ts` y `cron-worker/` son legacy y solo se usan en desarrollo local.

### Build

```bash
npm run build:pages
```

`vinext build` deja los assets exportados en `dist/client/`. El servidor se
conserva solo para las pruebas locales; `build/static-pages.mjs` elimina el
bundle Worker y el manifiesto de rutas antes de publicar.

- **Build command:** `npm run build:pages`
- **Output directory:** `dist/client`

### Configuración requerida

En Pages solo se necesita el texto público
`NEXT_PUBLIC_LEADERBOARD_API_ORIGIN=https://20q-api.yasmiau.com`.

La fecha de compatibilidad `2026-07-26` solo se conserva en las
configuraciones legacy de desarrollo y del Worker de cron.

En el VPS, `/etc/20q.env` conserva `RIOT_API_KEY` para el timer. La API
no recibe esa key. La base local vive en
`/var/lib/20q/20q.sqlite` con WAL y migraciones aditivas. El Worker `20q-api` y
la API comparten `ORIGIN_TOKEN`, que el Worker envía como `x-origin-token`.

### Workflows y publicación

Los despliegues automáticos están pausados mientras 20q corre en `instabox-2`:
`deploy-vps` en `.github/workflows/ci.yml` está comentado y
`.github/workflows/update.yml` ya no tiene ejecución programada (solo
`workflow_dispatch`). `ci.yml` verifica cada push a `main`; la publicación en
`instabox-2` se hace fuera de CI. `deploy/units.toml` describe la API, el tracker
y el respaldo nocturno de la base (`deploy/backup.sh`: el histórico de PL no se
puede reconstruir), `deploy/site.caddy` el proxy de entrada y
`deploy/cf-worker/` el Worker `20q-api`.

### Migraciones

`openBunTrackerDatabase` aplica automáticamente las migraciones aditivas de
`drizzle/` sobre SQLite al arrancar (`PRAGMA user_version`). Para conservar el
histórico que vivía en D1, importa un export SQL con
`bun vps/import-d1-export.ts <export.sql>` antes de arrancar el servicio.

## Verificación

```bash
npm run verify
```

Encadena `lint`, `typecheck`, los tests de fuente y el build. Ojo: buena parte de
`tests/ui-regressions.test.mjs` y `tests/scheduled-refresh.test.mjs` afirma sobre
el **texto** del código, no sobre su comportamiento, así que un refactor inocente
puede romperlos.

## Comandos

- `npm run dev` — desarrollo local
- `npm run build:pages` — build para Cloudflare Pages
- `npm run verify` — lint + typecheck + tests + build
- `npm run db:generate` — genera migraciones tras tocar el esquema
