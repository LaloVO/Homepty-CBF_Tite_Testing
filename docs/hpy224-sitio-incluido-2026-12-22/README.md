# HPY-224 en CBF: el sitio incluido, sin promo ni setup, y el formulario de personalización (2026-12-22)

Rama `feat/hpy224-sitio-incluido` desde `origin/master` 8a00582, worktree `.claude/worktrees/hpy224-sitio-incluido`. Push sólo de la rama:
producción es `master` en Vercel (sites.homepty.com) y no recibe nada sin la autorización del owner (entrada 119). La evidencia va en
`docs/` porque este repo no tiene `harness/` (ver `CLAUDE.md`). La spec es de la Suite: `homepty_new/harness/specs/approved/HPY-224-mercado-pago-y-sitio-incluido.md`
(D11, D12 y el EARS «Sitio incluido y entrega»); el contrato, su migración `20261222160000_hpy224_mercado_pago_y_sitio_incluido.sql` en la
cabeza de `feat/hpy224-mercado-pago` (`propio`, 5ea7f36d, sha256 `560eb061962d665f65271d973c42cbca4c2211a0bcc14110bf40591708799961`), que
todavía no está aplicada y la aplica el agente de la Suite. Este encargo no toca la Suite ni escribe en la base.

Cabeza de esta evidencia: los arreglos de la revisión independiente 1 (`hpy224-rev-cbf-1-2026-12-22.md`, REQUEST_CHANGES, 3 que deben
arreglarse y 5 menores) van de e9bac23 a d45f435; ver «La revisión independiente 1» abajo. Las rutas hermanas del factory (progress,
release-approval y provision), que esa revisión dejó anotadas, van en a958e1e; ver «Las rutas hermanas del factory».

## Por qué

- Owner, entrada 195: se elimina el setup del sitio; la appweb viene incluida desde el plan Asesor de $899 al mes (Agencia, $1,798), «Edita de
  paso CBF que aún tiene la promo del buen fin (sites.homepty.com)», y después de contratar el usuario va de la Suite a
  `https://sites.homepty.com/personaliza?t=<token>` a llenar el formulario, paso previo al primer meet. «Entre menos fricción desde la
  suscripción a la entrega del sitio, mejor.»
- En producción (2026-12-22) el landing ya no pintaba la promo (`PromoOffer` se apagaba sola después del 17 de noviembre), pero el código y
  sus estilos seguían; el `<title>` era «Create Next App».

## Qué cambió

| Archivo | Cambio |
| --- | --- |
| `app/components/homepty/redesign/PromoOffer.tsx` | Borrado: sólo existía para la promo de noviembre ($1,699 a $849, 50% y primer mes gratis). Sus estilos `promo-*` también. |
| `app/components/homepty/PricingSection.tsx` | Borrado: no se pintaba en ninguna página, leía `site_setup_offers` y decía «Setup único». |
| `app/components/homepty/redesign/PlanPrice.tsx` (nuevo), `HeroSection.tsx`, `ConversionSection.tsx`, `SitesLanding.tsx`, `SitesLanding.module.css` | «Desde $899 al mes, con tu sitio incluido» y el plan Agencia a $1,798 en la entrada y en conversión, con el lenguaje visual del landing. Los montos son los de `plans.price_mxn_cents` (89900 y 179800). Los cuatro «Crear mi appweb» llevan a `https://app.homepty.com/my-site`. |
| `app/components/homepty/Header.tsx`, `Footer.tsx` (los de `/plantillas`) | «Contratar sitio» pasa a «Crear mi appweb»; «Planes» lleva a `/#precio` (antes a `#pricing`, que no existía). |
| `app/page.tsx`, `app/layout.tsx` | `generateMetadata` por dominio: el landing lleva título y descripción reales; el sitio de un cliente en su dominio, su `seo_config` (nunca los de Homepty); «Sitio no encontrado» si no existe. La raíz ya no pone «Create Next App» a todo y declara `lang="es"`. |
| `app/components/Analitica.tsx`, `lib/analitica.ts` (nuevos) | Vercel Analytics recibe `/personaliza` sin su `?t=` (Vercel manda la URL completa; el enlace es la llave del formulario). |
| `lib/personaliza.ts` (nuevo) | La forma de `p_intake` y las reglas de `site_intake_submit` en zod, para dar el error de cada campo antes de llamarla; los estados del enlace; el prellenado; la ruta y el pedido de cada archivo. |
| `lib/personaliza-server.ts` (nuevo) | `site_intake_open`, `site_intake_submit`, la firma de subida y la comprobación de archivos, con el cliente de servicio. En los registros sólo el código del error. |
| `app/personaliza/page.tsx`, `PersonalizaForm.tsx`, `Personaliza.module.css` (nuevos) | La página y el asistente de seis pasos. |
| `app/api/personaliza/route.ts`, `app/api/personaliza/subidas/route.ts` (nuevos) | El envío y el permiso de subida. |
| `app/api/internal/site-orders/[orderId]/factory/route.ts` | El intake se embebe por `site_orders_project_intake_fkey` y el factory recibe `intake_files` con un enlace firmado de cada archivo del formulario (ver «Lo que se encontró»); la orden de una cuenta en eliminación responde como una que no existe. |
| `app/api/internal/site-orders/[orderId]/progress/route.ts`, `…/release-approval/route.ts`, `…/provision/route.ts` | Con el criterio y las respuestas del factory: la orden de una cuenta en eliminación responde 404 `order_not_found` (503 `account_status_unavailable` si la base no lo puede decir) y nada avanza, se aprueba ni se provisiona; una orden que no se pudo leer es 500 `query_failed`. provision embebe el intake por `site_orders_project_intake_fkey` (ver «Las rutas hermanas del factory»). |
| `next.config.ts` | `Referrer-Policy: no-referrer` para `/personaliza`. |
| `package.json`, `pnpm-lock.yaml`, `.github/workflows/test-site-runtime.yml` | `zod` 4.4.3 directo (ya venía con `@vercel/sdk`) y `jsdom` 29.1.1 para pruebas; `pnpm test:personaliza`, que el flujo corre después de `test:site-runtime`. |
| `scripts/test-personaliza.mjs`, `scripts/test-personaliza-formulario.mjs`, `scripts/test-landing-precio.mjs`, `scripts/personaliza-falso.mjs` (nuevos) | Las pruebas (abajo) y la base de mentira que comparten. |
| `scripts/test-site-owner-deleted.mjs` | En la clasificación de los lectores de `user_sites` (HPY-216), provision ya no crea el sitio de una cuenta en eliminación. |

