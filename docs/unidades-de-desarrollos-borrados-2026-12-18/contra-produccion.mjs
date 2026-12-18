// Unidades de desarrollos borrados (2026-12-18) · Las rutas reales contra los datos reales del sitio `ruth-flores`, sin escribir nada.
//
// Corre GET /api/cbf/properties y GET /api/cbf/properties/[id] reales, con lib/property-publication.ts y lib/lead-operation.ts reales y el
// constructor de consultas real de supabase-js, sobre una instantánea de `propiedades` de producción leída en sólo lectura (las filas del
// inventario de Ruth Flores y los desarrollos de sus unidades), con el PostgREST falso de las pruebas (`scripts/postgrest-falso.mjs`, con el
// `max-rows` de 1000 de Supabase). La instantánea no se versiona: sólo lleva id, estado, origen, aprobación, is_unit, parent_id, created_at,
// id_tipo_accion y si la fila es de Ruth (`ruth`) o de otra cuenta.
//
// Uso, desde la raíz de CBF:  node docs/unidades-de-desarrollos-borrados-2026-12-18/contra-produccion.mjs <instantanea.json>
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import { createClient } from "@supabase/supabase-js";

import { postgrestFalso } from "../../scripts/postgrest-falso.mjs";

const require = createRequire(import.meta.url);
const { NextRequest, NextResponse } = require("next/server");

const RUTH_13 = [842, 1291, 1190, 1193, 1209, 1210, 1214, 1217, 1218, 1227, 1221, 1294, 1295];
const CONTROLES = [745, 816, 817, 742, 814];

function loadModule(relativePath, dependencies) {
  const file = new URL(`../../${relativePath}`, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const modulo = { exports: {} };
  vm.runInNewContext(outputText, {
    module: modulo, exports: modulo.exports, URL,
    require: (name) => dependencies[name] ?? require(name),
    process: { env: {} },
    console: { error() {}, warn() {}, log() {} },
  }, { filename: file.pathname });
  return modulo.exports;
}

const texto = readFileSync(process.argv[2], "utf8").split("\n").filter(Boolean).pop() ?? "[]";
const propiedades = JSON.parse(texto);
const lecturas = [];
const cliente = createClient("https://fixture.supabase.co", "fixture-service-key", {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: { fetch: postgrestFalso({ tablas: { propiedades, accionespropiedades: [] }, lecturas }) },
});
const contexto = { siteId: "sitio-ruth-flores", userId: "ruth", organizationId: null, accessBasis: "legacy_grant" };
const dependencias = {
  "next/server": { NextRequest, NextResponse },
  "@/lib/auth": { authMiddleware: async () => contexto, getInventoryUserIds: async () => ["ruth"] },
  "@/lib/lead-operation": loadModule("lib/lead-operation.ts", {}),
  "@/lib/property-publication": loadModule("lib/property-publication.ts", {}),
  "@/lib/supabase": { supabase: cliente },
};
const lista = loadModule("app/api/cbf/properties/route.ts", dependencias);
const ficha = loadModule("app/api/cbf/properties/[id]/route.ts", dependencias);
const pedir = (ruta) => new NextRequest(`https://site.example.test${ruta}`, { headers: { Authorization: "Bearer cbf_live_fixture" } });

const vistas = [];
let total = null;
for (let offset = 0; total === null || offset < total; offset += 100) {
  const cuerpo = await (await lista.GET(pedir(`/api/cbf/properties?limit=100&offset=${offset}`))).json();
  total = cuerpo.pagination.total;
  vistas.push(...cuerpo.data.map((p) => p.id));
  if (!cuerpo.data.length) break;
}
const porId = async (id) => (await ficha.GET(pedir(`/api/cbf/properties/${id}`), { params: Promise.resolve({ id: String(id) }) })).status;
const porDesarrollo = async (id) => (await (await lista.GET(pedir(`/api/cbf/properties?parent_id=${id}`))).json()).pagination.total;

const resultado = {
  filas: propiedades.length,
  lista: {
    total,
    vistas: vistas.length,
    distintas: new Set(vistas).size,
    unidadesVistas: vistas.filter((id) => propiedades.find((p) => p.id === id)?.parent_id != null).length,
    de_las_13: RUTH_13.filter((id) => vistas.includes(id)),
  },
  porId: { ruth13: Object.fromEntries(await Promise.all(RUTH_13.map(async (id) => [id, await porId(id)]))),
    controles: Object.fromEntries(await Promise.all(CONTROLES.map(async (id) => [id, await porId(id)]))) },
  totalPorDesarrollo: Object.fromEntries(await Promise.all([841, 1293, 742, 814].map(async (id) => [id, await porDesarrollo(id)]))),
  lecturasDePropiedades: lecturas.filter((l) => l.startsWith("propiedades?")).length,
};
console.log(JSON.stringify(resultado, null, 1));
