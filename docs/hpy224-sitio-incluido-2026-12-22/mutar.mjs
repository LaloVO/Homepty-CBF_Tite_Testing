#!/usr/bin/env node
/**
 * HPY-224 · Cada prueba importante de `pnpm test:personaliza` falla si se quita la conducta que protege (owner, entradas 118 y 119:
 * «pruebas que fallan si la lógica cambia»). Cada mutante cambia el código de la rama, corre las pruebas y deja el archivo como estaba
 * (lo vuelve a escribir con su contenido de HEAD; un archivo que el mutante crea se borra). Un mutante «muere» si alguna prueba falla
 * por aserción; «vive» si todas pasan. La línea dice qué prueba lo mató.
 *
 * Uso (en el worktree, sin cambios sin commit en lo que muta): node docs/hpy224-sitio-incluido-2026-12-22/mutar.mjs [id …]
 * Con PG_PRUEBA_URL (un Postgres local) y MIGRACION (la ruta de la migración de la Suite) corre también los mutantes del contrato.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const raiz = new URL("../../", import.meta.url);
const leer = (archivo) => readFileSync(new URL(archivo, raiz), "utf8");
const escribir = (archivo, texto) => writeFileSync(new URL(archivo, raiz), texto);
const deHead = (archivo) => execFileSync("git", ["show", `HEAD:${archivo}`], { cwd: raiz, encoding: "utf8" });
const PRUEBAS = ["--test", "scripts/test-personaliza.mjs", "scripts/test-personaliza-formulario.mjs", "scripts/test-landing-precio.mjs"];
/** Lo que los mutantes tocan: tiene que estar sin cambios antes de empezar y quedar igual al terminar. */
const MUTABLES = ["app", "lib", "scripts", ".github", "next.config.ts", "package.json"];

// Las rutas hermanas del factory y las líneas de la revisión de la cuenta que comparten con él (HPY-216).
const AVANCE = "app/api/internal/site-orders/[orderId]/progress/route.ts";
const APROBACION = "app/api/internal/site-orders/[orderId]/release-approval/route.ts";
const PROVISION = "app/api/internal/site-orders/[orderId]/provision/route.ts";
const SI_ELIMINADA = '  if (eliminada) return NextResponse.json({ ok: false, error: "order_not_found" }, { status: 404 });\n';
const SIN_SABER = '    return NextResponse.json({ ok: false, error: "account_status_unavailable" }, { status: 503 });\n';
const SIN_LEER = '  if (errorAlLeer) return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });\n';
const PREGUNTA = "cuentaDelSitioEliminada(order.purchaser_user_id)";
/** Una ruta interna nueva de la orden que la lee sin preguntar por su cuenta (la carpeta `notas/` no existe: se crea y se borra). */
const RUTA_NUEVA_SIN_LA_CUENTA = [
  'import { NextResponse } from "next/server";',
  'import { hasInternalCredential } from "@/lib/internal-auth";',
  'import { supabase } from "@/lib/supabase";',
  "",
  "export async function GET(request: Request, { params }: { params: Promise<{ orderId: string }> }) {",
  '  if (!hasInternalCredential(request, "CBF_FACTORY_READ_KEY")) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });',
  "  const { orderId } = await params;",
  '  const { data: order } = await supabase.from("site_orders").select("id, site_manifest").eq("id", orderId).maybeSingle();',
  '  if (!order) return NextResponse.json({ ok: false, error: "order_not_found" }, { status: 404 });',
  "  return NextResponse.json({ ok: true, site_manifest: order.site_manifest });",
  "}",
  "",
].join("\n");

