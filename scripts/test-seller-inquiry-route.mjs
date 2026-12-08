import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { createClient } from "@supabase/supabase-js";

const require = createRequire(import.meta.url);
const { NextRequest, NextResponse } = require("next/server");

/*
 * HPY-195 (DISENO D7; owner, entradas 16-18, 111 y la decisión del 2026-10-13). Por qué importa:
 * - El asesor, el sitio, su organización y el origen de una captación salen del token del sitio, nunca del cuerpo: un sitio no puede dejar
 *   captaciones a nombre de otro asesor ni hacerlas pasar por otro sitio o por Homepty.com (la Suite decide con ellos quién la ve y la atiende).
 * - El aviso de privacidad aceptado, la hora en que se aceptó (la de CBF) y los canales que el propietario autorizó viajan en el mismo POST; un
 *   consentimiento mal formado o un «no acepto» no deja captación. Mientras los sitios publicados no lo manden, una captación sin él se registra
 *   sin columnas de consentimiento (la Suite no contacta a quien no autorizó; DISENO D4).
 * - La captación y sus hijas se escriben en UNA llamada a la base (`cbf_registrar_captacion`): desde HPY-195 la base avisa al asesor y despierta
 *   a su agente al registrarla, así que una captación a medias o deshecha no puede existir ni un instante.
 * - El tope por sitio lo decide la base bajo el candado del sitio (`PT429`): CBF responde 429 con su texto y no escribe nada más.
 * - `/leads` con `lead_kind=seller` arma la misma captación (los propietarios van a /requests/vendedores, no a /requests) y responde con la
 *   misma forma de antes, para que el formulario publicado del shell de sitios no se rompa.
 * - `/leads` de compra o renta: su aviso al asesor ahora sí se guarda (`notifications.entity_id` es uuid; con el id numérico de la solicitud la
 *   notificación fallaba siempre) y el tope también lo corta.
 * - `/leads` de compra o renta (IMPL-CBF-2; owner, entrada 111): el aviso de privacidad, el consentimiento expreso y los canales del embudo
 *   viajan en el mismo POST, como en la captación; CBF guarda la versión, su hora (la de CBF) y los canales en el lead, en la misma llamada que
 *   lo registra con sus documentos (`cbf_registrar_lead`). Un «no acepto» o un aviso desconocido no deja lead; un sitio de antes, sin el aviso,
 *   sigue registrando sin recibo hasta el cierre. Un error de la base no llega al sitio con su texto.
 *
 * Corren las rutas reales con lib/seller-inquiry, lib/seller-inquiry-server, lib/site-files, lib/site-files-server y lib/lead-operation reales
 * y el constructor de consultas real de supabase-js. Sólo son de mentira la autenticación del sitio (un módulo que devuelve su contexto) y el
 * transporte: ningún .env, credencial, base ni servidor.
 */

const PROYECTO = "https://fixture.supabase.co";
const SITIO = "52a40ed8-afe3-4a9a-976c-735d2ae93406";
const OTRO_SITIO = "9b2f6c1e-0000-4000-8000-0000000000aa";
const ASESOR = "6f1c0d3e-0000-4000-8000-0000000000a5";
const OTRO_ASESOR = "6f1c0d3e-0000-4000-8000-0000000000b6";
const ORGANIZACION = "0c0a0000-0000-4000-8000-00000000000c";
const CAPTACION = "7c1d0000-0000-4000-8000-000000000195";
const SOLICITUD = 7001;
const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const RUTA_FOTO = `sitios/${SITIO}/${UUID}/sala.jpg`;
const RUTA_DOC = `sitios/${SITIO}/${UUID}/escritura.pdf`;
const AVISO = "homepty-privacy-2026-09-06";

function loadModule(relativePath, dependencies) {
  const file = new URL(`../${relativePath}`, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const module = { exports: {} };
  vm.runInNewContext(outputText, {
    module, exports: module.exports, URL, Date,
    require: (name) => dependencies[name] ?? require(name),
    process: { env: {} },
    console: { error() {}, warn() {}, log() {} },
  }, { filename: file.pathname });
  return module.exports;
}

const json = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } });

/**
 * La base vista por CBF. `rpc`: "ok", "tope" (la base responde PT429), "amenidad" (23503 de `id_amenidad`) o "falla" (otro error).
 * `lead`: "ok", "tope" (el tope de la base rechaza el lead de `cbf_registrar_lead`) o "falla". Anota cada petición.
 */
