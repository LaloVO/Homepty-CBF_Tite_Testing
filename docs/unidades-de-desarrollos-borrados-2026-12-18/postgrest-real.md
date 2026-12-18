# Contra el PostgREST real de producción (2026-12-18, el agente principal, sólo lectura)

La vista previa de Vercel no compila sin las variables de Supabase en su ambiente Preview (las pone el owner; «Faltan las variables de entorno de
Supabase» al juntar `/api/cbf/analysis/market`). Por eso, como manda la regla de CBF (se verifica en local contra la base de producción), dos lecturas:

- **Esta rama en local** (`next dev`, `.env.local` de producción), con la llave del sitio #9 de la cuenta developer: `/api/cbf/properties` y
  `/api/cbf/user` 200 (la developer no tiene propiedades publicadas: lista vacía, sin error).
- **`postgrest-real.mts`** (sólo lectura, supabase-js de esta rama con el cliente de servicio, la consulta de la lista tal cual, para el inventario de la
  dueña de la unidad 842):
  - sin el filtro (lo de `master`): **166** publicadas, entre ellas las **13** unidades de los desarrollos borrados, 0 sin pasar la puerta de aprobación;
  - con el filtro de esta rama: **153**, **0** de las 13, 0 sin pasar la puerta, 98 unidades de sus 33 desarrollos publicados;
  - las dos `.or()` (la puerta y el filtro) se combinan con AND en el PostgREST real: las 7 propiedades activas de propietario sin aprobar de toda la
    base salen 0 con las dos, igual que con la puerta sola.