/** Cada edición: [archivo, texto que tiene que estar exactamente una vez, por qué se cambia] o [archivo, null, contenido nuevo]. */
const MUTANTES = [
  // ── /api/personaliza ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  ["E1", "el envío manda el formulario crudo, sin normalizar", [["app/api/personaliza/route.ts", "enviarFormulario(token, leido.intake)", "enviarFormulario(token, datos.intake as never)"]]],
  ["E2", "la visión mínima baja a 19 caracteres", [["lib/personaliza.ts", "obligatorio(20, 6000, MENSAJES.vision)", "obligatorio(19, 6000, MENSAJES.vision)"]]],
  ["E3", "el nombre comercial mínimo baja a 1", [["lib/personaliza.ts", "obligatorio(2, 200, MENSAJES.company_name)", "obligatorio(1, 200, MENSAJES.company_name)"]]],
  ["E4", "las longitudes se cuentan en unidades UTF-16, no en caracteres como Postgres", [["lib/personaliza.ts", "const largo = (texto: string) => [...texto].length;", "const largo = (texto: string) => texto.length;"]]],
  ["E5", "los colores aceptan cualquier texto", [["lib/personaliza.ts", '.regex(/^#[0-9A-Fa-f]{6}$/, { error: MENSAJES.colors })', '.regex(/./, { error: MENSAJES.colors })']]],
  ["E6", "los enlaces aceptan http://", [["lib/personaliza.ts", 'u.startsWith("https://")', 'u.startsWith("http")']]],
  ["E7", "sin tope de 12 colores", [["lib/personaliza.ts", ".max(MAX_COLORES, { error: MENSAJES.colors })", ".max(1000, { error: MENSAJES.colors })"]]],
  ["E8", "un error del formulario es un 400 sin campos", [["app/api/personaliza/route.ts", "if (!leido.ok) return deCampos(leido.errores);", "if (!leido.ok) return NextResponse.json({ ok: false }, { status: 400 });"]]],
  ["E9", "el formulario se revisa después de preguntar a la base", [["app/api/personaliza/route.ts", "  const leido = leerFormulario(datos.intake);\n  if (!leido.ok) return deCampos(leido.errores);\n\n  const enlace = await abrirEnlace(token);\n  if (!enlace.ok) return respuestaDelEnlace(enlace.estado);\n", "  const enlace = await abrirEnlace(token);\n  if (!enlace.ok) return respuestaDelEnlace(enlace.estado);\n  const leido = leerFormulario(datos.intake);\n  if (!leido.ok) return deCampos(leido.errores);\n"]]],
  ["E10", "no se revisa que el logo sea de la orden del enlace", [["app/api/personaliza/route.ts", "if (logo_path && !esRutaDeLaOrden(logo_path, enlace.orderId))", "if (false && logo_path && !esRutaDeLaOrden(logo_path, enlace.orderId))"]]],
  ["E11", "no se revisa que las referencias sean de la orden del enlace", [["app/api/personaliza/route.ts", "if (reference_paths.some((ruta) => !esRutaDeLaOrden(ruta, enlace.orderId)))", "if (false)"]]],
  ["E12", "no se comprueba que los archivos existan en el bucket", [["app/api/personaliza/route.ts", "if (rutas.length > 0) {", "if (false) {"]]],
  ["E13", "sin la función en la base es «no disponible» (no «no válido»)", [["lib/personaliza-server.ts", 'return code && FUNCION_AUSENTE.has(code) ? "invalid" : "unavailable";', 'return "unavailable";']]],
  ["E14", "cualquier falla de la base es «no válido» (pide otro enlace por un problema nuestro)", [["lib/personaliza-server.ts", 'return code && FUNCION_AUSENTE.has(code) ? "invalid" : "unavailable";', 'return "invalid";']]],
  ["E15", "el usado de la función se vuelve un error de campo", [["lib/personaliza-server.ts", "    if (r.ok === false && esEstadoDelEnlace(r.error)) return { ok: false, estado: r.error };\n    const deCampo", "    const deCampo"]]],
  ["E16", "un error de campo de la función es un 503", [["lib/personaliza-server.ts", "if (deCampo) return { ok: false, campo: deCampo.campo, mensaje: deCampo.mensaje };", ""]]],
  // Hallazgo 8 de la revisión: sin poder revisar los archivos en el bucket, el envío no se guarda.
  ["V1", "sin poder revisar los archivos, el envío se guarda igual (falla abierto)", [["lib/personaliza-server.ts", "    return { ok: false, status: 503, error: SIN_RESPUESTA_DE_LA_BASE.archivos };", "    return { ok: true };"]]],
  ["V2", "la ruta trata la falla del bucket como un archivo que falta (422 en lugar de 503)", [["app/api/personaliza/route.ts", "    if (!archivos.ok && archivos.status === 503) return NextResponse.json({ ok: false, error: archivos.error }, { status: 503 });\n", ""]]],
  ["E17", "el token va a los registros", [["lib/personaliza-server.ts", "    if (error) return { ok: false, estado: estadoDeLaFalla(\"site_intake_open\", error.code) };", "    if (error) { console.error(\"token\", token); return { ok: false, estado: estadoDeLaFalla(\"site_intake_open\", error.code) }; }"]]],
  // Hallazgo 4 de la revisión: con el formulario ya abierto, un 503 no manda a pedir un enlace nuevo (se pierde lo escrito).
  ["Q1", "un 503 al enviar vuelve a decir «No pudimos abrir tu formulario… pide un enlace nuevo»", [["app/api/personaliza/route.ts", 'const error = estado === "unavailable" ? SIN_RESPUESTA_DE_LA_BASE.envio : `${titulo}. ${texto}`;', "const error = `${titulo}. ${texto}`;"]]],
  ["Q2", "un 503 al pedir la subida vuelve a decir «No pudimos abrir tu formulario… pide un enlace nuevo»", [["app/api/personaliza/subidas/route.ts", 'const error = estado === "unavailable" ? SIN_RESPUESTA_DE_LA_BASE.subida : `${titulo}. ${texto}`;', "const error = `${titulo}. ${texto}`;"]]],
  ["Q3", "si el bucket no firma, el archivo dice que se pida un enlace nuevo", [["lib/personaliza-server.ts", '      console.error("[CBF/personaliza] No se pudo firmar la subida");\n      return { ok: false, status: 503, error: SIN_RESPUESTA_DE_LA_BASE.subida };', '      console.error("[CBF/personaliza] No se pudo firmar la subida");\n      return { ok: false, status: 503, error: "No pudimos abrir tu formulario. Pide un enlace nuevo desde Mi sitio." };']]],
  // Hallazgo 5 de la revisión: U+0000 y medio emoji son un error del campo (422) antes de tocar la base, que no los guarda.
  ["U1", "U+0000 pasa la revisión de CBF", [["lib/personaliza.ts", '[...texto].every((c) => c !== "\\u0000" && !(c.length === 1', '[...texto].every((c) => !(c.length === 1']]],
  ["U2", "medio emoji (un sustituto suelto) pasa la revisión de CBF", [["lib/personaliza.ts", '(c) => c !== "\\u0000" && !(c.length === 1 && c >= "\\uD800" && c <= "\\uDFFF")', '(c) => c !== "\\u0000"']]],
  ["U3", "también se rechaza un emoji completo", [["lib/personaliza.ts", '!(c.length === 1 && c >= "\\uD800" && c <= "\\uDFFF")', '!(c >= "\\uD800" && c <= "\\uDFFF")']]],
  ["U4", "los textos opcionales no se revisan", [["lib/personaliza.ts", "    .string({ error: mensaje })\n    .refine(guardable, { error: MENSAJES.caracteres })\n    .trim()\n    .refine((s) => largo(s) <= max", "    .string({ error: mensaje })\n    .trim()\n    .refine((s) => largo(s) <= max"]]],
  ["U5", "el nombre comercial y la visión no se revisan", [["lib/personaliza.ts", "    .refine(guardable, { error: MENSAJES.caracteres })\n    .trim()\n    .refine((s) => largo(s) >= min", "    .trim()\n    .refine((s) => largo(s) >= min"]]],
  ["U6", "los enlaces de referencia no se revisan", [["lib/personaliza.ts", "                .refine(guardable, { error: MENSAJES.caracteres })\n", ""]]],
  ["U7", "un token con U+0000 llega a la base (503 «no pudimos abrir» en lugar de «no válido»)", [["lib/personaliza.ts", 'if (typeof valor !== "string" || !guardable(valor)) return null;', 'if (typeof valor !== "string") return null;']]],
  // ── /api/personaliza/subidas ─────────────────────────────────────────────────────────────────────────────────────────────────
  ["S1", "la orden de la firma sale del cuerpo y no del permiso de la base", [["app/api/personaliza/subidas/route.ts", "firmarSubida(permiso.orderId, pedido.nombre)", "firmarSubida(typeof datos.order_id === \"string\" ? datos.order_id : permiso.orderId, pedido.nombre)"]]],
  ["S2", "el nombre del archivo no se limpia", [["lib/personaliza.ts", "return `${orderId}/${uuid}-${nombreSeguro(nombre)}`;", "return `${orderId}/${uuid}-${nombre}`;"]]],
  ["S3", "sin revisar el tipo", [["lib/personaliza.ts", '  if (!tipo) return { ok: false, status: 415, error: "Sube una imagen (PNG, JPG, WebP, SVG o GIF) o un PDF." };\n', ""]]],
  ["S4", "sin revisar el tamaño", [["lib/personaliza.ts", '  if (bytes > MAX_BYTES_POR_ARCHIVO) return { ok: false, status: 413, error: "Cada archivo puede pesar hasta 10 MB." };\n', ""]]],
  // Hallazgo 1 de la revisión: el tope lo cuenta la base, permiso por permiso (site_intake_permitir_subida), no lo que hay en la carpeta.
  ["S5", "el enlace se revisa con site_intake_open y se firma sin contar el permiso (sin tope)", [
    ["app/api/personaliza/subidas/route.ts", 'import { firmarSubida, permitirSubida } from "@/lib/personaliza-server";', 'import { abrirEnlace, firmarSubida } from "@/lib/personaliza-server";'],
    ["app/api/personaliza/subidas/route.ts", "const permiso = await permitirSubida(token);", "const permiso = await abrirEnlace(token);"],
  ]],
  ["S6", "el limit de la base no se vuelve 429 (sale como «no disponible»)", [["lib/personaliza-server.ts", '    if (r.ok === false && r.error === "limit") return { ok: false, tope: true };\n', ""]]],
  ["S7", "se firma antes de pedir el permiso", [["app/api/personaliza/subidas/route.ts", "  const permiso = await permitirSubida(token);\n", "  await firmarSubida(\"3f1d2c4b-5a69-4e7d-8c1b-2a3e4f5d6c7b\", pedido.nombre);\n  const permiso = await permitirSubida(token);\n"]]],
  ["S8", "si el permiso falla, se cae a site_intake_open y se firma sin tope", [["lib/personaliza-server.ts", '    if (error) return { ok: false, estado: estadoDeLaFalla("site_intake_permitir_subida", error.code) };', "    if (error) return abrirEnlace(token);"]]],
  ["S9", "el permiso se gasta antes de revisar el tipo y el tamaño", [["app/api/personaliza/subidas/route.ts", "  const pedido = leerPedidoDeArchivo(datos);\n  if (!pedido.ok) return NextResponse.json({ ok: false, error: pedido.error }, { status: pedido.status });\n\n  const permiso = await permitirSubida(token);\n", "  const permiso = await permitirSubida(token);\n  const pedido = leerPedidoDeArchivo(datos);\n  if (!pedido.ok) return NextResponse.json({ ok: false, error: pedido.error }, { status: pedido.status });\n"]]],
  // ── /personaliza ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  ["P1", "un enlace con datos de la orden cuenta como válido aunque la base diga que no", [["lib/personaliza-server.ts", "if (r.ok === true && typeof r.order_id === \"string\" && UUID.test(r.order_id)) {", "if (r.ok !== undefined && typeof r.order_id === \"string\" && UUID.test(r.order_id)) {"]]],
  ["P2", "las referencias de la orden llegan sin filtrar", [["lib/personaliza.ts", "? [...new Set(prellenado.visual_reference_slugs.filter((s): s is string => typeof s === \"string\" && /^[a-z0-9][a-z0-9-]{0,80}$/.test(s)))]", "? (prellenado.visual_reference_slugs as string[])"]]],
  ["P3", "el catálogo del selector se recorta a 12", [["app/personaliza/page.tsx", "return [...extra, ...visibles].map(", "return [...extra, ...visibles].slice(0, 12).map("]]],
  ["P4", "la página manda su URL con el token a otros sitios", [["app/personaliza/page.tsx", '  referrer: "no-referrer",\n', ""]]],
  ["P5", "la página se indexa", [["app/personaliza/page.tsx", "  robots: { index: false, follow: false },\n", ""]]],
  ["P6", "Vercel Analytics recibe el ?t=", [["lib/analitica.ts", '      u.search = "";\n      u.hash = "";\n', ""]]],
  ["P7", "la raíz mide con el Analytics de Vercel directo", [["app/layout.tsx", "<Analitica />", "<Analytics />"]]],
  ["P8", "con la base caída no se ofrece reintentar", [["app/personaliza/page.tsx", 'const reintentar = estado === "unavailable" && token;', "const reintentar = false;"]]],
  ["P9", "el plan Asesor no marca el tipo de proyecto", [["lib/personaliza.ts", 'planId === "asesor" ? "independent" : ""', '""']]],
  // ── El formulario del navegador (hallazgo 7 de la revisión: N1 a N3 son los tres que vivían con 51 de 51) ──────────────────────
  ["N1", "el permiso de subida se pide sin el token", [["app/personaliza/PersonalizaForm.tsx", "body: JSON.stringify({ token, file_name: archivo.name, content_type: pedido.tipo, size: archivo.size }),", "body: JSON.stringify({ file_name: archivo.name, content_type: pedido.tipo, size: archivo.size }),"]]],
  ["N2", "el archivo «listo» se guarda sin su ruta", [["app/personaliza/PersonalizaForm.tsx", 'alCambiar({ ...base, estado: "listo", ruta: cuerpo.path });', 'alCambiar({ ...base, estado: "listo" });']]],
  ["N3", "el envío manda el estado crudo y no lo que revisó el esquema", [["app/personaliza/PersonalizaForm.tsx", "body: JSON.stringify({ token, intake: leido.intake }),", "body: JSON.stringify({ token, intake: armarIntake() }),"]]],
  ["N4", "un 503 al enviar cambia el formulario por el estado «no pudimos abrir» (se pierde lo escrito)", [["app/personaliza/PersonalizaForm.tsx", "      if (esEstadoDelEnlace(cuerpo.link)) {\n        setResultado({ tipo: \"enlace\", estado: cuerpo.link });", "      if (cuerpo.link) {\n        setResultado({ tipo: \"enlace\", estado: cuerpo.link });"]]],
  ["N5", "un 503 al subir cambia el formulario por el estado «no pudimos abrir»", [["app/personaliza/PersonalizaForm.tsx", "if (esEstadoDelEnlace(cuerpo.link)) setResultado({ tipo: \"enlace\", estado: cuerpo.link });", "if (cuerpo.link) setResultado({ tipo: \"enlace\", estado: cuerpo.link });"]]],
  ["N6", "el PUT va sin el tipo del archivo", [["app/personaliza/PersonalizaForm.tsx", 'headers: { "Content-Type": cuerpo.content_type }, body: archivo', 'body: archivo']]],
  ["N7", "«Continuar» no revisa el paso (se avanza con una visión que la base no guarda)", [["app/personaliza/PersonalizaForm.tsx", "    const leido = leerFormulario(armarIntake());\n    const todos = leido.ok ? {} : leido.errores;", "    const leido = { ok: true };\n    const todos = leido.ok ? {} : leido.errores;"]]],
  ["C2", "el script deja de correr la prueba del formulario del navegador", [["package.json", " scripts/test-personaliza-formulario.mjs", ""]]],
  // ── Landing ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  ["L1", "la promo vuelve, vigente", [
    ["app/components/homepty/redesign/PromoOffer.tsx", null, 'export default function PromoOffer() {\n  return (\n    <div className="promo-offer">\n      <p className="promo-from">{"De $1,699 a $849"}</p>\n      <p className="promo-terms">{"50% de descuento y el primer mes gratis"}</p>\n    </div>\n  );\n}\n'],
    ["app/components/homepty/redesign/HeroSection.tsx", "import PlanPrice from \"./PlanPrice\";", "import PlanPrice from \"./PlanPrice\";\nimport PromoOffer from \"./PromoOffer\";"],
    ["app/components/homepty/redesign/HeroSection.tsx", "          <PlanPrice />", "          <PromoOffer />\n          <PlanPrice />"],
  ]],
  ["L2", "la promo vuelve vencida (no se pinta, pero vuelve al código)", [
    ["app/components/homepty/redesign/PromoOffer.tsx", null, 'const FIN = Date.parse("2026-11-18T00:00:00-06:00");\nexport default function PromoOffer() {\n  if (Date.now() >= FIN) return null;\n  return <div className="promo-offer">{"Buen Fin"}</div>;\n}\n'],
    ["app/components/homepty/redesign/HeroSection.tsx", "import PlanPrice from \"./PlanPrice\";", "import PlanPrice from \"./PlanPrice\";\nimport PromoOffer from \"./PromoOffer\";"],
    ["app/components/homepty/redesign/HeroSection.tsx", "          <PlanPrice />", "          <PromoOffer />\n          <PlanPrice />"],
  ]],
  ["L3", "el setup vuelve al texto", [["app/components/homepty/redesign/PlanPrice.tsx", '<small>{"Sin pagos aparte por tu sitio"}</small>', '<small>{"Setup único de $1,699"}</small>']]],
  ["L4", "PricingSection vuelve (lee site_setup_offers)", [["app/components/homepty/PricingSection.tsx", null, 'import { supabase } from "@/lib/supabase";\nexport default async function PricingSection() {\n  await supabase.from("site_setup_offers").select("plan_id");\n  return null;\n}\n']]],
  ["L5", "el precio cambia a $999", [["app/components/homepty/redesign/PlanPrice.tsx", 'export const PRECIO_ASESOR = "$899";', 'export const PRECIO_ASESOR = "$999";']]],
  ["L6", "la entrada pierde «con tu sitio incluido»", [["app/components/homepty/redesign/PlanPrice.tsx", '<span className="price-terms">{"con tu sitio incluido"}</span>', '<span className="price-terms">{"más tu sitio"}</span>']]],
  ["L7", "conversión pierde el precio", [["app/components/homepty/redesign/ConversionSection.tsx", "          <p className=\"cta-price\">\n            <strong>{`Desde ${PRECIO_ASESOR} al mes, con tu sitio incluido.`}</strong>\n            {` Plan Agencia: ${PRECIO_AGENCIA} al mes.`}\n          </p>\n", ""]]],
  ["L8", "el «Crear mi appweb» del menú vuelve a la portada de la Suite", [["app/components/homepty/redesign/SitesLanding.tsx", '<a className="nav-cta" href={CREAR_APPWEB_URL}>', '<a className="nav-cta" href="https://app.homepty.com/">']]],
  ["L9", "el de conversión vuelve a la portada de la Suite", [["app/components/homepty/redesign/ConversionSection.tsx", '<a href={CREAR_APPWEB_URL} className="btn-primary">', '<a href="https://app.homepty.com/" className="btn-primary">']]],
  ["L10", "el sitio de un cliente hereda los metadatos de Homepty Sites", [["app/page.tsx", "  if (HOMEPTY_MAIN_DOMAINS.includes(domain) || domain === '') return LANDING_METADATA;\n  const site", "  return LANDING_METADATA;\n  const site"]]],
  ["L11", "la raíz vuelve a «Create Next App»", [["app/layout.tsx", "export default function RootLayout({", 'export const metadata = { title: "Create Next App", description: "Generated by create next app" };\n\nexport default function RootLayout({']]],
  ["L12", "la raíz vuelve a inglés", [["app/layout.tsx", '<html lang="es">', '<html lang="en">']]],
  ["L13", "el landing pierde el destino de «Planes»", [["app/components/homepty/redesign/PlanPrice.tsx", '<div className="price-offer" id="precio">', '<div className="price-offer">']]],
  ["L14", "el menú de /plantillas vuelve a «Contratar sitio»", [["app/components/homepty/Header.tsx", '<a href="https://app.homepty.com/my-site">Crear mi appweb</a>', '<a href="https://app.homepty.com/my-site">Contratar sitio</a>']]],
  // ── El factory ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
  ["F1", "el embebido del intake vuelve a ir sin la llave (PGRST201 con las dos relaciones)", [["app/api/internal/site-orders/[orderId]/factory/route.ts", "project_intakes!site_orders_project_intake_fkey (", "project_intakes ("]]],
  ["F2", "se firman archivos de cualquier orden", [["app/api/internal/site-orders/[orderId]/factory/route.ts", "...referencias.filter((ruta): ruta is string => esRutaDeLaOrden(ruta, order.id))", "...referencias.filter((ruta): ruta is string => typeof ruta === \"string\" && !ruta.startsWith(\"https://\"))"]]],
  ["F3", "sin poder firmar, el factory recibe el intake sin sus archivos", [["app/api/internal/site-orders/[orderId]/factory/route.ts", "if (errorAlFirmar || archivos.some((a) => !porRuta.has(a.path))) {", "if (false) {"]]],
  ["F4", "el factory no recibe los enlaces firmados", [["app/api/internal/site-orders/[orderId]/factory/route.ts", "    intake_files,\n", ""]]],
  // Hallazgo 2 de la revisión: la orden de una cuenta en eliminación (HPY-216) no entrega su intake ni firma sus archivos.
  ["F5", "el factory no revisa si la cuenta está en eliminación", [["app/api/internal/site-orders/[orderId]/factory/route.ts", '  if (eliminada) return NextResponse.json({ ok: false, error: "order_not_found" }, { status: 404 });\n', ""]]],
  ["F6", "sin saber si la cuenta está en eliminación, el factory entrega igual (falla abierto)", [["app/api/internal/site-orders/[orderId]/factory/route.ts", '    return NextResponse.json({ ok: false, error: "account_status_unavailable" }, { status: 503 });\n', "    eliminada = false;\n"]]],
  ["F7", "se pregunta por el sujeto del sitio y no por quien contrató el plan", [["app/api/internal/site-orders/[orderId]/factory/route.ts", "cuentaDelSitioEliminada(order.purchaser_user_id)", "cuentaDelSitioEliminada(order.subject_id)"]]],
  ["F8", "la cuenta se revisa después del pago y del estado (una orden de una cuenta en eliminación dice que existe)", [
    ["app/api/internal/site-orders/[orderId]/factory/route.ts", '  if (eliminada) return NextResponse.json({ ok: false, error: "order_not_found" }, { status: 404 });\n', ""],
    ["app/api/internal/site-orders/[orderId]/factory/route.ts", '    return NextResponse.json({ ok: false, error: "order_not_ready_for_factory" }, { status: 409 });\n  }\n', '    return NextResponse.json({ ok: false, error: "order_not_ready_for_factory" }, { status: 409 });\n  }\n  if (eliminada) return NextResponse.json({ ok: false, error: "order_not_found" }, { status: 404 });\n'],
  ]],
  // Las rutas hermanas del factory (pendiente que dejó la revisión 1): de una cuenta en eliminación nada avanza (progress), nada se
  // aprueba (release-approval) y nada se publica (provision), con el criterio y las respuestas del factory.
  ["G1", "el avance no revisa si la cuenta está en eliminación (guarda el manifiesto y el QA de su sitio)", [[AVANCE, SI_ELIMINADA, ""]]],
  ["G2", "sin saber si la cuenta está en eliminación, el avance se guarda igual (falla abierto)", [[AVANCE, SIN_SABER, "    eliminada = false;\n"]]],
  ["G3", "el avance pregunta por el sujeto del sitio y no por quien contrató el plan", [
    [AVANCE, '.select("purchaser_user_id, payment_status, fulfillment_status")', '.select("subject_id, payment_status, fulfillment_status")'],
    [AVANCE, PREGUNTA, "cuentaDelSitioEliminada(order.subject_id)"],
  ]],
  ["G4", "el avance no pide purchaser_user_id (cuentaDelSitioEliminada no tiene por quién preguntar y dice que no)", [[AVANCE, '.select("purchaser_user_id, payment_status, fulfillment_status")', '.select("payment_status, fulfillment_status")']]],
  ["G5", "el avance revisa la cuenta después del pago y de la transición (una orden de una cuenta en eliminación dice que existe)", [
    [AVANCE, SI_ELIMINADA, ""],
    [AVANCE, '    return NextResponse.json({ ok: false, error: "invalid_transition" }, { status: 409 });\n  }\n', `    return NextResponse.json({ ok: false, error: "invalid_transition" }, { status: 409 });\n  }\n${SI_ELIMINADA}`],
  ]],
  ["G6", "el avance trata una orden que no pudo leer como una que no existe (404 y no 500)", [[AVANCE, SIN_LEER, ""]]],
  ["A1", "la aprobación no revisa si la cuenta está en eliminación (aprueba publicar su sitio)", [[APROBACION, SI_ELIMINADA, ""]]],
  ["A2", "sin saber si la cuenta está en eliminación, la aprobación se guarda igual (falla abierto)", [[APROBACION, SIN_SABER, "    eliminada = false;\n"]]],
  ["A3", "la aprobación pregunta por el sujeto del sitio y no por quien contrató el plan", [
    [APROBACION, '.select("purchaser_user_id, payment_status, fulfillment_status, site_manifest, qa_report")', '.select("subject_id, payment_status, fulfillment_status, site_manifest, qa_report")'],
    [APROBACION, PREGUNTA, "cuentaDelSitioEliminada(order.subject_id)"],
  ]],
  ["A4", "la aprobación no pide purchaser_user_id (cuentaDelSitioEliminada no tiene por quién preguntar y dice que no)", [[APROBACION, '.select("purchaser_user_id, payment_status, fulfillment_status, site_manifest, qa_report")', '.select("payment_status, fulfillment_status, site_manifest, qa_report")']]],
  ["A5", "la aprobación revisa la cuenta después de si está lista y de su evidencia (una orden de una cuenta en eliminación dice que existe)", [
    [APROBACION, SI_ELIMINADA, ""],
    [APROBACION, '    return NextResponse.json({ ok: false, error: "release_evidence_required" }, { status: 409 });\n  }\n', `    return NextResponse.json({ ok: false, error: "release_evidence_required" }, { status: 409 });\n  }\n${SI_ELIMINADA}`],
  ]],
  ["A6", "la aprobación trata una orden que no pudo leer como una que no existe (404 y no 500)", [[APROBACION, SIN_LEER, ""]]],
  ["D1", "provision no revisa si la cuenta está en eliminación (crea su sitio con una llave nueva)", [[PROVISION, SI_ELIMINADA, ""]]],
  ["D2", "sin saber si la cuenta está en eliminación, provision crea el sitio igual (falla abierto)", [[PROVISION, SIN_SABER, "    eliminada = false;\n"]]],
  ["D3", "provision pregunta por el sujeto del sitio y no por quien contrató el plan", [[PROVISION, PREGUNTA, "cuentaDelSitioEliminada(order.subject_id)"]]],
  ["D4", "provision revisa la cuenta después del pago y de la aprobación (una orden de una cuenta en eliminación dice que existe)", [
    [PROVISION, SI_ELIMINADA, ""],
    [PROVISION, '    return NextResponse.json({ ok: false, error: "release_not_approved" }, { status: 409 });\n  }\n', `    return NextResponse.json({ ok: false, error: "release_not_approved" }, { status: 409 });\n  }\n${SI_ELIMINADA}`],
  ]],
  ["D5", "provision revisa la cuenta después de entregar la llave del sitio que ya tiene", [
    [PROVISION, SI_ELIMINADA, ""],
    [PROVISION, "  if (!order.subject_id || !order.factory_slug) {\n", `${SI_ELIMINADA}  if (!order.subject_id || !order.factory_slug) {\n`],
  ]],
  ["D6", "provision vuelve a embeber el intake sin la llave (el PGRST201 de las dos relaciones: ninguna orden se provisiona)", [[PROVISION, "project_intakes!site_orders_project_intake_fkey(company_name, vision_brief)", "project_intakes(company_name, vision_brief)"]]],
  ["D7", "provision trata una orden que no pudo leer como una que no existe (404 y no 500)", [[PROVISION, SIN_LEER, ""]]],
  ["O1", "una ruta interna nueva lee la orden sin preguntar por su cuenta", [["app/api/internal/site-orders/[orderId]/notas/route.ts", null, RUTA_NUEVA_SIN_LA_CUENTA]]],
  // Hallazgo 6 de la revisión: la cabecera Referrer-Policy de /personaliza (el <meta> llega tarde para las hojas, precargas y scripts).
  ["R1", "/personaliza sin la cabecera Referrer-Policy", [["next.config.ts", '      {\n        source: "/personaliza",\n        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],\n      },\n', ""]]],
  ["R2", "la cabecera deja el Referer dentro del mismo sitio (con el token)", [["next.config.ts", '{ key: "Referrer-Policy", value: "no-referrer" }', '{ key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }']]],
  ["R3", "la regla no alcanza /personaliza (otra ruta)", [["next.config.ts", 'source: "/personaliza",', 'source: "/personalizar",']]],
  // ── CI ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  ["C1", "el flujo deja de correr pnpm test:personaliza", [[".github/workflows/test-site-runtime.yml", "      - name: pnpm test:personaliza\n        run: pnpm test:personaliza\n", ""]]],
];

