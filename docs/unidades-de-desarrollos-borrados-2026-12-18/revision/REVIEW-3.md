# Una unidad sólo sale por CBF si su desarrollo también está publicado (tercera revisión, 9fe23ab)

Después de la segunda revisión (9ff9951), bb8aec8 cambia `todasLasFilas`: sin conteo sigue leyendo hasta una página vacía, y si a las 100
páginas no terminó devuelve un error, que cada ruta convierte en su 500. También suma cuatro pruebas y las mutaciones C23 a C26. 9fe23ab
reescribe el README con el build de Turbopack medido y hace que `e2e-local.sh` construya su propia copia. Lo que dice el README es
cierto en 9fe23ab: 119 de 119 sin omitidas, `tsc` en 0, lint con los mismos 36 problemas que la base, 26 de 26 mutaciones muertas por
aserción, 13 de 14 fallas por aserción sobre 024b6fe y una corrida con Turbopack igual a la versionada. Con conteo, que es lo que
PostgREST manda, el tope y la regla nueva no cambian ningún caso válido ni el costo por petición.

Atención: dos partes de la regla del conteo no tienen una prueba que falle si cambian (confirmado). La primera es la variante «total `*`»,
que la segunda revisión pidió probar: con `total = count ?? desde + 1`, la lista responde 200 con 5 de las 8 publicadas y las 119 pruebas
pasan. La segunda la abrió bb8aec8: como ahora se sigue leyendo cuando falta el conteo, quitar `count: "exact"` de una lectura previa, o
ignorar el conteo cuando llega, ya no rompe ninguna prueba. V03 y V04 de la segunda revisión morían en 9ff9951 y hoy viven. Cada uno de
esos cambios agrega lecturas en serie (la lista pasa de 4 a 5 o 6) sin que nada falle. Además, la comprobación de producción quedó bien
para el 153, pero no dice cómo aceptar otro número.

**Veredicto**: CAMBIOS REQUERIDOS. Los tres hallazgos son menores y ninguno cambia lo que la rama responde hoy. Los pido por la
entrada 118, que dice que la prueba que falta se escribe. El arreglo es corto: tres líneas en el falso, una variante y una prueba nueva,
cuatro mutaciones en `mutar.mjs` y, en el README, una frase con el SQL de la regla. La prueba y el falso ya están probados en una copia:
15 de 15, `test:site-runtime` 120 de 120, y las cuatro mutaciones mueren.

## Vista de conjunto

Con conteo, el tope sólo se alcanza en la página 101 de una lectura, más de 100 mil filas con el `max-rows` de 1000, y la regla nueva no
agrega lecturas. Medido con el harness, la lista sigue en 4 lecturas en serie, la ficha de una unidad en 3 y la de una suelta en 2, igual
que en 9ff9951. Sin conteo, sólo se agrega la lectura de la página vacía que confirma el final.

La prueba del tope está bien construida: una versión sin tope termina en la lectura 301 por el `falla` y muere por el conteo de lecturas
(301 contra 100), en vez de colgarse. Quedan dos huecos en la misma regla: la variante con total `*` y que el bucle se detenga en el
conteo cuando llega. Antes, quitar el conteo hacía perder filas; ahora sólo cuesta lecturas, y ninguna prueba las cuenta.

La comprobación de producción ya espera 153 también si la Suite marca las 13 `eliminado`, pero acepta cualquier otro número sin
recalcularlo, y el total es lo único que vería una unidad ocultada de más.

<details>
<summary>Hallazgos (3)</summary>

1. **[menor] La variante «total `*`» no tiene caso** (scripts/test-unidades-de-desarrollos-borrados.mjs:328-333,
   scripts/postgrest-falso.mjs:121, lib/property-publication.ts:64). Confirmado: con `total = count ?? desde + 1` (W01), las 119
   pruebas pasan. En ese caso, si las lecturas previas responden `Content-Range: 0-2/*` con `max-rows` 3, la lista da 200 con 5 de 8
   publicadas: faltan 745, 702 y 802, y no hay error. La segunda revisión pedía el caso «con sus dos variantes». Hace falta que
   `sinConteo` del falso pueda devolver `"total *"`, que la prueba sin conteo recorra las dos variantes y agregar W01 a `mutar.mjs`
   como C27.
