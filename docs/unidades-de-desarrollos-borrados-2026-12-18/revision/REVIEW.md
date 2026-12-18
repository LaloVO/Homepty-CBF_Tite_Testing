# Una unidad sólo sale por CBF si su desarrollo también está publicado

La rama aplica la regla de las entradas 177 y 178 en las tres rutas de CBF que sirven propiedades con la llave pública del sitio. La
lista (`GET /api/cbf/properties`) suma a su consulta un `or` que deja pasar las propiedades sueltas y las unidades de los desarrollos
que se leyeron publicados, así que `pagination.total` y las páginas siguen siendo los de lo publicado; la ficha
(`/api/cbf/properties/[id]`) y los posts preguntan a la base por el desarrollo de la unidad. Como `parent_id` no tiene llave foránea,
la lista hace antes dos lecturas: los `parent_id` de las unidades publicadas del inventario, por páginas, y cuáles de esos desarrollos
pasan `PUBLIC_STATUS` y `APPROVAL_GATE`. El código de las rutas es correcto en todo lo que revisé: la unidad oculta responde el mismo
404 o la misma ausencia que una no publicada, un fallo de la base da el 500 de cada ruta y lo publicado sigue igual. Lo que falta está
en la prueba: dos ramas nuevas de la lista no las cuida ninguna de las 112 pruebas, y lo comprobé con mutaciones que viven.

Atención: si en la lista falla sólo la lectura de los desarrollos, ninguna prueba exige el 500, y la mutación que lo convierte en una
lista sin unidades con 200 vive (confirmado). El caso vacío `parent_id.is.null` nunca corre en la prueba, y una mutación que le da 500 a
todo inventario sin unidades vive (confirmado); según los números del README ése es casi todo sitio, porque 111 de las 125 unidades
publicadas son del de `ruth-flores`. `desarrollosPublicados` se corta en silencio en el `max-rows` de PostgREST (confirmado; hoy
inalcanzable: 41 desarrollos contra 1000).

**Veredicto**: CAMBIOS REQUERIDOS

## Vista de conjunto

La lista resuelve la falta de llave foránea con una lista de permitidos armada antes de su consulta: dos viajes más a la base por
petición (según el README, 111 filas de una columna y un `in.(…)` de 41 ids para `ruth-flores`), y el filtro final en la misma consulta
que cuenta y pagina. Los dos `or` de esa consulta se suman con AND: postgrest-js 2.105.4 agrega cada `.or()` como un parámetro aparte, y
la Suite y Welcome ya encadenan `.or(APPROVAL_GATE)` con otro `.or()` en `main`. La lectura de los desarrollos publicados no pagina y,
con más desarrollos publicados que el `max-rows`, pierde unidades sin avisar.

Por estado y cuerpo, la unidad oculta no se distingue de una no publicada en ninguna de las tres rutas. La propiedad de un post ahora
trae `parent_id`, un campo aditivo que los sitios ya tipan.

Cada ruta responde su 500 cuando falla una lectura nueva, en vez de publicar la unidad o de fingir una ausencia. La prueba de errores
tumba las dos lecturas a la vez y la lista se detiene en la primera, así que el manejo del error de la segunda no lo cuida ninguna
prueba.

La prueba nueva corre las rutas reales con supabase-js real contra un PostgREST falso que evalúa la URL, y las 14 mutaciones del autor
mueren por aserción (lo repetí en una copia). Sus huecos son de casos: el fixture tiene un solo inventario y siempre con tres
desarrollos publicados, así que la rama vacía del filtro nunca corre; ninguna aserción mira el alcance ni el orden de la lectura previa;
y la prueba del `max-rows` tiene justo tantos desarrollos publicados como `maxFilas`.

Fuera de las tres rutas, las justificaciones del README son ciertas en el código salvo una. El grid del constructor
(`getPropertiesByUser`) excluye unidades por `is_unit = false`, no por `parent_id`, y que eso baste es un dato medido en producción, no
algo que el código o el esquema garanticen.

