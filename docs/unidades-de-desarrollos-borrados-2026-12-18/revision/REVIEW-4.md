# Una unidad sólo sale por CBF si su desarrollo también está publicado (cuarta revisión, 1f8c058)

e2546a1 atiende los tres hallazgos de la tercera revisión con pruebas y evidencia, sin tocar `lib/` ni `app/`. El PostgREST falso puede
responder `Content-Range` con `*` por total, la prueba sin conteo recorre esa variante y una prueba nueva exige las páginas exactas de las
dos lecturas previas; `mutar.mjs` suma C27 a C30, y `regla.sql` queda versionado como la única forma de aceptar en producción otro total.
1f8c058 sólo corrige el encabezado de la verificación del README. Los tres hallazgos quedaron cerrados (confirmado): en una copia de
`git archive` de la cabeza, las 30 mutaciones mueren por aserción, C27 en la variante «total *» y C28 a C30 en la prueba nueva. En el
worktree, `pnpm test:site-runtime` da 120 de 120 sin omitidas y `npx tsc --noEmit` sale en 0.

Atención: nada bloquea. Lo único que no comprobé es que `regla.sql`, tal como quedó versionado, sea el texto que dio 166 y 153 contra la
base: no hay registro de esa corrida y el encargo prohíbe correrlo. Su equivalencia con la política la comprobé leyéndolo.

**Veredicto**: APROBADO

## Vista de conjunto

