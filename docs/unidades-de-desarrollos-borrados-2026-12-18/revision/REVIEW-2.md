# Una unidad sólo sale por CBF si su desarrollo también está publicado (segunda revisión, 9ff9951)

Después de la primera revisión (1e0255e), acbb476 lee por páginas las dos consultas previas de la lista con un solo bucle
(`todasLasFilas`), quita del grid del constructor toda fila con `parent_id` y agrega los casos y las mutaciones que se pidieron; 9ff9951
suma la corrida con `next start` contra un Supabase falso y reescribe el README. Los seis hallazgos de la primera revisión están cerrados
en el código y en la prueba, y lo comprobé en copias de `git archive`: las 22 mutaciones del autor mueren por aserción, la prueba nueva
sobre 024b6fe da 0 de 10 por aserción, `test:site-runtime` da 115 de 115 y la corrida con `next start` da lo mismo que la del autor, con
webpack y también con Turbopack. Con una base que responde como PostgREST, el código de las tres rutas y del grid es correcto, también
con páginas vacías y con un error a media paginación (500). Quedan seis hallazgos, todos menores: un borde de `todasLasFilas`, dos
reglas que ninguna prueba cuida, dos líneas del README que no son ciertas en la cabeza y un script que no dice cómo se construye la copia.

Atención: si las lecturas previas llegan sin conteo, `todasLasFilas` se queda con la primera página y la lista responde 200 con unidades
publicadas de menos (confirmado en una copia; hoy inalcanzable, porque PostgREST siempre manda `Content-Range` con `count=exact`). Un
error en la segunda página de una lectura previa y una fila con `is_unit = false` cuyo desarrollo sí está publicado no tienen caso, y sus
mutaciones viven (confirmado). El README dice que el build con Turbopack falla aquí, y en mis copias compila (9ff9951 y 024b6fe). La
comprobación de producción de la lista viva acepta un total menor que 153, que sería un error (confirmado).

**Veredicto**: CAMBIOS REQUERIDOS. Todos menores: con la base de hoy la rama responde bien. Los pido antes de master por la entrada 118
(la prueba que falta se escribe) y la Regla 12 (el README con el que el owner autoriza dice sólo lo cierto). Son un arreglo de una línea,
tres casos de prueba con sus mutaciones y correcciones en el README y en `e2e-local.sh`; el arreglo y los casos ya están escritos y
probados en una copia.

## Vista de conjunto

Con conteo, `todasLasFilas` es correcta: ordena por `id` (la llave primaria), avanza por las filas que llegaron, para en el conteo o en
una página vacía, y un error en cualquier página da el 500 de cada ruta (comprobado con la segunda página fallando). Su único borde es el
conteo: `total = count ?? 0` toma «sin conteo» por «no hay más», así que una respuesta sin `Content-Range`, o con total `*`, deja sólo la
primera página sin avisar. En costo, la lista pasa de dos viajes en serie a
cuatro (unidades, desarrollos, la lista y el catálogo) y la ficha de una unidad de dos a tres. Con los datos de Ruth cada lectura previa
es una sola página (111 y 33 filas de una columna), y sobre la instantánea las mismas peticiones leen `propiedades` 52 veces contra 24
en 024b6fe.

Con `.is("parent_id", null)`, el grid del constructor (`getPropertiesByUser`) deja fuera toda fila con desarrollo aunque su `is_unit`
diga otra cosa. Hoy no cambia lo que se pinta, porque ninguna fila publicada de Ruth tiene `parent_id` con `is_unit = false`; la 1001 lo
fija en la prueba y C22 muere.

Los casos nuevos cuidan lo que pidió la primera revisión. Dos reglas siguen sin caso: que un fallo a media paginación sea un 500 (hoy
sólo se prueba en la primera página) y que la regla de la lista sea la de `parent_id` también al publicar (la 1001 sólo prueba ocultar).
Escribí los tres casos que faltan, con el del conteo, y comprobé que pasan con 9ff9951 (el del conteo, con el arreglo) y que matan sus
mutaciones.

