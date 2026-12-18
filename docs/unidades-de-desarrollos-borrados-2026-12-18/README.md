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
| `lib/property-publication.ts` | `desarrollosPublicados(cliente, ids)`: cuáles de esos desarrollos pasan la política, preguntado a la base (`id in (…)`, `status = activo` y el gate). `filtroDeDesarrolloPublicado(cliente, usuarios)`: el `.or()` de un listado del inventario, `parent_id.is.null,parent_id.in.(<desarrollos publicados>)`, o sólo `parent_id.is.null` si no hay ninguno; lee primero los desarrollos de las unidades publicadas del inventario. Las dos lecturas van por páginas hasta su conteo, con orden estable (`todasLasFilas`): PostgREST corta cada respuesta en su `max-rows`. Sin conteo siguen hasta una página vacía, y a las 100 páginas (100 mil filas) se rinden con un error en vez de colgar la petición. |
| `app/api/cbf/properties/route.ts` | La consulta lleva ese filtro, junto a los demás: el conteo (`total`) y la paginación son los de lo publicado. Si la base no responde, 500 «Error al obtener propiedades», como cuando falla la lista. |
| `app/api/cbf/properties/[id]/route.ts` | Una unidad sin su desarrollo publicado responde el mismo 404 `{"error":"Propiedad no encontrada"}` que una no publicada o una que no existe; si la base no responde por el desarrollo, 500 «Error al obtener la propiedad». |
| `app/api/cbf/posts/route.ts` | El embebido de la propiedad pide `parent_id`; la unidad de un desarrollo no publicado no viaja con su post (`property: null`, como una no publicada); el post sigue. Si la base no responde por los desarrollos, 500 «Error al obtener posts». La propiedad de un post ahora trae `parent_id`, una columna pública que `/properties` ya entrega y que CBF-Sites ya tipa (`CBFProperty.parent_id`). |
| `lib/db.ts` | `getPropertiesByUser` (el bloque `PropertyGridV2` del constructor): además de `is_unit = false`, `parent_id IS NULL`. Una unidad es la que tiene desarrollo; nada en el esquema obliga a que `is_unit` lo diga (revisión, hallazgo 5). |
| `scripts/test-unidades-de-desarrollos-borrados.mjs` (nueva, en `test:site-runtime`), `scripts/postgrest-falso.mjs` (nuevo) | La prueba (abajo) y el PostgREST falso que usa. |

### Lo decidido y por qué

- **En la consulta, sin llave foránea.** `propiedades.parent_id` no tiene llave foránea (en producción sólo hay `etapa_id`,
  `id_status_propiedad` e `id_usuario_owner`), así que PostgREST no puede embeber al padre. Agregarla, o una vista o una función, sería una
  migración de la Suite, fuera de este encargo. Por eso el listado hace dos lecturas cortas antes de la suya: los `parent_id` de las
  unidades publicadas del inventario (111 filas de una sola columna para Ruth) y cuáles de esos desarrollos están publicados (33 de 41).
  Son dos viajes más a la base por petición de la lista (la de Ruth pide dos páginas). Welcome ya arma así su búsqueda: una lectura previa
  de unidades y `or` con listas encadenados a `.or(APPROVAL_GATE)` (`lib/property/search-pool.ts`).
- **Una lista de permitidos, no de excluidos.** El filtro deja pasar las sueltas y las unidades de los desarrollos que se leyeron
  publicados. Una unidad que aparezca entre las dos lecturas queda fuera de esa respuesta (falla cerrado) en vez de colarse.
- **La regla mira la publicación del desarrollo, no de quién es.** Un desarrollo publicado de otra cuenta no oculta a su unidad del
  inventario del sitio; la regla del owner es «sólo es pública si su desarrollo también lo es».
- **Un fallo no es una ausencia.** Si la base no responde por los desarrollos, la lista, la ficha y los posts responden su 500 de siempre,
  nunca una lista sin unidades con el total rebajado.
- **Límite conocido.** El `in.(…)` de la segunda lectura y de la consulta crece con el número de desarrollos con unidades publicadas de un
  inventario (41 en el de Ruth, el más grande hoy: 111 unidades). Cerca de mil desarrollos en un solo inventario pedirían que la base haga
  el cruce (una vista o una función de la Suite).

### Lo que se revisó y no cambió

