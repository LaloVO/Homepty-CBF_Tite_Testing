# Una unidad sólo sale si su desarrollo también está publicado (2026-12-18)

Corrección de un defecto. Rama `fix/unidades-de-desarrollos-borrados` desde `origin/master` 024b6fe, worktree
`.claude/worktrees/unidades-borradas`. Sin push: producción es `master` en Vercel y no recibe nada sin la autorización del owner
(entrada 119). La evidencia va en `docs/` porque este repo no tiene `harness/` (ver `CLAUDE.md`). La misma regla quedó en Welcome
(`Homepty_welcome`, rama del mismo nombre, `harness/progress/evidence/unidades-de-desarrollos-borrados-2026-12-18/`). La cascada de la
Suite al borrar un desarrollo y las 13 unidades de Ruth en la base las arregla otro encargo; este no toca la Suite ni la base.

## Por qué

- Owner, entrada 177: dónde estaban «publicados» los desarrollos borrados; entrada 178: «Ok al cierre soluciona el error».
- Ruth Flores borró 8 desarrollos (841, 1189, 1192, 1208, 1212, 1216, 1220 y 1293, `status = 'eliminado'`) y sus 13 unidades siguieron
  `activo`: 842, 1291, 1190, 1193, 1209, 1210, 1214, 1217, 1218, 1227, 1221, 1294 y 1295.
- `/api/cbf/properties` entregaba lo publicado del inventario del sitio (`id_usuario`, `status` y `APPROVAL_GATE`) sin mirar el desarrollo:
  medido en producción en sólo lectura el 2026-12-18, el inventario del sitio `ruth-flores` (una cuenta) tenía 166 publicadas, 111 de ellas
  unidades de 41 desarrollos, y la lista las daba todas, con las 13. `/api/cbf/properties/[id]` las daba por id y `/api/cbf/posts` las
  habría pegado a un post.

## Qué cambió

| Archivo | Cambio |
| --- | --- |
| `lib/property-publication.ts` | `desarrollosPublicados(cliente, ids)`: cuáles de esos desarrollos pasan la política, preguntado a la base (`id in (…)`, `status = activo` y el gate). `filtroDeDesarrolloPublicado(cliente, usuarios)`: el `.or()` de un listado del inventario, `parent_id.is.null,parent_id.in.(<desarrollos publicados>)`; lee primero los desarrollos de las unidades publicadas del inventario, por páginas hasta su conteo (PostgREST corta cada respuesta en su `max-rows`). |
| `app/api/cbf/properties/route.ts` | La consulta lleva ese filtro, junto a los demás: el conteo (`total`) y la paginación son los de lo publicado. Si la base no responde, 500 «Error al obtener propiedades», como cuando falla la lista. |
| `app/api/cbf/properties/[id]/route.ts` | Una unidad sin su desarrollo publicado responde el mismo 404 `{"error":"Propiedad no encontrada"}` que una no publicada o una que no existe; si la base no responde por el desarrollo, 500 «Error al obtener la propiedad». |
| `app/api/cbf/posts/route.ts` | El embebido de la propiedad pide `parent_id`; la unidad de un desarrollo no publicado no viaja con su post (`property: null`, como una no publicada); el post sigue. Si la base no responde por los desarrollos, 500 «Error al obtener posts». La propiedad de un post ahora trae `parent_id`, una columna pública que `/properties` ya entrega. |
| `scripts/test-unidades-de-desarrollos-borrados.mjs` (nueva, en `test:site-runtime`), `scripts/postgrest-falso.mjs` (nuevo) | La prueba (abajo) y el PostgREST falso que usa. |

### Lo decidido y por qué

- **En la consulta, sin llave foránea.** `propiedades.parent_id` no tiene llave foránea (en producción sólo hay `etapa_id`,
  `id_status_propiedad` e `id_usuario_owner`), así que PostgREST no puede embeber al padre. Agregarla, o una vista o una función, sería una
  migración de la Suite, fuera de este encargo. Por eso el listado hace dos lecturas cortas antes de la suya: los `parent_id` de las
  unidades publicadas del inventario (111 filas de una sola columna para Ruth) y cuáles de esos desarrollos están publicados (33 de 41).
- **Una lista de permitidos, no de excluidos.** El filtro deja pasar las sueltas y las unidades de los desarrollos que se leyeron
  publicados. Una unidad que aparezca entre las dos lecturas queda fuera de esa respuesta (falla cerrado) en vez de colarse.
- **La regla mira la publicación del desarrollo, no de quién es.** Un desarrollo publicado de otra cuenta no oculta a su unidad del
  inventario del sitio; la regla del owner es «sólo es pública si su desarrollo también lo es».
- **Límite conocido.** La lectura de los desarrollos publicados y el `in.(…)` de la consulta crecen con el número de desarrollos con
  unidades publicadas de un inventario (41 en el de Ruth, el más grande hoy: 111 unidades). Cerca de mil desarrollos en un solo inventario
  pedirían que la base haga el cruce (una vista o una función de la Suite).

### Lo que se revisó y no cambió

