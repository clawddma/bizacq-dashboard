# BizAcq · Plataforma de mandatos — despliegue (100 % Cloudflare)

Estado al 11-dic-2026: construido y probado en local (Worker + D1 local + Cron simulado + Playwright). **Nada publicado.**
Publicar requiere el OK escrito de Daniel.

## Arquitectura
- **Worker `bizacq-plataforma`** con Static Assets (`public/`: interfaz) + API de solo lectura (`/api/health`, `/api/listings`, `/api/ingest-runs`).
- **D1 `bizacq-plataforma`**: tabla `listings` (fichas verificadas, base del Radar y automáticas), `ingest_runs`, `ingest_state`.
- **Cron Triggers** `*/10 10-11 * * *` (5:00–6:50 a. m. hora Bogotá): un paso por disparo (Rejigg Austin, Texas, Florida; DealLedger solo con `INGEST_DEALLEDGER=1` y Workers Paid).
- Sin secretos. No escribe en GitHub. No depende del Mac mini. No toca `bizacq-api` ni el Radar existente.
- Regla: SDE, EBITDA, Cash Flow y Profits se guardan con su rótulo; una ficha verificada nunca la sobrescribe la ingesta (solo se anota `auto_observation`).

## Pasos (desde `plataforma/`)
1. `python3 ../cli/build_platform.py --relevo /workspace/relevo/data` y `python3 ../cli/reconcile_platform.py` (debe dar 0 errores).
2. `npx wrangler d1 create bizacq-plataforma` → pegar el `database_id` en `wrangler.toml`.
3. `npx wrangler d1 execute bizacq-plataforma --remote --file schema.sql`
4. `npx wrangler d1 execute bizacq-plataforma --remote --file seed.sql`
5. `npx wrangler deploy --dry-run` (revisar pwd, main, assets) y luego `npx wrangler deploy` → `https://bizacq-plataforma.clawddma.workers.dev`.
   Para una vista previa sin tocar la versión activa: `npx wrangler versions upload` (URL de preview por versión).
6. Verificar: `curl https://bizacq-plataforma.clawddma.workers.dev/api/health` (694 fichas) y
   `python3 test/e2e_playwright.py https://bizacq-plataforma.clawddma.workers.dev real` (33/33).

## Rollback
- Interfaz/API: `npx wrangler rollback` a la versión anterior o `npx wrangler delete bizacq-plataforma` (no afecta `bizacq-api` ni el Radar).
- Datos: volver a correr `seed.sql` (borra y recarga solo las filas `verified`/`base`; las automáticas se conservan).