- `lib/db.ts` `getPropertyById` no la llama nadie.
- `src/app/sites/[subdomain]/page.tsx` no se sirve: con `app/` en la raíz, Next ignora `src/app`
  (`node_modules/next/dist/lib/find-pages-dir.js`, «prioritize ./${name} over ./src/${name}»). En producción
  `/sites/ruth-flores` y `/api/cbf/admin/add-custom-domain` (de `src/app`) responden la página «Ruta interna» de `app/[...slug]`.
- `POST /api/cbf/leads` liga el lead a una propiedad del inventario que no esté `eliminado` (HPY-205): no publica la propiedad y su regla
  no es la de publicación (una pausada recibe leads). Las 13 dejan de pasar cuando la Suite las marque `eliminado` (el otro encargo).
- Next 16 no guarda en caché los `fetch` del servidor ni los GET de las rutas por omisión, y el repo no lo activa (`next.config.ts` sin
  caché, ningún `fetchCache`, `revalidate` ni `use cache`): la corrida con `next start` lo confirma (ronda 2, abajo). En Welcome (Next 14.2)
  sí hizo falta `fetchCache = 'force-no-store'`.
- No hay sitemap ni robots en el repo.

## Verificación (cabeza e2546a1; el código de `lib/` y `app/` es el de bb8aec8, lo de después son pruebas y evidencia)

| Qué | Resultado |
| --- | --- |
| `pnpm test:site-runtime` | 120 de 120 (105 de la base + 15 nuevas); 0 omitidas. |
| La prueba nueva sin el arreglo (copia de `git archive` de 024b6fe con la prueba y su PostgREST falso) | 14 de 15 fallan, las 14 por aserción (`prueba-sin-arreglo-024b6fe.tap`). Pasa la 14 («una fila con desarrollo publicado sale aunque su is_unit diga false»): cuida que la regla no oculte de más, y sin la regla nada se oculta. |
| Mutaciones (`mutar.mjs`, `resultado.json`) | 30 de 30 mueren por aserción (ERR_ASSERTION en el TAP), cada archivo restaurado e idéntico: la regla sólo por id (C01) o sólo en la lista (C06), invertida en la lista (C02) y por id (C07), sin ninguna unidad (C03), aplicada en memoria después de paginar (C04), las lecturas previas sin páginas (C05) o la de los desarrollos siempre desde la primera (C18), otro estado para la oculta (C08), un fallo tomado como ausencia (C09) o ignorado en los posts (C12) y en la lista (C15), posts sin la regla (C10) o sin pedir `parent_id` (C11), el desarrollo sin el estado (C13) o sin el gate (C14), el filtro vacío nulo (C16) o abierto (C17), la lectura de las unidades sin el inventario (C19), sin orden (C20) o la de los desarrollos sin orden (C21), el grid sólo por `is_unit` (C22), y las de la segunda revisión: sin conteo, sólo la primera página (C23); un error a media paginación como fin de las filas (C24); la lectura de las unidades exigiendo `is_unit` (C25); sin el tope de páginas (C26), y las de la tercera: un total «*» tomado como conteo (C27), las lecturas previas sin pedir el conteo (C28 y C29) o sin parar en él (C30). |
| `npx tsc --noEmit` | exit 0. |
| `pnpm lint` | exit 1, como la base: 36 problemas (17 errores, 19 avisos), los mismos archivos que en 024b6fe; ninguno de los que se tocaron o agregaron. |
| `pnpm test:supabase-keys` | exit 0: sin llaves de Supabase en los archivos versionados. |
| `next build` | Con Turbopack (el de `pnpm build`), exit 0 en bb8aec8 a las 16:02 (lo construye `e2e-local.sh`). A las 15:07 (acbb476) y a las 15:10 (024b6fe) había fallado igual en las dos al resolver la fuente de Google de `SitesLanding.tsx` («next/font/google queries have exactly one entry»), un archivo que este cambio no toca; la segunda revisión lo vio construir a las 15:20 en las dos, con una respuesta distinta de Google Fonts (causa probable). Una falla así en Vercel no viene de este cambio y se reintenta. Con `next build --webpack`, exit 0 en acbb476. |
| `next start` contra un Supabase falso local (`e2e-local.sh`, `supabase-local.mjs`) | `e2e-local.sh` construye él mismo una copia de `git archive HEAD` con la URL del Supabase local (queda escrita en el build), la sirve con `next start` y la pide con `curl` y una llave de prueba; el Supabase falso sirve el PostgREST falso sobre una instantánea de producción leída en sólo lectura (339 filas: el inventario de Ruth, los desarrollos de sus unidades y controles; sólo id, estado, origen, aprobación, `is_unit`, `parent_id`, `created_at`, operación y si es de Ruth) y lo mínimo para que la llave pase. Ronda 1, la base responde: la lista en dos páginas de 100 da `total` 153 y 153 distintas, ninguna de las 13; las 13 dan 404 «Propiedad no encontrada» por id; 745, 816, 817, 742 y 814, 200; `parent_id=841` y `=1293`, 0; `=742`, 7; `=814`, 4; los posts llevan 745 y 742 y el de 842 va con `property: null`. Ronda 2, la misma instancia con la lectura de los desarrollos fallando: la lista, 745 y 842 por id y los posts dan 500; 742 y 814 (sin desarrollo) siguen 200. Igual con webpack en acbb476 (`e2e-local-acbb476.txt`) y con Turbopack en bb8aec8 (`e2e-local-bb8aec8.txt`). |
| Las rutas reales sobre la instantánea (`contra-produccion.mjs`) | Con el PostgREST falso, sin `next start`. Con 024b6fe: la lista da 166 con las 13 y cada una 200 por id; `parent_id=841` y `=1293` dan 2 (`contra-produccion-sin-arreglo-024b6fe.json`). Con el arreglo: 153, ninguna de las 13, cada una 404; 841 y 1293 dan 0; 742 y 814 siguen en 7 y 4 (`contra-produccion-con-arreglo.json`). |
| CBF de producción con la llave del sitio #9 (sólo lectura) | `/api/cbf/properties/842` 404 `{"error":"Propiedad no encontrada"}` (842 no es de su inventario): el mismo cuerpo que ahora da una unidad oculta. Su inventario no tiene publicadas (total 0), así que no sirve de control positivo. |

