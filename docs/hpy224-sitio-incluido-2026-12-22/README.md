# HPY-224 en CBF: el sitio incluido, sin promo ni setup, y el formulario de personalización (2026-12-22)

Rama `feat/hpy224-sitio-incluido` desde `origin/master` 8a00582, worktree `.claude/worktrees/hpy224-sitio-incluido`. Push sólo de la rama:
producción es `master` en Vercel (sites.homepty.com) y no recibe nada sin la autorización del owner (entrada 119). La evidencia va en
`docs/` porque este repo no tiene `harness/` (ver `CLAUDE.md`). La spec es de la Suite: `homepty_new/harness/specs/approved/HPY-224-mercado-pago-y-sitio-incluido.md`
(D11 y D12); el contrato, su migración `20261222160000_hpy224_mercado_pago_y_sitio_incluido.sql` (sha256 `13349e02…556ba`), que todavía
no está aplicada y la aplica el agente de la Suite. Este encargo no toca la Suite ni escribe en la base.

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
| `app/api/internal/site-orders/[orderId]/factory/route.ts` | El intake se embebe por `site_orders_project_intake_fkey` y el factory recibe `intake_files` con un enlace firmado de cada archivo del formulario (ver «Lo que se encontró»). |
| `package.json`, `pnpm-lock.yaml`, `.github/workflows/test-site-runtime.yml` | `zod` 4.4.3 directo (ya venía con `@vercel/sdk`); `pnpm test:personaliza`, que el flujo corre después de `test:site-runtime`. |
| `scripts/test-personaliza.mjs`, `scripts/test-landing-precio.mjs` (nuevos) | Las pruebas (abajo). |

`Nom247Section.tsx` («Iniciar Setup») no se tocó: es el botón de la capa NOM-247, no un precio, y no se pinta en ninguna página. Los otros
componentes viejos sin uso (`CTASection`, el `HeroSection` viejo y compañía) tampoco: no tienen setup ni la promo.

## El formulario

- **Sin un enlace válido no se pinta nada de la orden ni de la cuenta.** Sin token o con uno que no tiene la forma de
  `private.site_intake_link_for` (de 32 a 200 caracteres) no se pregunta a la base. Los estados: «Este enlace no es válido» (404),
  «ya se usó» (409; también si la orden ya pasó el paso o no está pagada, que es lo que la función responde), «venció» (410), cada uno con el
  botón a Mi sitio; y «No pudimos abrir tu formulario» (503) con «Intentar de nuevo». La página no se indexa y no manda su URL a otros sitios
  (`referrer: no-referrer`).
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
  base), luego el enlace, luego el tope de la orden, y CBF firma `<orden del enlace>/<uuid>-<nombre seguro>`; el navegador sube directo a la
  URL firmada (PUT). El tope es de 100 archivos por orden (abuso y espacio: el formulario guarda a lo más 31) y sin poder contarlos no se
  firma. Al enviar, cada archivo tiene que ser de esa orden y existir en el bucket.
- **Envío** (`POST /api/personaliza`): zod con las reglas de la función, contadas como Postgres (caracteres, no unidades UTF-16); un texto
  más largo que su columna es un error del campo, no un corte en silencio como el `left()` de la función. Más estricto que la función en un
  punto: un correo, si se escribe, tiene que verse como `nombre@dominio.com`. Al terminar: «¡Listo! Recibimos tu información. El equipo de
  Homepty te contactará para agendar tu primer meet de ajustes.» y «Volver a Homepty».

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
  sin poder firmarlos, 503). El proceso que consume esta ruta tiene que leer `intake_files` para descargarlos.
- **Las llaves de `~/Developer/Env-Homepty-CBF.yaml` están apagadas** (las heredadas: 401 «Legacy API keys are disabled», desde el
  2026-11-13). La verificación local usó las vigentes del `.env.local` de CBF, exportadas sólo en esa terminal y sin copiarlas a ningún archivo.

## Pruebas

`pnpm test:personaliza`: **51 de 51**, sin `.env`, credenciales, base ni red (corren las rutas, la página y el landing reales con supabase-js
real y un transporte falso). Están en el flujo `test-site-runtime.yml` después de `pnpm test:site-runtime` y pasaron en GitHub Actions sobre
el push (corrida 51130129228: `pnpm test:site-runtime` y `pnpm test:personaliza` en verde; `Llaves de Supabase fuera del código`, 51130129069).

- `scripts/test-personaliza.mjs` (40): el envío manda exactamente el `p_intake` de arriba y un oráculo escrito a partir del SQL de la función
  (no del esquema de CBF) lo acepta con cada dato en su columna; once formularios inválidos son un 422 del mismo campo sin tocar la base y el
  oráculo confirma que la función también los rechaza; archivos de otra orden (aunque existan) o que no se subieron no se guardan; los
  estados del enlace y la función ausente; la firma siempre dentro de `<orden del enlace>/`, con nombre seguro, en la forma que acepta la
  función; tipos y tamaño del bucket; el tope y el conteo; la página sin datos fuera de un enlace válido (aunque la base mande datos con un
  «usado»), prellenada con uno válido y con el catálogo completo; `noindex` y `no-referrer`; Analytics sin `?t=`; ningún token ni dato
  personal en los registros; el flujo de CI; y el factory (el embebido sin PGRST201, los enlaces firmados de esa orden, el 503 y el 401).
- `scripts/test-landing-precio.mjs` (11): el landing pintado con react-dom/server siguiendo los imports reales de cada componente, sin la
  promo ni el setup (en el texto y en las clases), con el precio nuevo en la entrada y en conversión, los cuatro «Crear mi appweb» a Mi sitio,
  el código del landing sin la promo ni lecturas del setup; `/plantillas`; los metadatos por dominio y la raíz.