La corrida con `next start` se repite igual con el build de webpack y con el de Turbopack. Es cierto que Next 16.1.1 no guarda en caché
los `fetch` del servidor por omisión y que el repo no lo activa; la ronda 2 lo confirma. No es cierto en la cabeza que el build con
Turbopack falle aquí: falló en las copias del autor a las 15:07 y 15:10, probablemente por lo que Google Fonts respondía en ese momento,
y compiló en las mías a las 15:20. `e2e-local.sh` no dice cómo se construye la copia, y la URL de Supabase queda escrita en el build.
La lista viva pide «`total` 153 (menos si la Suite ya las marcó `eliminado`)», pero si la Suite las marca el total sigue en 153.

<details>
<summary>Hallazgos (6)</summary>

1. **[menor] Sin conteo, `todasLasFilas` se queda con la primera página** (lib/property-publication.ts:58). Confirmado: con las
   respuestas de las dos lecturas previas sin `Content-Range` y `max-rows` 3, una copia de 9ff9951 lista 8 de 10 publicadas con 200 y
   `total` 8, sin error ni registro (`demostraciones.json`, D1); con total `*` pasa lo mismo, porque postgrest-js da `NaN`. Hace falta
   `total = typeof count === "number" && Number.isFinite(count) ? count : desde + 1;` (sin conteo, seguir hasta una página vacía; con
   conteo, igual que hoy), el caso «si las lecturas previas llegan sin conteo…» con sus dos variantes, en mutar.mjs la mutación que vuelve
   a `count ?? 0` y, en README.md:23, «hasta su conteo, o hasta una página vacía si la respuesta no lo trae». Comprobado en la copia: 13 de
   13 con el arreglo, `test:site-runtime` 115 de 115, `tsc` y `eslint` en 0.
2. **[menor] Un error a media paginación no tiene caso** (lib/property-publication.ts:54; scripts/test-unidades-de-desarrollos-borrados.mjs:279-290).
   Confirmado: la mutación que toma un error después de la primera página como el fin de las filas (V02) vive contra la prueba nueva y
   contra las 115, aunque el código de hoy responde 500 (D2). Hace falta un caso con `maxFilas: 3` y `falla` sólo en `offset=3` de
   `select=parent_id` y de `select=id`, que exija el 500 de la lista en los dos, y V02 en mutar.mjs.
3. **[menor] La regla de `parent_id` sólo se prueba al ocultar** (fixture en scripts/test-unidades-de-desarrollos-borrados.mjs:80-81;
   lectura previa en lib/property-publication.ts:100-110). Confirmado: agregar `.eq("is_unit", true)` a la lectura de las unidades (V06)
   esconde de la lista una fila con `is_unit = false` cuyo desarrollo está publicado, y vive contra las 115, porque la 1001 tiene su
   desarrollo borrado. Hace falta otra cuenta con `desarrollo(1003)` y `comun(1002, { is_unit: false, parent_id: 1003 })`, un caso con
   ese inventario que exija `[1002, 1003]`, `total` 2 y 1002 con 200 por id, y V06 en mutar.mjs.
4. **[menor] El README da por fallido el build con Turbopack** (docs/unidades-de-desarrollos-borrados-2026-12-18/README.md:71-72).
   Confirmado: `next build` (Turbopack, el de `pnpm build` y el de Vercel) sale 0 en copias de 9ff9951 y de 024b6fe a las 15:20, y
   `e2e-local.sh` sobre ese build da lo mismo que sobre el de webpack (`e2e-turbopack-9ff9951.txt`). Las dos fallas del autor traen una
   URL de Google con `&` en su consulta (`fonts.gstatic.com/l/font%3Fkit=…&skey=…&v=v22`, la Space Grotesk de `SitesLanding.tsx`);
   hoy Google responde `/s/spacegrotesk/v22/…` (causa probable). Hace falta que la fila diga lo medido (la falla intermitente, también en 024b6fe, y las corridas que compilan), que la
   corrida con `next start` versionada sea la del build de Turbopack, y que el pendiente de producción diga que una falla así del build
   de Vercel no viene de este cambio y se reintenta.
