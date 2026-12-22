import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import {
  ENLACES, ORDEN, OTRA_ORDEN, PRELLENADO, PROYECTO, TOKEN, TOKEN_CAIDA, TOKEN_USADO, TOKEN_VENCIDO,
  base, comoLaFuncion, delMismoReino, json, loadModule, pedir, personaliza, plantillas, registros,
} from "./personaliza-falso.mjs";
import { postgrestFalso } from "./postgrest-falso.mjs";

const require = createRequire(import.meta.url);
const { NextResponse } = require("next/server");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

/*
 * HPY-224, D12 (owner, entrada 195: «Entre menos fricción desde la suscripción a la entrega del sitio, mejor»). Después de contratar, la
 * Suite manda al usuario a `sites.homepty.com/personaliza?t=<token>`. El enlace es la llave: de un solo uso, de una orden, vence en 14 días.
 * Por qué importan estas pruebas:
 * - Sin un enlace válido la página no pinta nada de la orden ni de la cuenta (nombre, correo, teléfono) y nunca es un 500: antes de aplicar
 *   la migración de la Suite (la función no existe) dice «enlace no válido», y con la base caída dice «no pudimos abrir», no «pide otro».
 * - El navegador no decide dónde se guarda un archivo: la firma es siempre dentro de `<orden del enlace>/`, con tipo y tamaño del bucket.
 * - Lo que CBF manda como `p_intake` es lo que lee `site_intake_submit`. El oráculo `comoLaFuncion` está escrito a partir del SQL de la
 *   migración (`20261222160000_hpy224_mercado_pago_y_sitio_incluido.sql`, sección 13), no del esquema de CBF: si el esquema deja pasar algo
 *   que la función rechaza, o manda un campo con otro nombre, una prueba falla. El permiso de cada subida lo cuenta la base (sección 14).
 * - En los registros nunca va el token ni un dato personal.
 *
 * Corre las rutas y la página reales con lib/personaliza real y el constructor real de supabase-js (PostgREST y Storage). Sólo son de
 * mentira el transporte (la base, en scripts/personaliza-falso.mjs) y, en la página, el formulario del navegador (se revisa qué recibe;
 * lo que hace el formulario lo prueba scripts/test-personaliza-formulario.mjs). Sin .env, credenciales, base ni red.
 */

// Lo que una persona deja en pantalla al terminar (con espacios de más, como se escribe).
const LOGO = `${ORDEN}/1b4e28ba-2fa1-41d2-883f-0016d3cca427-logo_ruiz.png`;
const REFERENCIA = `${ORDEN}/6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b-manual_de_marca.pdf`;
const pantalla = (cambios = {}) => ({
  tipo: "agency",
  referencias: ["frank-co", "agencia-pw0001"],
  sitio: "  www.inmobiliariaruiz.mx ",
  instagram: "@inmoruiz",
  logo: { estado: "listo", ruta: LOGO },
  colores: ["#0B5FFF", "#111827"],
  enlaces: ["https://pinterest.com/inmoruiz/ideas"],
  archivos: [{ estado: "listo", ruta: REFERENCIA }, { estado: "subiendo" }, { estado: "error" }],
  negocio: { company_name: "  Inmobiliaria Ruiz  ", location: "Saltillo, Coahuila", services: "Venta y renta", team_size: "2-5" },
  vision: "Quiero un sitio elegante que muestre mis casas en Saltillo y Monterrey con mapa.",
  contacto: { name: "Ruth Ruiz", email: "ruth@ejemplo.mx", phone: "+52 844 123 4567", whatsapp: "" },
  disponibilidad: "Martes o jueves después de las 5 pm",
  ...cambios,
});
const intakeDe = (cambios) => personaliza.intakeDelFormulario(pantalla(cambios));

// ── El envío ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("el envío manda a site_intake_submit exactamente el p_intake que lee la función, y ésta lo acepta con cada dato en su columna", async () => {
  const api = base({ enlaces: ENLACES, existentes: [LOGO, REFERENCIA] });
  const respuesta = await pedir(api.enviar, { token: TOKEN, intake: intakeDe() });
  assert.equal(respuesta.status, 200);
  assert.deepEqual(await respuesta.json(), { ok: true });
  const envio = api.llamadas.find((l) => l.que === "site_intake_submit");
  assert.ok(envio, "se llamó a la función");
  assert.equal(envio.cuerpo.p_token, TOKEN, "el token del enlace, tal cual");
  assert.deepEqual(envio.cuerpo.p_intake, {
    project_type: "agency",
    reference_slugs: ["frank-co", "agencia-pw0001"],
    brand: {
      website: "www.inmobiliariaruiz.mx",
      instagram: "@inmoruiz",
      logo_path: LOGO,
      colors: ["#0B5FFF", "#111827"],
      reference_urls: ["https://pinterest.com/inmoruiz/ideas"],
      reference_paths: [REFERENCIA],
    },
    business: { company_name: "Inmobiliaria Ruiz", location: "Saltillo, Coahuila", services: "Venta y renta", team_size: "2-5" },
    vision: "Quiero un sitio elegante que muestre mis casas en Saltillo y Monterrey con mapa.",
    contact: { name: "Ruth Ruiz", email: "ruth@ejemplo.mx", phone: "+52 844 123 4567" },
    meet: { availability: "Martes o jueves después de las 5 pm" },
  }, "sin el archivo que no terminó de subir ni los campos vacíos");
  const leido = comoLaFuncion(envio.cuerpo.p_intake, ORDEN);
  assert.equal(leido.ok, true, JSON.stringify(leido));
  assert.deepEqual(leido.fila, {
    template_slug: "frank-co",
    project_type: "agency",
    company_name: "Inmobiliaria Ruiz",
    website: "www.inmobiliariaruiz.mx",
    instagram: "@inmoruiz",
    logo_url: LOGO,
    brand_colors: ["#0B5FFF", "#111827"],
    reference_urls: ["https://pinterest.com/inmoruiz/ideas", REFERENCIA],
    business_info: { location: "Saltillo, Coahuila", services: "Venta y renta", team_size: "2-5", meet_availability: "Martes o jueves después de las 5 pm" },
    vision_brief: "Quiero un sitio elegante que muestre mis casas en Saltillo y Monterrey con mapa.",
    contact: { name: "Ruth Ruiz", email: "ruth@ejemplo.mx", phone: "+52 844 123 4567" },
  });
  assert.deepEqual(api.llamadas.map((l) => l.que), ["site_intake_open", "existe", "existe", "site_intake_submit"], "primero el enlace y los archivos");
});

test("con sólo lo obligatorio (nombre comercial y visión) también pasa: lo demás es opcional en CBF y en la función", async () => {
  const api = base({ enlaces: ENLACES });
  const vacio = personaliza.intakeDelFormulario({
    tipo: "", referencias: [], sitio: "", instagram: "", logo: null, colores: [], enlaces: [], archivos: [],
    negocio: { company_name: "Casa Norte", location: "", services: "", team_size: "" },
    vision: "Un sitio claro para mis rentas en Mérida.",
    contacto: { name: "", email: "", phone: "", whatsapp: "" },
    disponibilidad: "",
  });
  const respuesta = await pedir(api.enviar, { token: TOKEN, intake: vacio });
  assert.equal(respuesta.status, 200);
  const envio = api.llamadas.find((l) => l.que === "site_intake_submit");
  assert.deepEqual(envio.cuerpo.p_intake, {
    reference_slugs: [],
    brand: { colors: [], reference_urls: [], reference_paths: [] },
    business: { company_name: "Casa Norte" },
    vision: "Un sitio claro para mis rentas en Mérida.",
    contact: {},
    meet: {},
  });
  assert.equal(comoLaFuncion(envio.cuerpo.p_intake, ORDEN).ok, true);
});

// Cada caso: lo que la persona deja mal, el campo que CBF marca y lo que la función habría respondido con eso mismo.
const INVALIDOS = [
  ["nombre comercial de 1 carácter", { negocio: { ...pantalla().negocio, company_name: " A " } }, "business.company_name", "company_name"],
  ["nombre comercial de 201 caracteres", { negocio: { ...pantalla().negocio, company_name: "x".repeat(201) } }, "business.company_name", "company_name"],
  ["visión de 19 caracteres", { vision: "Quiero un sitio ya." }, "vision", "vision"],
  ["visión de 10 emojis (20 unidades UTF-16, 10 caracteres)", { vision: "🏠".repeat(10) }, "vision", "vision"],
  ["un color que no es #RRGGBB", { colores: ["#0B5FFF", "azul"] }, "brand.colors", "colors"],
  ["13 colores", { colores: Array.from({ length: 13 }, (_, i) => `#0000${String(i).padStart(2, "0")}`) }, "brand.colors", "colors"],
  ["un enlace http://", { enlaces: ["http://pinterest.com/x"] }, "brand.reference_urls", "reference_urls"],
  ["31 enlaces", { enlaces: Array.from({ length: 31 }, (_, i) => `https://ejemplo.mx/${i}`) }, "brand.reference_urls", "reference_urls"],
  ["una referencia del catálogo con mayúsculas", { referencias: ["Frank-Co"] }, "reference_slugs", "reference_slugs"],
  ["31 archivos de referencia", { archivos: Array.from({ length: 31 }, (_, i) => ({ estado: "listo", ruta: `${ORDEN}/a${i}.png` })) }, "brand.reference_paths", "reference_paths"],
  ["un archivo fuera de cualquier orden", { archivos: [{ estado: "listo", ruta: "../../otra/cosa.png" }] }, "brand.reference_paths", "files"],
];