Lo que el README afirma y se puede comprobar aquí es cierto. Su fila «Las rutas reales contra producción» corre el PostgREST falso
sobre una instantánea, así que ningún PostgREST real ha ejecutado la consulta nueva, y la lista viva no lleva el pendiente de la vista
previa de Vercel ni la petición al owner.

<details>
<summary>Hallazgos (6)</summary>

1. **[importante] El fallo de la segunda lectura de la lista no tiene prueba** (lib/property-publication.ts:94-95;
   scripts/test-unidades-de-desarrollos-borrados.mjs:245-251). Confirmado: quitar `if (error) return { filtro: null, error };` deja la
   lista en 200 sin ninguna unidad y con el total rebajado, y las 112 pruebas siguen verdes. Hace falta un caso con `falla` sólo en las
   lecturas `id=in.` que exija `{ status: 500, cuerpo: { error: "Error al obtener propiedades" } }`, y esa mutación en mutar.mjs.
2. **[importante] El caso vacío del filtro nunca corre** (lib/property-publication.ts:97; fixture en
   scripts/test-unidades-de-desarrollos-borrados.mjs:59-79 e inventario fijo en :128). Confirmado: cambiar `"parent_id.is.null"` por
   `null` (500 para todo sitio sin unidades) o por un filtro que deja pasar todo (las unidades de un inventario sin ningún desarrollo
   publicado salen) vive contra las 112. Hace falta que el harness reciba el inventario y dos casos: `[OTRA]` (sin unidades: `[701]`,
   total 1) y una cuenta con un desarrollo eliminado, su unidad activa y una suelta (sólo la suelta, total 1), con sus dos mutaciones.
3. **[menor] `desarrollosPublicados` se corta en silencio en el `max-rows`** (lib/property-publication.ts:51-64, llamada en :94).
   Confirmado: con un cuarto desarrollo publicado y `maxFilas: 3`, la prueba del `max-rows` da 7 de 8 y nada lo registra. Hace falta
   paginarla con el mismo bucle de la lectura previa (count exacto, `order("id")`, `range`) y que la prueba del `max-rows` tenga más
   desarrollos publicados que `maxFilas`.
4. **[menor] El alcance y el orden de la lectura previa no tienen aserción** (lib/property-publication.ts:81 y :85). Confirmado: quitar
   `.in("id_usuario", usuarios)` (cada petición leería las unidades publicadas de toda la base) o `.order("id", …)` (offset sin ORDER BY)
   vive; el PostgREST falso devuelve el orden de inserción y no puede ver lo segundo. Hace falta afirmar en `lecturas` que cada lectura
   `select=parent_id` lleva `id_usuario=in.(…)` y `order=id.asc`, como la prueba por id ya hace con la lectura del desarrollo.
5. **[menor] El grid del constructor depende de que `is_unit` y `parent_id` coincidan** (lib/db.ts:142; README.md:45-46). Confirmado
   en el código; la fuga es posible sólo con datos incoherentes, que el README midió en cero. `getPropertiesByUser` filtra
   `is_unit = false`, ninguna migración de la Suite liga las dos columnas y la Suite misma comprueba las dos. Hace falta agregar
   `.is("parent_id", null)` junto a `.eq("is_unit", false)` (lo que ya dice su comentario), con su caso de prueba, y corregir la
   justificación del README.
6. **[menor] La evidencia exagera una verificación y no lleva el pendiente** (README.md:63 y :82-87; contra-produccion.mjs:3-7).
   Confirmado: la fila «Las rutas reales contra producción» es el PostgREST falso sobre una instantánea, y la lista viva no tiene el ítem
   de la vista previa de Vercel (o de master, con autorización) ni la petición al owner que piden las reglas 2 y 6 de la entrada 118.
   Hace falta retitular la fila y agregar ese ítem con su comprobación concreta (`total` 153 sin las 13, `/properties/842` 404).

</details>

<details>
<summary>Detalles</summary>

## La lista: dos lecturas previas y una lista de permitidos

