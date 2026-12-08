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
 * HPY-216 (estatuto de borrado de la Suite, enmienda del 2026-11-06) y HPY-195 (IMPL-CBF-2). Por qué importa: `POST /api/cbf/leads` escribe
 * la solicitud con la referencia de cada documento (la tabla que el estatuto extrae del día 30 al 90 y purga el día 90) y las autorizaciones de
 * su formulario en UNA llamada a la base (`cbf_registrar_lead`), y sólo después avisa al asesor. Antes eran dos inserts y un borrado de
 * compensación: un borrado que fallaba dejaba la solicitud sin referencias, y con HPY-195 habría dejado la autorización de un formulario que ya
 * no existe. Estas pruebas fallan si la solicitud y sus referencias vuelven a escribirse por separado, si el asesor recibe el aviso de una
 * solicitud que la base no registró o si un error de la base llega al sitio con su texto.
 *
 * Corre la ruta real con lib/site-files, lib/site-files-server y lib/lead-operation reales y el constructor de consultas real de
 * supabase-js. Sólo son de mentira la autenticación del sitio (un módulo que devuelve su contexto) y el transporte: ningún .env,
 * credencial, base ni servidor.
 */

const PROYECTO = "https://fixture.supabase.co";
const SITIO = "52a40ed8-afe3-4a9a-976c-735d2ae93406";
const ASESOR = "6f1c0d3e-0000-4000-8000-0000000000a5";
const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const SOLICITUD = 7001;
const RUTA_INE = `sitios/${SITIO}/${UUID}/ine.pdf`;
const URL_DE_ANTES = `${PROYECTO}/storage/v1/object/public/documentos-leads/leads/ana_example_test/identificacion/1730000000000_ine.pdf`;

function loadModule(relativePath, dependencies) {
  const file = new URL(`../${relativePath}`, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const module = { exports: {} };
  vm.runInNewContext(outputText, {
    module, exports: module.exports, URL,
    require: (name) => dependencies[name] ?? require(name),
    process: { env: {} },
    console: { error() {}, warn() {}, log() {} },
  }, { filename: file.pathname });
  return module.exports;
}

const json = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } });

/** `registro`: "ok", o "falta" (la respuesta de PostgREST cuando la función no existe: CBF nuevo antes de la migración). */
function harness({ registro = "ok" } = {}) {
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
      peticiones.push({ metodo, tabla, id: query.searchParams.get("id"), cuerpo });
      if (metodo === "GET") return json([]); // ubicación del perfil: sin coincidencia, se quedan los valores por defecto
      if (metodo === "POST" && tabla === "rpc/cbf_registrar_lead") {
        return registro === "ok" ? json(SOLICITUD)
          : json({ code: "PGRST202", message: "Could not find the function public.cbf_registrar_lead(p_documentos, p_solicitud) in the schema cache" }, 404);
      }
      if (metodo === "POST" && tabla === "notifications") return new Response(null, { status: 201 });
      return json({ code: "fixture", message: `unexpected ${metodo} ${tabla}` }, 500); // la prueba lo ve en la lista de escrituras
    } },
  });
  const contexto = { siteId: SITIO, userId: ASESOR, organizationId: null, accessBasis: "legacy_grant" };
  const supabase = { supabase: client, supabaseUrl: PROYECTO };
  const siteFiles = loadModule("lib/site-files.ts", {});
  const siteFilesServer = loadModule("lib/site-files-server.ts", { "@/lib/supabase": supabase });
  const sellerInquiry = loadModule("lib/seller-inquiry.ts", {});
  const { POST } = loadModule("app/api/cbf/leads/route.ts", {
    "next/server": { NextRequest, NextResponse },
    "@/lib/auth": { authMiddleware: async () => contexto, getInventoryUserIds: async () => [ASESOR] },
    "@/lib/lead-operation": loadModule("lib/lead-operation.ts", {}),
    "@/lib/seller-inquiry": sellerInquiry,
    // HPY-195: la ruta de leads arma la captación de un propietario con la función común de /seller-inquiries.
    "@/lib/seller-inquiry-server": loadModule("lib/seller-inquiry-server.ts", {
      "@/lib/seller-inquiry": sellerInquiry, "@/lib/site-files": siteFiles, "@/lib/site-files-server": siteFilesServer, "@/lib/supabase": supabase,
    }),
    "@/lib/site-files": siteFiles,
    "@/lib/site-files-server": siteFilesServer,
    "@/lib/supabase": supabase,
  });
  const escrituras = () => peticiones.filter((p) => p.metodo !== "GET" && p.metodo !== "HEAD").map((p) => `${p.metodo} ${p.tabla}`);
  return {
    peticiones,
    escrituras,
    enviar: (campos) => POST(new NextRequest("https://site.example.test/api/cbf/leads", {
      method: "POST",
      headers: { Authorization: "Bearer cbf_live_fixture", "Content-Type": "application/json" },
      body: JSON.stringify({
        nombre_completo: "Ana de Prueba", email: "Ana@Example.test", telefono: "5500000000", tipo_operacion: "compra",
        tipo_propiedad: "casa", documentos_disponibles: ["identificacion"],
        consentimiento: { aviso_version: "homepty-privacy-2026-09-06", acepta_aviso: true, canales: ["whatsapp"] }, ...campos,
      }),
    })),
  };
}