`Nom247Section.tsx` («Iniciar Setup») no se tocó: es el botón de la capa NOM-247, no un precio, y no se pinta en ninguna página. Los otros
componentes viejos sin uso (`CTASection`, el `HeroSection` viejo y compañía) tampoco: no tienen setup ni la promo.

## El formulario

- **Sin un enlace válido no se pinta nada de la orden ni de la cuenta.** Sin token o con uno que no tiene la forma de
  `private.site_intake_link_for` (de 32 a 200 caracteres) no se pregunta a la base. Los estados: «Este enlace no es válido» (404),
  «ya se usó» (409; también si la orden ya pasó el paso o no está pagada, que es lo que la función responde), «venció» (410), cada uno con el
  botón a Mi sitio; y «No pudimos abrir tu formulario» (503) con «Intentar de nuevo». La página no se indexa y su respuesta lleva
  `Referrer-Policy: no-referrer` (además del `<meta>`): ninguna de sus peticiones, propias o ajenas, sale con la URL y su token.
- **Antes de la migración.** Si la función no existe (PostgREST `PGRST202`, Postgres `42883`) la respuesta es «no válido», no un 500: la
  misma migración crea la tabla de enlaces, así que sin la función ningún enlace puede ser válido. Cualquier otra falla es «no disponible»:
  el enlace puede ser bueno y no se le pide a nadie que pida otro por un problema nuestro.
- **Los pasos** son los del asistente de junio (cf05a66): tipo de proyecto, referencias visuales del catálogo (`lib/templates.ts`, completo;
  «sólo inspiran: tu sitio se diseña desde cero y ninguna referencia se clona»), tu marca (sitio, Instagram, logo, colores, enlaces y
  archivos), tu negocio, tu visión y contacto con «¿Cuándo te acomoda el primer meet de ajustes?». Sólo el nombre comercial y la visión son
  obligatorios. Viene prellenado: nombre comercial, ubicación, servicios y contacto de la cuenta, las referencias guardadas en la orden, y el
  tipo de proyecto marcado según el plan (Asesor → asesor independiente; Agencia → agencia), que se puede cambiar. Se navega libre entre
  pasos; «Continuar» revisa sólo el paso; «Enviar» lleva al primer campo con error. Al salir con cambios sin enviar, el navegador pregunta.
- **Archivos.** El navegador pide permiso (`POST /api/personaliza/subidas`): primero el tipo y el tamaño del bucket (415 y 413 sin tocar la
  base); luego `site_intake_permitir_subida`, que revisa el enlace con las reglas de `site_intake_open` (también la cuenta en eliminación y
  la orden ya enviada) y cuenta el permiso bajo el candado de la orden; y CBF firma `<orden del enlace>/<uuid>-<nombre seguro>`; el
  navegador sube directo a la URL firmada (PUT). El tope es de 100 permisos por orden (abuso y espacio del bucket durante los 14 días del
  enlace; el formulario guarda a lo más 31): el 101 es 429 aunque nada se haya subido, y los enlaces de una orden lo comparten. Sin la
  función, «no válido»; sin su respuesta, 503 y no se firma. Al enviar, cada archivo tiene que ser de esa orden y existir en el bucket.