2. **[menor] Ninguna prueba cuida que las lecturas previas pidan el conteo y se detengan en él** (lib/property-publication.ts:64, :86 y
   :109; scripts/test-unidades-de-desarrollos-borrados.mjs:220-233). Confirmado: quitar `{ count: "exact" }` de la lectura de las
   unidades (W02) o de la de los desarrollos (W03), o ignorar el conteo aunque llegue (W04), deja pasar las 119 pruebas. En 9ff9951,
   V03 y V04 morían. Cada uno de esos cambios agrega una lectura vacía en serie. La lista pasa de 4 lecturas a 5 con W02 y a 6 con W04,
   y la ficha de una unidad pasa de 3 a 4 con W04. Hace falta una prueba con `max-rows` 3 y conteo que exija las páginas exactas de cada
   lectura previa (offsets 0, 3, 6 y 9 para las unidades; 0 y 3 para los desarrollos) y agregar W02 a W04 como C28 a C30.
3. **[menor] La comprobación de producción no dice cómo aceptar otro total**
   (docs/unidades-de-desarrollos-borrados-2026-12-18/README.md:126-129). Confirmado: el 153 y el caso `eliminado` quedaron bien, pero
   «sólo cambia si Ruth publica o retira otras» acepta cualquier número. De las tres comprobaciones, el total es la única que vería
   una unidad de un desarrollo publicado ocultada por error; las otras dos sólo miran que las 13 no salgan. El SQL de la regla que corrió
   contra la base (README.md:76-78) no está versionado. Hace falta lo que pidió la segunda revisión: aceptar otro número sólo después de
   recalcularlo con ese SQL, versionado junto al README.

</details>

## Los hallazgos de la segunda revisión

1. **Sin conteo, sólo la primera página.** Cerrado en el código (lib/property-publication.ts:64) y, para la variante sin cabecera, en
   la prueba (:328-333); C23 muere. README.md:23 dice lo que se pidió. La variante con total `*` es el hallazgo 1.
2. **Un error a media paginación.** Cerrado: :335-340 hace fallar `offset=3` en las dos lecturas y espera el 500; C24 muere en tres
   pruebas.
3. **La regla de `parent_id` sólo al ocultar.** Cerrado: la cuenta `CUARTA` con 1003 y 1002 (:89-91), y el caso :342-349 revisa la
   lista, el total y la consulta por id; C25 muere.
4. **El build de Turbopack.** Cerrado: README.md:71 dice lo medido. El build del autor de las 16:02 fue de Turbopack y compiló
   (`/tmp/e2e-cbf-build.log`), el mío de 9fe23ab también, y la corrida versionada es la de Turbopack. La frase de reintentar una falla
   así en Vercel quedó en esa fila y no en el pendiente (:126), y basta.
5. **Cómo se construye la copia de `e2e-local.sh`.** Cerrado: el script construye su copia de `git archive HEAD` con la URL local y
   las llaves de prueba exportadas antes del build (e2e-local.sh:18-24).
6. **La comprobación de producción.** Cerrado a medias: es el hallazgo 3.

<details>
<summary>Detalles</summary>

## El tope y la regla sin conteo: los casos válidos y el costo

```ts
// lib/property-publication.ts:57-65
for (let pagina = 0, desde = 0, total = 1; desde < total; pagina++) {
  if (pagina === PAGINAS_MAXIMAS) return { filas, error: new Error(`la lectura no terminó en ${PAGINAS_MAXIMAS} páginas`) };
  const { data, error, count } = await leer(desde, desde + 999);
  if (error) return { filas, error };
  if (!data?.length) break;
  filas.push(...data);
  desde += data.length;
  total = typeof count === "number" && Number.isFinite(count) ? count : desde + 1;   // null o NaN: una página más
}
```

Para que el tope cambiara algo con las 111 unidades de Ruth haría falta un `max-rows` menor que 2. El único caso en que el tope corta una
lectura que habría terminado bien es una lectura sin conteo de exactamente 100 páginas llenas, que se rinde antes de leer la página vacía.
Eso pide cien mil filas y una respuesta sin conteo, así que no ocurre hoy. Si la base no avanza ni da conteo, la lectura de las unidades
se rinde a las 100 lecturas en serie y la lista responde 500 sin llegar a la de los desarrollos.

Lo medí con el harness de la prueba, envolviendo su fetch para que las lecturas previas respondan con total `*` (`medir.mjs`):