function base({ rpc = "ok", lead = "ok", operacion = true } = {}) {
  const peticiones = [];
  const client = createClient(PROYECTO, "fixture-service-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (url, init = {}) => {
      const query = new URL(url);
      const metodo = (init.method ?? "GET").toUpperCase();
      if (query.pathname.startsWith("/storage/v1/object/")) {
        peticiones.push({ metodo, objeto: decodeURIComponent(query.pathname.slice("/storage/v1/object/".length)) });
        return new Response(null, { status: metodo === "HEAD" ? 200 : 405 });
      }
      const partes = query.pathname.split("/");
      const tabla = partes.at(-2) === "rpc" ? `rpc/${partes.at(-1)}` : partes.at(-1);
      const cuerpo = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
      peticiones.push({ metodo, tabla, cuerpo, params: Object.fromEntries(query.searchParams) });
      if (metodo === "GET" && tabla === "accionespropiedades") {
        return json(operacion ? [{ id_accion_propiedad: Number(query.searchParams.get("id_accion_propiedad")?.slice(3)) }] : []);
      }
      if (metodo === "GET") return json([]);
      if (tabla === "rpc/cbf_registrar_captacion") {
        if (rpc === "tope") return json({ code: "PT429", message: "Recibimos muchas solicitudes desde este sitio; intenta más tarde.", details: "tope_por_sitio", hint: null }, 429);
        if (rpc === "amenidad") {
          return json({ code: "23503", message: 'insert or update on table "seller_inquiry_amenidades" violates foreign key constraint "seller_inquiry_amenidades_id_amenidad_fkey"', details: "Key is not present in table \"amenidades\".", hint: null }, 409);
        }
        if (rpc === "falla") return json({ code: "57014", message: "canceling statement due to statement timeout", details: null, hint: null }, 500);
        return json(CAPTACION);
      }
      if (tabla === "rpc/cbf_registrar_lead") {
        if (lead === "tope") return json({ code: "PT429", message: "Recibimos muchas solicitudes desde este sitio; intenta más tarde.", details: "tope_por_sitio", hint: null }, 429);
        if (lead === "falla") return json({ code: "23514", message: 'new row for relation "solicitudes" violates check constraint "solicitudes_aviso_chk"', details: null, hint: null }, 400);
        return json(SOLICITUD);
      }
      if (metodo === "POST" && tabla === "notifications") return new Response(null, { status: 201 });
      return json({ code: "fixture", message: `unexpected ${metodo} ${tabla}` }, 500); // la prueba lo ve en la lista de escrituras
    } },
  });
  return { client, peticiones };
}

