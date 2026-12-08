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
 * HPY-195 (IMPL-CBF-2; owner, entrada 111). Por qué importa: la llave de un sitio es pública (va en su bundle) y `POST /api/cbf/uploads` firmaba
 * un permiso de subida por cada petición, sin tope: con ella cualquiera llenaba el almacenamiento de los sitios. Desde aquí, antes de firmar, la
 * base cuenta el permiso bajo el candado del sitio (`cbf_permitir_subida`, Suite `…_hpy195_a3_limites_de_buckets.sql`: 100 por hora y 300 por
 * día). Estas pruebas fallan si CBF firma sin contar, si cuenta con otro sitio que el del token, si el 429 de la base se vuelve otra cosa o se
 * firma igual, o si sin poder contar firma de todos modos (sin conteo no hay tope).
 *
 * Corre la ruta real con lib/site-files real y el constructor real de supabase-js (PostgREST y Storage). Sólo son de mentira la autenticación
 * del sitio (un módulo que devuelve su contexto) y el transporte: ningún .env, credencial, base ni servidor.
 */

const PROYECTO = "https://fixture.supabase.co";
const SITIO = "52a40ed8-afe3-4a9a-976c-735d2ae93406";
const ASESOR = "6f1c0d3e-0000-4000-8000-0000000000a5";

function loadModule(relativePath, dependencies) {
  const file = new URL(`../${relativePath}`, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const module = { exports: {} };
  vm.runInNewContext(outputText, {
    module, exports: module.exports, URL, crypto,
    require: (name) => dependencies[name] ?? require(name),
    process: { env: {} },
    console: { error() {}, warn() {}, log() {} },
  }, { filename: file.pathname });
  return module.exports;
}

const json = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } });

/** `tope`: "ok", "lleno" (la base responde PT429) o "falla" (la función no existe: CBF nuevo antes de la migración). */
function ruta({ tope = "ok" } = {}) {
  const peticiones = [];
  const client = createClient(PROYECTO, "fixture-service-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (url, init = {}) => {
      const query = new URL(url);
      const metodo = (init.method ?? "GET").toUpperCase();
      const cuerpo = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
      if (query.pathname.startsWith("/storage/v1/object/upload/sign/")) {
        const objeto = decodeURIComponent(query.pathname.slice("/storage/v1/object/upload/sign/".length));
        peticiones.push({ que: "firma", objeto });
        return json({ url: `/object/upload/sign/${objeto}?token=fixture-token` });
      }
      if (query.pathname === "/rest/v1/rpc/cbf_permitir_subida") {
        peticiones.push({ que: "permiso", metodo, cuerpo });
        if (tope === "lleno") {
          return json({ code: "PT429", message: "Recibimos muchos archivos desde este sitio; intenta más tarde.", details: "tope_de_subidas_por_sitio", hint: "100 por hora" }, 429);
        }
        if (tope === "falla") {
          return json({ code: "PGRST202", message: "Could not find the function public.cbf_permitir_subida(p_proposito, p_site_id) in the schema cache" }, 404);
        }
        return new Response(null, { status: 204 });
      }
      peticiones.push({ que: "otra", metodo, ruta: query.pathname });
      return json({ code: "fixture", message: `unexpected ${metodo} ${query.pathname}` }, 500);
    } },
  });
  const contexto = { siteId: SITIO, userId: ASESOR, organizationId: null, accessBasis: "legacy_grant" };
  const { POST } = loadModule("app/api/cbf/uploads/route.ts", {
    "next/server": { NextRequest, NextResponse },
    "@/lib/auth": { authMiddleware: async () => contexto },
    "@/lib/site-files": loadModule("lib/site-files.ts", {}),
    "@/lib/supabase": { supabase: client, supabaseUrl: PROYECTO },
  });
  return {
    peticiones,
    pedir: (cuerpo) => POST(new NextRequest("https://sites.example.test/api/cbf/uploads", {
      method: "POST",
      headers: { Authorization: "Bearer cbf_live_fixture", "Content-Type": "application/json" },
      body: JSON.stringify(cuerpo),
    })),
  };
}

const FOTO = { purpose: "seller_image", file_name: "sala.jpg", content_type: "image/jpeg" };

test("el permiso se cuenta en la base antes de firmar, con el sitio del token y su propósito; después se firma esa ruta", async () => {
  const api = ruta();
  const respuesta = await api.pedir({ ...FOTO, site_id: "otro-sitio" });
  assert.equal(respuesta.status, 201);
  const { data } = await respuesta.json();
  assert.match(data.path, new RegExp(`^sitios/${SITIO}/[0-9a-f-]{36}/sala\\.jpg$`));
  assert.equal(data.content_type, "image/jpeg");
  assert.deepEqual(api.peticiones.map((p) => p.que), ["permiso", "firma"], "primero el conteo, después la firma");
  assert.deepEqual(api.peticiones[0].cuerpo, { p_site_id: SITIO, p_proposito: "seller_image" }, "el sitio del token, nunca el del cuerpo");
  assert.equal(api.peticiones[1].objeto, `seller-inquiry-images/${data.path}`);
});

test("el tope de la base (PT429) es un 429 con su texto y no se firma nada", async () => {
  const api = ruta({ tope: "lleno" });
  const respuesta = await api.pedir(FOTO);
  assert.equal(respuesta.status, 429);
  assert.deepEqual(await respuesta.json(), { error: "Recibimos muchos archivos desde este sitio; intenta más tarde." }, "el texto que muestra el sitio");
  assert.deepEqual(api.peticiones.map((p) => p.que), ["permiso"], "sin permiso, sin firma");
});

test("si la base no puede contar el permiso, 503 y no se firma: sin conteo no hay tope", async () => {
  const api = ruta({ tope: "falla" });
  const respuesta = await api.pedir(FOTO);
  assert.equal(respuesta.status, 503);
  assert.deepEqual(await respuesta.json(), { error: "No fue posible preparar la subida del archivo" }, "el texto de la base no sale al sitio");
  assert.deepEqual(api.peticiones.map((p) => p.que), ["permiso"]);
});

test("un pedido que su formulario no admite (415 o 400) no gasta un permiso", async () => {
  for (const pedido of [{ ...FOTO, content_type: "text/html", file_name: "pagina.html" }, { ...FOTO, purpose: "avatar" }]) {
    const api = ruta();
    const respuesta = await api.pedir(pedido);
    assert.ok([400, 415].includes(respuesta.status), JSON.stringify(pedido));
    assert.deepEqual(api.peticiones, [], "ni conteo ni firma");
  }
});