for (const [nombre, cambios, campo, deLaFuncion] of INVALIDOS) {
  test(`422 en ${campo} con ${nombre}, sin tocar la base (la función respondería «${deLaFuncion}»)`, async () => {
    const api = base({ enlaces: ENLACES, existentes: [LOGO, REFERENCIA] });
    const intake = intakeDe(cambios);
    const respuesta = await pedir(api.enviar, { token: TOKEN, intake });
    assert.equal(respuesta.status, 422);
    const cuerpo = await respuesta.json();
    assert.ok(cuerpo.fields?.[campo], `${campo} en ${JSON.stringify(cuerpo.fields)}`);
    assert.deepEqual(api.llamadas, [], "un formulario que no pasa no llega a la base");
    assert.equal(comoLaFuncion(intake, ORDEN).error, deLaFuncion, "el oráculo confirma que la función también lo rechaza");
  });
}

// Lo que Postgres no puede guardar (revisión independiente, hallazgo 5): con el SQL real, U+0000 en jsonb responde 22P05 y un sustituto
// UTF-16 suelto, 22P02 (contrato-pg.mjs). Si llegara a la base, la persona vería un 503 en cada intento, también con un enlace nuevo.
const NO_GUARDABLES = [
  ["U+0000 en la visión (al pegar de un PDF)", { vision: "Quiero un sitio elegante\u0000 para mis casas en Saltillo y Monterrey." }, "vision"],
  ["medio emoji (un sustituto alto suelto) en la visión", { vision: "Quiero un sitio elegante \ud83c para mis casas en Saltillo." }, "vision"],
  ["medio emoji (un sustituto bajo suelto) en el nombre comercial", { negocio: { ...pantalla().negocio, company_name: "Inmobiliaria \udfe0 Ruiz" } }, "business.company_name"],
  ["U+0000 en los servicios", { negocio: { ...pantalla().negocio, services: "Venta\u0000 y renta" } }, "business.services"],
  ["U+0000 en el nombre de contacto", { contacto: { ...pantalla().contacto, name: "Ruth\u0000 Ruiz" } }, "contact.name"],
  ["medio emoji en la disponibilidad", { disponibilidad: "Martes \ud83d" }, "meet.availability"],
  ["U+0000 en un enlace de referencia", { enlaces: ["https://pinterest.com/inmo\u0000ruiz"] }, "brand.reference_urls"],
  ["U+0000 en el sitio actual", { sitio: "www.inmo\u0000ruiz.mx" }, "brand.website"],
];

for (const [nombre, cambios, campo] of NO_GUARDABLES) {
  test(`422 en ${campo} con ${nombre}, sin tocar la base (Postgres no lo guarda)`, async () => {
    const api = base({ enlaces: ENLACES, existentes: [LOGO, REFERENCIA] });
    const respuesta = await pedir(api.enviar, { token: TOKEN, intake: intakeDe(cambios) });
    assert.equal(respuesta.status, 422);
    const { fields } = await respuesta.json();
    assert.equal(fields[campo], personaliza.MENSAJES.caracteres, JSON.stringify(fields));
    assert.deepEqual(api.llamadas, [], "no llega a la base: ahí sería un 503 sin salida");
  });
}

test("un emoji completo sí se guarda, en cualquier texto: sólo se rechaza el sustituto sin su pareja", async () => {
  const api = base({ enlaces: ENLACES, existentes: [LOGO, REFERENCIA] });
  const cambios = { negocio: { ...pantalla().negocio, company_name: "Casa 🏠 Norte" }, vision: "Quiero un sitio 🏡 claro para mis rentas en Mérida 🌴." };
  const respuesta = await pedir(api.enviar, { token: TOKEN, intake: intakeDe(cambios) });
  assert.equal(respuesta.status, 200);
  const { p_intake } = api.llamadas.find((l) => l.que === "site_intake_submit").cuerpo;
  assert.equal(p_intake.business.company_name, "Casa 🏠 Norte");
  assert.equal(p_intake.vision, "Quiero un sitio 🏡 claro para mis rentas en Mérida 🌴.");
});

test("un correo sin dominio se marca en contact.email (la función no lo revisa; CBF sí, para que el ARM pueda escribirle)", async () => {
  const api = base({ enlaces: ENLACES });
  const respuesta = await pedir(api.enviar, { token: TOKEN, intake: intakeDe({ contacto: { ...pantalla().contacto, email: "ruth@ejemplo" } }) });
  assert.equal(respuesta.status, 422);
  assert.ok((await respuesta.json()).fields["contact.email"]);
  assert.deepEqual(api.llamadas, []);
});

test("un texto más largo que su columna es un error del campo, no un corte en silencio como el left() de la función", async () => {
  const api = base({ enlaces: ENLACES });
  const respuesta = await pedir(api.enviar, { token: TOKEN, intake: intakeDe({ disponibilidad: "x".repeat(1001) }) });
  assert.equal(respuesta.status, 422);
  assert.ok((await respuesta.json()).fields["meet.availability"]);
});

test("el logo o una referencia de OTRA orden se rechazan con el enlace de ésta, antes de guardar, aunque el archivo exista", async () => {
  for (const [cambios, campo] of [
    [{ logo: { estado: "listo", ruta: `${OTRA_ORDEN}/1b4e28ba-2fa1-41d2-883f-0016d3cca427-logo.png` } }, "brand.logo_path"],
    [{ archivos: [{ estado: "listo", ruta: `${OTRA_ORDEN}/6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b-ref.pdf` }] }, "brand.reference_paths"],
  ]) {
    // Los archivos de la otra orden sí están en el bucket: quien tiene un enlace válido no puede colgar en su formulario los de otro cliente.
    const ajenos = [`${OTRA_ORDEN}/1b4e28ba-2fa1-41d2-883f-0016d3cca427-logo.png`, `${OTRA_ORDEN}/6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b-ref.pdf`];
    const api = base({ enlaces: ENLACES, existentes: [LOGO, REFERENCIA, ...ajenos] });
    const intake = intakeDe(cambios);
    const respuesta = await pedir(api.enviar, { token: TOKEN, intake });
    assert.equal(respuesta.status, 422);
    assert.ok((await respuesta.json()).fields[campo], campo);
    assert.deepEqual(api.llamadas.map((l) => l.que), ["site_intake_open"], "ni se revisa el bucket ni se guarda");
    assert.equal(comoLaFuncion(intake, ORDEN).error, "files");
  }
});

test("un archivo que el navegador no alcanzó a subir no se guarda como referencia", async () => {
  const api = base({ enlaces: ENLACES, existentes: [LOGO] });
  const respuesta = await pedir(api.enviar, { token: TOKEN, intake: intakeDe() });
  assert.equal(respuesta.status, 422);
  const cuerpo = await respuesta.json();
  assert.match(cuerpo.fields["brand.reference_paths"], /manual_de_marca\.pdf no se subió/);
  assert.ok(!api.llamadas.some((l) => l.que === "site_intake_submit"));
});

test("si el bucket no responde al revisar los archivos, el envío es 503 y no se guarda (nunca un archivo que quizá no existe)", async () => {
  // La revisión (hallazgo 8): volver «fallar abierto» esta rama dejaba las pruebas en verde y se guardaría la referencia a un archivo que
  // el navegador quizá no alcanzó a subir; el factory no podría firmarlo después.
  const api = base({ enlaces: ENLACES, existentes: [LOGO, REFERENCIA], fallaRevision: true });
  const respuesta = await pedir(api.enviar, { token: TOKEN, intake: intakeDe() });
  assert.equal(respuesta.status, 503);
  assert.deepEqual(await respuesta.json(), { ok: false, error: personaliza.SIN_RESPUESTA_DE_LA_BASE.archivos });
  assert.ok(api.llamadas.some((l) => l.que === "existe"), "sí se le preguntó al bucket");
  assert.ok(!api.llamadas.some((l) => l.que === "site_intake_submit"), "no se guarda");
});

test("el enlace usado, vencido o inexistente al enviar: 409, 410 y 404 con el estado en `link`", async () => {
  for (const [token, status, link] of [[TOKEN_USADO, 409, "used"], [TOKEN_VENCIDO, 410, "expired"], ["Z".repeat(43), 404, "invalid"], ["corto", 404, "invalid"]]) {
    const api = base({ enlaces: ENLACES });
    const respuesta = await pedir(api.enviar, { token, intake: intakeDe({ logo: null, archivos: [] }) });
    assert.equal(respuesta.status, status, token);
    assert.equal((await respuesta.json()).link, link);
    assert.ok(!api.llamadas.some((l) => l.que === "site_intake_submit"), "no se guarda");
  }
});

test("si el enlace se usa entre abrirlo y enviarlo (otra pestaña), lo que responde la función manda: 409", async () => {
  const api = base({ enlaces: ENLACES, envio: () => ({ ok: false, error: "used" }) });
  const respuesta = await pedir(api.enviar, { token: TOKEN, intake: intakeDe({ logo: null, archivos: [] }) });
  assert.equal(respuesta.status, 409);
  assert.equal((await respuesta.json()).link, "used");
});

test("un error de campo que sólo detecta la función vuelve al campo del formulario (no un 500)", async () => {
  const api = base({ enlaces: ENLACES, envio: () => ({ ok: false, error: "colors" }) });
  const respuesta = await pedir(api.enviar, { token: TOKEN, intake: intakeDe({ logo: null, archivos: [] }) });
  assert.equal(respuesta.status, 422);
  assert.ok((await respuesta.json()).fields["brand.colors"]);
});