`todasLasFilas` sólo toma el conteo cuando es un número finito (lib/property-publication.ts:64). Con «0-2/*», supabase-js entrega `NaN`
(`parseInt` en postgrest-js 2.105.4, `dist/index.cjs:358`), y ahora la prueba sin conteo pasa por esa rama. Con `count ?? desde + 1`
(C27), la lista responde 200 con 5 de las 8 publicadas y la prueba falla por aserción.

La prueba nueva fija las páginas de cada lectura previa cuando llega el conteo: offsets 0, 3, 6 y 9 para las 11 unidades publicadas del
inventario, y 0 y 3 para sus 4 desarrollos publicados. Quitar el conteo de una de las dos lecturas (C28, C29), ignorarlo (C30) o seguir
leyendo con `<=` (E01, una mutación mía) agrega una página vacía al final y hace fallar la prueba por aserción. La ficha y los posts usan
la misma `desarrollosPublicados`, así que la prueba de la lista cuida también sus lecturas.

`regla.sql` es de sólo lectura y cuenta lo mismo que `pagination.total` de una lista sin filtros: el inventario del sitio (su dueño y
sus fuentes habilitadas), `status = 'activo'`, el gate de aprobación y, para una unidad, un desarrollo que pase la misma política. La
lista viva del README sólo acepta un `total` igual al `con_la_regla` de ese día.

El diff no toca `lib/`, `app/`, `components/`, `src/`, `middleware.ts`, la configuración ni las dependencias; el código de la regla es el
de bb8aec8. El cambio del falso no debilita lo que ya probaba: `true` sigue quitando la cabecera, y los dos scripts de evidencia que lo
usan no pasan `sinConteo`.

<details>
<summary>Hallazgos (0)</summary>

Ninguno.

</details>

<details>
<summary>Detalles</summary>

## El total «*» en la prueba sin conteo

La prueba recorre `[true, "total *"]` sobre las dos lecturas previas (scripts/test-unidades-de-desarrollos-borrados.mjs:328-336), y el
falso responde la segunda con el rango y `*` por total (scripts/postgrest-falso.mjs:122-125). C27 sólo puede morir en esa variante,
porque con `count` nulo `count ?? desde + 1` es el código de la cabeza. Muere igual que W01 en la tercera revisión:

```
C27  total = count ?? desde + 1
     not ok · si las lecturas previas llegan sin conteo, se siguen leyendo hasta una página vacía: ninguna unidad publicada se pierde
     «total *: con 3 filas por respuesta y sin conteo, todo lo publicado»
     esperado [19, 501, 502, 702, 742, 745, 801, 802] · real [19, 501, 502, 742, 801]   (faltan 702, 745 y 802; ERR_ASSERTION)
```

## Las páginas exactas de las lecturas previas

La prueba nueva (scripts/test-unidades-de-desarrollos-borrados.mjs:338-348) pide una lista con `max-rows` 3 y saca el `offset` de cada
lectura de las unidades (`select=parent_id`) y de los desarrollos (`select=id` con `id=in.`). Lo que leyó cada versión, medido en la
copia (`mutaciones-revision4.log`):

```
                                      unidades           desarrollos
cabeza 1f8c058                        0, 3, 6, 9         0, 3
C28 unidades sin count exacto         0, 3, 6, 9, 11     (falla antes)
C29 desarrollos sin count exacto      0, 3, 6, 9         0, 3, 4
C30 ignora el conteo                  0, 3, 6, 9, 11     (falla antes)
E01 desde <= total (mía)              0, 3, 6, 9, 11     (falla antes)
```

Las cuatro mueren por aserción en esa prueba y en ninguna otra (`fallan` de `resultado-30-copia.json` y de `mutaciones-revision4.json`).
Los offsets corresponden a las 11 unidades publicadas del inventario de la prueba (842, 1294, 1295, 745, 402, 302, 502, 602, 702, 802 y
1001) y a sus 4 desarrollos publicados (501, 701, 742 y 801).

## regla.sql frente a la política

Cada parte de `regla.sql` corresponde a una de lo que cuenta `GET /api/cbf/properties` sin filtros (app/api/cbf/properties/route.ts:50-57,
:78-86 y :110):

```
regla.sql                                              CBF
sitio: user_sites por subdomain                        el sitio de la llave (lib/site-keys.ts:39, user_sites)
inventario: su user_id_supabase ∪ fuentes enabled      getInventoryUserIds (lib/auth.ts:143-151): el dueño y las fuentes con enabled = true
publicada: status = 'activo' y el gate                 .eq("status", PUBLIC_STATUS).or(APPROVAL_GATE) (lib/property-publication.ts:22, :30-31)
con_la_regla: parent_id nulo o existe un               .or("parent_id.is.null,parent_id.in.(publicados)"), con publicados los desarrollos
  desarrollo con id = parent_id que pasa la política    de las unidades publicadas del inventario que pasan la política (:77-124)
```

La última fila es la única que no es literal. En CBF, la lista de desarrollos sale de los `parent_id` de las unidades publicadas del
inventario. Una fila de `publicada` con `parent_id` es justo una de esas unidades, así que su desarrollo siempre está en la lista que se
consulta, y «está en `publicados`» y «existe un desarrollo publicado con ese id» dan lo mismo. Ninguno de los dos filtra al desarrollo
por cuenta. El gate escrito como `is distinct from 'owner' or aprobacion_status = 'aprobado'` es el que lib/property-publication.ts:25-29
dice reproducir.

En la Suite, `subdomain` es `UNIQUE` (homepty_new/supabase/migrations/20260514_user_sites_table.sql:8), así que `sitio` da a lo sumo una
fila. `site_inventory_sources.enabled` es `boolean not null` y `user_id` es `uuid`, igual que `user_sites.user_id_supabase`
(20260813020000_hpy128_site_commerce.sql:107-116 y 20260514_user_sites_table.sql:6), así que la unión no mezcla tipos.

Fija `default_transaction_read_only` y tiene dos sentencias: ese `set` y un `select` de dos conteos, sin datos personales. No tiene
metacomandos de psql ni palabras de escritura fuera de los comentarios, y el sitio entra como `:'sitio'`, que psql cita como literal. No
lo corrí contra ninguna base.

## Verificación

Las mutaciones corrieron en `/private/tmp/rev4-cbf`, una copia de `git archive HEAD` con `pnpm install --frozen-lockfile --offline`
(pnpm 10.30.3). Las pruebas y `tsc` corrieron en el worktree, que siguió limpio en 1f8c058: `git status --porcelain --ignored` sólo
muestra dos ignorados, el enlace `node_modules` y `tsconfig.tsbuildinfo`, éste con el mismo sha256 (b42cfd0b…) antes y después de `tsc`.

```
pnpm test:site-runtime, worktree 1f8c058          120 de 120, 0 omitidas, 0 canceladas; exit 0
npx tsc --noEmit, worktree 1f8c058                exit 0, sin salida
pnpm test:site-runtime, copia                     120 de 120; exit 0
mutar.mjs, copia                                  30 de 30 mueren por aserción; archivos restaurados e idénticos; ids, muertes y pruebas
                                                  que fallan iguales a resultado.json versionado
mutaciones-revision4.mjs, copia                   C27 a C30 y E01 mueren por aserción, cada una en una sola prueba; política restaurada e idéntica
git diff 9fe23ab..HEAD -- lib app                 vacío (y vacío desde bb8aec8)
git diff 9fe23ab..HEAD, otros archivos de código  sólo scripts/postgrest-falso.mjs y scripts/test-unidades-de-desarrollos-borrados.mjs
git diff --check 9fe23ab..HEAD, sin el TAP        limpio
prueba-sin-arreglo-024b6fe.tap (versionado)       15 pruebas, 14 fallan, las 14 por ERR_ASSERTION; pasa la 14, como dice el README
llaves con forma real en el diff                  0 (sólo se contaron, sin imprimirlas)
```

No comprobé la corrida de `regla.sql` que dio 166 y 153 (sin credenciales, y el encargo lo prohíbe), ni una vista previa de Vercel o CBF
de producción (prohibido usar llaves reales).

</details>

<details>
<summary>Mapa de archivos</summary>

Lo nuevo desde la tercera revisión (`git diff 9fe23ab..HEAD`, e2546a1 y 1f8c058):

- `scripts/postgrest-falso.mjs`: `sinConteo` puede devolver `"total *"` (rango con `*` por total) además de `true` (sin cabecera).
- `scripts/test-unidades-de-desarrollos-borrados.mjs`: la prueba sin conteo recorre las dos variantes; la prueba nueva de las páginas
  exactas con conteo.
- `docs/unidades-de-desarrollos-borrados-2026-12-18/regla.sql`: nuevo, el conteo de la regla para comprobar `pagination.total`.
- `docs/unidades-de-desarrollos-borrados-2026-12-18/mutar.mjs`: C27 a C30.
- `docs/unidades-de-desarrollos-borrados-2026-12-18/resultado.json` y `prueba-sin-arreglo-024b6fe.tap`: corridas nuevas (30 de 30; 14
  de 15).
- `docs/unidades-de-desarrollos-borrados-2026-12-18/README.md`: la verificación en e2546a1, la tercera revisión atendida y la
  comprobación de producción con `regla.sql`.
- `docs/unidades-de-desarrollos-borrados-2026-12-18/revision/REVIEW-3.md`: la tercera revisión, idéntica a la de
  `/private/tmp/ub/revision3-cbf/`.

Evidencia de esta revisión, en `/private/tmp/ub/revision4-cbf/`: `site-runtime-worktree.log`, `tsc-worktree.log`, `install-copia.log`,
`site-runtime-copia.log`, `mutar-30-copia.log`, `resultado-30-copia.json`, `mutaciones-revision4.mjs`, `.log` y `.json`.

Diff completo: `git diff 9fe23ab..1f8c058` (rama `fix/unidades-de-desarrollos-borrados`, sin push).

</details>

VEREDICTO: APROBADO
