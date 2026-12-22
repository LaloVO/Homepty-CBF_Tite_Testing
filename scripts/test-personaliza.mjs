import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { createClient } from "@supabase/supabase-js";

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
 *   que la función rechaza, o manda un campo con otro nombre, una prueba falla.
 * - En los registros nunca va el token ni un dato personal.
 *
 * Corre las rutas y la página reales con lib/personaliza real y el constructor real de supabase-js (PostgREST y Storage). Sólo son de
 * mentira el transporte (la base) y, en la página, el formulario del navegador (se revisa qué recibe). Sin .env, credenciales, base ni red.
 */

const PROYECTO = "https://fixture.supabase.co";
const ORDEN = "3f1d2c4b-5a69-4e7d-8c1b-2a3e4f5d6c7b";
const OTRA_ORDEN = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d";
// Con la forma de uno de verdad (32 bytes en base64url), armado aquí: ningún token real.
const TOKEN = "kV3n_Qp8rT2sXw9yZa1bC4dE5fG6hJ7kL0mN2oP3qR4";
const TOKEN_USADO = "U".repeat(43);
const TOKEN_VENCIDO = "V".repeat(43);
const TOKEN_CAIDA = "C".repeat(43);
const PRELLENADO = {
  company_name: "Inmobiliaria Ruiz Saltillo",
  location: "Saltillo, Coahuila",
  services: ["Valuación", "Legales"],
  visual_reference_slugs: ["frank-co", "no valida!", "frank-co", "plantilla-retirada"],
  contact: { name: "Ruth Ruiz", email: "ruth@ejemplo.mx", phone: "+52 844 123 4567" },
};

// ── Cargar los módulos reales (TypeScript y TSX) con sus dependencias ────────────────────────────────────────────────────────────
const registros = [];
const consolaDePrueba = {
  error: (...a) => registros.push(a.map(String).join(" ")),
  warn: (...a) => registros.push(a.map(String).join(" ")),
  log: (...a) => registros.push(a.map(String).join(" ")),
};

function loadModule(relativePath, dependencies = {}) {
  const file = new URL(`../${relativePath}`, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: file.pathname,
  });
  const cargado = { exports: {} };
  vm.runInNewContext(outputText, {
    module: cargado, exports: cargado.exports, URL, crypto, Response, Headers, Promise,
    require: (name) => {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      if (name.startsWith("@/") || name.startsWith(".")) throw new Error(`${relativePath} pide ${name} y la prueba no lo dio`);
      return require(name);
    },
    process: { env: {} },
    console: consolaDePrueba,
  }, { filename: file.pathname });
  return cargado.exports;
}

const siteFiles = loadModule("lib/site-files.ts");
/** Lo que sale del vm trae el Object.prototype de su contexto: se compara por su contenido. */
const delMismoReino = (valor) => JSON.parse(JSON.stringify(valor));
const personaliza = loadModule("lib/personaliza.ts", { "@/lib/site-files": siteFiles });
const plantillas = loadModule("lib/templates.ts");

// ── La base de mentira: PostgREST (rpc) y Storage con el transporte de supabase-js ───────────────────────────────────────────────
const json = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } });
const abierto = (extra = {}) => ({ ok: true, order_id: ORDEN, plan_id: "asesor", subject_type: "user", expires_at: "2027-01-05T00:00:00Z", prefill: PRELLENADO, ...extra });

/**
 * `enlaces`: lo que responde `site_intake_open` por token (lo que no está, `invalid`, como la función). `funcionAusente`: la migración
 * todavía no está (PGRST202 en cada rpc; o sólo en las funciones de la lista). `envio(p_intake)`: lo que responde `site_intake_submit`
 * (por omisión, el oráculo del SQL; una `Response`, tal cual). `permisos`: los permisos de subida que cada orden ya gastó (en otra pestaña,
 * otra instancia de CBF u otro enlace de la orden). `existentes`: los objetos del bucket. `fallaFirma`: el bucket no firma la subida.
 * `fallaRevision`: el bucket no responde al preguntar si un objeto existe (HEAD 500).
 */
/** Por omisión, `site_intake_submit` responde lo que respondería el SQL (el oráculo de abajo) para la orden del enlace. */
const comoResponde = (p_intake) => {
  const r = comoLaFuncion(p_intake, ORDEN);
  return r.ok ? { ok: true, order_id: ORDEN, intake_id: "i-1" } : { ok: false, error: r.error };
};