/** Mutantes del esquema contra el SQL real: el contrato (contrato-pg.mjs) tiene que ver la diferencia. */
const MUTANTES_DEL_CONTRATO = [
  ["K1", "CBF acepta una visión de 19 que la función rechaza", [["lib/personaliza.ts", "obligatorio(20, 6000, MENSAJES.vision)", "obligatorio(19, 6000, MENSAJES.vision)"]]],
  ["K2", "CBF rechaza los colores en minúsculas que la función acepta", [["lib/personaliza.ts", '.regex(/^#[0-9A-Fa-f]{6}$/, { error: MENSAJES.colors })', '.regex(/^#[0-9A-F]{6}$/, { error: MENSAJES.colors })']]],
  ["K3", "CBF manda la visión con otra clave", [["lib/personaliza.ts", "    vision: e.vision,\n", "    vision_brief: e.vision,\n    vision: e.vision,\n"], ["lib/personaliza.ts", "    vision: obligatorio(20, 6000, MENSAJES.vision),\n", "    vision_brief: obligatorio(20, 6000, MENSAJES.vision),\n"]]],
  // Hallazgos 1, 3 y 5 contra el SQL real (la ruta de subidas y lib/personaliza-server.ts corren sobre el Postgres local).
  ["K4", "CBF firma sin pedir el permiso (revisa el enlace con site_intake_open)", [
    ["app/api/personaliza/subidas/route.ts", 'import { firmarSubida, permitirSubida } from "@/lib/personaliza-server";', 'import { abrirEnlace, firmarSubida } from "@/lib/personaliza-server";'],
    ["app/api/personaliza/subidas/route.ts", "const permiso = await permitirSubida(token);", "const permiso = await abrirEnlace(token);"],
  ]],
  ["K5", "CBF pide el permiso con otro nombre de argumento", [["lib/personaliza-server.ts", 'supabase.rpc("site_intake_permitir_subida", { p_token: token })', 'supabase.rpc("site_intake_permitir_subida", { p_link: token })']]],
  ["K6", "CBF no traduce el limit de la base a 429", [["lib/personaliza-server.ts", '    if (r.ok === false && r.error === "limit") return { ok: false, tope: true };\n', ""]]],
  ["K7", "CBF deja pasar U+0000", [["lib/personaliza.ts", '[...texto].every((c) => c !== "\\u0000" && !(c.length === 1', '[...texto].every((c) => !(c.length === 1']]],
];