- **Envío** (`POST /api/personaliza`): zod con las reglas de la función, contadas como Postgres (caracteres, no unidades UTF-16); un texto
  más largo que su columna es un error del campo, no un corte en silencio como el `left()` de la función. Más estricto que la función en un
  punto: un correo, si se escribe, tiene que verse como `nombre@dominio.com`. U+0000 y medio emoji (un sustituto UTF-16 suelto), que
  Postgres no guarda, son un error del campo, en el navegador y en la ruta. Si la base no responde al enviar o al subir, el aviso dice que
  lo escrito sigue ahí y que se intente de nuevo; nunca manda a pedir un enlace nuevo. Al terminar: «¡Listo! Recibimos tu información. El
  equipo de Homepty te contactará para agendar tu primer meet de ajustes.» y «Volver a Homepty».

### `p_intake` que manda CBF

Los textos van recortados; uno vacío no se manda. Los arreglos siempre van (vacíos si no hay). Sólo los archivos que terminaron de subir.

```json
{
  "project_type": "luxury-broker | agency | developer | independent | investment-platform (opcional)",
  "reference_slugs": ["frank-co", "raquel-melendez"],
  "brand": {
    "website": "www.inmobiliariaruiz.mx",
    "instagram": "@inmoruiz",
    "logo_path": "<orden>/<uuid>-logo_ruiz.png",
    "colors": ["#1E40AF"],
    "reference_urls": ["https://pinterest.com/inmoruiz/ideas"],
    "reference_paths": ["<orden>/<uuid>-manual_de_marca.pdf"]
  },
  "business": { "company_name": "Inmobiliaria Ruiz", "location": "Saltillo, Coahuila", "services": "Valuación, Legales", "team_size": "solo | 2-5 | 6-20 | 20+" },
  "vision": "de 20 a 6,000 caracteres",
  "contact": { "name": "…", "email": "…", "phone": "…", "whatsapp": "…" },
  "meet": { "availability": "Martes o jueves después de las 5 pm" }
}
```

## Lo que se encontró

- **El factory daba 500 a toda orden.** Hay dos llaves entre `site_orders` y `project_intakes` (`site_orders.project_intake_id` y
  `project_intakes.site_order_id`) y PostgREST rechaza el embebido sin pista: la consulta de `GET /api/internal/site-orders/<orden>/factory`,
  probada en producción en sólo lectura (`limit=0`), responde `300 PGRST201 «more than one relationship was found»`; con
  `project_intakes!site_orders_project_intake_fkey` responde 200. Arreglado aquí. Además el formulario guarda el logo y los archivos como
  rutas del bucket privado, así que el factory recibe `intake_files` con un enlace firmado de una hora para cada uno (sólo los de esa orden;
  sin poder firmarlos, 503). El proceso que consume esta ruta tiene que leer `intake_files` para descargarlos. La orden de una cuenta en
  eliminación responde 404 `order_not_found` (503 si la base no lo puede decir): ni su intake ni sus archivos.
- **Las rutas hermanas del factory no revisaban la cuenta, y provision daba 404 a toda orden.** Con la cuenta en eliminación, `PATCH …/progress`
  guardaba el avance (200 y la orden `ready_local` con el manifiesto y el QA de su sitio) y `POST …/release-approval` aprobaba la publicación
  (200, `release_approved`). `POST …/provision` embebía `project_intakes(company_name, vision_brief)` sin pista (el mismo PGRST201) y no leía
  el error: respondía 404 a toda orden, también de una cuenta viva; con eso arreglado y sin la revisión, crea el sitio de una cuenta en
  eliminación con una llave nueva o le entrega la del sitio que ya tiene (mutantes D1 y D5). Arreglado aquí (a958e1e).
- **Las llaves de `~/Developer/Env-Homepty-CBF.yaml` están apagadas** (las heredadas: 401 «Legacy API keys are disabled», desde el
  2026-11-13). La verificación local usó las vigentes del `.env.local` de CBF, exportadas sólo en esa terminal y sin copiarlas a ningún archivo.

## Pruebas

`pnpm test:personaliza`: **85 de 85**, sin `.env`, credenciales, base ni red (corren las rutas, la página, el formulario del navegador y
el landing reales con supabase-js real y un transporte falso). Están en el flujo `test-site-runtime.yml` después de `pnpm test:site-runtime`
y pasaron en GitHub Actions sobre a958e1e (corrida 51171057360: `pnpm test:site-runtime` 120 de 120 y `pnpm test:personaliza` 85 de 85;
`Llaves de Supabase fuera del código`, 51171057584) y antes sobre d45f435 (corrida 51156740961: 120 de 120 y 75 de 75).