test("lead route: the request and its references go to the base in one call, and only then the advisor is notified", async () => {
  const api = harness();
  const respuesta = await api.enviar({ documentos: { identificacion: RUTA_INE } });
  assert.equal(respuesta.status, 201);
  assert.deepEqual(api.escrituras(), ["POST rpc/cbf_registrar_lead", "POST notifications"],
    "one call for the request, its references and its form's authorizations; then the advisor's notification");
  const { p_solicitud, p_documentos } = api.peticiones.find((p) => p.tabla === "rpc/cbf_registrar_lead").cuerpo;
  assert.deepEqual(p_documentos, [{ tipo_documento: "identificacion", file_url: `${PROYECTO}/storage/v1/object/public/documentos-leads/${RUTA_INE}` }],
    "one reference per document, with the object URL the Suite reads (the base takes the site from the request)");
  assert.equal(p_solicitud.source_site_id, SITIO);
  assert.deepEqual(api.peticiones.filter((p) => p.metodo === "HEAD").map((p) => p.objeto), [`documentos-leads/${RUTA_INE}`],
    "the upload was verified before anything was written");
});

test("lead route: a lead without documents sends an empty list, even from a site that still uploads with the public key", async () => {
  const casos = [["no files", {}], ["documentos_urls of an older site", { documentos_urls: { identificacion: URL_DE_ANTES } }]];
  for (const [caso, campos] of casos) {
    const api = harness();
    const respuesta = await api.enviar(campos);
    assert.equal(respuesta.status, 201, caso);
    assert.deepEqual(api.escrituras(), ["POST rpc/cbf_registrar_lead", "POST notifications"], `${caso}: nothing else is written`);
    const { p_solicitud, p_documentos } = api.peticiones.find((p) => p.tabla === "rpc/cbf_registrar_lead").cuerpo;
    assert.deepEqual(p_documentos, [], `${caso}: no reference`);
    assert.equal(api.peticiones.some((p) => p.objeto !== undefined), false, `${caso}: no upload to verify`);
    if (campos.documentos_urls) {
      assert.ok(p_solicitud.detalles_adicionales.includes(URL_DE_ANTES), "the older site's link stays in the request's text for the advisor");
    }
  }
});

test("lead route: when the base does not register the lead, 500 without the base's message, and no notification", async () => {
  const api = harness({ registro: "falta" });
  const respuesta = await api.enviar({ documentos: { identificacion: RUTA_INE } });
  assert.equal(respuesta.status, 500);
  assert.deepEqual(await respuesta.json(), { error: "No fue posible registrar la solicitud: vuelve a enviarla" });
  assert.deepEqual(api.escrituras(), ["POST rpc/cbf_registrar_lead"], "no compensating delete and no notification for a request that does not exist");
});