function aplicar(ediciones) {
  const tocados = new Map();
  const carpetasNuevas = [];
  for (const [archivo, buscar, reemplazo] of ediciones) {
    if (!tocados.has(archivo)) tocados.set(archivo, existsSync(new URL(archivo, raiz)) ? deHead(archivo) : null);
    if (buscar === null) {
      // Un archivo en una carpeta que no existe (una ruta nueva): se crea la carpeta y al terminar se borra con lo que tenga.
      const carpeta = new URL(".", new URL(archivo, raiz));
      let primeraNueva = null;
      for (let c = carpeta; !existsSync(c); c = new URL("..", c)) primeraNueva = c;
      if (primeraNueva) {
        mkdirSync(carpeta, { recursive: true });
        carpetasNuevas.push(primeraNueva);
      }
      escribir(archivo, reemplazo);
      continue;
    }
    const actual = leer(archivo);
    const veces = actual.split(buscar).length - 1;
    if (veces !== 1) throw new Error(`${archivo}: «${buscar.slice(0, 60)}» aparece ${veces} veces`);
    escribir(archivo, actual.replace(buscar, () => reemplazo));
  }
  return () => {
    for (const [archivo, original] of tocados) {
      if (original === null) rmSync(new URL(archivo, raiz));
      else escribir(archivo, original);
    }
    for (const carpeta of carpetasNuevas) rmSync(carpeta, { recursive: true });
  };
}