- `scripts/test-personaliza.mjs` (69): el envío manda exactamente el `p_intake` de arriba y un oráculo escrito a partir del SQL de la función
  (no del esquema de CBF) lo acepta con cada dato en su columna; once formularios inválidos son un 422 del mismo campo sin tocar la base y el
  oráculo confirma que la función también los rechaza; U+0000 o medio emoji en ocho campos, 422 sin tocar la base, y un emoji completo se
  guarda; archivos de otra orden (aunque existan) o que no se subieron no se guardan, y con el bucket sin responder al revisarlos, 503 sin
  guardar; los estados del enlace y la función ausente; el 503 al enviar y al subir con su mensaje propio; la firma siempre dentro de
  `<orden del enlace>/`, con nombre seguro, en la forma que acepta la función; tipos y tamaño del bucket; el permiso de la base (150 pedidos:
  100 firmas y 50 × 429; el 429 aunque esta instancia no haya firmado nada; sin la función, «no válido» sin caer a `site_intake_open`; sin
  respuesta, 503); la página sin datos fuera de un enlace válido (también con la cuenta en eliminación), prellenada con uno válido y con el
  catálogo completo; `noindex`, el `<meta>` y la cabecera `Referrer-Policy` (compilada con la función de Next); Analytics sin `?t=`; ningún
  token ni dato personal en los registros; el flujo de CI; el factory (el embebido sin PGRST201, los enlaces firmados de esa orden, la
  cuenta en eliminación como orden inexistente, el 503 sin poder saberlo o sin poder firmar, y el 401); y sus rutas hermanas (progress,
  release-approval y provision, con su sección abajo).
- `scripts/test-personaliza-formulario.mjs` (5): `PersonalizaForm.tsx` real con React real en el DOM de jsdom, con su `fetch` hacia las
  rutas reales: cada permiso con el token, cada PUT a su URL firmada con su tipo, lo que manda el navegador es lo que revisó y lo que recibe
  `site_intake_submit`; con la base caída al enviar, lo escrito se queda y el reintento se envía; el tope y la base caída al subir avisan
  junto al archivo sin sacar a nadie del formulario; un U+0000 se marca en su campo y no sale del navegador.
- `scripts/test-landing-precio.mjs` (11): el landing pintado con react-dom/server siguiendo los imports reales de cada componente, sin la
  promo ni el setup (en el texto y en las clases), con el precio nuevo en la entrada y en conversión, los cuatro «Crear mi appweb» a Mi sitio,
  el código del landing sin la promo ni lecturas del setup; `/plantillas`; los metadatos por dominio y la raíz.
- `pnpm test:site-runtime` 120 de 120 y `pnpm test:supabase-keys` 21 de 21, como en la base.

### Mutaciones (`mutar.mjs`, salida en `mutaciones.txt`)

101 mutantes de la suite y 7 del contrato; **los 108 mueren por aserción** (sobre a958e1e; las 85 pruebas pasan sin mutar) y el árbol queda
limpio. Por grupo: E1 a E17 (el envío), Q1 a Q3 (el 503 con el formulario abierto), U1 a U7 (U+0000 y medio emoji), V1 y V2 (el bucket sin
responder al revisar), S1 a S9 (las subidas: la orden del permiso y no del cuerpo, nombre, tipo, tamaño, firmar sin pedir el permiso, el
`limit` sin traducir, firmar antes, caer a `site_intake_open` y gastar un permiso antes de revisar el tipo), P1 a P9 (la página), R1 a R3
(la cabecera), N1 a N7 (el formulario del navegador: N1 a N3 son los tres que la revisión dejó vivos), L1 a L14 (el landing), F1 a F8 (el
factory: F5 a F8, la cuenta en eliminación), G1 a G6, A1 a A6 y D1 a D7 (progress, release-approval y provision: sin la revisión, falla
abierto, el sujeto en lugar de quien contrató, el `select` sin `purchaser_user_id`, la revisión después de las demás o de entregar la llave
del sitio, la orden que no se leyó como inexistente y el embebido sin pista), O1 (una ruta interna nueva sin la revisión), C1 y C2 (el flujo
y el script), y K1 a K7 contra el SQL real (K4 a K7: firmar sin el permiso, otro nombre de argumento, el `limit` sin traducir y U+0000), en
un Postgres 16.14 desechable con la migración de sha256 `560eb061…`.

### El contrato contra el SQL real (`contrato-pg.mjs`, salida en `contrato-pg.txt`)