```
GET /api/cbf/properties (app/api/cbf/properties/route.ts:77-88)

  1. propiedades?select=parent_id & id_usuario=in.(inventario) & status=eq.activo & or=(gate)
       & parent_id=not.is.null & order=id.asc & offset/limit           count exacto, páginas hasta el total
                                                                        (lib/property-publication.ts:77-93)
  2. propiedades?select=id & id=in.(padres) & status=eq.activo & or=(gate)
                                                                        una sola lectura, sin páginas (:51-64)
  3. propiedades?select=<públicas> & id_usuario=in.(inventario) & status=eq.activo & or=(gate)
       [& tipo, id_tipo_accion, is_unit, parent_id] & or=(parent_id.is.null,parent_id.in.(publicados))
       & order=created_at.desc & offset/limit                           count exacto: el total de lo publicado
  4. accionespropiedades (catálogo, como antes)
```

El diseño tiene precedente: Welcome arma igual la búsqueda del portal, con una lectura previa de unidades y `or` con listas encadenados
a `.or(APPROVAL_GATE)` en la misma consulta con count exacto (Homepty_welcome lib/property/search-pool.ts:370-382, en `origin/main`).

A diferencia de la lectura 1, que avanza por las filas que de verdad llegaron, la lectura 2 no pagina (confirmado). Lo comprobé en una
copia: con el fixture de la prueba más un desarrollo publicado 801 y su unidad 802, la prueba del `max-rows` (`maxFilas: 3`) falla con
`expected: 8, actual: 7`, porque la lectura 2 trae sólo tres de los cuatro desarrollos publicados y la unidad del cuarto desaparece de la
lista y del total. La prueba actual pasa porque su fixture tiene justo tres desarrollos publicados (742, 501 y 701), así que «los
desarrollos se leen por páginas» (scripts/test-unidades-de-desarrollos-borrados.mjs:185-187, README.md:69) sólo es cierto para los
`parent_id`. En producción haría falta un inventario con más de 1000 desarrollos publicados con unidades; el README lo anota como límite
(README.md:39-41), pero no dice que el fallo sería silencioso: unidades publicadas que faltan, un total más bajo y ningún registro
(Regla 12). Paginar la lectura 2 con el mismo bucle de la 1 lo cierra sin otra abstracción.

En costo, la lista pasa de una consulta a tres en serie antes del catálogo, y las repite en cada página que pide un sitio
(`fetchAllProperties` de `ruth-flores` pide dos). El `in.(…)` de las lecturas 2 y 3 crece con los desarrollos publicados del
inventario, que es el mismo límite.

## Las respuestas de una unidad oculta

La ficha devuelve el mismo `NextResponse.json({ error: "Propiedad no encontrada" }, { status: 404 })` que el camino de PGRST116
(app/api/cbf/properties/[id]/route.ts:58-63 y :82-87); la lista con `?parent_id=` de un desarrollo oculto da el cuerpo de un desarrollo
que no existe; en los posts la propiedad viaja como `null` sin quitar el post (app/api/cbf/posts/route.ts:89-91). La unidad de un
desarrollo publicado de otra cuenta (702) sigue saliendo, que es la decisión escrita en README.md:37-38.

Queda una asimetría entre caminos que no pide cambio (confirmado): la ficha de una unidad oculta hace dos lecturas antes de su 404 y la
de una no publicada hace una. El repo sí iguala los viajes a la base en el rechazo de llaves (scripts/test-site-owner-deleted.mjs:206),
pero aquí igualarlos no ocultaría nada, porque `POST /api/cbf/leads` ya distingue una propiedad del inventario que no está `eliminado`
de una que no existe (app/api/cbf/leads/route.ts:155-172), para la unidad oculta igual que para una pausada.

El contrato con los sitios cambia en dos cosas y ninguna rompe. La propiedad de un post trae `parent_id`: CBF-Sites/ruth-flores-cbf tipa
`CBFPost.property` como `CBFProperty`, que ya declara `parent_id?: number | null` (src/lib/cbf.ts:44), y ningún `src/lib/cbf.ts` de
CBF-Sites valida con un esquema estricto. Y `/posts` puede responder 500 por la lectura de los desarrollos, que es lo que pide la regla
de no fingir una ausencia.

## El fallo de la segunda lectura en la lista