/**
 * `site_intake_permitir_subida` como el SQL (sección 14 de la migración): el enlace con las reglas de `site_intake_open` (lo que no abre,
 * no permite; responde su error y nada más) y, si abre, el permiso contado por ORDEN: del 1 al 100 `ok`, el 101 en adelante `limit`.
 */
function comoPermite(enlace, usados) {
  if (!enlace?.ok) return { ok: false, error: enlace?.error ?? "invalid" };
  const n = usados.get(enlace.order_id) ?? 0;
  if (n >= 100) return { ok: false, error: "limit" };
  usados.set(enlace.order_id, n + 1);
  return { ok: true, order_id: enlace.order_id, remaining: 100 - n - 1 };
}

function base({ enlaces = {}, funcionAusente = false, envio = comoResponde, existentes = [], permisos = {}, fallaFirma = false, fallaRevision = false } = {}) {
  const llamadas = [];
  const usados = new Map(Object.entries(permisos));
  const fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const metodo = (init.method ?? "GET").toUpperCase();
    const cuerpo = typeof init.body === "string" && init.body ? JSON.parse(init.body) : undefined;
    if (u.pathname.startsWith("/rest/v1/rpc/")) {
      const funcion = u.pathname.slice("/rest/v1/rpc/".length);
      llamadas.push({ que: funcion, cuerpo });
      if (funcionAusente === true || (Array.isArray(funcionAusente) && funcionAusente.includes(funcion))) {
        return json({ code: "PGRST202", details: null, hint: null, message: `Could not find the function public.${funcion} in the schema cache` }, 404);
      }
      if (cuerpo.p_token === TOKEN_CAIDA) return json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
      if (funcion === "site_intake_open") return json(enlaces[cuerpo.p_token] ?? { ok: false, error: "invalid" });
      if (funcion === "site_intake_permitir_subida") return json(comoPermite(enlaces[cuerpo.p_token], usados));
      if (funcion === "site_intake_submit") {
        const enlace = enlaces[cuerpo.p_token];
        if (!enlace?.ok) return json(enlace ?? { ok: false, error: "invalid" });
        const respuesta = envio(cuerpo.p_intake);
        return respuesta instanceof Response ? respuesta : json(respuesta);
      }
    }
    if (u.pathname.startsWith("/storage/v1/object/upload/sign/site-intake-assets/")) {
      const objeto = decodeURIComponent(u.pathname.slice("/storage/v1/object/upload/sign/site-intake-assets/".length));
      llamadas.push({ que: "firma", objeto });
      if (fallaFirma) return json({ statusCode: "500", error: "internal", message: "boom" }, 500);
      return json({ url: `/object/upload/sign/site-intake-assets/${objeto}?token=firma-de-prueba` });
    }
    if (metodo === "HEAD" && u.pathname.startsWith("/storage/v1/object/site-intake-assets/")) {
      const objeto = decodeURIComponent(u.pathname.slice("/storage/v1/object/site-intake-assets/".length));
      llamadas.push({ que: "existe", objeto });
      if (fallaRevision) return new Response(null, { status: 500 });
      return new Response(null, { status: existentes.includes(objeto) ? 200 : 404 });
    }
    llamadas.push({ que: "otra", metodo, ruta: u.pathname });
    return json({ message: `inesperado ${metodo} ${u.pathname}` }, 500);
  };
  const client = createClient(PROYECTO, "llave-de-servicio-de-prueba", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch },
  });
  const servidor = loadModule("lib/personaliza-server.ts", { "@/lib/supabase": { supabase: client, supabaseUrl: PROYECTO }, "@/lib/personaliza": personaliza });
  const dependencias = { "next/server": { NextResponse }, "@/lib/personaliza": personaliza, "@/lib/personaliza-server": servidor };
  return {
    llamadas,
    servidor,
    enviar: loadModule("app/api/personaliza/route.ts", dependencias).POST,
    subidas: loadModule("app/api/personaliza/subidas/route.ts", dependencias).POST,
  };
}

const pedir = (handler, cuerpo) =>
  handler(new Request("https://sites.homepty.com/api/personaliza", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo),
  }));

const ENLACES = {
  [TOKEN]: abierto(),
  [TOKEN_USADO]: { ok: false, error: "used" },
  [TOKEN_VENCIDO]: { ok: false, error: "expired" },
};