En un Postgres 16.14 local desechable (127.0.0.1:54395, borrado al terminar; nunca la base compartida), con las secciones 6, 7, 8, 13 y 14
de la migración tal cual y tablas con los tipos y las restricciones de producción (`cuentas_en_eliminacion` y `papelera_reglas`, de sus
migraciones de la Suite): **35 de 35** contra la cabeza de `feat/hpy224-mercado-pago` (5ea7f36d, sha256 `560eb061…99961`, que el script
imprime). Además del SQL, corre el código de CBF (`lib/personaliza-server.ts` y la ruta de subidas) con un `supabase.rpc` que llama cada
función por sus argumentos con nombre, como PostgREST.

- Los 26 de antes: `site_intake_open` devuelve el prellenado con la forma que lee CBF y los estados inválido, usado, vencido y orden no
  pagada; `site_intake_submit` guarda lo que arma CBF en cada columna, deja la orden `ready_for_factory`, usa el enlace, encola el aviso al
  ARM y rechaza un segundo envío; y en 22 casos de borde CBF y la función coinciden.
- El permiso (sección 14): del 1 al 100 `ok` con su orden y lo que queda, el 101 `limit` con la carpeta vacía; la ruta de CBF, 100 × 201 y
  el 429 con su mensaje; otro enlace de la misma orden comparte el tope; dos pedidos a la vez con un permiso libre, uno `ok` y el otro
  `limit` (el segundo espera el candado de la orden); inválido, usado, vencido, no pagada y ya enviada sin gastar permisos; sin la función
  (42883), «no válido» sin firmar; y su regla del estatuto de borrado.
- La cuenta de la orden en eliminación: abrir, pedir permiso y enviar responden exactamente `invalid` (CBF: «Este enlace no es válido»,
  404), el enlace no se gasta y no hay intake, aviso ni permiso; restaurada, el mismo enlace abre, sube y se envía.
- U+0000 y medio emoji: CBF los marca en su campo y la función ni los puede recibir (22P05 y 22P02); si llegaran, CBF sólo podría decir
  «no disponible», en cada intento.

Corrido también contra la copia de trabajo de la Suite al momento (sin commit, sha256 `7f144e41…`, que agrega la sección 15 y el ambiente del
aviso al ARM): 35 de 35, porque el script ya corre la sección 6. Contra 36432d3c el script anterior daba 0 de 26 y contra 1009db1c se caía.
Vuelto a correr con a958e1e (que no cambia nada de lo que el contrato ejercita): 35 de 35 contra `560eb061…` y contra `7f144e41…`, que ahora
es la cabeza local de `feat/hpy224-mercado-pago` en la Suite (dc7e237f, sin push).

### En un navegador (`e2e-navegador.mjs`, salida en `e2e-navegador.txt`)

Chrome 159 `--headless=new` por CDP contra `next dev` y un Supabase falso local: **12 de 12**. Enlace inválido; prellenado; referencias;
logo y PDF subidos con PUT a la URL firmada (con el permiso de la base); color y enlace normalizado a `https://`; sin visión no avanza (el
error va en el campo y el foco ahí); «Usar mi teléfono»; con la base caída al enviar, «Lo que escribiste sigue aquí…» y lo escrito en su
lugar; el reintento y «¡Listo!»; lo que recibió `site_intake_submit` es lo escrito; la página con `Referrer-Policy: no-referrer` y ninguna
de sus 41 peticiones a la red (30 a `/_next`, los fetch a CBF y los 2 PUT) con Referer; en 390 px una columna, los seis pasos en una fila y
sin desborde. Sin la cabecera de `next.config.ts` cae en «la página llega con Referrer-Policy» y, sin esa aserción, en «ninguna sale con
Referer» (las fuentes, hojas y scripts de `/_next` llevan el token). La primera pasada (b20bea4) encontró dos defectos que se arreglaron:
los checkbox ocultos del selector alargaban la página 1,900 px en blanco y en móvil los pasos ocupaban dos filas.

## La revisión independiente 1 (`hpy224-rev-cbf-1-2026-12-22.md`): los ocho hallazgos