function correr(args, env = {}) {
  const r = spawnSync(process.execPath, args, { cwd: raiz, encoding: "utf8", env: { ...process.env, ...env } });
  const salida = `${r.stdout}\n${r.stderr}`.replace(/\x1b\[[0-9;]*m/g, "");
  return { rc: r.status, salida };
}

const pedidos = new Set(process.argv.slice(2));
const lineas = [];
const sucio = execFileSync("git", ["status", "--porcelain", "--", ...MUTABLES], { cwd: raiz, encoding: "utf8" }).trim();
if (sucio) throw new Error(`Hay cambios sin commit en lo que se muta:\n${sucio}`);

const base = correr(PRUEBAS);
if (base.rc !== 0) throw new Error(`Las pruebas no pasan sin mutar:\n${base.salida.slice(-2000)}`);
lineas.push(`base: ${/ℹ pass (\d+)/.exec(base.salida)?.[1]} pruebas pasan sin mutar (HEAD ${execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: raiz, encoding: "utf8" }).trim()})`);

for (const [id, que, ediciones] of MUTANTES) {
  if (pedidos.size && !pedidos.has(id)) continue;
  const deshacer = aplicar(ediciones);
  try {
    const { rc, salida } = correr(PRUEBAS);
    const caidas = [...salida.matchAll(/^✖ (.+?) \(\d+(?:\.\d+)?m?s\)$/gm)].map((m) => m[1]).filter((n, i, a) => a.indexOf(n) === i && !/failing tests/.test(n));
    const porAsercion = /AssertionError|ERR_ASSERTION/.test(salida);
    lineas.push(`${rc !== 0 ? (porAsercion ? "muere" : "MUERE SIN ASERCIÓN") : "VIVE"}  ${id} ${que}${caidas.length ? ` → ${caidas.length} prueba(s): «${caidas[0]}»${caidas.length > 1 ? " y más" : ""}` : ""}`);
  } finally {
    deshacer();
  }
}

const pg = process.env.PG_PRUEBA_URL;
const migracion = process.env.MIGRACION;
if (pg && migracion) {
  const contrato = ["docs/hpy224-sitio-incluido-2026-12-22/contrato-pg.mjs", migracion];
  const sinMutar = correr(contrato);
  lineas.push(`contrato sin mutar: ${/(\d+ de \d+) casos/.exec(sinMutar.salida)?.[1] ?? sinMutar.salida.slice(-300)} (rc ${sinMutar.rc})`);
  for (const [id, que, ediciones] of MUTANTES_DEL_CONTRATO) {
    if (pedidos.size && !pedidos.has(id)) continue;
    const deshacer = aplicar(ediciones);
    try {
      const { rc, salida } = correr(contrato);
      const falla = /^FALLA (.+?):/m.exec(salida)?.[1];
      lineas.push(`${rc !== 0 ? "muere" : "VIVE"}  ${id} ${que}${falla ? ` → «${falla}»` : ""}`);
    } finally {
      deshacer();
    }
  }
}

const limpio = execFileSync("git", ["status", "--porcelain", "--", ...MUTABLES], { cwd: raiz, encoding: "utf8" }).trim();
lineas.push(limpio ? `ATENCIÓN: quedaron cambios: ${limpio}` : `el árbol quedó como estaba (git status limpio en ${MUTABLES.join(", ")})`);
console.log(lineas.join("\n"));
const vivos = lineas.filter((l) => /^VIVE|^MUERE SIN/.test(l)).length;
console.log(`\n${vivos === 0 ? "todos los mutantes mueren por aserción" : `${vivos} mutante(s) sin matar por aserción`}`);
process.exitCode = vivos ? 1 : 0;