function rutas(opciones = {}) {
  const { client, peticiones } = base(opciones);
  const contexto = { siteId: SITIO, userId: ASESOR, organizationId: ORGANIZACION, accessBasis: "legacy_grant" };
  const supabase = { supabase: client, supabaseUrl: PROYECTO };
  const siteFiles = loadModule("lib/site-files.ts", {});
  const siteFilesServer = loadModule("lib/site-files-server.ts", { "@/lib/supabase": supabase });
  const sellerInquiry = loadModule("lib/seller-inquiry.ts", {});
  const leadOperation = loadModule("lib/lead-operation.ts", {});
  const servidor = loadModule("lib/seller-inquiry-server.ts", {
    "@/lib/seller-inquiry": sellerInquiry, "@/lib/site-files": siteFiles, "@/lib/site-files-server": siteFilesServer, "@/lib/supabase": supabase,
  });
  const auth = { authMiddleware: async () => contexto, getInventoryUserIds: async () => [ASESOR] };
  const captaciones = loadModule("app/api/cbf/seller-inquiries/route.ts", {
    "next/server": { NextRequest, NextResponse }, "@/lib/auth": auth, "@/lib/seller-inquiry-server": servidor,
  });
  const leads = loadModule("app/api/cbf/leads/route.ts", {
    "next/server": { NextRequest, NextResponse }, "@/lib/auth": auth, "@/lib/lead-operation": leadOperation, "@/lib/seller-inquiry": sellerInquiry,
    "@/lib/seller-inquiry-server": servidor, "@/lib/site-files": siteFiles, "@/lib/site-files-server": siteFilesServer, "@/lib/supabase": supabase,
  });
  const enviar = (POST, ruta, cuerpo) => POST(new NextRequest(`https://sites.example.test/api/cbf/${ruta}`, {
    method: "POST",
    headers: { Authorization: "Bearer cbf_live_fixture", "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo),
  }));
  const escrituras = () => peticiones.filter((p) => p.metodo !== "GET" && p.metodo !== "HEAD").map((p) => `${p.metodo} ${p.tabla}`);
  const llamada = () => peticiones.find((p) => p.tabla === "rpc/cbf_registrar_captacion")?.cuerpo;
  const delLead = () => peticiones.find((p) => p.tabla === "rpc/cbf_registrar_lead")?.cuerpo;
  return {
    peticiones, escrituras, llamada, delLead,
    captacion: (cuerpo) => enviar(captaciones.POST, "seller-inquiries", cuerpo),
    lead: (cuerpo) => enviar(leads.POST, "leads", cuerpo),
  };
}

const CONTACTO = { nombre_completo: "Propietaria de Prueba", email: "Prueba@Example.test", telefono: "8440000000" };
const CONSENTIMIENTO = { aviso_version: AVISO, acepta_aviso: true, canales: ["whatsapp", "email", "email"] };

test("captación del sitio: asesor, sitio, organización y origen salen del token; el aviso, su hora y los canales, del mismo POST", async () => {
  const api = rutas();
  const antes = Date.now();
  const respuesta = await api.captacion({
    ...CONTACTO, id_tipo_accion: 1, consentimiento: CONSENTIMIENTO,
    // Lo que un sitio no decide, aunque lo mande:
    advisor_user_id: OTRO_ASESOR, source_site_id: OTRO_SITIO, organization_id: "otra", origen: "homepty_com",
    aviso_version: "inventada", aviso_aceptado_en: "2020-01-01T00:00:00.000Z", canales_autorizados: ["fax"], status: "completada",
    imagenes: [{ path: RUTA_FOTO, nombre_imagen: "sala.jpg" }],
    documentos: [{ path: RUTA_DOC, nombre_documento: "Escritura pública", required: false }],
    amenidades: [3],
  });
  assert.equal(respuesta.status, 201);
  assert.deepEqual(await respuesta.json(), { success: true, data: { id: CAPTACION } });
  assert.deepEqual(api.escrituras(), ["POST rpc/cbf_registrar_captacion"], "una sola escritura: la captación entera en una transacción de la base");
  const { p_captacion: fila, p_imagenes, p_documentos, p_amenidades } = api.llamada();
  assert.equal(fila.advisor_user_id, ASESOR, "el titular del sitio, nunca el del cuerpo");
  assert.equal(fila.source_site_id, SITIO);
  assert.equal(fila.organization_id, ORGANIZACION);
  assert.equal(fila.origen, "cbf_satellite");
  assert.equal(fila.aviso_version, AVISO);
  assert.deepEqual(fila.canales_autorizados, ["email", "whatsapp"], "sin repetidos y en orden fijo");
  const aceptado = Date.parse(fila.aviso_aceptado_en);
  assert.ok(aceptado >= antes && aceptado <= Date.now(), "la hora de CBF, no la que mandó el navegador");
  assert.equal(fila.status, undefined, "el estado lo pone la base");
  assert.equal(fila.email, "prueba@example.test");
  assert.deepEqual(p_imagenes, [{ image_url: `${PROYECTO}/storage/v1/object/public/seller-inquiry-images/${RUTA_FOTO}`, nombre_imagen: "sala.jpg", orden: 0 }]);
  assert.deepEqual(p_documentos, [{ file_url: `${PROYECTO}/storage/v1/object/public/seller-inquiry-docs/${RUTA_DOC}`, nombre_documento: "Escritura pública", required: false }]);
  assert.deepEqual(p_amenidades, [3]);
  assert.deepEqual(api.peticiones.filter((p) => p.metodo === "HEAD").map((p) => p.objeto),
    [`seller-inquiry-images/${RUTA_FOTO}`, `seller-inquiry-docs/${RUTA_DOC}`], "cada archivo se verificó antes de escribir");
});

test("captación del sitio (cierre de D7): sin el aviso aceptado no hay captación ni llega a la base", async () => {
  const api = rutas();
  const respuesta = await api.captacion({ ...CONTACTO });
  assert.equal(respuesta.status, 400);
  assert.deepEqual(await respuesta.json(), { error: "Para enviar la solicitud hace falta aceptar el aviso de privacidad (consentimiento.acepta_aviso)" });
  assert.deepEqual(api.escrituras(), []);
});

test("captación del sitio: un consentimiento que no es un sí no deja captación ni llega a la base", async () => {
  const casos = [
    ["no aceptó", { ...CONSENTIMIENTO, acepta_aviso: false }],
    ["aceptación como texto", { ...CONSENTIMIENTO, acepta_aviso: "true" }],
    ["aviso desconocido", { ...CONSENTIMIENTO, aviso_version: "aviso-viejo" }],
    ["canal desconocido", { ...CONSENTIMIENTO, canales: ["sms"] }],
    ["canales sin lista", { ...CONSENTIMIENTO, canales: "email" }],
    ["no es objeto", "acepto"],
  ];
  for (const [caso, consentimiento] of casos) {
    const api = rutas();
    const respuesta = await api.captacion({ ...CONTACTO, consentimiento });
    assert.equal(respuesta.status, 400, caso);
    assert.deepEqual(api.escrituras(), [], `${caso}: nada se escribe`);
  }
});

test("captación del sitio: el tope de la base es un 429 con su texto; una amenidad fuera del catálogo, 400; otra falla, 500", async () => {
  for (const [rpc, status, error] of [
    ["tope", 429, "Recibimos muchas solicitudes desde este sitio; intenta más tarde."],
    ["amenidad", 400, "Alguna amenidad no está en el catálogo"],
    ["falla", 500, "No fue posible registrar la captación"],
  ]) {
    const api = rutas({ rpc });
    const respuesta = await api.captacion({ ...CONTACTO, consentimiento: CONSENTIMIENTO, amenidades: [999] });
    assert.equal(respuesta.status, status, rpc);
    assert.deepEqual(await respuesta.json(), { error }, rpc);
    assert.deepEqual(api.escrituras(), ["POST rpc/cbf_registrar_captacion"], `${rpc}: nada más se escribe (ni un borrado de compensación)`);
  }
});

test("captación del sitio: una operación fuera del catálogo se rechaza antes de escribir", async () => {
  const api = rutas({ operacion: false });
  const respuesta = await api.captacion({ ...CONTACTO, id_tipo_accion: 99, consentimiento: CONSENTIMIENTO });
  assert.equal(respuesta.status, 400);
  assert.deepEqual(api.escrituras(), []);
});

test("/leads con lead_kind=seller: arma la misma captación (no una solicitud) y responde con la forma de antes", async () => {
  const api = rutas();
  const respuesta = await api.lead({
    lead_kind: "seller", ...CONTACTO, tipo_operacion: "compra", tipo_propiedad: "Casa en esquina", zonas_especificas: "Centro",
    estilo_vida_descripcion: "Tres recámaras y jardín", documentos_urls: {},
    consent: { version: "site-shell-1.1", acceptedAt: "2020-01-01T00:00:00.000Z" },
  });
  assert.equal(respuesta.status, 201);
  assert.deepEqual(await respuesta.json(), {
    success: true, message: "Captación de propietario registrada",
    data: { id: CAPTACION, nombre_contacto: CONTACTO.nombre_completo, correo_contacto: "prueba@example.test" },
  });
  assert.deepEqual(api.escrituras(), ["POST rpc/cbf_registrar_captacion"],
    "ni solicitudes, ni el aviso «Propiedad para captación»: la captación avisa al asesor desde la base");
  const fila = api.llamada().p_captacion;
  assert.equal(fila.advisor_user_id, ASESOR);
  assert.equal(fila.source_site_id, SITIO);
  assert.equal(fila.origen, "cbf_satellite");
  assert.equal(fila.id_tipo_propiedad, 1);
  assert.equal(fila.referencias, "Centro");
  assert.equal(fila.descripcion_propiedad, "Tres recámaras y jardín");
  assert.equal(fila.id_tipo_accion, undefined, "el shell no pregunta la operación al propietario: no se inventa venta");
  assert.equal(fila.aviso_version, "site-shell-1.1", "la casilla del aviso del shell");
  assert.deepEqual(fila.canales_autorizados, [], "el shell no pide autorización por canal");
});

test("/leads con lead_kind=seller: un tipo que el catálogo no conoce queda sin tipo (nunca Casa por omisión)", async () => {
  const api = rutas();
  assert.equal((await api.lead({ lead_kind: "seller", ...CONTACTO, tipo_propiedad: "Rancho", consent: { version: "site-shell-1.1" } })).status, 201);
  assert.equal(Object.hasOwn(api.llamada().p_captacion, "id_tipo_propiedad"), false);
});

test("/leads con lead_kind=seller: ficha, demostración o documentos de lead se rechazan sin escribir nada", async () => {
  for (const [caso, campos] of [
    ["ligada a una ficha", { id_propiedad: 5 }],
    ["id_propiedad inválido", { id_propiedad: "x" }],
    ["demostración", { is_demo: true }],
    ["documentos de lead", { documentos: { identificacion: `sitios/${SITIO}/${UUID}/ine.pdf` } }],
    ["URLs de un sitio anterior", { documentos_urls: { escritura: `${PROYECTO}/storage/v1/object/public/documentos-leads/x.pdf` } }],
  ]) {
    const api = rutas();
    const respuesta = await api.lead({ lead_kind: "seller", ...CONTACTO, ...campos });
    assert.equal(respuesta.status, 400, caso);
    assert.deepEqual(api.escrituras(), [], caso);
  }
});

test("/leads con lead_kind=seller (cierre de D7): sin la casilla del aviso no hay captación", async () => {
  const api = rutas();
  const respuesta = await api.lead({ lead_kind: "seller", ...CONTACTO, documentos_urls: {} });
  assert.equal(respuesta.status, 400);
  assert.deepEqual(api.escrituras(), []);
});

test("/leads con lead_kind=seller: el tope de la base también es un 429", async () => {
  const api = rutas({ rpc: "tope" });
  const respuesta = await api.lead({ lead_kind: "seller", ...CONTACTO, consent: { version: "site-shell-1.1" } });
  assert.equal(respuesta.status, 429);
  assert.deepEqual(await respuesta.json(), { error: "Recibimos muchas solicitudes desde este sitio; intenta más tarde." });
});

test("/leads de compra: el tope de la base es un 429 y no se escribe ni el documento ni el aviso", async () => {
  const api = rutas({ lead: "tope" });
  const respuesta = await api.lead({ ...CONTACTO, tipo_operacion: "compra", tipo_propiedad: "casa", consentimiento: CONSENTIMIENTO });
  assert.equal(respuesta.status, 429);
  assert.deepEqual(await respuesta.json(), { error: "Recibimos muchas solicitudes desde este sitio; intenta más tarde." });
  assert.deepEqual(api.escrituras(), ["POST rpc/cbf_registrar_lead"]);
});

test("/leads de compra: el aviso al asesor se guarda (sin el id numérico en la columna uuid) y lleva el id de la solicitud", async () => {
  const api = rutas();
  const respuesta = await api.lead({ ...CONTACTO, tipo_operacion: "compra", tipo_propiedad: "casa con local", consentimiento: CONSENTIMIENTO });
  assert.equal(respuesta.status, 201);
  assert.deepEqual(api.escrituras(), ["POST rpc/cbf_registrar_lead", "POST notifications"]);
  const solicitud = api.delLead().p_solicitud;
  assert.equal(solicitud.tipo_propiedad_id, 5, "«casa con local» sigue siendo local, como antes");
  assert.equal(solicitud.source_site_id, SITIO);
  const aviso = api.peticiones.find((p) => p.tabla === "notifications").cuerpo;
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  assert.ok(aviso.entity_id === undefined || aviso.entity_id === null || UUID_RE.test(aviso.entity_id),
    "`notifications.entity_id` es uuid: un id numérico tumba el INSERT y el asesor nunca se entera");
  assert.equal(aviso.entity_type, "solicitud", "la campana lleva a /requests");
  assert.equal(aviso.metadata.solicitud_id, SOLICITUD);
  assert.equal(aviso.title, "Búsqueda Inteligente Recibida");
});

test("/leads de compra: el aviso del embudo, su hora (la de CBF) y los canales viajan en la misma llamada que registra el lead", async () => {
  const api = rutas();
  const antes = Date.now();
  const respuesta = await api.lead({
    ...CONTACTO, tipo_operacion: "compra", tipo_propiedad: "casa", consentimiento: CONSENTIMIENTO,
    // Lo que un sitio no decide, aunque lo mande:
    aviso_version: "inventada", aviso_aceptado_en: "2020-01-01T00:00:00.000Z", canales_autorizados: ["fax"], estado_solicitud: "completada",
    consent: { version: "site-shell-1.1", acceptedAt: "2020-01-01T00:00:00.000Z" },
  });
  assert.equal(respuesta.status, 201);
  assert.deepEqual(await respuesta.json(), {
    success: true, message: "Lead calificado registrado exitosamente en el CRM",
    data: { id: SOLICITUD, nombre_contacto: CONTACTO.nombre_completo, correo_contacto: "prueba@example.test" },
  }, "la misma respuesta de antes");
  assert.deepEqual(api.escrituras(), ["POST rpc/cbf_registrar_lead", "POST notifications"], "el lead entero en una llamada; después, el aviso");
  const { p_solicitud: fila, p_documentos } = api.delLead();
  assert.equal(fila.aviso_version, AVISO, "el de `consentimiento`, que manda sobre la casilla del shell");
  assert.deepEqual(fila.canales_autorizados, ["email", "whatsapp"], "sin repetidos y en orden fijo");
  const aceptado = Date.parse(fila.aviso_aceptado_en);
  assert.ok(aceptado >= antes && aceptado <= Date.now(), "la hora de CBF, no la que mandó el navegador");
  assert.equal(Object.hasOwn(fila, "estado_solicitud"), false, "el estado lo pone la base");
  assert.equal(Object.hasOwn(fila, "tipo_solicitante"), false, "el tipo de solicitante también");
  assert.equal(fila.usuario_id, ASESOR);
  assert.equal(fila.source_site_id, SITIO);
  assert.equal(fila.origen, "cbf_satellite_funnel");
  assert.deepEqual(p_documentos, []);
  assert.match(fila.detalles_adicionales, /versión homepty-privacy-2026-09-06, fecha \d{4}-\d{2}-\d{2}T/);
  assert.match(fila.detalles_adicionales, /Autorizó que le escriban sobre esta solicitud por: correo y WhatsApp\./);
  assert.ok(!fila.detalles_adicionales.includes("2020-01-01"), "nunca la hora del navegador");
});

test("/leads de compra: la casilla del shell (consent.version) es el aviso aceptado, sin canales", async () => {
  const api = rutas();
  assert.equal((await api.lead({ ...CONTACTO, tipo_operacion: "renta", consent: { version: "site-shell-1.1" } })).status, 201);
  const fila = api.delLead().p_solicitud;
  assert.equal(fila.aviso_version, "site-shell-1.1");
  assert.deepEqual(fila.canales_autorizados, [], "el shell no pide autorización por canal");
  assert.match(fila.detalles_adicionales, /No autorizó que le escriban por correo ni por WhatsApp\./);
});

test("/leads de compra: un consentimiento que no es un sí a un aviso conocido no deja lead ni llega a la base", async () => {
  const casos = [
    ["no aceptó", { consentimiento: { ...CONSENTIMIENTO, acepta_aviso: false } }],
    ["aceptación como texto", { consentimiento: { ...CONSENTIMIENTO, acepta_aviso: "true" } }],
    ["aviso desconocido", { consentimiento: { ...CONSENTIMIENTO, aviso_version: "aviso-viejo" } }],
    ["canal desconocido", { consentimiento: { ...CONSENTIMIENTO, canales: ["sms"] } }],
    ["no es objeto", { consentimiento: "acepto" }],
    ["casilla del shell con un aviso desconocido", { consent: { version: "2026-10" } }],
  ];
  for (const [caso, campos] of casos) {
    const api = rutas();
    const respuesta = await api.lead({ ...CONTACTO, tipo_operacion: "compra", ...campos });
    assert.equal(respuesta.status, 400, caso);
    assert.deepEqual(api.escrituras(), [], `${caso}: nada se escribe`);
    assert.deepEqual(api.peticiones.filter((p) => p.metodo === "HEAD"), [], `${caso}: ni se verifica un archivo`);
  }
});

test("/leads de compra: un sitio publicado de antes (sin el aviso) sigue registrando, sin columnas del recibo («no se sabe»)", async () => {
  const api = rutas();
  assert.equal((await api.lead({ ...CONTACTO, tipo_operacion: "compra" })).status, 201);
  const fila = api.delLead().p_solicitud;
  for (const columna of ["aviso_version", "aviso_aceptado_en", "canales_autorizados"]) {
    assert.equal(Object.hasOwn(fila, columna), false, `${columna}: «no se sabe», nunca una autorización`);
  }
  assert.match(fila.detalles_adicionales, /No registrado \(embudo anterior a la versión con consentimiento\)/);
});

test("/leads de compra: si la base no registra el lead, 500 sin su mensaje y sin aviso al asesor", async () => {
  const api = rutas({ lead: "falla" });
  const respuesta = await api.lead({ ...CONTACTO, tipo_operacion: "compra", consentimiento: CONSENTIMIENTO });
  assert.equal(respuesta.status, 500);
  assert.deepEqual(await respuesta.json(), { error: "No fue posible registrar la solicitud: vuelve a enviarla" }, "el texto de la base no sale al sitio");
  assert.deepEqual(api.escrituras(), ["POST rpc/cbf_registrar_lead"]);
});