test("antes de la migración (la función no existe) el envío es «enlace no válido» y con la base caída, 503: nunca un 500", async () => {
  const sinFuncion = base({ enlaces: ENLACES, funcionAusente: true });
  const r1 = await pedir(sinFuncion.enviar, { token: TOKEN, intake: intakeDe({ logo: null, archivos: [] }) });
  assert.equal(r1.status, 404);
  assert.equal((await r1.json()).link, "invalid");
  const caida = base({ enlaces: ENLACES });
  const r2 = await pedir(caida.enviar, { token: TOKEN_CAIDA, intake: intakeDe({ logo: null, archivos: [] }) });
  assert.equal(r2.status, 503);
  assert.equal((await r2.json()).link, "unavailable");
});

test("si la base no responde al enviar, el formulario conserva lo escrito: 503 «inténtalo de nuevo», sin mandar a pedir un enlace nuevo", async () => {
  // La sonda de la revisión (hallazgo 4): el envío repetía el texto de la página, «No pudimos abrir tu formulario… pide un enlace nuevo»,
  // y pedir otro enlace recarga la página: lo escrito se perdía.
  const caidaAlGuardar = () => json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
  for (const [cuando, api, token] of [
    ["al abrir el enlace", base({ enlaces: ENLACES }), TOKEN_CAIDA],
    ["al guardar", base({ enlaces: ENLACES, envio: caidaAlGuardar }), TOKEN],
  ]) {
    const respuesta = await pedir(api.enviar, { token, intake: intakeDe({ logo: null, archivos: [] }) });
    assert.equal(respuesta.status, 503, cuando);
    const cuerpo = await respuesta.json();
    assert.deepEqual(cuerpo, { ok: false, link: "unavailable", error: personaliza.SIN_RESPUESTA_DE_LA_BASE.envio }, cuando);
    assert.match(cuerpo.error, /Lo que escribiste sigue aquí; inténtalo de nuevo/);
    assert.doesNotMatch(cuerpo.error, /abrir tu formulario|enlace nuevo/i, cuando);
  }
});

test("un cuerpo que no es JSON es un 400 con el error del formulario", async () => {
  const api = base({ enlaces: ENLACES });
  const respuesta = await pedir(api.enviar, "{no es json");
  assert.equal(respuesta.status, 400);
  assert.ok((await respuesta.json()).fields.formulario);
  assert.deepEqual(api.llamadas, []);
});

// ── Las subidas ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const ARCHIVO = { file_name: "Logo Ruiz (final).PNG", content_type: "image/png", size: 245_000 };

test("la firma es de un archivo nuevo dentro de <orden del enlace>/, con nombre seguro y en la forma que acepta site_intake_submit", async () => {
  const api = base({ enlaces: ENLACES });
  const respuesta = await pedir(api.subidas, { token: TOKEN, ...ARCHIVO, order_id: OTRA_ORDEN, path: `${OTRA_ORDEN}/x.png` });
  assert.equal(respuesta.status, 201);
  const cuerpo = await respuesta.json();
  assert.match(cuerpo.path, new RegExp(`^${ORDEN}/[0-9a-f-]{36}-Logo_Ruiz_final_\\.PNG$`), "la orden del enlace, nunca la del cuerpo");
  assert.equal(cuerpo.content_type, "image/png");
  assert.equal(cuerpo.upload_url, `${PROYECTO}/storage/v1/object/upload/sign/site-intake-assets/${cuerpo.path}?token=firma-de-prueba`);
  assert.deepEqual(api.llamadas.map((l) => l.que), ["site_intake_permitir_subida", "firma"], "primero el permiso de la base (enlace y tope), luego la firma");
  assert.deepEqual(api.llamadas[0].cuerpo, { p_token: TOKEN }, "el permiso se pide con el token del enlace, tal cual");
  assert.equal(api.llamadas[1].objeto, cuerpo.path);
  // Lo que se firma es lo que la función acepta después como logo o referencia de esta orden.
  assert.equal(comoLaFuncion({ business: { company_name: "Ruiz" }, vision: "x".repeat(20), brand: { logo_path: cuerpo.path, reference_paths: [cuerpo.path] } }, ORDEN).ok, true);
});

test("un nombre con carpetas o `..` no sale de la carpeta de la orden", async () => {
  for (const file_name of ["../../9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d/robado.png", "carpeta/otra/..png", "...", "   .pdf"]) {
    const api = base({ enlaces: ENLACES });
    const respuesta = await pedir(api.subidas, { token: TOKEN, file_name, content_type: "application/pdf", size: 10 });
    if (respuesta.status === 400) continue; // sin nombre, no hay firma
    assert.equal(respuesta.status, 201, file_name);
    const { path } = await respuesta.json();
    assert.ok(personaliza.esRutaDeLaOrden(path, ORDEN), `${file_name} → ${path}`);
    assert.equal(path.split("/").length, 2, "una sola carpeta: la orden");
  }
});

test("un tipo o un tamaño que el bucket no admite se rechaza sin tocar la base (415 y 413)", async () => {
  for (const [pedido, status] of [
    [{ ...ARCHIVO, file_name: "pagina.html", content_type: "text/html" }, 415],
    [{ ...ARCHIVO, file_name: "video.mp4", content_type: "video/mp4" }, 415],
    [{ ...ARCHIVO, file_name: "sin-tipo.exe", content_type: "" }, 415],
    [{ ...ARCHIVO, size: 10 * 1024 * 1024 + 1 }, 413],
    [{ ...ARCHIVO, size: 0 }, 400],
    [{ ...ARCHIVO, size: "245000" }, 400],
  ]) {
    const api = base({ enlaces: ENLACES });
    const respuesta = await pedir(api.subidas, { token: TOKEN, ...pedido });
    assert.equal(respuesta.status, status, JSON.stringify(pedido));
    assert.deepEqual(api.llamadas, [], "ni permiso ni firma: la base no gasta un permiso en un archivo que el bucket no admite");
  }
});

test("los seis tipos del bucket se firman; sin tipo del navegador, se toma de la extensión", async () => {
  for (const [file_name, content_type, esperado] of [
    ["a.png", "image/png", "image/png"], ["a.jpg", "image/jpeg", "image/jpeg"], ["a.webp", "image/webp", "image/webp"],
    ["a.svg", "image/svg+xml", "image/svg+xml"], ["a.gif", "image/gif", "image/gif"], ["a.pdf", "application/pdf", "application/pdf"],
    ["logo.svg", "", "image/svg+xml"], ["manual.PDF", "application/octet-stream", "application/pdf"],
  ]) {
    const api = base({ enlaces: ENLACES });
    const respuesta = await pedir(api.subidas, { token: TOKEN, file_name, content_type, size: 1000 });
    assert.equal(respuesta.status, 201, file_name);
    assert.equal((await respuesta.json()).content_type, esperado);
  }
  assert.deepEqual([...personaliza.TIPOS_DE_ARCHIVO].sort(), ["application/pdf", "image/gif", "image/jpeg", "image/png", "image/svg+xml", "image/webp"],
    "los allowed_mime_types del bucket en la migración");
  assert.equal(personaliza.MAX_BYTES_POR_ARCHIVO, 10485760, "el file_size_limit del bucket");
});

test("con el enlace usado, vencido, inexistente o sin la función, no se firma nada", async () => {
  for (const [token, status, link, funcionAusente] of [
    [TOKEN_USADO, 409, "used", false], [TOKEN_VENCIDO, 410, "expired", false], ["Z".repeat(43), 404, "invalid", false],
    [TOKEN, 404, "invalid", true], ["", 404, "invalid", false],
  ]) {
    const api = base({ enlaces: ENLACES, funcionAusente });
    const respuesta = await pedir(api.subidas, { token, ...ARCHIVO });
    assert.equal(respuesta.status, status, token);
    assert.equal((await respuesta.json()).link, link, token);
    assert.ok(!api.llamadas.some((l) => l.que === "firma"), "sin firma");
  }
});

test("si sólo falta site_intake_permitir_subida, no se cae al enlace de site_intake_open sin tope: «no válido» y sin firma", async () => {
  const api = base({ enlaces: ENLACES, funcionAusente: ["site_intake_permitir_subida"] });
  const r = await pedir(api.subidas, { token: TOKEN, ...ARCHIVO });
  assert.equal(r.status, 404);
  assert.equal((await r.json()).link, "invalid");
  assert.deepEqual(api.llamadas.map((l) => l.que), ["site_intake_permitir_subida"], "ni site_intake_open ni la firma");
});

test("el permiso 101 de una orden es 429 aunque no se haya subido ningún archivo: la base cuenta los permisos, no lo que hay en la carpeta", async () => {
  // La sonda de la revisión (hallazgo 1): 150 permisos seguidos con la carpeta vacía daban 150 firmas de 10 MB para una sola orden.
  const api = base({ enlaces: ENLACES });
  const status = [];
  for (let i = 0; i < 150; i++) {
    const r = await pedir(api.subidas, { token: TOKEN, file_name: `f${i}.png`, content_type: "image/png", size: 10_000_000 });
    status.push(r.status);
    if (r.status === 429) assert.deepEqual(await r.json(), { ok: false, error: personaliza.MENSAJE_DEL_TOPE_DE_ARCHIVOS });
  }
  assert.deepEqual(status, [...Array(100).fill(201), ...Array(50).fill(429)], "100 firmas y el 101 en adelante, 429");
  assert.equal(api.llamadas.filter((l) => l.que === "firma").length, 100, "ninguna firma después del tope");
  assert.equal(api.llamadas.filter((l) => l.que === "site_intake_permitir_subida").length, 150, "cada pedido pregunta a la base");
  assert.ok(!api.llamadas.some((l) => l.que === "otra"), "ni se lista la carpeta ni se toca otra cosa");
});