Ningún PostgREST real ejecutó todavía las consultas nuevas: las corridas sobre la instantánea usan el PostgREST falso. Lo que sí corrió
contra la base real, en sólo lectura, es el SQL equivalente de la regla (`regla.sql`, versionado): para `ruth-flores`, 166 publicadas y
153 con la regla (13 ocultas), de 111 unidades de 41 desarrollos. La primera ejecución real será la vista previa o la producción de Vercel.

La prueba corre las tres rutas y el grid reales con `lib/property-publication.ts` y `lib/lead-operation.ts` reales y el constructor de
consultas real de supabase-js contra el PostgREST falso, que evalúa los filtros que llegan en la URL, devuelve sólo las columnas pedidas y
corta cada respuesta en su `max-rows`. Cubre: la lista completa y su total; las páginas de 2 en 2 (cada una llena, el mismo total, juntas
lo publicado) con el filtro de los desarrollos publicados en cada una; que las lecturas previas lleven el inventario y `order=id.asc`; el
`max-rows` en 3 con 4 desarrollos publicados (las dos lecturas por páginas); `parent_id` de un desarrollo oculto igual que uno que no
existe; `is_unit`; una fila con `parent_id` e `is_unit = false`; un inventario sin unidades y uno con todos sus desarrollos borrados; el 404
por id igual al de una no publicada y al de una que no existe; los posts; el 500 si falla cualquiera de las dos lecturas; y el grid.

## Revisión (2026-12-18, `revision/REVIEW.md`): CAMBIOS REQUERIDOS, todos atendidos

| Hallazgo | Qué se hizo |
| --- | --- |
| 1 el fallo de la segunda lectura de la lista sin prueba | Prueba «si sólo falla la lectura de los desarrollos…» (500); mutación C15. |
| 2 el caso vacío `parent_id.is.null` nunca corría | El harness recibe el inventario; casos `[OTRA]` (sólo lo suyo) y una cuenta con todos sus desarrollos borrados (sólo su suelta); C16 y C17. |
| 3 `desarrollosPublicados` no paginaba | Pagina con el mismo bucle (`todasLasFilas`); el `max-rows` de la prueba tiene 4 desarrollos publicados con 3 filas por respuesta; C18. |
| 4 el alcance y el orden de la lectura previa sin aserción | La prueba de las páginas exige `id_usuario=in.(…)` y `order=id.asc`; C19, C20 y C21. |
| 5 el grid reconocía las unidades por `is_unit` | `.is("parent_id", null)` en `getPropertiesByUser`, con su prueba; C22. |
| 6 la evidencia exageraba una verificación y no anotaba el pendiente | Este README separa lo que corrió contra el PostgREST falso de lo que corrió contra la base; el pendiente, en la lista viva. |