- `lib/db.ts` `getPropertiesByUser` (el bloque `PropertyGridV2` del constructor) filtra `is_unit = false`: no lista unidades (las 125
  unidades publicadas de producción tienen `is_unit = true`). `getPropertyById` no la llama nadie.
- `src/app/sites/[subdomain]/page.tsx` no se sirve: con `app/` en la raíz, Next ignora `src/app`
  (`node_modules/next/dist/lib/find-pages-dir.js`, «prioritize ./${name} over ./src/${name}»). En producción
  `/sites/ruth-flores` y `/api/cbf/admin/add-custom-domain` (de `src/app`) responden la página «Ruta interna» de `app/[...slug]`.
- `POST /api/cbf/leads` liga el lead a una propiedad del inventario que no esté `eliminado` (HPY-205): no publica la propiedad y su regla
  no es la de publicación (una pausada recibe leads). Las 13 dejan de pasar cuando la Suite las marque `eliminado` (el otro encargo).
- No hay sitemap ni robots en el repo.

## Verificación

| Qué | Resultado |
| --- | --- |
| `pnpm test:site-runtime` | 112 de 112 (105 de la base + 7 nuevas); 0 omitidas. |
| La prueba nueva sin el arreglo (copia de `git archive` de 024b6fe con la prueba) | 0 de 7: las 7 fallan por aserción. |
| Mutaciones (`mutar.mjs`, `resultado.json`) | 14 de 14 mueren por aserción (ERR_ASSERTION en el TAP), cada archivo restaurado e idéntico: la regla sólo por id (C01) o sólo en la lista (C06), invertida en la lista (C02) y por id (C07), sin ninguna unidad (C03), aplicada en memoria después de paginar (C04), sin leer por páginas (C05), otro estado para la oculta (C08), un fallo tomado como ausencia (C09) o ignorado (C12), posts sin la regla (C10) o sin pedir `parent_id` (C11), y el desarrollo sin el estado (C13) o sin el gate (C14). |
| `npx tsc --noEmit` | exit 0. |
| `pnpm lint` | exit 1, como la base: 36 problemas (17 errores, 19 avisos), los mismos archivos que en 024b6fe; ninguno de los que se tocaron o agregaron. |
| Las rutas reales contra producción (`contra-produccion.mjs`) | Sobre una instantánea de sólo lectura de `propiedades` (339 filas: el inventario de Ruth, los desarrollos de sus unidades y controles; sólo id, estado, origen, aprobación, `is_unit`, `parent_id`, `created_at`, operación y si es de Ruth). Con 024b6fe: la lista da 166 con las 13 y cada una 200 por id; `parent_id=841` y `=1293` dan 2 (`contra-produccion-sin-arreglo-024b6fe.json`). Con el arreglo: 153 (166 − 13, el mismo número que la consulta SQL directa), ninguna de las 13, cada una 404; 841 y 1293 dan 0; 742 y 814 siguen en 7 y 4, y 742, 745, 814, 816 y 817 siguen 200 (`contra-produccion-con-arreglo.json`). |
| CBF de producción con la llave del sitio #9 (sólo lectura) | `/api/cbf/properties/842` 404 `{"error":"Propiedad no encontrada"}` (842 no es de su inventario): el mismo cuerpo que ahora da una unidad oculta. Su inventario no tiene publicadas (total 0), así que no sirve de control positivo. |

La prueba corre las tres rutas reales con `lib/property-publication.ts` y `lib/lead-operation.ts` reales y el constructor de consultas real
de supabase-js contra un PostgREST falso que evalúa los filtros que llegan en la URL, devuelve sólo las columnas pedidas y corta cada
respuesta en su `max-rows`. Cubre: la lista completa y su total; las páginas de 2 en 2 (cada una llena, el mismo total, juntas lo
publicado); el `max-rows` en 3 (los desarrollos se leen por páginas); `parent_id` de un desarrollo oculto igual que uno que no existe;
`is_unit=true`; el 404 por id igual al de una no publicada y al de una que no existe; los posts; y el 500 si la base no responde por el
desarrollo.

## Lo que no se pudo comprobar aquí

- Una vista previa de Vercel con este código: el encargo prohíbe empujar, y además las vistas previas de CBF no construyen sin las
  variables de Supabase, que sólo están en Production (así falló la vista previa 8420619569 el 2026-12-09, «Faltan las variables de
  entorno de Supabase»). Para el agente principal, después del despliegue:
  `GET /api/cbf/properties?limit=100` con la llave de `ruth-flores` debe dar `total` 153 sin ninguna de las 13 (o menos si la Suite ya las
  marcó `eliminado`), y `/api/cbf/properties/842`, 404.
- El sitio `ruth-flores-cbf.vercel.app` en un navegador (prohibido en el encargo).

## Lista viva

- [x] Worktree y rama desde `origin/master` 024b6fe; `node_modules` enlazado al del clon principal (mismas dependencias que 024b6fe).
- [x] Línea base: `test:site-runtime` 105 de 105, `tsc` exit 0, `lint` 36 problemas.
- [x] Arreglo y prueba (6b4f9ef); el falso a `scripts/postgrest-falso.mjs`, mutaciones y contra producción (5310239, 3f39ac9).
- [ ] Revisión independiente (`revision/REVIEW.md`).