// ── El oráculo: lo que `site_intake_submit` hace con p_intake, leído del SQL de la migración ────────────────────────────────────
/** `#>` / `->`: undefined si la clave no está (SQL NULL); `null` si está con JSON null (jsonb 'null', que `coalesce` no reemplaza). */
const ruta = (objeto, ...claves) => claves.reduce((o, k) => (o !== null && typeof o === "object" && !Array.isArray(o) ? o[k] : undefined), objeto);
/** `#>>` / `->>`: el texto del valor (un número o un objeto, como JSON); SQL NULL si no está o es JSON null. */
const texto = (v) => (v === undefined || v === null ? null : typeof v === "string" ? v : JSON.stringify(v));
const btrim = (s) => s.replace(/^ +| +$/g, ""); // btrim(text) de Postgres sólo quita espacios
const caracteres = (s) => [...s].length;
const left = (s, n) => (s === null ? null : [...s].slice(0, n).join(""));
const nullif = (s) => (s === "" ? null : s);
const opcional = (v, n) => left(nullif(btrim(texto(v) ?? "")), n);
const sinNulos = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));
const coalesceArreglo = (v) => (v === undefined ? [] : v);

function comoLaFuncion(p, orden) {
  if (p === null || typeof p !== "object" || Array.isArray(p)) return { error: "invalid_payload" };
  const company = btrim(texto(ruta(p, "business", "company_name")) ?? "");
  const vision = btrim(texto(ruta(p, "vision")) ?? "");
  const colors = coalesceArreglo(ruta(p, "brand", "colors"));
  const refs = coalesceArreglo(ruta(p, "brand", "reference_urls"));
  const refPaths = coalesceArreglo(ruta(p, "brand", "reference_paths"));
  const logo = nullif(btrim(texto(ruta(p, "brand", "logo_path")) ?? ""));
  const slugs = coalesceArreglo(ruta(p, "reference_slugs"));
  if (caracteres(company) < 2 || caracteres(company) > 200) return { error: "company_name" };
  if (caracteres(vision) < 20 || caracteres(vision) > 6000) return { error: "vision" };
  if (!Array.isArray(colors) || colors.length > 12 || colors.some((c) => typeof c !== "string" || !/^#[0-9A-Fa-f]{6}$/.test(c))) return { error: "colors" };
  if (!Array.isArray(refs) || refs.length > 30 || refs.some((r) => typeof r !== "string" || !/^https:\/\//.test(r) || caracteres(r) > 500)) return { error: "reference_urls" };
  if (!Array.isArray(slugs) || slugs.length > 30 || slugs.some((s) => typeof s !== "string" || !/^[a-z0-9][a-z0-9-]{0,80}$/.test(s))) return { error: "reference_slugs" };
  if (!Array.isArray(refPaths) || refPaths.length > 30) return { error: "reference_paths" };
  for (const path of [...refPaths.map(texto), ...(logo !== null ? [logo] : [])]) {
    if (path === null || !new RegExp(`^${orden}/[A-Za-z0-9._-]{1,200}$`).test(path)) return { error: "files" };
  }
  return {
    ok: true,
    fila: {
      template_slug: texto(slugs[0]),
      project_type: opcional(ruta(p, "project_type"), 80),
      company_name: company,
      website: opcional(ruta(p, "brand", "website"), 500),
      instagram: opcional(ruta(p, "brand", "instagram"), 200),
      logo_url: logo,
      brand_colors: colors,
      reference_urls: [...refs, ...refPaths],
      business_info: sinNulos({
        location: opcional(ruta(p, "business", "location"), 300),
        services: opcional(ruta(p, "business", "services"), 2000),
        team_size: opcional(ruta(p, "business", "team_size"), 40),
        meet_availability: opcional(ruta(p, "meet", "availability"), 1000),
      }),
      vision_brief: vision,
      contact: sinNulos({
        name: opcional(ruta(p, "contact", "name"), 200),
        email: opcional(ruta(p, "contact", "email"), 320),
        phone: opcional(ruta(p, "contact", "phone"), 40),
        whatsapp: opcional(ruta(p, "contact", "whatsapp"), 40),
      }),
    },
  };
}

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
  const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.match(scripts["test:personaliza"], /scripts\/test-personaliza\.mjs/);
  assert.match(scripts["test:personaliza"], /scripts\/test-landing-precio\.mjs/);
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