| Hallazgo | Arreglo | Commit | Archivos | La prueba que falla sin él |
| --- | --- | --- | --- | --- |
| 1. El tope contaba lo subido, no lo firmado (debe arreglarse) | `site_intake_permitir_subida` antes de cada firma; `limit` es 429 con su mensaje; los demás estados como `site_intake_open`; sin la función, «no válido»; otra falla, 503 sin firmar. Ya no se lista la carpeta. | e9bac23 | `lib/personaliza.ts`, `lib/personaliza-server.ts`, `app/api/personaliza/subidas/route.ts` | La sonda de 150 pedidos (100 × 201 y 50 × 429); S5 a S9; K4 a K6 contra el SQL. |
| 2. El factory y la cuenta en eliminación (debe arreglarse) | `cuentaDelSitioEliminada(purchaser_user_id)` después de leer la orden: 404 `order_not_found` (también si no está pagada o lista); 503 `account_status_unavailable` si no se sabe. | 5e43f70 | `app/api/internal/site-orders/[orderId]/factory/route.ts` | 404 sin firmar (también de organización); 503; F5 a F8. |
| 3. El contrato contra el SQL obsoleto (debe arreglarse) | Secciones hasta la siguiente o el final, el esquema con `cuentas_en_eliminacion` y `papelera_reglas`, la sección 6, CBF sobre el SQL real y los casos del permiso, de la cuenta en eliminación y de U+0000. En CI, la cuenta en eliminación con datos en la respuesta. | 4267e26 | `docs/…/contrato-pg.mjs`, `contrato-pg.txt`, `scripts/test-personaliza.mjs` | 35 de 35 con su sha; K1 a K7. |
| 4. «No pudimos abrir tu formulario» al enviar o subir (menor) | `SIN_RESPUESTA_DE_LA_BASE`: el envío, la subida y la revisión de archivos dicen lo suyo («Lo que escribiste sigue aquí; inténtalo de nuevo…»), con `link: "unavailable"`. | f62b2a3 | `lib/personaliza.ts`, `lib/personaliza-server.ts`, `app/api/personaliza/route.ts`, `…/subidas/route.ts` | Las dos sondas; Q1 a Q3; N4 y N5 en el navegador. |
| 5. U+0000 y sustitutos sueltos (menor) | `guardable` en `opcional`, `obligatorio`, los enlaces de referencia y el token: error del campo (422) antes de la base; un emoji completo sí pasa. | 3e9c78c | `lib/personaliza.ts` | Ocho campos y el token; U1 a U7; K7. |
| 6. El Referer con el token (menor) | `Referrer-Policy: no-referrer` para `/personaliza` en `next.config.ts`. | f3c34de | `next.config.ts` | La regla compilada con `buildCustomRoute`; R1 a R3; el e2e. |
| 7. El formulario sin prueba en CI (menor) | `scripts/test-personaliza-formulario.mjs` (jsdom) en `pnpm test:personaliza`; la base de mentira compartida en `scripts/personaliza-falso.mjs`. | e4f1357 | `package.json`, `pnpm-lock.yaml`, `scripts/*` | N1 a N7 (N1 a N3, los que vivían) y C2. |
| 8. El 503 de `verificarArchivos` sin prueba (menor) | La prueba: con el HEAD en 500, 503 y sin `site_intake_submit`. | 8888cd0 | `scripts/test-personaliza.mjs` | V1 y V2. |

Decisiones: el tope vive sólo en la base (CBF ya no tiene `MAX_ARCHIVOS_POR_ORDEN`: dos números podían separarse); el permiso se gasta
después de revisar tipo y tamaño, y si la firma falla después el permiso queda gastado (el margen de 100 contra 31 lo absorbe); U+0000 y
medio emoji se rechazan y no se limpian en silencio (como un texto más largo que su columna); la prueba del formulario corre en jsdom y no
con Chrome en el flujo (1.5 s, sin navegador ni `next dev`, y corre con cada mutante); la cabecera no reemplaza el `<meta>`, que se queda.
Lo que CBF no puede quitar sola (hallazgo 6): la petición del documento lleva `?t=` en su URL y la plataforma la registra; con `#t=` no
llegaría a ningún servidor, pero es un cambio del contrato D12 con la Suite.

## Las rutas hermanas del factory (a958e1e)

La revisión 1 dejó anotado que `provision` y `release-approval` no revisaban la cuenta en eliminación. Quién más lee o actúa sobre una orden
o su sitio: en CBF sólo las cuatro rutas de `app/api/internal/site-orders/[orderId]/` leen o escriben `site_orders` (búsqueda en `app`, `lib`,
`src` y `middleware.ts`), y `PATCH …/progress` también actúa sobre la orden (guarda su `factory_slug`, `site_manifest`, `qa_report` y su evento).
`/personaliza` ya lo cuida la base (`site_intake_open`, `site_intake_permitir_subida` y `site_intake_submit` rechazan la cuenta en eliminación;
ver el contrato) y el sitio ya publicado lo cuida el runtime (`sitioDeCuentaViva`, `scripts/test-site-owner-deleted.mjs`).