`filtroDeDesarrolloPublicado` devuelve el error de la lectura 2 (lib/property-publication.ts:94-95) y la ruta lo convierte en el 500
«Error al obtener propiedades» (app/api/cbf/properties/route.ts:79-85). La prueba de errores usa una sola `falla` que tumba las dos
lecturas (`parent_id=not.is.null` o `id=in.…`, scripts/test-unidades-de-desarrollos-borrados.mjs:246), y la lista se detiene en la
primera. Si alguien quita la línea 95, una lectura 2 fallida deja `publicados` vacío, el filtro queda en `parent_id.is.null` y la lista
responde 200 con sólo las sueltas y un total más bajo: un fallo que parece una ausencia real, justo lo que el encargo prohíbe. Esa
mutación (R01) vive contra las 112 pruebas (confirmado). El título de la prueba («si la base no responde por el desarrollo, cada ruta
responde su error») promete más de lo que comprueba en la lista.

## Lo que la prueba no cuida

Corrí cinco mutaciones más sobre una copia, contra la prueba nueva y contra las 112 de `test:site-runtime`
(`/private/tmp/ub/revision-cbf/mutaciones-de-la-revision.mjs`):

```
R01 VIVE   la lista ignora el error de la lectura 2: todas las unidades se ocultan con 200
R02 VIVE   ': "parent_id.is.null"' → ': null': todo inventario sin unidades (o sin desarrollo publicado) responde 500
R03 VIVE   esa rama deja pasar todas las unidades: las de un inventario sin ningún desarrollo publicado salen
R04 VIVE   la lectura 1 sin .in("id_usuario", usuarios): cada petición lee las unidades publicadas de toda la base
R05 VIVE   la lectura 1 sin .order("id"): offset sin ORDER BY
R06 MUERE  la lectura 1 sin count exacto
R07 MUERE  la lista sin su 500 cuando falla la lectura 1
```

R02 y R03 viven (confirmado) porque el harness fija el inventario en `[RUTH]` (scripts/test-unidades-de-desarrollos-borrados.mjs:128)
y ese inventario siempre tiene tres desarrollos publicados. La rama `parent_id.is.null` es la que recorre cada sitio sin desarrollos, y
es también el final del caso que motivó el cambio (una cuenta que borra todos sus desarrollos), así que una regresión ahí rompe o
filtra los sitios más comunes sin que nada falle. Ninguna otra prueba corre la ruta de la lista: test-site-public-data.mjs sólo lee su
texto.

Tres casos cierran R01, R02 y R03. Los escribí en una copia de la prueba (`/private/tmp/ub/revision-cbf/pruebas-propuestas.mjs`): pasan
con el código de 1e0255e (10 de 10) y matan las tres mutaciones. Lo que agregan:

```js
const TERCERA = "7a2b0c4d-0000-4000-8000-0000000000c9";
// en PROPIEDADES: una cuenta cuyo único desarrollo está borrado, con su unidad activa, y una suelta
desarrollo(901, { id_usuario: TERCERA, status: "eliminado" }),
unidad(902, 901, { id_usuario: TERCERA }),
comun(903, { id_usuario: TERCERA, is_unit: false, parent_id: null }),
// harness({ maxFilas, falla, inventario = [RUTH] }) y "@/lib/auth": getInventoryUserIds: async () => inventario

test("si sólo falla la lectura de los desarrollos, la lista responde 500, no una lista sin unidades", async () => {
  const api = harness({ falla: (tabla, params) => tabla === "propiedades" && (params.get("id") ?? "").startsWith("in.") });
  assert.deepEqual(await api.listar(), { status: 500, cuerpo: { error: "Error al obtener propiedades" } });
});
test("un inventario sin unidades lista sus sueltas como hoy", async () => {
  const { status, cuerpo } = await harness({ inventario: [OTRA] }).listar();
  assert.equal(status, 200); assert.deepEqual(ids(cuerpo), [701]); assert.equal(cuerpo.pagination.total, 1);
});
test("un inventario sin ningún desarrollo publicado no lista sus unidades, y sí sus sueltas", async () => {
  const { status, cuerpo } = await harness({ inventario: [TERCERA] }).listar();
  assert.equal(status, 200); assert.deepEqual(ids(cuerpo), [903]); assert.equal(cuerpo.pagination.total, 1);
});
```