test("si la base dice que la orden ya no tiene permisos (otra pestaña, otra instancia de CBF u otro enlace de la orden), 429 sin firmar", async () => {
  const api = base({ enlaces: ENLACES, permisos: { [ORDEN]: 100 } });
  const r = await pedir(api.subidas, { token: TOKEN, ...ARCHIVO });
  assert.equal(r.status, 429);
  assert.ok(!api.llamadas.some((l) => l.que === "firma"));
  const casi = base({ enlaces: ENLACES, permisos: { [ORDEN]: 99 } });
  assert.equal((await pedir(casi.subidas, { token: TOKEN, ...ARCHIVO })).status, 201, "el permiso 100 todavía entra");
});

test("sin la respuesta del permiso (la base caída o una forma que no se esperaba) no se firma: 503", async () => {
  const caida = base({ enlaces: ENLACES });
  const r1 = await pedir(caida.subidas, { token: TOKEN_CAIDA, ...ARCHIVO });
  assert.equal(r1.status, 503);
  assert.equal((await r1.json()).link, "unavailable");
  assert.ok(!caida.llamadas.some((l) => l.que === "firma"));
  // Un permiso sin una orden con forma de uuid no firma: la carpeta del archivo sale de la base, nunca de otra parte.
  const rara = base({ enlaces: { [TOKEN]: { ok: true, order_id: "../otra-carpeta" } } });
  const r2 = await pedir(rara.subidas, { token: TOKEN, ...ARCHIVO });
  assert.equal(r2.status, 503);
  assert.ok(!rara.llamadas.some((l) => l.que === "firma"));
});

test("si la base no responde al pedir o al firmar una subida, se vuelve a adjuntar el archivo: 503, sin mandar a pedir un enlace nuevo", async () => {
  for (const [cuando, api, token] of [
    ["al pedir el permiso", base({ enlaces: ENLACES }), TOKEN_CAIDA],
    ["al firmar", base({ enlaces: ENLACES, fallaFirma: true }), TOKEN],
  ]) {
    const respuesta = await pedir(api.subidas, { token, ...ARCHIVO });
    assert.equal(respuesta.status, 503, cuando);
    const { error } = await respuesta.json();
    assert.equal(error, personaliza.SIN_RESPUESTA_DE_LA_BASE.subida, cuando);
    assert.doesNotMatch(error, /abrir tu formulario|enlace nuevo/i, cuando);
  }
});

// ── La página ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function pagina(opciones) {
  const api = base(opciones);
  const formularios = [];
  const css = new Proxy({}, { get: (_, clave) => (typeof clave === "string" ? clave : undefined) });
  const { default: Pagina, metadata } = loadModule("app/personaliza/page.tsx", {
    "next/font/google": { Manrope: () => ({ variable: "fuente-cuerpo" }), Space_Grotesk: () => ({ variable: "fuente-titulos" }) },
    "@/lib/personaliza": personaliza,
    "@/lib/personaliza-server": api.servidor,
    "@/lib/templates": plantillas,
    "./PersonalizaForm": { __esModule: true, default: (props) => (formularios.push(props), React.createElement("div", { id: "formulario" })) },
    "./Personaliza.module.css": { __esModule: true, default: css },
  });
  return {
    api, formularios, metadata,
    abrir: async (t) => renderToStaticMarkup(await Pagina({ searchParams: Promise.resolve(t === undefined ? {} : { t }) })),
  };
}

const DATOS_PERSONALES = ["Ruth", "ruth@ejemplo.mx", "844 123 4567", "Inmobiliaria Ruiz", "Saltillo", "Valuación"];

test("/personaliza sin token o con uno que no tiene forma: «no es válido», el botón a Mi sitio y ninguna llamada a la base", async () => {
  for (const t of [undefined, "", "abc", ["a".repeat(43), "b".repeat(43)], "x".repeat(201), `${"a".repeat(42)}\u0000`, `${"a".repeat(42)}\ud83c`]) {
    const p = pagina({ enlaces: ENLACES });
    const html = await p.abrir(t);
    assert.match(html, /Este enlace no es válido/, JSON.stringify(t));
    assert.match(html, /href="https:\/\/app\.homepty\.com\/my-site"[^>]*>Pedir un enlace nuevo</);
    assert.deepEqual(p.api.llamadas, [], "sin token con forma no se pregunta a la base");
    assert.equal(p.formularios.length, 0);
  }
});

test("/personaliza con un token inventado antes de la migración (la función no existe): «no es válido», no un 500", async () => {
  const p = pagina({ funcionAusente: true });
  const html = await p.abrir("kInventado_x9X8w7V6u5T4s3R2q1P0oNmLkJiHgFe");
  assert.match(html, /Este enlace no es válido/);
  assert.deepEqual(p.api.llamadas.map((l) => l.que), ["site_intake_open"]);
  assert.equal(p.formularios.length, 0);
});

test("/personaliza con el enlace usado, vencido o con la base caída: su estado, sin datos de la orden ni de la cuenta", async () => {
  for (const [token, titulo, boton] of [
    [TOKEN_USADO, "Este enlace ya se usó", "Ir a Mi sitio"],
    [TOKEN_VENCIDO, "Este enlace venció", "Pedir un enlace nuevo"],
    [TOKEN_CAIDA, "No pudimos abrir tu formulario", "Ir a Mi sitio"],
  ]) {
    const p = pagina({ enlaces: { ...ENLACES, [TOKEN_USADO]: { ok: false, error: "used", order_id: ORDEN, prefill: PRELLENADO } } });
    const html = await p.abrir(token);
    assert.match(html, new RegExp(titulo));
    assert.match(html, new RegExp(`href="https://app\\.homepty\\.com/my-site"[^>]*>${boton}<`));
    for (const dato of DATOS_PERSONALES) assert.ok(!html.includes(dato), `${titulo}: no pinta «${dato}»`);
    assert.equal(p.formularios.length, 0);
    if (token === TOKEN_CAIDA) assert.match(html, new RegExp(`href="/personaliza\\?t=${TOKEN_CAIDA}"[^>]*>Intentar de nuevo<`), "con la base caída se reintenta");
    else assert.ok(!html.includes("Intentar de nuevo"));
  }
});

test("con la cuenta de la orden en eliminación la base responde invalid: la página, el permiso y el envío, como un enlace que no existe", async () => {
  // HPY-216: el enlace de una cuenta en eliminación no abre, no muestra su contacto, no sube y no recibe el formulario (Suite 36432d3c; el
  // SQL real, en contrato-pg.mjs). Aunque la respuesta trajera datos de la orden, CBF no los usa.
  const TOKEN_DE_CUENTA_ELIMINADA = "E".repeat(43);
  const enlaces = { ...ENLACES, [TOKEN_DE_CUENTA_ELIMINADA]: { ok: false, error: "invalid", order_id: ORDEN, prefill: PRELLENADO } };
  const p = pagina({ enlaces });
  const html = await p.abrir(TOKEN_DE_CUENTA_ELIMINADA);
  assert.match(html, /Este enlace no es válido/);
  for (const dato of DATOS_PERSONALES) assert.ok(!html.includes(dato), `no pinta «${dato}»`);
  assert.equal(p.formularios.length, 0);
  const api = base({ enlaces, existentes: [LOGO, REFERENCIA] });
  const subida = await pedir(api.subidas, { token: TOKEN_DE_CUENTA_ELIMINADA, ...ARCHIVO });
  assert.equal(subida.status, 404);
  assert.equal((await subida.json()).link, "invalid");
  const envio = await pedir(api.enviar, { token: TOKEN_DE_CUENTA_ELIMINADA, intake: intakeDe() });
  assert.equal(envio.status, 404);
  assert.equal((await envio.json()).link, "invalid");
  assert.ok(!api.llamadas.some((l) => ["firma", "existe", "site_intake_submit"].includes(l.que)), "ni firma, ni revisa archivos, ni guarda");
});

test("/personaliza con un enlace válido pinta el formulario prellenado con la cuenta y las referencias de la orden", async () => {
  const p = pagina({ enlaces: ENLACES });
  await p.abrir(TOKEN);
  assert.equal(p.formularios.length, 1);
  const [props] = p.formularios;
  assert.equal(props.token, TOKEN);
  assert.deepEqual(delMismoReino(props.inicial), {
    projectType: "independent",
    referenceSlugs: ["frank-co", "plantilla-retirada"],
    companyName: "Inmobiliaria Ruiz Saltillo",
    location: "Saltillo, Coahuila",
    services: "Valuación, Legales",
    contact: { name: "Ruth Ruiz", email: "ruth@ejemplo.mx", phone: "+52 844 123 4567" },
  }, "un slug inválido o repetido de la orden no llega; el plan Asesor marca «Asesor independiente»");
  assert.deepEqual(delMismoReino(props.plantillas.map((t) => t.slug)), ["plantilla-retirada", ...plantillas.getTemplates().map((t) => t.slug)],
    "la referencia guardada que ya no está en el catálogo público va primero; luego todo el catálogo, sin recortes");
  assert.equal(props.plantillas[0].tagline, "Referencia que guardaste");
  assert.deepEqual(Object.keys(props.plantillas[1]).sort(), ["category", "demoUrl", "name", "slug", "tagline"], "sólo lo que el selector muestra");
});