| Ruta | Con la cuenta en eliminación, antes (la sonda: las pruebas nuevas contra el código de 5b294c2) | Ahora |
| --- | --- | --- |
| `PATCH …/progress` (`CBF_FACTORY_STATUS_KEY`) | 200 y la orden `ready_local` con el manifiesto y el QA de su sitio, más su evento. | 404 `order_not_found`, sin escribir. |
| `POST …/release-approval` (`CBF_PROVISION_KEY`) | 200 y la orden `release_approved`, más su evento. | 404, sin escribir. |
| `POST …/provision` (`CBF_PROVISION_KEY`) | 404 a toda orden, también de una cuenta viva, por el PGRST201 de `project_intakes(company_name, vision_brief)` (la ruta no leía el error). Con el embebido arreglado y sin la revisión: el sitio activo con una llave nueva, o la llave del sitio que ya tiene (D1 y D5). | 404, sin escribir ni leer la llave; de una cuenta viva, el sitio como siempre. |

Decisiones (su porqué también va en el commit):
- **El criterio y las respuestas del factory.** Después de leer la orden y antes de decir nada más de ella (pago, estado, evidencia, la
  respuesta idempotente): `cuentaDelSitioEliminada(order.purchaser_user_id)`. En eliminación, 404 `order_not_found` con el mismo cuerpo que
  una orden que no existe; si la base no lo puede decir, 503 `account_status_unavailable` (falla cerrado). No se escribe nada y CBF no guarda
  el estado de la cuenta: restaurada, cada ruta hace lo de siempre (el día 0 del estatuto se deriva, como en `20261106070000` de la Suite).
- **La cuenta es la de quien contrató el plan**: es el dueño del sitio (`user_sites.user_id_supabase`, la que revisa el runtime) y la que
  revisan las funciones de la Suite (`cuentas_en_eliminacion.auth_user_id = purchaser_user_id`). En una orden de organización, no el sujeto.
- **Cada `select` pide `purchaser_user_id`.** Sin la columna, `cuentaDelSitioEliminada(undefined)` dice que no sin preguntar: la ruta
  fallaría abierto, en silencio. La base de mentira devuelve sólo las columnas pedidas, así que un `select` sin ella rompe la prueba (A4 y G4).
- **Una orden que no se pudo leer es 500 `query_failed`**, como en el factory (antes, 404): el 404 ahora también dice «su cuenta está en
  eliminación», que para quien llama es definitivo, y una falla de la base no debe parecerlo. Así se escondió el PGRST201 de provision.
- **provision embebe el intake por `site_orders_project_intake_fkey`.** Las dos llaves entre `site_orders` y `project_intakes` son de la
  migración 20260813020000 de la Suite y siguen en la 20261222160000; la consulta de producción en sólo lectura del 2026-12-22 (la del
  factory) fue sobre el mismo par de tablas. Este encargo no consultó producción.
- **No cambia:** la revisión del cuerpo (400) va antes de leer la orden porque no dice nada de ella; cada ruta pide la misma llave; las
  fuentes de inventario del sitio nuevo incluyen a todos los miembros de la organización (las propiedades de una cuenta en eliminación
  quedan `status = 'eliminado'` desde su día 0, `20261103030000` de la Suite, y el runtime sólo publica `activo`).

Pruebas (`scripts/test-personaliza.mjs`, 10 nuevas): por ruta, la orden de una cuenta en eliminación responde lo mismo que una que no existe
(también de organización, sin pagar, sin aprobar, sin evidencia o con su sitio ya creado), sin escribir y preguntando sólo por quien
contrató; restaurada, hace lo de siempre, con lo que escribe; sin respuesta de la base, 503 sin escribir. Además: provision de una cuenta
viva, con cada escritura y el intake por su llave; la orden que no se pudo leer, 500 en las tres; cada ruta con su llave; y toda ruta interna
de la orden, también una nueva, pregunta por la cuenta con las respuestas del factory. Mutantes G1 a G6, A1 a A6, D1 a D7 y O1.

En el build de producción (`rutas-internas-local.mjs`, salida en `rutas-internas-local.txt`): `next start` contra un Supabase falso en
127.0.0.1 que lee como PostgREST. Cada ruta sin llave (401), con una orden que no existe (404), con una que la base no alcanza a leer (500
`query_failed`, sin preguntar por la cuenta) y con la de una cuenta viva (lo de siempre; provision crea el sitio con sus seis escrituras),
en eliminación (404 sin escribir; provision tampoco lee la llave del sitio que ya tiene) y sin respuesta (503 sin escribir), más el factory
con una cuenta en eliminación: 20 de 20, y en los registros del servidor sólo el código del error (57014), ninguna cuenta.

## Verificación

Sobre a958e1e (el código; después sólo cambia lo de `docs/`). Lo de d45f435 que no se volvió a correr lo dice su fila.