R04 no cambia el resultado, cambia el costo: sin el inventario, la lectura 1 recorre por páginas de 1000 todas las unidades publicadas
de la base en cada petición, y el `in.(…)` de las lecturas 2 y 3 crece con todos sus desarrollos. R05 no se puede ver con el PostgREST
falso, que sin `order` devuelve siempre el orden de inserción; en Postgres un offset sin ORDER BY puede repetir o saltar filas entre
páginas, y un `parent_id` saltado oculta las unidades de un desarrollo publicado. Las dos se cierran con una aserción sobre `lecturas`,
como la que la prueba por id ya hace sobre la lectura del desarrollo (scripts/test-unidades-de-desarrollos-borrados.mjs:223-225).

El PostgREST falso evalúa con fidelidad lo que estas rutas usan (la lógica de tres valores, los `or` repetidos con AND, el count, el
`max-rows`, `.single()` y sólo las columnas pedidas). Le faltan dos comportamientos de PostgREST: el orden no determinista sin `order`
(R05) y el 416 PGRST103 que PostgREST responde con `count=exact` cuando el offset pasa del total (probable; el falso da 200 y una lista
vacía). Ninguna prueba actual depende de lo segundo: la de páginas llega a `offset` 6 con total 6.

## Lectores que el cambio no toca

`getPropertiesByUser` (lib/db.ts:134-158), el que pinta `PropertyGridV2`, reconoce una unidad por `is_unit = true` (lib/db.ts:142),
mientras la regla la define por `parent_id`. El grid se alcanza: app/page.tsx:13-55 pinta el `PageRenderer` para un dominio que el
middleware no reescribe, y el middleware exige `domain_verified` (middleware.ts:63-68) mientras `getSiteByDomain` no (lib/db.ts:27-32),
así que un dominio propio sin verificar que llegue al proyecto pinta el grid de la cuenta. El README lo justifica con un dato de
producción (las 125 unidades publicadas tienen `is_unit = true`, README.md:45-46) que no pude comprobar y que el esquema no garantiza
(confirmado en lo que revisé): en las migraciones de homepty_new no hay restricción ni disparador que ligue las dos columnas, la Suite
misma comprueba `coalesce(is_unit,false) or parent_id is not null`
(supabase/migrations/20261021200100_hpy208_structure_identity_inheritance.sql:325, 20261021200300_hpy208_resources_lineage.sql:87,
20261021220100_hpy209_capital_core.sql:511), y el propio fixture trae una suelta con `is_unit = true` y `parent_id = null` (la 19), la
combinación que la Suite usa en su cartera compartida (src/server/queries/share.ts:134). Con `.is("parent_id", null)` en lib/db.ts el
grid cumple la regla con cualquier dato; es lo que dice su comentario («Solo propiedades principales, no unidades») y lo que hace la
cartera completa de la Suite (share.ts:136).

Las demás justificaciones del README son ciertas. `src/app/sites/[subdomain]/page.tsx` lista unidades sin la regla, pero no se sirve:
node_modules/next/dist/lib/find-pages-dir.js:30-37 (Next 16.1.1) toma `./app` antes que `./src/app`, y el middleware reescribe los
subdominios a `/sites/…`, que cae en app/[...slug]/page.tsx («Ruta interna»). `getPropertyById` (lib/db.ts:166-187) no tiene llamadores.
`POST /api/cbf/leads` liga el lead a una propiedad del inventario que no esté `eliminado` (app/api/cbf/leads/route.ts:155-172) y no
devuelve datos de ella, así que la unidad oculta se comporta ahí como cualquier no publicada. Las demás rutas no leen `propiedades`
para responder: recomendaciones y análisis de mercado son stubs (lib/brain-client.ts:96 y :112), las valuaciones van al Brain, y
taxonomía, catálogos, usuario, subidas y captación leen otras tablas. No hay sitemap, robots ni feeds versionados.

## La evidencia frente al código