test("/personaliza no se indexa y no manda su URL (con el token) a otros sitios", () => {
  const { metadata } = pagina({});
  assert.deepEqual(metadata.robots === undefined ? undefined : delMismoReino(metadata.robots), { index: false, follow: false });
  assert.equal(metadata.referrer, "no-referrer");
  assert.match(metadata.title, /Personaliza tu sitio/);
});

test("/personaliza responde con Referrer-Policy: no-referrer, que rige desde la primera petición de la página", async () => {
  // La sonda de la revisión (hallazgo 6): el <meta name="referrer"> llega después de la hoja, las precargas y los scripts, que salían con
  // `Referer: …/personaliza?t=<token>`. La cabecera de la respuesta rige antes de leer el HTML. Se compila cada regla con la función con
  // que Next compila las de `headers()`, para saber cuáles alcanzan /personaliza.
  const { buildCustomRoute } = require("next/dist/lib/build-custom-route");
  const { default: config } = loadModule("next.config.ts");
  const reglas = delMismoReino(await config.headers());
  const alcanza = (regla, ruta) => new RegExp(buildCustomRoute("header", regla).regex).test(ruta);
  const politicas = reglas
    .filter((r) => alcanza(r, "/personaliza"))
    .flatMap((r) => r.headers.filter((h) => h.key.toLowerCase() === "referrer-policy").map((h) => h.value));
  assert.deepEqual(politicas, ["no-referrer"], "una sola política para la página del formulario, y es no-referrer");
  assert.ok(!reglas.some((r) => r.headers.some((h) => h.key === "Referrer-Policy") && alcanza(r, "/plantillas")), "sólo la página del formulario");
  assert.ok(reglas.some((r) => r.source === "/api/cbf/:path*"), "las cabeceras de CORS de /api/cbf siguen");
});

// ── Lo que no sale de CBF ──────────────────────────────────────────────────────────────────────────────────────────────────────────
test("Vercel Analytics recibe /personaliza sin su ?t=; las demás páginas conservan su query", () => {
  const analitica = loadModule("lib/analitica.ts");
  assert.equal(analitica.urlParaAnalitica(`https://sites.homepty.com/personaliza?t=${TOKEN}`), "https://sites.homepty.com/personaliza");
  assert.equal(analitica.urlParaAnalitica(`https://sites.homepty.com/personaliza/?t=${TOKEN}#paso-2`), "https://sites.homepty.com/personaliza/");
  assert.equal(analitica.urlParaAnalitica("https://sites.homepty.com/plantillas?utm_source=meta"), "https://sites.homepty.com/plantillas?utm_source=meta");
  assert.equal(analitica.urlParaAnalitica(`/personaliza?t=${TOKEN}`), "/personaliza", "sin poder leerla, sale sin query");
  const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /<Analitica \/>/, "la raíz mide con el componente que quita el token");
  assert.doesNotMatch(layout, /<Analytics/, "y no con el de Vercel directo");
});

test("el token del enlace: de 32 a 200 caracteres, como private.site_intake_link_for (contados como Postgres)", () => {
  assert.equal(personaliza.tokenDelEnlace("a".repeat(31)), null);
  assert.equal(personaliza.tokenDelEnlace("a".repeat(32)), "a".repeat(32));
  assert.equal(personaliza.tokenDelEnlace("a".repeat(200)), "a".repeat(200));
  assert.equal(personaliza.tokenDelEnlace("a".repeat(201)), null);
  assert.equal(personaliza.tokenDelEnlace("🔑".repeat(32)), "🔑".repeat(32), "32 caracteres aunque sean 64 unidades UTF-16");
  assert.equal(personaliza.tokenDelEnlace(["a".repeat(40)]), null);
  // `?t=%00…` llega como U+0000: un enlace así no puede existir (Postgres no lo lee) y es «no válido», no un 503 «no pudimos abrir».
  assert.equal(personaliza.tokenDelEnlace(`${"a".repeat(40)}\u0000`), null);
  assert.equal(personaliza.tokenDelEnlace(`${"a".repeat(40)}\udfe0`), null);
});

test("en los registros de todas estas pruebas no quedó ningún token ni dato personal", () => {
  const todo = registros.join("\n");
  assert.ok(registros.length > 0, "las fallas sí se registran (con su código)");
  for (const secreto of [TOKEN, TOKEN_CAIDA, TOKEN_USADO, "firma-de-prueba", ...DATOS_PERSONALES, "Inmobiliaria Ruiz"]) {
    assert.ok(!todo.includes(secreto), `«${secreto}» en los registros`);
  }
});

test("el flujo de CI corre pnpm test:personaliza después de instalar, y el script lleva estas pruebas", () => {
  const flujo = readFileSync(new URL("../.github/workflows/test-site-runtime.yml", import.meta.url), "utf8");
  const instalar = flujo.indexOf("run: pnpm install --frozen-lockfile");
  const probar = flujo.indexOf("run: pnpm test:personaliza");
  assert.ok(instalar > 0 && probar > instalar, "las pruebas de /personaliza corren en cada push y pull request");
  const { scripts, devDependencies } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.match(scripts["test:personaliza"], /scripts\/test-personaliza\.mjs/);
  assert.match(scripts["test:personaliza"], /scripts\/test-personaliza-formulario\.mjs/, "y la del formulario del navegador (hallazgo 7)");
  assert.match(scripts["test:personaliza"], /scripts\/test-landing-precio\.mjs/);
  assert.equal(devDependencies.jsdom?.startsWith("^29"), true, "jsdom, con el que corre el formulario sin navegador");
});

// ── El factory: el consumidor de lo que guarda el formulario ───────────────────────────────────────────────────────────────────
/*
 * `GET /api/internal/site-orders/<orden>/factory` es lo que lee el factory para diseñar el sitio. Dos cosas que este encargo encontró:
 * - En producción hay dos llaves entre site_orders y project_intakes (site_orders.project_intake_id y project_intakes.site_order_id) y
 *   PostgREST rechaza un embebido sin pista (PGRST201, comprobado en sólo lectura el 2026-12-22): la ruta daba 500 a toda orden.
 * - El formulario guarda el logo y los archivos como rutas del bucket privado, no como URL: sin un enlace firmado el factory no los abre.
 * El transporte de mentira responde como PostgREST con esas dos llaves. `cuenta`: la de quien contrató el plan, `viva`, `eliminada` (en
 * `cuentas_en_eliminacion`) o `sin_respuesta` (la base no contesta).
 */
const QUIEN_CONTRATO = "6f1c0d3e-0000-4000-8000-0000000000a5";
function factory({ intake, fallaFirma = false, cuenta = "viva", orden = {} } = {}) {
  const llamadas = [];
  const fila = {
    id: ORDEN, purchaser_user_id: QUIEN_CONTRATO, subject_type: "user", subject_id: QUIEN_CONTRATO,
    requested_organization_name: null, required_plan_id: "asesor", amount_mxn_cents: 0, currency: "mxn", visual_reference_slugs: ["frank-co"],
    payment_status: "paid", fulfillment_status: "ready_for_factory", factory_slug: null, created_at: "2026-12-22T18:00:00Z", site_setup_offers: null,
    ...orden,
  };
  const client = createClient(PROYECTO, "llave-de-servicio-de-prueba", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (url, init = {}) => {
      const u = new URL(String(url));
      if (u.pathname === "/rest/v1/site_orders") {
        const select = u.searchParams.get("select").replace(/\s+/g, "");
        llamadas.push({ que: "orden", select });
        if (/project_intakes\(/.test(select)) {
          return json({ code: "PGRST201", message: "Could not embed because more than one relationship was found for 'site_orders' and 'project_intakes'" }, 300);
        }
        const conIntake = { ...fila, project_intakes: intake };
        return (new Headers(init.headers).get("accept") ?? "").includes("vnd.pgrst.object") ? json(conIntake) : json([conIntake]);
      }
      // `usuario_eliminado` de la Suite (HPY-216): la cuenta está en `cuentas_en_eliminacion` (desde su día 0, y después del 90).
      if (u.pathname === "/rest/v1/rpc/usuario_eliminado") {
        const { p_user } = JSON.parse(init.body);
        llamadas.push({ que: "usuario_eliminado", p_user });
        if (cuenta === "sin_respuesta") return json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
        return json(cuenta === "eliminada" && p_user === QUIEN_CONTRATO);
      }
      if (u.pathname === "/storage/v1/object/sign/site-intake-assets") {
        const { paths, expiresIn } = JSON.parse(init.body);
        llamadas.push({ que: "firmar", paths, expiresIn });
        if (fallaFirma) return json({ statusCode: "500", error: "internal", message: "boom" }, 500);
        return json(paths.map((path) => ({ path, signedURL: `/object/sign/site-intake-assets/${path}?token=descarga`, error: null })));
      }
      llamadas.push({ que: "otra", ruta: u.pathname });
      return json({ message: "inesperado" }, 500);
    } },
  });
  const supabaseDePrueba = { supabase: client, supabaseUrl: PROYECTO };
  const { GET } = loadModule("app/api/internal/site-orders/[orderId]/factory/route.ts", {
    "next/server": { NextResponse },
    "@/lib/internal-auth": { hasInternalCredential: (request) => request.headers.get("authorization") === "Bearer llave-del-factory" },
    "@/lib/personaliza": personaliza,
    "@/lib/site-owner": loadModule("lib/site-owner.ts", { "./supabase": supabaseDePrueba }),
    "@/lib/supabase": supabaseDePrueba,
  });
  return {
    llamadas,
    leer: (autorizacion = "Bearer llave-del-factory") => GET(
      new Request(`https://sites.homepty.com/api/internal/site-orders/${ORDEN}/factory`, { headers: { authorization: autorizacion } }),
      { params: Promise.resolve({ orderId: ORDEN }) },
    ),
  };
}