| Qué | Resultado |
| --- | --- |
| `pnpm test:personaliza` | 85 de 85 (69, 5 y 11); en GitHub Actions, corrida 51171057360. |
| `pnpm test:site-runtime` | 120 de 120 (también en la corrida 51171057360). |
| `pnpm test:supabase-keys` | 21 de 21 y «Sin llaves de Supabase en los archivos versionados» (y en la corrida 51171057584, también en lo que agrega 5b294c2..a958e1e). |
| `npx tsc --noEmit` | 0 errores. |
| `pnpm lint` | exit 1, como la base: 36 problemas (17 errores, 19 avisos), los mismos archivos, reglas y severidades que en `origin/master` 8a00582 (comparados uno por uno con `eslint -f json` sobre un `git archive` de master). Ninguno nuevo; el único en un archivo que toca la rama es el de `scripts/test-site-owner-deleted.mjs` (línea 28, `no-assign-module-variable`), que ya está en master: la rama sólo cambia su línea 248. |
| `pnpm build` | exit 0 desde `.next` vacío (con valores ficticios de `NEXT_PUBLIC_SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`); `/personaliza`, `/api/personaliza`, `/api/personaliza/subidas` y las cuatro rutas internas de la orden en la tabla de rutas. Una build o un `next dev` encima de la `.next` de otra corrida falla con la caché de fuentes de Turbopack («next/font/google queries have exactly one entry»); desde limpio pasa. Vercel construye desde limpio. |
| Las rutas internas en el build de producción (`rutas-internas-local.txt`) | 20 de 20 sobre a958e1e (ver «Las rutas hermanas del factory»). |
| Mutaciones (`mutaciones.txt`) | 108 de 108 mueren por aserción sobre a958e1e. |
| Build de producción en local (`build-local.txt`) | De d45f435: `next start` con la base en un puerto local donde no escucha nada: `/personaliza` con `Referrer-Policy: no-referrer` (y `/`, `/plantillas` sin ella) y «No pudimos abrir tu formulario» con «Intentar de nuevo»; el 503 de la subida y del envío con su mensaje propio; U+0000 y medio emoji, 422 en su campo; `?t=…%00`, «no válido»; el factory sin llave, 401; el token nunca en los registros; nada del servidor en `.next/static`. a958e1e no toca nada de eso. |
| Local con `curl` contra la base real (`local-curl.txt`) | De c9462ba, en sólo lectura; no se volvió a correr: este encargo no usó credenciales de la base. |
| Vista previa de Vercel | `dpl_CmrjneydPQoq74JrhmD3KWXVgUvq` (c9462ba) y `dpl_BZn2CRbXyWz54LDnSt7aNk7ycwVx` (a958e1e, su registro leído con `vercel inspect --logs`) fallan al recolectar `/api/cbf/analysis/market` con «Faltan las variables de entorno de Supabase»: las vistas previas de CBF no tienen esas variables, sólo Production (así falló la 8420619569 el 2026-12-09, ver `docs/unidades-de-desarrollos-borrados-2026-12-18/README.md`). No es de este cambio, y cambiar variables de Vercel no es de este encargo; por eso lo de la vista previa se comprobó en local (build de producción, `next start` y Chrome). |

## Pendiente

- **Suite (otro agente):** aplicar la migración 20261222160000 con su sección 14 (`site_intake_permitir_subida`; sin ella, toda subida es
  «no válido») y crear el enlace en `/my-site`. Si la versión que se aplica no es la de sha256 `560eb061…`, correr `contrato-pg.mjs` contra
  ella. CBF acepta cualquier token de 32 a 200 caracteres que Postgres pueda leer, como la función; tiene que ser seguro en una URL
  (base64url o hex) para que `?t=` llegue intacto.
- **Factory:** el proceso que lee `GET /api/internal/site-orders/<orden>/factory` tiene que usar `intake_files` para bajar el logo y los archivos.
- **Quien llama a las rutas internas (el factory y la herramienta del operador):** un 404 `order_not_found` ahora también es «la cuenta de
  la orden está en eliminación» (no se reintenta; si la cuenta se restaura, la orden vuelve sola); 503 `account_status_unavailable` y 500
  `query_failed` sí se reintentan. Con el PGRST201 (el del mismo par de tablas que se comprobó en producción el 2026-12-22), provision no
  podía leer ninguna orden: las pruebas y el build local cubren lo que escribe, pero la primera provisión con este arreglo, ya con la
  autorización del owner para `master`, será la primera vez que ese camino corra contra la base de la Suite (con el disparador que registra
  la llave en `site_api_keys`).
- **Admin (su propia spec):** `proptech-admin-v2/knowledge/homepty/projectweb.md` todavía dice que la AppWeb es «un pago único por la creación».
- **Owner:** el paso a `master` (producción) espera su autorización; la validación visual es suya. La vista previa de Vercel de CBF no
  compila sin las variables de Supabase en Preview: es una acción en su cuenta, y darle a Preview la llave de servicio de producción la
  abre a cualquier rama, así que la decide él.