```
                                  lista (?limit=100)   ficha de 745   ficha de 19   total * con max-rows 3
9fe23ab                           4 lecturas           3              2             200, 8 de 8
W01 count ?? desde + 1            4                    3              2             200, 5 de 8 (faltan 745, 702, 802)
W02 unidades sin count exacto     5                    3              2             200, 8 de 8
W04 ignora el conteo              6                    4              2             200, 8 de 8
```

## Las dos reglas del conteo que la prueba no cuida

Mutaciones propias en una copia de 9fe23ab, primero contra la prueba nueva y, si vivían, contra las 119 de `test:site-runtime`
(`mutaciones-revision3.mjs` y `.json`):

```
W01 VIVE   total = count ?? desde + 1: con total * se queda con la primera página              → hallazgo 1
W02 VIVE   la lectura de las unidades sin count exacto (V04 de la segunda revisión, que moría)  → hallazgo 2
W03 VIVE   la lectura de los desarrollos sin count exacto (V03, que moría)                     → hallazgo 2
W04 VIVE   ignora el conteo aunque llegue: siempre una página vacía más                        → hallazgo 2
W05 MUERE  el tope devuelve lo leído sin error (truncaría en silencio)
W06 MUERE  el tope una página después
```

W01 vive porque `sinConteo` del falso sólo quita la cabecera (postgrest-falso.mjs:121), así que postgrest-js entrega `null` y nunca
`NaN`. Ninguna prueba pasa por el `Number.isFinite` de :64, aunque postgrest-js entrega `NaN` cuando el total es `*` (`parseInt` en
`dist/index.cjs:356-358`). W02 a W04 viven porque ninguna prueba cuenta las páginas de una lectura previa que trae conteo. La del
`max-rows` (:220-233) sólo exige que alguna lectura de los desarrollos lleve `offset=3`, y la de las páginas (:209-210) sólo que haya al
menos tantas lecturas de las unidades como páginas pedidas. Con PostgREST real, cada una sería una ida y vuelta más que vuelve vacía:
200 sin conteo, y 206 con conteo cuando el offset es igual al total (probable, no medido).

Lo que falta está probado en la copia `/private/tmp/rev3-cbf-prop` (`pruebas-propuestas.mjs` y `.json`). Con 9fe23ab pasan 15 de 15. W01
muere en la variante `"total *"` y W02, W03 y W04 mueren en la prueba nueva, todas por aserción. `test:site-runtime` da 120 de 120.

```js
// scripts/postgrest-falso.mjs:121-123
const conteo = sinConteo(tabla, u.searchParams); // false, true o "sin cabecera" (sin Content-Range), o "total *"
if (/count=exact/.test(cabeceras.get("prefer") ?? "") && (!conteo || conteo === "total *")) {
  headers["Content-Range"] = `${pagina.length ? `${offset}-${offset + pagina.length - 1}` : "*"}/${conteo === "total *" ? "*" : filas.length}`;

// scripts/test-unidades-de-desarrollos-borrados.mjs, en la prueba sin conteo (:328)
for (const variante of ["sin cabecera", "total *"]) {
  const api = harness({ maxFilas: 3, sinConteo: (tabla, params) => esLecturaPrevia(tabla, params) && variante });
  const { status, vistas } = await todaLaLista(api);
  assert.equal(status, 200, variante);
  assert.deepEqual(ordenadas(vistas), ordenadas(PUBLICADAS), `${variante}: con 3 filas por respuesta y sin conteo, todo lo publicado`);
}

test("con conteo, cada lectura previa para en su conteo: ni una página de más por petición", async () => {
  const api = harness({ maxFilas: 3 });
  assert.equal((await api.listar()).status, 200);
  const offsets = (select) => api.lecturas.filter((l) => l.startsWith(`propiedades?select=${select}&`)).map((l) => Number(/&offset=(\d+)&/.exec(l)[1]));
  assert.deepEqual(offsets("parent_id"), [0, 3, 6, 9], "las 11 unidades publicadas de Ruth, 3 por respuesta: 4 páginas, ninguna vacía");
  assert.deepEqual(offsets("id"), [0, 3], "sus 4 desarrollos publicados: 2 páginas, ninguna vacía");
});
```

## La comprobación de producción

Con el mismo inventario, un total de 153 sin ninguna de las 13 implica que no se ocultó nada de más. Si el total es otro, hoy no hay
forma de distinguir un cambio de Ruth de una unidad de un desarrollo publicado ocultada por error. Basta versionar el SQL equivalente que
ya corrió (README.md:76-78), con la política de `lib/property-publication.ts`. Por ejemplo, para el inventario del sitio:

```sql
select count(*) from propiedades p
where p.id_usuario = any(:inventario) and p.status = 'activo'
  and (p.origen_propiedad is distinct from 'owner' or p.aprobacion_status = 'aprobado')
  and (p.parent_id is null or exists (
        select 1 from propiedades d where d.id = p.parent_id and d.status = 'activo'
          and (d.origen_propiedad is distinct from 'owner' or d.aprobacion_status = 'aprobado')));
```

## Verificación

Lo que construye, muta o arranca corrió en copias de `git archive` (`/private/tmp/rev3-cbf`, `rev3-cbf-base` y `rev3-cbf-prop`) con
`pnpm install --frozen-lockfile --offline`. `e2e-local.sh` corrió desde el worktree, del que sólo lee con `git archive`, y construyó y
arrancó en su propia copia de `/private/tmp`, que después borró. Respaldé antes los registros del autor de las 16:02 en `/tmp/e2e-cbf-*`
(`autor-tmp-1602/`) y los devolví a su lugar al terminar. El worktree sigue limpio en 9fe23ab.

```
pnpm test:site-runtime, worktree                         119/119, 0 omitidas
npx tsc --noEmit, worktree                               exit 0
pnpm test:supabase-keys, worktree                        exit 0
eslint, copia de 9fe23ab                                 36 problemas (17 errores, 19 avisos), los mismos archivos que la base; ninguno de la rama
prueba nueva sobre una copia de 024b6fe                  13 de 14 fallan, las 13 por aserción; pasa la 13 (igual que el TAP versionado)
mutar.mjs, copia de 9fe23ab                              26 de 26 mueren por aserción; archivos restaurados e idénticos
mutaciones de esta revisión                              W05 y W06 mueren; W01 a W04 viven contra las 119
e2e-local.sh (Turbopack, 9fe23ab)                        build exit 0 (compiló en 37.9 s); salida igual a e2e-local-bb8aec8.txt
contra-produccion.mjs, copia de 9fe23ab                  idéntico a contra-produccion-con-arreglo.json
pruebas propuestas, otra copia                           15/15 con 9fe23ab; W01 a W04 mueren por aserción; test:site-runtime 120/120
git diff --check 9ff9951..HEAD, sin el TAP               limpio
```

No comprobé la llamada a CBF de producción con la llave del sitio #9 ni una vista previa de Vercel, porque el encargo prohíbe usar
llaves reales. Las respuestas 200 y 206 de PostgREST para la página vacía son probables, no las medí.

</details>

<details>
<summary>Mapa de archivos</summary>

Lo nuevo desde la segunda revisión (`git diff 9ff9951..9fe23ab`):

- `lib/property-publication.ts`: `PAGINAS_MAXIMAS` y el tope; sin conteo, una página más hasta la vacía.
- `scripts/postgrest-falso.mjs`: las opciones `sinConteo` e `ignoraRango`.
- `scripts/test-unidades-de-desarrollos-borrados.mjs`: la cuenta `CUARTA` con 1003 y 1002; cuatro pruebas (sin conteo, error a media
  paginación, `is_unit = false` con desarrollo publicado, el tope).
- `docs/unidades-de-desarrollos-borrados-2026-12-18/`: `mutar.mjs` (C23 a C26, C05 con la línea nueva) y `resultado.json`;
  `e2e-local.sh`, que construye su copia, y `e2e-local-bb8aec8.txt`; el TAP sin el arreglo con 14 pruebas; el README;
  `revision/REVIEW-2.md`.

Evidencia de esta revisión, en `/private/tmp/ub/revision3-cbf/`: `site-runtime-worktree.log`, `tsc-worktree.log`,
`supabase-keys-worktree.log`, `lint-9fe23ab.log`; `prueba-sin-arreglo-024b6fe.tap`; `mutar-en-copia.log` y `mutar-26-en-copia.json`;
`mutaciones-revision3.mjs`, `.json` y `.log`; `medir.mjs` y `.json`; `pruebas-propuestas.mjs`, `.json` y los dos `propuesta-*.diff`;
`e2e-turbopack-9fe23ab.txt` y `e2e-build-9fe23ab.log`; `contra-produccion-9fe23ab.json`.

Diff completo: `git diff 024b6fe..9fe23ab` (rama `fix/unidades-de-desarrollos-borrados`, sin push).

</details>

VEREDICTO: CAMBIOS REQUERIDOS