const INTAKE_DEL_FORMULARIO = {
  id: "i-1", project_type: "agency", company_name: "Inmobiliaria Ruiz", website: "www.inmobiliariaruiz.mx", instagram: "@inmoruiz",
  logo_url: LOGO, brand_colors: ["#0B5FFF"], reference_urls: ["https://pinterest.com/inmoruiz/ideas", REFERENCIA, `${OTRA_ORDEN}/robado.png`],
  business_info: { location: "Saltillo, Coahuila" }, vision_brief: "Quiero un sitio elegante…", source: "cbf_personaliza", created_at: "2026-12-22T18:05:00Z",
};

test("el factory lee el intake de la orden (sin el PGRST201 de las dos llaves) con un enlace firmado a cada archivo de ESA orden", async () => {
  const f = factory({ intake: INTAKE_DEL_FORMULARIO });
  const respuesta = await f.leer();
  assert.equal(respuesta.status, 200);
  const cuerpo = await respuesta.json();
  assert.match(f.llamadas[0].select, /project_intakes!site_orders_project_intake_fkey\(/, "el intake al que apunta la orden");
  assert.equal(cuerpo.intake.company_name, "Inmobiliaria Ruiz");
  assert.deepEqual(f.llamadas.find((l) => l.que === "firmar"), { que: "firmar", paths: [LOGO, REFERENCIA], expiresIn: 3600 }, "ni el enlace https ni la ruta de otra orden");
  assert.deepEqual(cuerpo.intake_files, [
    { path: LOGO, kind: "logo", signed_url: `${PROYECTO}/storage/v1/object/sign/site-intake-assets/${LOGO}?token=descarga`, expires_in: 3600 },
    { path: REFERENCIA, kind: "reference", signed_url: `${PROYECTO}/storage/v1/object/sign/site-intake-assets/${REFERENCIA}?token=descarga`, expires_in: 3600 },
  ]);
  assert.equal(cuerpo.provenance.references_are_inspiration_only, true);
});

test("un intake sin archivos del formulario (el de antes, con URLs) no firma nada; sin poder firmar los que sí trae, 503", async () => {
  const sinArchivos = factory({ intake: { ...INTAKE_DEL_FORMULARIO, logo_url: "https://cdn.ejemplo.mx/logo.png", reference_urls: ["https://pinterest.com/x"] } });
  const r1 = await sinArchivos.leer();
  assert.equal(r1.status, 200);
  assert.deepEqual((await r1.json()).intake_files, []);
  assert.ok(!sinArchivos.llamadas.some((l) => l.que === "firmar"));
  const caida = factory({ intake: INTAKE_DEL_FORMULARIO, fallaFirma: true });
  const r2 = await caida.leer();
  assert.equal(r2.status, 503, "sin sus archivos el factory no diseña a medias");
  assert.deepEqual(await r2.json(), { ok: false, error: "intake_files_unavailable" });
});

test("la orden de una cuenta en eliminación responde como una que no existe: 404 sin intake ni enlaces a sus archivos (HPY-216)", async () => {
  // La sonda de la revisión (hallazgo 2): con la cuenta en eliminación la ruta respondía 200 con el intake y dos enlaces firmados.
  // Una orden de organización: la cuenta que se pregunta es la de quien contrató el plan, no el sujeto del sitio.
  const ORGANIZACION = "0a0b0c0d-0000-4000-8000-00000000f1a0";
  for (const orden of [{}, { subject_type: "organization", subject_id: ORGANIZACION }, { payment_status: "canceled" }, { fulfillment_status: "awaiting_intake" }]) {
    const f = factory({ intake: INTAKE_DEL_FORMULARIO, cuenta: "eliminada", orden });
    const respuesta = await f.leer();
    assert.equal(respuesta.status, 404, JSON.stringify(orden));
    assert.deepEqual(await respuesta.json(), { ok: false, error: "order_not_found" }, "lo mismo que una orden que no existe, sin ningún dato de ella");
    assert.ok(!f.llamadas.some((l) => l.que === "firmar"), "ningún enlace a los archivos privados de su formulario");
    assert.deepEqual(f.llamadas.filter((l) => l.que === "usuario_eliminado"), [{ que: "usuario_eliminado", p_user: QUIEN_CONTRATO }]);
  }
  // Restaurada la cuenta (su fila de cuentas_en_eliminacion se borra), la misma orden vuelve a entregarse tal cual.
  const restaurada = factory({ intake: INTAKE_DEL_FORMULARIO, cuenta: "viva" });
  assert.equal((await restaurada.leer()).status, 200);
});

test("si la base no puede decir si la cuenta está en eliminación, 503 sin intake ni enlaces (falla cerrado)", async () => {
  const f = factory({ intake: INTAKE_DEL_FORMULARIO, cuenta: "sin_respuesta" });
  const respuesta = await f.leer();
  assert.equal(respuesta.status, 503);
  assert.deepEqual(await respuesta.json(), { ok: false, error: "account_status_unavailable" });
  assert.ok(!f.llamadas.some((l) => l.que === "firmar"));
});

test("sin la llave del factory no se lee nada", async () => {
  const f = factory({ intake: INTAKE_DEL_FORMULARIO });
  assert.equal((await f.leer("Bearer otra")).status, 401);
  assert.deepEqual(f.llamadas, []);
});

// ── Las rutas hermanas del factory: el avance, la aprobación y la provisión de la misma orden ─────────────────────────────────────
/*
 * Después del factory, la misma orden pasa por tres rutas internas más: el factory reporta su avance (`PATCH …/progress`: designing,
 * ready_local con su manifiesto y su QA, o blocked), un operador aprueba la publicación (`POST …/release-approval`) y `POST …/provision`
 * crea el sitio activo con su llave de CBF (o entrega la del que ya tiene) para configurar el frontend publicado. HPY-216 (lo que alguien
 * borró deja de usarse): de una cuenta en eliminación nada avanza, nada se aprueba y nada se publica. Cada ruta responde como el factory
 * (404 `order_not_found`, lo mismo que una orden que no existe, antes de decir nada más de ella; 503 `account_status_unavailable` si la
 * base no lo puede decir) y no escribe nada; restaurada la cuenta, cada una hace lo de siempre. Antes, ninguna de las tres preguntaba.
 *
 * La base de mentira lee como PostgREST (scripts/postgrest-falso.mjs: sólo las columnas que pide cada `select`; si una ruta deja de pedir
 * `purchaser_user_id`, `cuentaDelSitioEliminada` no tiene por quién preguntar y dice que no), con el PGRST201 de las dos llaves entre
 * site_orders y project_intakes, y anota cada escritura. `cuenta`, como en el factory: `viva`, `eliminada` o `sin_respuesta`.
 */
const ORGANIZACION_DE_LA_ORDEN = "0a0b0c0d-0000-4000-8000-00000000f1a0";
const AGENTE_DE_LA_ORGANIZACION = "7a1b2c3d-0000-4000-8000-0000000a6e01";
const MIEMBRO_DE_LA_ORGANIZACION = "7a1b2c3d-0000-4000-8000-0000000a6e02";
const OPERADOR = "5e1e5e1e-0000-4000-8000-0000000000e1";
const SITIO_NUEVO = "51e51e00-0000-4000-8000-00000000a1a1";
const SITIO_EXISTENTE = "51e51e00-0000-4000-8000-00000000e015";
const LLAVE_DEL_SITIO_EXISTENTE = `cbf_live_${"e".repeat(43)}`;
const LLAVES_INTERNAS = { CBF_FACTORY_STATUS_KEY: "llave-del-avance", CBF_PROVISION_KEY: "llave-de-la-provision" };
const VISION_DEL_INTAKE = "Un sitio elegante para mis casas en Saltillo y Monterrey.";

function rutasDeLaOrden({ cuenta = "viva", orden = {}, fallaLectura = false } = {}) {
  const llamadas = [];
  const escrituras = [];
  const fila = {
    id: ORDEN, purchaser_user_id: QUIEN_CONTRATO, subject_type: "user", subject_id: QUIEN_CONTRATO, requested_organization_name: null,
    required_plan_id: "asesor", payment_status: "paid", fulfillment_status: "release_approved", project_intake_id: "i-1",
    factory_slug: "inmobiliaria-ruiz", site_manifest: { product_shell: "asesor" }, qa_report: { aprobado: true }, user_site_id: null,
    blocked_reason: null, ...orden,
  };
  const tablas = {
    site_orders: [fila],
    user_sites: fila.user_site_id ? [{ id: fila.user_site_id, site_order_id: ORDEN, cbf_api_key: LLAVE_DEL_SITIO_EXISTENTE }] : [],
    usuarios: [{ id: AGENTE_DE_LA_ORGANIZACION, managed_by_org_id: ORGANIZACION_DE_LA_ORDEN }],
    organization_members: [
      { organization_id: ORGANIZACION_DE_LA_ORDEN, user_id: QUIEN_CONTRATO, role: "owner" },
      { organization_id: ORGANIZACION_DE_LA_ORDEN, user_id: MIEMBRO_DE_LA_ORGANIZACION, role: "member" },
    ],
  };
  const leer = postgrestFalso({
    tablas,
    embebidos: { site_orders: { project_intakes: () => ({ company_name: "Inmobiliaria Ruiz", vision_brief: VISION_DEL_INTAKE }) } },
  });
  const client = createClient(PROYECTO, "llave-de-servicio-de-prueba", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (url, init = {}) => {
      const u = new URL(String(url));
      const metodo = (init.method ?? "GET").toUpperCase();
      const tabla = u.pathname.split("/").at(-1);
      const cuerpo = typeof init.body === "string" && init.body ? JSON.parse(init.body) : undefined;
      // `usuario_eliminado` de la Suite (HPY-216): la cuenta está en `cuentas_en_eliminacion` (desde su día 0, y después del 90).
      if (u.pathname === "/rest/v1/rpc/usuario_eliminado") {
        llamadas.push({ que: "usuario_eliminado", p_user: cuerpo.p_user });
        if (cuenta === "sin_respuesta") return json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
        return json(cuenta === "eliminada" && cuerpo.p_user === QUIEN_CONTRATO);
      }
      if (metodo === "GET") {
        const select = u.searchParams.get("select") ?? "*";
        llamadas.push({ que: "leer", tabla, select });
        if (tabla === "site_orders" && fallaLectura) return json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
        if (tabla === "site_orders" && /project_intakes\(/.test(select)) {
          return json({ code: "PGRST201", message: "Could not embed because more than one relationship was found for 'site_orders' and 'project_intakes'" }, 300);
        }
        return leer(url, init);
      }
      escrituras.push({ escritura: `${metodo} ${tabla}`, filtros: Object.fromEntries(u.searchParams), cuerpo });
      if (metodo === "POST" && tabla === "user_sites") return json({ id: SITIO_NUEVO }, 201);
      return new Response(null, { status: metodo === "POST" ? 201 : 204 });
    } },
  });
  const supabaseDePrueba = { supabase: client, supabaseUrl: PROYECTO };
  const dependencias = {
    "next/server": { NextResponse },
    // Cada ruta con su llave: el avance es del factory (CBF_FACTORY_STATUS_KEY); aprobar y provisionar, de quien publica (CBF_PROVISION_KEY).
    "@/lib/internal-auth": {
      hasInternalCredential: (request, credencial) => request.headers.get("authorization") === `Bearer ${LLAVES_INTERNAS[credencial]}`,
    },
    "@/lib/site-owner": loadModule("lib/site-owner.ts", { "./supabase": supabaseDePrueba }),
    "@/lib/supabase": supabaseDePrueba,
  };
  const ruta = (nombre) => loadModule(`app/api/internal/site-orders/[orderId]/${nombre}/route.ts`, dependencias);
  const pedirA = (handler, nombre, metodo, credencial, { cuerpo, orderId = ORDEN, llave = LLAVES_INTERNAS[credencial] } = {}) => handler(
    new Request(`https://sites.homepty.com/api/internal/site-orders/${orderId}/${nombre}`, {
      method: metodo,
      headers: { authorization: `Bearer ${llave}`, "Content-Type": "application/json" },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    }),
    { params: Promise.resolve({ orderId }) },
  );
  return {
    llamadas,
    escrituras,
    avanzar: (cuerpo, opciones) => pedirA(ruta("progress").PATCH, "progress", "PATCH", "CBF_FACTORY_STATUS_KEY", { ...opciones, cuerpo }),
    aprobar: (cuerpo, opciones) => pedirA(ruta("release-approval").POST, "release-approval", "POST", "CBF_PROVISION_KEY", { ...opciones, cuerpo }),
    provisionar: (opciones) => pedirA(ruta("provision").POST, "provision", "POST", "CBF_PROVISION_KEY", opciones),
  };
}
const leida = async (respuesta) => ({ status: respuesta.status, cuerpo: await respuesta.json() });
const preguntasPorLaCuenta = (r) => r.llamadas.filter((l) => l.que === "usuario_eliminado");
const SOLO_QUIEN_CONTRATO = [{ que: "usuario_eliminado", p_user: QUIEN_CONTRATO }];
const AVANCE = {
  status: "ready_local", factory_slug: "inmobiliaria-ruiz",
  site_manifest: { product_shell: "asesor", paginas: ["inicio", "propiedades", "contacto"] }, qa_report: { aprobado: true, revisado: "2026-12-22" },
};
const APROBACION = { approved_by: OPERADOR, reason: "QA revisado con el cliente en el primer meet de ajustes" };