- `pnpm test:site-runtime` 120 de 120 y `pnpm test:supabase-keys` 21 de 21, como en la base.

### Mutaciones (`mutar.mjs`, salida en `mutaciones.txt`)

52 mutantes de la suite y 3 del contrato; **todos mueren por aserción** (sobre 929b05c). Por ejemplo: el envío sin normalizar (E1), la visión
mínima en 19 (E2), las longitudes en UTF-16 (E4), sin revisar que el logo o las referencias sean de la orden (E10, E11), sin comprobar que
existan (E12), la función ausente como «no disponible» (E13) o toda falla como «no válido» (E14), el token en los registros (E17), la orden de
la firma tomada del cuerpo (S1), el nombre sin limpiar (S2), sin tipo, tamaño, tope o conteo (S3 a S6), un «usado» con datos tratado como
válido (P1), el catálogo recortado (P3), sin `no-referrer` o `noindex` (P4, P5), Analytics con el token (P6, P7), la promo de vuelta vigente o
vencida (L1, L2), el setup en el texto (L3), `PricingSection` de vuelta (L4), otro precio (L5), cada «Crear mi appweb» a otro lado (L8, L9),
los metadatos de Homepty en un cliente (L10), «Create Next App» (L11), el embebido del factory sin pista (F1), firmar archivos de otra orden
(F2), el flujo sin `test:personaliza` (C1).

### El contrato contra el SQL real (`contrato-pg.mjs`, salida en `contrato-pg.txt`)

En un Postgres 16 local desechable (nunca la base compartida), con las secciones 7, 8 y 13 de la migración tal cual y tablas con los tipos y
las restricciones de producción (leídos del catálogo en sólo lectura, sin datos): **26 de 26**. `site_intake_open` devuelve el prellenado
con la forma que lee CBF y los estados inválido, usado, vencido y orden no pagada; `site_intake_submit` guarda lo que arma CBF en cada
columna, deja la orden `ready_for_factory`, usa el enlace, encola el aviso al ARM y rechaza un segundo envío; y en 22 casos de borde
(longitudes, emojis, colores, enlaces, referencias y archivos) CBF y la función coinciden. Los 3 mutantes del contrato (K1 a K3) los detecta.

### En un navegador (`e2e-navegador.mjs`, salida en `e2e-navegador.txt`)

Chrome `--headless=new` por CDP contra `next dev` y un Supabase falso local: **10 de 10**. Enlace inválido; prellenado; referencias; logo y
PDF subidos con PUT a la URL firmada; color y enlace normalizado a `https://`; sin visión no avanza (el error va en el campo y el foco ahí);
«Usar mi teléfono»; «¡Listo!»; lo que recibió `site_intake_submit` es lo escrito; en 390 px una columna, los seis pasos en una fila y sin
desborde. Cada control con nombre accesible en cada paso. Encontró dos defectos que se arreglaron (b20bea4): los checkbox ocultos del
selector alargaban la página 1,900 px en blanco y en móvil los pasos ocupaban dos filas.

## Verificación

| Qué | Resultado |
| --- | --- |
| `npx tsc --noEmit` | 0 errores. |
| `pnpm lint` | exit 1, como la base: 36 problemas (17 errores, 19 avisos), los mismos archivos y reglas que en `origin/master` 8a00582; ninguno en lo que se tocó o agregó. |
| `pnpm build` | exit 0; `/personaliza`, `/api/personaliza` y `/api/personaliza/subidas` en la tabla de rutas. Una build hecha justo después de `next dev` en el mismo árbol falló con un error de la caché de fuentes de Turbopack («next/font/google queries have exactly one entry»); sin `.next` pasó, y otra encima también. Vercel construye desde limpio. |
| Local con `curl` (`local-curl.txt`) | Build de producción contra la base real en sólo lectura: el landing con el título real, `lang="es"`, el precio nuevo, sin promo ni setup y los cuatro «Crear mi appweb» a Mi sitio; `/personaliza` sin token, con `abc` y con un token inventado: «Este enlace no es válido» con «Pedir un enlace nuevo» (la función no existe: `PGRST202`), nunca un 500; las rutas 404, 422, 415 y 413; el dominio de un cliente sin «Homepty Sites»; el factory sin llave, 401; el token nunca en los registros. |
| Vista previa de Vercel | `dpl_CmrjneydPQoq74JrhmD3KWXVgUvq` (c9462ba) falla al recolectar `/api/cbf/analysis/market` con «Faltan las variables de entorno de Supabase»: las vistas previas de CBF no tienen esas variables, sólo Production (así falló la 8420619569 el 2026-12-09, ver `docs/unidades-de-desarrollos-borrados-2026-12-18/README.md`). No es de este cambio, y cambiar variables de Vercel no es de este encargo; por eso lo de la vista previa se comprobó en local (build de producción y Chrome). |

## Pendiente

- **Suite (otro agente):** aplicar la migración 20261222160000 y crear el enlace en `/my-site`. CBF acepta cualquier token de 32 a 200
  caracteres, como la función; tiene que ser seguro en una URL (base64url o hex) para que `?t=` llegue intacto.
- **Factory:** el proceso que lee `GET /api/internal/site-orders/<orden>/factory` tiene que usar `intake_files` para bajar el logo y los archivos.
- **Admin (su propia spec):** `proptech-admin-v2/knowledge/homepty/projectweb.md` todavía dice que la AppWeb es «un pago único por la creación».
- **Owner:** el paso a `master` (producción) espera su autorización; la validación visual es suya.