5. **[menor] `e2e-local.sh` no dice cómo se construye la copia** (docs/unidades-de-desarrollos-borrados-2026-12-18/e2e-local.sh:6 y
   :46-48). Confirmado: `NEXT_PUBLIC_SUPABASE_URL` y la llave publicable quedan escritas en el build (la URL local está en `.next/server`
   de la copia del autor y de la mía); las de la línea de `next start` no las cambian. Una copia construida con otra URL corre contra
   ésa. Hace falta que el script construya la copia él mismo, con `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54398` y las dos llaves de
   prueba, antes de `levantar_supabase`.
6. **[menor] La comprobación de producción acepta un total menor** (docs/unidades-de-desarrollos-borrados-2026-12-18/README.md:112-114).
   Confirmado con la instantánea: 166 publicadas, 13 ocultas, 153 con la regla. Si la Suite marca las 13 `eliminado`, salen de las 166 y
   el total sigue en 153; como está escrito, un 140 pasaría por bueno. Hace falta «`total` 153 (también si la Suite ya las marcó
   `eliminado`; otro número sólo si cambió el inventario de Ruth, y entonces se recalcula con el SQL de la regla antes de aceptarlo)».

</details>

## Los hallazgos de la primera revisión

1. **[importante] El fallo de la segunda lectura de la lista no tenía prueba.** Cerrado: el caso de
   scripts/test-unidades-de-desarrollos-borrados.mjs:287-290; C15 muere en mi copia.
2. **[importante] El caso vacío del filtro nunca corría.** Cerrado: el harness recibe el inventario (:121 y :141) y los casos `[OTRA]` y
   `[TERCERA]` están en :292-301; C16 y C17 mueren.
3. **[menor] `desarrollosPublicados` se cortaba en el `max-rows`.** Cerrado: pagina con `todasLasFilas` (lib/property-publication.ts:50-61
   y :77-86), y la prueba del `max-rows` tiene cuatro desarrollos publicados con tres filas por respuesta y exige una lectura con
   `offset=3` (:216-229); C18 muere, y también quitarle el conteo (V03). El borde sin conteo es el hallazgo 1.
4. **[menor] El alcance y el orden de la lectura previa no tenían aserción.** Cerrado: :204-213; C19, C20 y C21 mueren.
5. **[menor] El grid dependía de `is_unit`.** Cerrado: lib/db.ts:143, la fila 1001 y el caso de :303-307; C22 muere; la justificación de
   README.md:27 ya no se apoya en un dato medido.
6. **[menor] La evidencia exageraba una verificación y no llevaba el pendiente.** Cerrado: la fila de la instantánea dice «Con el
   PostgREST falso» (README.md:73), el párrafo de :76-78 separa lo que corrió contra la base y la lista viva tiene el pendiente con su
   comprobación (:112-114), salvo su paréntesis (hallazgo 6).

<details>
<summary>Detalles</summary>

## `todasLasFilas`: el conteo, las páginas vacías, los errores y el costo

```ts
// lib/property-publication.ts:52-59
for (let desde = 0, total = 1; desde < total; ) {
  const { data, error, count } = await leer(desde, desde + 999);
  if (error) return { filas, error };   // las rutas miran el error antes que las filas: 500
  if (!data?.length) break;             // página vacía: fin
  filas.push(...data);
  desde += data.length;                 // avanza por lo que llegó, no por lo pedido
  total = count ?? 0;                   // sin conteo: fin, aunque la página haya llegado llena
}
```

Con conteo, el bucle no pierde filas aunque el `max-rows` real sea menor que 1000, porque avanza por `data.length` (V05, que avanza de mil
en mil, muere). Una página vacía antes del total sólo llega si el inventario cambió entre dos páginas, y un offset que ya pasó el total
con `count=exact` PostgREST lo responde con 416 (probable), que también es un 500. Entre páginas, un offset puede saltarse una fila si otra
cambia de estado: esa unidad se oculta en esa respuesta, que es fallar cerrado.