test("el avance del factory sobre la orden de una cuenta en eliminación responde como una orden que no existe y no guarda nada (HPY-216)", async () => {
  // La sonda: antes, con la cuenta en eliminación, el avance respondía 200 y la orden quedaba ready_local con su manifiesto y su QA.
  const inexistente = await leida(await rutasDeLaOrden().avanzar(AVANCE, { orderId: OTRA_ORDEN }));
  assert.deepEqual(inexistente, { status: 404, cuerpo: { ok: false, error: "order_not_found" } });
  for (const [orden, cuerpo] of [
    [{ fulfillment_status: "designing" }, AVANCE],
    // De organización: la cuenta que se pregunta es la de quien contrató el plan, no el sujeto del sitio.
    [{ fulfillment_status: "ready_for_factory", subject_type: "organization", subject_id: ORGANIZACION_DE_LA_ORDEN }, { status: "designing" }],
    // Sin pagar o en un estado del que no se puede pasar: tampoco dice que existe (sin la revisión, 409).
    [{ fulfillment_status: "designing", payment_status: "canceled" }, AVANCE],
    [{ fulfillment_status: "active" }, { status: "blocked", reason: "sin_contenido" }],
  ]) {
    const r = rutasDeLaOrden({ cuenta: "eliminada", orden });
    assert.deepEqual(await leida(await r.avanzar(cuerpo)), inexistente, JSON.stringify(orden));
    assert.deepEqual(r.escrituras, [], "ni la orden ni su bitácora");
    assert.deepEqual(preguntasPorLaCuenta(r), SOLO_QUIEN_CONTRATO);
  }
  // Restaurada la cuenta (su fila de cuentas_en_eliminacion se borra), el mismo avance se guarda como siempre.
  const restaurada = rutasDeLaOrden({ cuenta: "viva", orden: { fulfillment_status: "designing" } });
  assert.deepEqual(await leida(await restaurada.avanzar(AVANCE)), { status: 200, cuerpo: { ok: true, status: "ready_local" } });
  assert.deepEqual(restaurada.escrituras.map((e) => e.escritura), ["PATCH site_orders", "POST site_order_events"]);
  const [guardado, bitacora] = restaurada.escrituras;
  assert.deepEqual(guardado.filtros, { id: `eq.${ORDEN}` });
  assert.deepEqual({ ...guardado.cuerpo, updated_at: "(la hora)" }, {
    fulfillment_status: "ready_local", factory_slug: "inmobiliaria-ruiz", site_manifest: AVANCE.site_manifest, qa_report: AVANCE.qa_report,
    blocked_reason: null, updated_at: "(la hora)",
  });
  assert.deepEqual(bitacora.cuerpo, {
    site_order_id: ORDEN, source: "factory", event_type: "factory.ready_local", payload: { factory_slug: "inmobiliaria-ruiz", reason: null },
  });
});

test("si la base no puede decir si la cuenta está en eliminación, el avance es 503 y no se guarda (falla cerrado)", async () => {
  const r = rutasDeLaOrden({ cuenta: "sin_respuesta", orden: { fulfillment_status: "designing" } });
  assert.deepEqual(await leida(await r.avanzar(AVANCE)), { status: 503, cuerpo: { ok: false, error: "account_status_unavailable" } });
  assert.deepEqual(r.escrituras, []);
});

test("la publicación del sitio de una cuenta en eliminación no se aprueba: 404 como una orden que no existe, sin escribir nada (HPY-216)", async () => {
  // La sonda: antes, con la cuenta en eliminación, la aprobación respondía 200 y la orden quedaba release_approved.
  const inexistente = await leida(await rutasDeLaOrden().aprobar(APROBACION, { orderId: OTRA_ORDEN }));
  assert.deepEqual(inexistente, { status: 404, cuerpo: { ok: false, error: "order_not_found" } });
  for (const orden of [
    { fulfillment_status: "ready_local" },
    { fulfillment_status: "ready_local", subject_type: "organization", subject_id: ORGANIZACION_DE_LA_ORDEN },
    // Ni si está lista ni si tiene su evidencia (sin la revisión, 409).
    { fulfillment_status: "ready_local", payment_status: "refunded" },
    { fulfillment_status: "ready_local", qa_report: null },
  ]) {
    const r = rutasDeLaOrden({ cuenta: "eliminada", orden });
    assert.deepEqual(await leida(await r.aprobar(APROBACION)), inexistente, JSON.stringify(orden));
    assert.deepEqual(r.escrituras, [], "ni la aprobación ni su bitácora");
    assert.deepEqual(preguntasPorLaCuenta(r), SOLO_QUIEN_CONTRATO);
  }
  // Restaurada la cuenta, la misma orden se aprueba como siempre.
  const restaurada = rutasDeLaOrden({ cuenta: "viva", orden: { fulfillment_status: "ready_local" } });
  assert.deepEqual(await leida(await restaurada.aprobar(APROBACION)), { status: 200, cuerpo: { ok: true, status: "release_approved" } });
  assert.deepEqual(restaurada.escrituras.map((e) => e.escritura), ["PATCH site_orders", "POST site_order_events"]);
  const [aprobada, bitacora] = restaurada.escrituras;
  assert.deepEqual(aprobada.filtros, { id: `eq.${ORDEN}` });
  assert.equal(aprobada.cuerpo.fulfillment_status, "release_approved");
  assert.equal(aprobada.cuerpo.release_approved_by, OPERADOR);
  assert.deepEqual(bitacora.cuerpo, { site_order_id: ORDEN, source: "operator", event_type: "release.approved", payload: APROBACION });
});