Comprobé lo que el README afirma y se puede comprobar aquí: `test:site-runtime` da 112 de 112 (la base da 105), la prueba nueva sobre
una copia de 024b6fe da 0 de 7 con las siete por aserción, `mutar.mjs` en una copia da 14 de 14, `tsc --noEmit` sale 0 y `pnpm lint` da
los mismos 36 problemas que la base, ninguno en los archivos del cambio. Los dos JSON de producción son coherentes entre sí
(166 − 13 = 153; 111 − 13 = 98 unidades vistas; las 24 y 52 lecturas salen de contar las de cada ruta).

La fila «Las rutas reales contra producción» (README.md:63) no corre contra producción: contra-produccion.mjs evalúa las rutas con el
PostgREST falso sobre una instantánea sin versionar (contra-produccion.mjs:3-7 y :44), y el 153 se cruza con SQL directo, no con
PostgREST. El riesgo de que el PostgREST real lea distinto la consulta es bajo: postgrest-js agrega cada `or`
(node_modules/.pnpm/@supabase+postgrest-js@2.105.4/node_modules/@supabase/postgrest-js/dist/index.cjs:2988-2991) y los `.or()`
encadenados ya corren en `main` de la Suite (src/server/queries/user/member-profile.ts:46-47, en `propio/main`) y de Welcome
(search-pool.ts:370-382). Aun así, la única comprobación real es la vista previa o producción, que el README deja en «Lo que no se pudo
comprobar aquí» (README.md:73-80), y la lista viva (README.md:82-87) no tiene ese pendiente ni la petición al owner (reglas 2 y 6 de la
entrada 118).

El worktree quedó limpio en 1e0255e; todo lo que muta corrió en copias de `git archive` en `/private/tmp/rev-cbf` y
`/private/tmp/rev-cbf-base`.

```
node --experimental-strip-types --test scripts/test-unidades-de-desarrollos-borrados.mjs   7/7
pnpm test:site-runtime                                                                       112/112, 0 omitidas
npx tsc --noEmit                                                                             exit 0
npx eslint <los 8 archivos .ts/.mjs del cambio>                                              exit 0
pnpm lint (rama) y npx eslint (copia de 024b6fe)                                             36 problemas en las dos
node scripts/check-no-supabase-keys.mjs --rango 024b6fe..HEAD                                sin llaves
git diff --check 024b6fe..HEAD                                                               limpio
prueba nueva sobre git archive 024b6fe                                                       0/7, las 7 por aserción
mutar.mjs en una copia                                                                       14/14 mueren
mutaciones de la revisión (copia, prueba nueva y las 112)                                    R01-R05 viven, R06-R07 mueren
fixture con un cuarto desarrollo publicado y maxFilas 3                                      7 de 8: la lectura 2 se corta
pruebas propuestas (copia)                                                                   10/10 con 1e0255e; matan R01, R02, R03
```

</details>

<details>
<summary>Mapa de archivos</summary>

- `app/api/cbf/properties/route.ts`: la consulta lleva el `or` del desarrollo publicado; 500 si fallan las lecturas previas.
- `app/api/cbf/properties/[id]/route.ts`: lee el desarrollo de una unidad; el mismo 404 si no está publicado; 500 si la lectura falla.
- `app/api/cbf/posts/route.ts`: el embebido pide `parent_id`; la unidad de un desarrollo no publicado viaja como `null`; 500 si falla.
- `lib/property-publication.ts`: `desarrollosPublicados` y `filtroDeDesarrolloPublicado`; la regla en el comentario de la política.
- `package.json`: la prueba nueva en `test:site-runtime`.
- `scripts/postgrest-falso.mjs`: el PostgREST falso que evalúa la URL.
- `scripts/test-unidades-de-desarrollos-borrados.mjs`: las 7 pruebas.
- `docs/unidades-de-desarrollos-borrados-2026-12-18/`: README, `mutar.mjs` y `resultado.json`, `contra-produccion.mjs` y sus dos JSON.

Diff completo: `git diff 024b6fe..1e0255e`
(rama `fix/unidades-de-desarrollos-borrados`, sin push).

</details>

VEREDICTO: CAMBIOS REQUERIDOS