El borde está en la última línea. postgrest-js deja `count` en `null` si la respuesta no trae `Content-Range`, y en `NaN` si su total es
`*` (node_modules/.pnpm/@supabase+postgrest-js@2.105.4/node_modules/@supabase/postgrest-js/dist/index.cjs:356-358). En los dos casos el
bucle termina tras la primera página y devuelve `error: null`. Lo corrí en una copia con cinco desarrollos publicados y una unidad de
cada uno, `max-rows` 3 y las respuestas de las lecturas previas sin conteo (`demostraciones.mjs`):

```
D1  sin conteo                                        200  total 8   faltan 401 y 501, sin error
D1b con conteo (la referencia)                        200  total 10
D2  falla la página offset=3 de la lectura de las unidades   500 «Error al obtener propiedades»
```

Es lo que el comentario de la función dice evitar («una sola lectura se quedaría corta sin avisar») y lo contrario de la decisión «un
fallo no es una ausencia» del README. Con PostgREST real no pasa, porque con `count=exact` siempre manda el total en `Content-Range`; por
eso es menor. Seguir hasta una página vacía cuando falta el conteo cierra el borde sin cambiar nada cuando el conteo llega, y no le
inventa un 500 a la ficha ni a los posts, que siempre caben en una página.

En costo, la lista hace en serie la lectura de las unidades, la de los desarrollos, la suya y el catálogo, contra dos viajes en 024b6fe;
la ficha de una unidad hace uno más, la de una suelta ninguno, y los posts uno más sólo si alguno lleva una unidad. Cada lectura previa es
una página mientras el inventario tenga menos de mil unidades publicadas y menos de mil desarrollos. Antes de eso manda el largo del
`in.(…)`, que el README ya anota como límite, y un 414 de la entrada de Supabase sería un error y un 500 (probable). El conteo nuevo de la
lectura de los desarrollos cuenta a lo más los ids pedidos (41 en el inventario de Ruth).

## Las reglas que la prueba todavía no cuida

Corrí ocho mutaciones propias en una copia, contra la prueba nueva y, si vivían, contra las 115 de `test:site-runtime`
(`mutaciones-revision2.mjs` y `mutaciones-revision2.json`):

```
V01 VIVE   todasLasFilas sin el corte en una página vacía      sin camino real: PostgREST no da una página vacía antes del total
V02 VIVE   un error después de la primera página se toma como el fin de las filas      → hallazgo 2
V03 MUERE  la lectura de los desarrollos sin count exacto
V04 MUERE  la lectura de las unidades sin count exacto
V05 MUERE  todasLasFilas avanza por lo pedido y no por las filas que llegaron
V06 VIVE   la lectura previa reconoce las unidades por is_unit además de parent_id      → hallazgo 3
V07 MUERE  la lista no aplica el filtro cuando se pide ?parent_id=
V08 VIVE   la lista no aplica el filtro con ?tipo= o ?id_tipo_accion=   sin camino real: route.ts:86 lo aplica sin condición
```

V02 vive porque las dos pruebas de errores tumban cada lectura desde su primera página (scripts/test-unidades-de-desarrollos-borrados.mjs:280
y :288). La regla «un fallo no es una ausencia» vale para cada página, y un cambio que se quede con lo leído cuando falla la segunda
pasaría en silencio en un inventario de más de mil unidades publicadas.

V06 vive porque la única fila con `parent_id` e `is_unit = false` (la 1001) tiene su desarrollo borrado, así que da igual si entra a la
lectura previa. La regla que escriben el fixture (:80) y el README (:27) es la de `parent_id` en los dos sentidos: una fila así, con su
desarrollo publicado, salía en 024b6fe y tiene que seguir saliendo. En la instantánea de Ruth no hay ninguna, así que el hueco es de la
prueba y no de lo que responde hoy.

Los tres casos de los hallazgos 1 a 3 están en `pruebas-propuestas.mjs`: la prueba de 9ff9951 más una cuenta `CUARTA` con 1002 y 1003,
la opción `sinConteo` del harness (`"sin cabecera"` o `"total *"`, sólo en las respuestas de las lecturas previas) y tres pruebas. En una
copia (`comprobar-propuestas.mjs` y `comprobar-propuestas.json`), con 9ff9951 pasan los dos de cobertura y falla el del conteo; con el
arreglo del hallazgo 1 pasan los 13 y `test:site-runtime` sigue en 115 de 115; V02 y V06 mueren contra ellos. Los dos de cobertura:

```js
test("si falla la segunda página de cualquiera de las dos lecturas previas, la lista responde 500, no lo leído hasta ahí", async () => {
  for (const select of ["parent_id", "id"]) {
    const api = harness({ maxFilas: 3, falla: (tabla, params) => tabla === "propiedades" && params.get("select") === select && params.get("offset") === "3" });
    assert.deepEqual(await api.listar(), { status: 500, cuerpo: { error: "Error al obtener propiedades" } }, `select=${select}, offset 3`);
  }
});
test("una fila con desarrollo publicado sale aunque su is_unit diga false (la regla es la de parent_id)", async () => {
  const api = harness({ inventario: [CUARTA] }); // desarrollo(1003, { id_usuario: CUARTA }), comun(1002, { id_usuario: CUARTA, is_unit: false, parent_id: 1003 })
  const { status, cuerpo } = await api.listar();
  assert.equal(status, 200);
  assert.deepEqual(ordenadas(ids(cuerpo)), [1002, 1003], "1002: su desarrollo 1003 está publicado");
  assert.equal(cuerpo.pagination.total, 2);
  assert.equal((await api.porId(1002)).status, 200);
});
```

## La corrida con `next start` y lo que el README dice de los builds

Construí una copia de 9ff9951 con `next build --webpack` y otra con `next build` (Turbopack), las dos con la URL local y llaves de
prueba, y corrí `e2e-local.sh` con la instantánea (339 filas, dos `id_usuario` seudónimos, sin datos personales). Sin los colores de la
terminal, las dos salidas son iguales a `e2e-local-acbb476.txt`: 153 sin ninguna de las 13, las 13 en 404, los controles en 200 y la
ronda 2 en 500.

Lo del caché es cierto y suficiente. En Next 16.1.1, un `fetch` sin `cache`, sin `revalidate` y sin `fetchCache` en su segmento queda
en «auto no cache» en cada petición (node_modules/next/dist/server/lib/patch-fetch.js:368-383 y :475-477). El repo no tiene `fetchCache`,
`revalidate`, `use cache` ni `cacheComponents` (sólo `dynamic = "force-dynamic"` en otras rutas), las tres rutas salen ƒ (dinámicas) en
los tres builds, y en la ronda 2 la base cambia su respuesta sin reiniciar `next start` y la ruta lo ve. Welcome, con Next ^14.2.25, sí
lleva `fetchCache = 'force-no-store'` en su rama del mismo nombre.

Lo de Turbopack no es cierto en la cabeza. Las dos fallas del autor (`/private/tmp/ub/cbf-build.log` y `cbf-base-turbo.log`, en copias
con `node_modules` instalado) tienen el mismo error, «Can't resolve '@vercel/turbopack-next/internal/font/google/font'» y «next/font/google
queries have exactly one entry», sobre una URL de Google Fonts con `&` en su consulta. Unos diez minutos después mis dos copias
compilaron, y la hoja de estilos de Space Grotesk que Google entrega hoy a un agente de Chrome trae URLs `/s/spacegrotesk/v22/…`. La
falla depende de lo que Google responde en el momento y no de esta máquina, así que el bundler de producción sí se podía usar aquí, y
la misma falla le puede tocar al build de master en Vercel, como a 024b6fe. Tal como está escrito, el README hace pensar que el build de
producción no se puede comprobar aquí.

`e2e-local.sh` empieza con una copia «construida» sin decir cómo. `lib/supabase.ts` lanza un error si faltan las variables de Supabase,
así que el build las necesita, y `NEXT_PUBLIC_SUPABASE_URL` queda escrita en el servidor construido (en
`.next/server/app/api/cbf/posts/route.js` de la copia del autor y en `.next/server/chunks/lib_supabase_ts_*.js` de la mía, donde la llave de
servicio sí queda como `process.env.SUPABASE_SERVICE_ROLE_KEY`). Una copia construida con otra URL corre contra ésa con una llave falsa:
no escribe nada, pero no es la corrida que dice el archivo.