test("si la base no puede decir si la cuenta está en eliminación, la aprobación es 503 y no se aprueba (falla cerrado)", async () => {
  const r = rutasDeLaOrden({ cuenta: "sin_respuesta", orden: { fulfillment_status: "ready_local" } });
  assert.deepEqual(await leida(await r.aprobar(APROBACION)), { status: 503, cuerpo: { ok: false, error: "account_status_unavailable" } });
  assert.deepEqual(r.escrituras, []);
});

test("provision no crea el sitio de una cuenta en eliminación ni entrega la llave del que ya tiene: 404 como una orden que no existe (HPY-216)", async () => {
  // La sonda: antes, la orden aprobada de una cuenta en eliminación sólo no se provisionaba porque el PGRST201 daba 404 a toda orden.
  const inexistente = await leida(await rutasDeLaOrden().provisionar({ orderId: OTRA_ORDEN }));
  assert.deepEqual(inexistente, { status: 404, cuerpo: { ok: false, error: "order_not_found" } });
  for (const orden of [
    // Aprobada: sin la revisión, el sitio activo con una llave nueva.
    {},
    { subject_type: "organization", subject_id: ORGANIZACION_DE_LA_ORDEN },
    // A medio provisionar, con su sitio ya creado: sin la revisión, la llave de ese sitio (la respuesta idempotente).
    { fulfillment_status: "provisioning", user_site_id: SITIO_EXISTENTE },
    // Sin pagar o sin aprobar: tampoco dice que existe (sin la revisión, 409).
    { payment_status: "canceled" },
    { fulfillment_status: "ready_local" },
  ]) {
    const r = rutasDeLaOrden({ cuenta: "eliminada", orden });
    assert.deepEqual(await leida(await r.provisionar()), inexistente, JSON.stringify(orden));
    assert.deepEqual(r.escrituras, [], "ni el sitio, ni su llave, ni sus fuentes de inventario, ni la orden, ni su bitácora");
    assert.ok(!r.llamadas.some((l) => l.tabla === "user_sites"), "ni se lee la llave del sitio que ya tiene");
    assert.deepEqual(preguntasPorLaCuenta(r), SOLO_QUIEN_CONTRATO);
  }
  // Restaurada la cuenta, la misma orden entrega su sitio tal cual.
  const restaurada = rutasDeLaOrden({ cuenta: "viva", orden: { fulfillment_status: "provisioning", user_site_id: SITIO_EXISTENTE } });
  assert.deepEqual(await leida(await restaurada.provisionar()), {
    status: 200, cuerpo: { ok: true, site_id: SITIO_EXISTENTE, status: "active", cbf_api_key: LLAVE_DEL_SITIO_EXISTENTE, idempotent: true },
  });
  assert.deepEqual(restaurada.escrituras, []);
});

test("si la base no puede decir si la cuenta está en eliminación, provision es 503: ni crea el sitio ni lee su llave (falla cerrado)", async () => {
  for (const orden of [{}, { fulfillment_status: "provisioning", user_site_id: SITIO_EXISTENTE }]) {
    const r = rutasDeLaOrden({ cuenta: "sin_respuesta", orden });
    assert.deepEqual(await leida(await r.provisionar()), { status: 503, cuerpo: { ok: false, error: "account_status_unavailable" } }, JSON.stringify(orden));
    assert.deepEqual(r.escrituras, []);
    assert.ok(!r.llamadas.some((l) => l.tabla === "user_sites"));
  }
});

test("provision crea el sitio de una orden aprobada de una cuenta viva con el intake al que apunta la orden (antes, el PGRST201 daba 404 a toda orden)", async () => {
  const r = rutasDeLaOrden({ orden: { subject_type: "organization", subject_id: ORGANIZACION_DE_LA_ORDEN } });
  const { status, cuerpo } = await leida(await r.provisionar());
  assert.equal(status, 200);
  assert.match(cuerpo.cbf_api_key, /^cbf_live_[A-Za-z0-9_-]{43}$/, "una llave nueva, con la forma que acepta el disparador de la Suite");
  assert.deepEqual(cuerpo, { ok: true, site_id: SITIO_NUEVO, status: "active", cbf_api_key: cuerpo.cbf_api_key });
  assert.match(r.llamadas.find((l) => l.tabla === "site_orders").select, /project_intakes!site_orders_project_intake_fkey\(company_name,vision_brief\)/);
  assert.deepEqual(r.escrituras.map((e) => e.escritura), [
    "PATCH site_orders", "POST site_order_events", "POST user_sites", "POST site_inventory_sources", "PATCH site_orders", "POST site_order_events",
  ]);
  const [provisionando, , alta, fuentes, activa, provisionado] = r.escrituras;
  assert.deepEqual(provisionando.filtros, { id: `eq.${ORDEN}`, fulfillment_status: "eq.release_approved" });
  assert.equal(provisionando.cuerpo.fulfillment_status, "provisioning");
  assert.deepEqual(alta.cuerpo, {
    user_id_supabase: QUIEN_CONTRATO, organization_id: ORGANIZACION_DE_LA_ORDEN, site_order_id: ORDEN, factory_slug: "inmobiliaria-ruiz",
    site_name: "Inmobiliaria Ruiz", subdomain: "inmobiliaria-ruiz", cbf_api_key: cuerpo.cbf_api_key, is_active: true, lifecycle_status: "active",
    platform_config: { product_shell: "asesor", order_id: ORDEN }, theme_config: {},
    seo_config: { title: "Inmobiliaria Ruiz", description: VISION_DEL_INTAKE },
  });
  assert.deepEqual(fuentes.cuerpo, [
    { site_id: SITIO_NUEVO, user_id: QUIEN_CONTRATO, source_type: "owner", enabled: true },
    { site_id: SITIO_NUEVO, user_id: AGENTE_DE_LA_ORGANIZACION, source_type: "managed_agent", enabled: true },
    { site_id: SITIO_NUEVO, user_id: MIEMBRO_DE_LA_ORGANIZACION, source_type: "authorized_member", enabled: true },
  ]);
  assert.equal(activa.cuerpo.fulfillment_status, "active");
  assert.equal(activa.cuerpo.user_site_id, SITIO_NUEVO);
  assert.deepEqual(provisionado.cuerpo, { site_order_id: ORDEN, source: "cbf", event_type: "site.provisioned", payload: { site_id: SITIO_NUEVO } });
});

test("una orden que no se pudo leer no es una que no existe: 500 query_failed en las tres rutas, sin preguntar por la cuenta ni escribir", async () => {
  for (const [nombre, pedirla] of [
    ["progress", (r) => r.avanzar(AVANCE)], ["release-approval", (r) => r.aprobar(APROBACION)], ["provision", (r) => r.provisionar()],
  ]) {
    const r = rutasDeLaOrden({ fallaLectura: true });
    assert.deepEqual(await leida(await pedirla(r)), { status: 500, cuerpo: { ok: false, error: "query_failed" } }, nombre);
    assert.deepEqual(preguntasPorLaCuenta(r), [], nombre);
    assert.deepEqual(r.escrituras, [], nombre);
  }
});

test("cada ruta pide su llave: sin ella, o con la de otra ruta, 401 sin leer la orden ni preguntar por la cuenta", async () => {
  for (const [nombre, pedirla, ajena] of [
    ["progress", (r, llave) => r.avanzar(AVANCE, { llave }), LLAVES_INTERNAS.CBF_PROVISION_KEY],
    ["release-approval", (r, llave) => r.aprobar(APROBACION, { llave }), LLAVES_INTERNAS.CBF_FACTORY_STATUS_KEY],
    ["provision", (r, llave) => r.provisionar({ llave }), LLAVES_INTERNAS.CBF_FACTORY_STATUS_KEY],
  ]) {
    for (const llave of ["otra", ajena]) {
      const r = rutasDeLaOrden();
      assert.equal((await pedirla(r, llave)).status, 401, `${nombre} con ${llave}`);
      assert.deepEqual([r.llamadas, r.escrituras], [[], []], nombre);
    }
  }
});

test("toda ruta interna de una orden pregunta por la cuenta de quien contrató el plan, con las respuestas del factory (también una ruta nueva)", () => {
  const raiz = new URL("../app/api/internal/site-orders/", import.meta.url);
  const rutas = (carpeta) => readdirSync(carpeta, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? rutas(new URL(`${e.name}/`, carpeta)) : e.name === "route.ts" ? [new URL(e.name, carpeta)] : []);
  const encontradas = rutas(raiz).map((ruta) => ruta.href.slice(raiz.href.length)).sort();
  for (const conocida of ["factory", "progress", "provision", "release-approval"]) {
    assert.ok(encontradas.includes(`[orderId]/${conocida}/route.ts`), `${conocida} (encontradas: ${encontradas.join(", ")})`);
  }
  for (const ruta of rutas(raiz)) {
    const fuente = readFileSync(ruta, "utf8");
    const nombre = ruta.href.slice(raiz.href.length);
    assert.match(fuente, /cuentaDelSitioEliminada\(order\.purchaser_user_id\)/, `${nombre}: la cuenta de quien contrató el plan`);
    assert.match(fuente, /if \(eliminada\) return NextResponse\.json\(\{ ok: false, error: "order_not_found" \}, \{ status: 404 \}\);/, nombre);
    assert.match(fuente, /NextResponse\.json\(\{ ok: false, error: "account_status_unavailable" \}, \{ status: 503 \}\)/, nombre);
  }
});