## Segunda revisión (2026-12-18, `revision/REVIEW-2.md`): CAMBIOS REQUERIDOS, todos atendidos en bb8aec8

Los 6 hallazgos de la primera quedaron cerrados. Los nuevos, todos menores:

| Hallazgo | Qué se hizo |
| --- | --- |
| 1 sin conteo, `todasLasFilas` se quedaba con la primera página | Sigue hasta una página vacía; prueba con `max-rows` 3 y sin conteo; C23. El tope de 100 páginas evita que eso cuelgue la petición si la base no avanzara; su prueba y C26. |
| 2 un error a media paginación sin caso | Prueba con la segunda página fallando en cada una de las dos lecturas; C24. |
| 3 la regla de `parent_id` sólo se probaba al ocultar | Una cuenta con un desarrollo publicado y una fila con `is_unit = false` que cuelga de él: sale en la lista y por id; C25. |
| 4 el README daba por fallido el build con Turbopack | Corrido otra vez (arriba): construye, y la corrida con `next start` va sobre él. |
| 5 `e2e-local.sh` no decía cómo construir la copia | La construye él mismo. |
| 6 la comprobación de producción aceptaba un total menor | Corregida en la lista viva. |

## Tercera revisión (2026-12-18, `revision/REVIEW-3.md`): CAMBIOS REQUERIDOS, atendidos

Los 6 hallazgos de la segunda quedaron cerrados en el código; quedaban tres menores:

| Hallazgo | Qué se hizo |
| --- | --- |
| 1 el total «*» sin caso | El falso puede responder `Content-Range` con `*` por total; la prueba sin conteo recorre las dos variantes; C27. |
| 2 nada cuidaba que las lecturas previas pidan el conteo y paren en él | Prueba de las páginas exactas con `max-rows` 3 (offsets 0, 3, 6 y 9 de las unidades; 0 y 3 de los desarrollos); C28 a C30. |
| 3 la comprobación de producción no decía cómo aceptar otro total | `regla.sql` versionado; la lista viva acepta otro número sólo si es el de `con_la_regla`. |

## Lo que no se pudo comprobar aquí

- Una vista previa de Vercel con este código: el encargo prohíbe empujar, y además las vistas previas de CBF no construyen sin las
  variables de Supabase, que sólo están en Production (así falló la vista previa 8420619569 el 2026-12-09, «Faltan las variables de
  entorno de Supabase»). La corrida con `next start` de arriba es lo más cerca que se pudo llegar sin empujar.
- El sitio `ruth-flores-cbf.vercel.app` en un navegador (prohibido en el encargo).

## Lista viva

- [x] Worktree y rama desde `origin/master` 024b6fe; `node_modules` enlazado al del clon principal (mismas dependencias que 024b6fe).
- [x] Línea base: `test:site-runtime` 105 de 105, `tsc` exit 0, `lint` 36 problemas.
- [x] Arreglo y prueba (6b4f9ef); el falso a `scripts/postgrest-falso.mjs`, mutaciones y la instantánea (5310239, 3f39ac9); README (1e0255e).
- [x] Revisión independiente: CAMBIOS REQUERIDOS (`revision/REVIEW.md`); atendida en acbb476.
- [x] Segunda revisión: CAMBIOS REQUERIDOS (`revision/REVIEW-2.md`); atendida en bb8aec8.
- [x] Tercera revisión: CAMBIOS REQUERIDOS (`revision/REVIEW-3.md`), tres menores; atendida en e2546a1.
- [x] Confirmación final: APROBADO (`revision/REVIEW-4.md`, sobre 1f8c058), sin hallazgos nuevos.
- [ ] Producción (`master` en Vercel), con la autorización del owner (agente principal). Al desplegar: `GET /api/cbf/properties?limit=100`
      (y `offset=100`) con la llave de `ruth-flores` debe dar `total` igual al `con_la_regla` de `regla.sql` corrido ese día (153 el
      2026-12-18; si la Suite ya marcó las 13 `eliminado` sigue igual, porque ya no cuentan), ninguna de las 13, y
      `/api/cbf/properties/842`, 404.