## Verificación

Todo lo que muta, construye o arranca corrió en copias de `git archive` (`/private/tmp/rev2-cbf*`) con
`pnpm install --frozen-lockfile --offline`. El worktree sigue limpio en 9ff9951.

```
prueba nueva, worktree                                                 10/10
pnpm test:site-runtime, worktree                                       115/115, 0 omitidas
npx tsc --noEmit, worktree                                             exit 0
pnpm test:supabase-keys y check-no-supabase-keys --rango 024b6fe..HEAD exit 0; sin llaves
eslint en copias de 9ff9951 y de 024b6fe                               36 problemas en las dos, en los mismos archivos
git diff --check 024b6fe..HEAD                                         sólo espacios al final de líneas del TAP crudo (ningún flujo lo revisa)
prueba nueva sobre git archive de 024b6fe                              0/10, las 10 por aserción
mutar.mjs en una copia                                                 22/22 mueren por aserción, archivos restaurados
mutaciones de esta revisión                                            V03, V04, V05 y V07 mueren; V01, V02, V06 y V08 viven
next build (Turbopack), 9ff9951 y 024b6fe, 15:20                       exit 0 y exit 0
next build --webpack, 9ff9951                                          exit 0
e2e-local.sh sobre webpack y sobre Turbopack                           iguales a e2e-local-acbb476.txt
contra-produccion.mjs en 9ff9951 y en 024b6fe                          idénticos a los dos JSON versionados
la instantánea                                                         166 publicadas, 111 unidades de 41 desarrollos, 33 publicados, 153 con la regla
demostraciones                                                         sin conteo: 8 de 10 con 200; segunda página fallando: 500
pruebas propuestas                                                     12/13 con 9ff9951 (falla la del conteo); 13/13 y 115/115 con el arreglo; matan V02 y V06
```

No comprobé la llamada a CBF de producción con la llave del sitio #9 (el encargo prohíbe usar llaves reales) ni una vista previa de
Vercel. El 416 y el 414 de PostgREST y de la entrada de Supabase son probables, no medidos.

</details>

<details>
<summary>Mapa de archivos</summary>

Lo nuevo desde la primera revisión (`git diff 1e0255e..9ff9951`):

- `lib/property-publication.ts`: `todasLasFilas`; las dos lecturas previas por páginas, con conteo exacto y orden por `id`.
- `lib/db.ts`: `getPropertiesByUser` deja fuera las filas con `parent_id`.
- `scripts/test-unidades-de-desarrollos-borrados.mjs`: el fixture con 801 y 802, la 1001 y la cuenta `TERCERA`; el harness con
  `inventario` y el grid; tres pruebas nuevas y las aserciones de las lecturas previas.
- `docs/unidades-de-desarrollos-borrados-2026-12-18/`: `mutar.mjs` (C15 a C22) y `resultado.json`; `e2e-local.sh`,
  `supabase-local.mjs` y `e2e-local-acbb476.txt`; `prueba-sin-arreglo-024b6fe.tap`; el README reescrito; `revision/REVIEW.md`.

Evidencia de esta revisión, en `/private/tmp/ub/revision2-cbf/`: `builds.sh` y los tres `build-*.log`; `e2e-webpack-9ff9951.txt` y
`e2e-turbopack-9ff9951.txt`; `mutar-22-en-copia.json`; `mutaciones-revision2.mjs` y `.json`; `demostraciones.mjs` y `.json`;
`pruebas-propuestas.mjs`, `comprobar-propuestas.mjs` y `.json`; `prueba-sin-arreglo-024b6fe.tap`; `contra-produccion-9ff9951.json` y
`contra-produccion-024b6fe.json`; `lint-head.log` y `lint-base.log`.

Diff completo: `git diff 024b6fe..9ff9951` (rama `fix/unidades-de-desarrollos-borrados`, sin push).

</details>

VEREDICTO: CAMBIOS REQUERIDOS
