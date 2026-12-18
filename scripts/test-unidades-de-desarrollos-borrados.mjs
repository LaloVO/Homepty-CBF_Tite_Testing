import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { createClient } from "@supabase/supabase-js";

import { postgrestFalso } from "./postgrest-falso.mjs";

const require = createRequire(import.meta.url);
const { NextRequest, NextResponse } = require("next/server");

/*
 * Owner, entradas 177 y 178 (2026-12-18). Por qué importa: Ruth Flores borró 8 desarrollos (`status = 'eliminado'`) y sus 13
 * unidades se quedaron `activo` y «Publicada». `/api/cbf/properties` entrega lo publicado del inventario del sitio sin mirar el
 * desarrollo, así que el sitio `ruth-flores` seguía recibiéndolas, y `/api/cbf/properties/[id]` y `/api/cbf/posts` también las
 * servían. La regla: una unidad (`parent_id` no nulo) sólo es pública si su desarrollo también lo es, con la misma política
 * (`status = 'activo'` y el gate de aprobación). Sin él, la unidad responde como una propiedad no publicada: la misma ausencia en
 * la lista (con el conteo y la paginación de lo publicado, porque el filtro va en la consulta) y el mismo 404 por id.
 *
 * Corren las rutas reales con lib/property-publication.ts y lib/lead-operation.ts reales y el constructor de consultas real de
 * supabase-js, contra un PostgREST falso que evalúa sobre tablas en memoria los filtros que de verdad llegan en la URL, devuelve
 * sólo las columnas pedidas y corta cada respuesta en su `max-rows`, como PostgREST. Sólo son de mentira la autenticación del
 * sitio y el transporte: ningún .env, credencial, base ni servidor. Si alguien quita la condición del desarrollo, la invierte, la
 * deja en una sola ruta o la evalúa después de paginar, estas pruebas fallan.
 */

const PROYECTO = "https://fixture.supabase.co";
const SITIO = "52a40ed8-afe3-4a9a-976c-735d2ae93406";
const RUTH = "a5a5a5a5-0000-4000-8000-0000000000a5";
const OTRA = "6f1c0d3e-0000-4000-8000-0000000000b7";
const TERCERA = "7a2b0c4d-0000-4000-8000-0000000000c9";
const CUARTA = "8b3c1d5e-0000-4000-8000-0000000000d1";

function loadModule(relativePath, dependencies) {
  const file = new URL(`../${relativePath}`, import.meta.url);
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

// ── Inventario del sitio de Ruth: la forma de producción del 2026-12-18 (841 y 1293, dos de sus 8 desarrollos borrados) ─────────
let reloj = 0;
const comun = (id, extra) => ({
  id, id_usuario: RUTH, origen_propiedad: "homepty", aprobacion_status: "no_aplica", status: "activo", tipo: "Casa",
  nombre: `Propiedad ${id}`, precio: 2_000_000, moneda: "MXN", show_prices: true, id_tipo_accion: 1,
  created_at: `2026-12-${String(1 + (reloj++ % 28)).padStart(2, "0")}T10:00:00Z`, ...extra,
});
const desarrollo = (id, extra = {}) => comun(id, { is_unit: false, parent_id: null, precio: 0, ...extra });
const unidad = (id, parent_id, extra = {}) => comun(id, { is_unit: true, parent_id, ...extra });

const PROPIEDADES = [
  desarrollo(841, { status: "eliminado" }),
  unidad(842, 841, { nombre: "MODELO VISAYA 2" }),
  desarrollo(1293, { status: "eliminado" }),
  unidad(1294, 1293, { nombre: "MODELO PROVENZA II" }),
  unidad(1295, 1293),
  desarrollo(742),
  unidad(745, 742, { nombre: "MODELO LADERA" }),
  unidad(746, 742, { status: "pausado" }),
  desarrollo(401, { status: "pausado" }),
  unidad(402, 401),
  desarrollo(301, { origen_propiedad: "owner", aprobacion_status: "pendiente" }),
  unidad(302, 301),
  desarrollo(501, { origen_propiedad: "owner", aprobacion_status: "aprobado" }),
  unidad(502, 501),
  unidad(602, 999),
  desarrollo(701, { id_usuario: OTRA }),
  unidad(702, 701),
  desarrollo(801),
  unidad(802, 801),
  // Datos incoherentes: tiene desarrollo aunque su `is_unit` diga que no. La regla es la de `parent_id`.
  comun(1001, { is_unit: false, parent_id: 841 }),
  comun(19, { is_unit: true, parent_id: null, nombre: "Local en renta", id_tipo_accion: 2, precio: 15_000 }),
  comun(20, { is_unit: true, parent_id: null, status: "pausado" }),
  // Otra cuenta, con todos sus desarrollos borrados y una suelta.
  desarrollo(901, { id_usuario: TERCERA, status: "eliminado" }),
  unidad(902, 901, { id_usuario: TERCERA }),
  comun(903, { id_usuario: TERCERA, is_unit: false, parent_id: null }),
  // Otra cuenta: una fila con desarrollo publicado aunque su `is_unit` diga que no. Sale, como cualquier unidad de uno publicado.
  desarrollo(1003, { id_usuario: CUARTA }),
  comun(1002, { id_usuario: CUARTA, is_unit: false, parent_id: 1003 }),
];

/** Las unidades que no se publican por su desarrollo, cada una con su razón. */
const OCULTAS = [
  [842, "su desarrollo 841 está eliminado (Ruth Flores)"],
  [1294, "su desarrollo 1293 está eliminado (Ruth Flores)"],
  [1295, "su desarrollo 1293 está eliminado (Ruth Flores)"],
  [402, "su desarrollo 401 está pausado"],
  [302, "su desarrollo 301 es de un propietario y no está aprobado"],
  [602, "su desarrollo 999 no existe"],
  [1001, "tiene desarrollo (841, eliminado) aunque su is_unit diga false"],
];
/** Lo que el sitio de Ruth publica, como hoy: el desarrollo y su unidad, la de un desarrollo aprobado, la de un desarrollo
 *  publicado de otra cuenta (la regla mira la publicación del desarrollo, no de quién es) y la suelta. */
const PUBLICADAS = [742, 745, 501, 502, 702, 801, 802, 19];
/** Los desarrollos publicados de las unidades del inventario de Ruth: más que el `maxFilas` de la prueba del `max-rows` (3). */
const DESARROLLOS_PUBLICADOS = [501, 701, 742, 801];
/** La referencia: una propiedad suelta del inventario que no está publicada. */
const NO_PUBLICADA = 20;

const CATALOGO = [
  { id_accion_propiedad: 1, nombre_accion_propiedad: "Compra-venta", operation_code: "COMPRAVENTA" },
  { id_accion_propiedad: 2, nombre_accion_propiedad: "Renta", operation_code: "RENTA" },
];

/** Posts del Hub de Ruth, cada uno ligado a una propiedad. */
const POSTS = [842, 745, 19, NO_PUBLICADA, 1294].map((property_id, i) => ({
  id: `post-${property_id}`, title: `Post de ${property_id}`, content: "…", tags: [], property_id, community_id: null,
  author_id: RUTH, is_published: true, created_at: `2026-12-1${i}T10:00:00Z`,
}));

/** `maxFilas`: el `max-rows` de PostgREST. `falla(tabla, params)`: la lectura que debe responder un error de la base.
 *  `inventario`: las cuentas cuyo inventario publica el sitio. */
function harness({ maxFilas = 1000, falla = () => false, sinConteo = () => false, ignoraRango = () => false, inventario = [RUTH] } = {}) {
  const lecturas = [];
  const tablas = {
    propiedades: PROPIEDADES,
    accionespropiedades: CATALOGO,
    hub_posts: POSTS,
  };
  const embebidos = {
    hub_posts: {
      property: (post) => PROPIEDADES.find((p) => p.id === post.property_id) ?? null,
      community: () => null,
    },
  };
  const cliente = createClient(PROYECTO, "fixture-service-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: postgrestFalso({ tablas, embebidos, maxFilas, falla, sinConteo, ignoraRango, lecturas }) },
  });
  const contexto = { siteId: SITIO, userId: RUTH, organizationId: null, accessBasis: "legacy_grant" };
  const dependencias = {
    "next/server": { NextRequest, NextResponse },
    "@/lib/auth": { authMiddleware: async () => contexto, getInventoryUserIds: async () => inventario },
    "@/lib/lead-operation": loadModule("lib/lead-operation.ts", {}),
    "@/lib/property-publication": loadModule("lib/property-publication.ts", {}),
    "@/lib/supabase": { supabase: cliente },
  };
  // El bloque `PropertyGridV2` del constructor de sitios lee con lib/db.ts.
  const db = loadModule("lib/db.ts", {
    "./supabase": { supabase: cliente },
    "./property-publication": dependencias["@/lib/property-publication"],
    "./site-owner": {},
  });
  const lista = loadModule("app/api/cbf/properties/route.ts", dependencias);
  const ficha = loadModule("app/api/cbf/properties/[id]/route.ts", dependencias);
  const posts = loadModule("app/api/cbf/posts/route.ts", dependencias);
  const pedir = (ruta) => new NextRequest(`https://site.example.test${ruta}`, { headers: { Authorization: "Bearer cbf_live_fixture" } });
  const comoJson = async (respuesta) => ({ status: respuesta.status, cuerpo: await respuesta.json() });
  return {
    lecturas,
    listar: async (consulta = "") => comoJson(await lista.GET(pedir(`/api/cbf/properties${consulta}`))),
    porId: async (id) => comoJson(await ficha.GET(pedir(`/api/cbf/properties/${id}`), { params: Promise.resolve({ id: String(id) }) })),
    posts: async () => comoJson(await posts.GET(pedir("/api/cbf/posts"))),
    grid: (usuario) => db.getPropertiesByUser(usuario),
  };
}

const ids = (cuerpo) => cuerpo.data.map((p) => p.id);
const ordenadas = (lista) => [...lista].sort((a, b) => a - b);

// ── Las pruebas ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test("lista: el sitio recibe lo publicado de su inventario sin las unidades de un desarrollo no publicado, y su total es el de lo publicado", async () => {
  const api = harness();
  const { status, cuerpo } = await api.listar("?limit=100");
  assert.equal(status, 200);
  assert.deepEqual(ordenadas(ids(cuerpo)), ordenadas(PUBLICADAS), "ni las 3 de los desarrollos borrados ni las demás ocultas");
  assert.equal(cuerpo.pagination.total, PUBLICADAS.length, "el total que pagina el sitio no cuenta las ocultas");
  for (const [id, porque] of OCULTAS) assert.equal(ids(cuerpo).includes(id), false, `${id}: ${porque}`);
  // La operación del catálogo y la proyección pública siguen como hoy.
  const unidad745 = cuerpo.data.find((p) => p.id === 745);
  assert.equal(unidad745.parent_id, 742);
  assert.equal("id_usuario" in unidad745, false, "la proyección pública no cambia");
  assert.equal(cuerpo.data.find((p) => p.id === 19).operacion_publicada.nombre, "Renta");
});

test("lista: el filtro va en la consulta, así que cada página trae lo publicado y el total es el mismo en todas", async () => {
  const api = harness();
  const vistas = [];
  let paginas = 0;
  for (let offset = 0; offset < PUBLICADAS.length + 2; offset += 2, paginas++) {
    const { status, cuerpo } = await api.listar(`?limit=2&offset=${offset}`);
    assert.equal(status, 200);
    assert.equal(cuerpo.pagination.total, PUBLICADAS.length, `offset ${offset}: el total es el de lo publicado`);
    assert.ok(cuerpo.data.length === 2 || offset + 2 > PUBLICADAS.length, `offset ${offset}: una página llena, no una con huecos`);
    vistas.push(...ids(cuerpo));
  }
  assert.deepEqual(ordenadas(vistas), ordenadas(PUBLICADAS), "las páginas juntas son lo publicado, sin repetir ni saltar");
  const paginadas = api.lecturas.filter((l) => l.startsWith("propiedades?select=id,nombre"));
  assert.equal(paginadas.length, paginas);
  for (const lectura of paginadas) {
    const filtro = /&or=\(parent_id\.is\.null,parent_id\.in\.\(([0-9,]+)\)\)/.exec(lectura);
    assert.ok(filtro, "la consulta paginada lleva el filtro del desarrollo");
    assert.deepEqual(ordenadas(filtro[1].split(",").map(Number)), DESARROLLOS_PUBLICADOS, "sólo los desarrollos publicados");
  }
  // Las lecturas previas: las unidades sólo del inventario del sitio, y las dos en un orden estable para paginar.
  const deUnidades = api.lecturas.filter((l) => l.startsWith("propiedades?select=parent_id&"));
  assert.ok(deUnidades.length >= paginas);
  for (const lectura of deUnidades) {
    assert.match(lectura, new RegExp(`&id_usuario=in\\.\\(${RUTH}\\)&`), "sólo las unidades del inventario del sitio, no las de toda la base");
    assert.match(lectura, /&order=id\.asc&/, "un orden estable para paginar");
  }
  for (const lectura of api.lecturas.filter((l) => l.startsWith("propiedades?select=id&id=in."))) {
    assert.match(lectura, /&order=id\.asc&/, "un orden estable para paginar");
  }
});

test("lista: con el max-rows de PostgREST, los desarrollos de todas las unidades se leen por páginas", async () => {
  // Con 3 filas por respuesta, las 11 unidades publicadas del inventario llegan en 4 páginas, y sus 4 desarrollos publicados en 2;
  // sin leerlas todas, las unidades de los desarrollos publicados se perderían junto con las ocultas.
  const api = harness({ maxFilas: 3 });
  const vistas = [];
  for (let offset = 0; offset < PUBLICADAS.length; offset += 2) {
    const { cuerpo } = await api.listar(`?limit=2&offset=${offset}`);
    assert.equal(cuerpo.pagination.total, PUBLICADAS.length);
    vistas.push(...ids(cuerpo));
  }
  assert.deepEqual(ordenadas(vistas), ordenadas(PUBLICADAS), "una unidad de un desarrollo publicado no se pierde por el tope de filas");
  const deDesarrollos = api.lecturas.filter((l) => l.startsWith("propiedades?select=id&id=in."));
  assert.ok(deDesarrollos.some((l) => l.includes("&offset=3&")), "los desarrollos publicados también se leen por páginas");
});

test("lista: las unidades de un desarrollo no publicado no salen por parent_id ni por is_unit; las de uno publicado, como hoy", async () => {
  const api = harness();
  const vacia = { status: 200, cuerpo: { success: true, data: [], pagination: { limit: 50, offset: 0, total: 0 } } };
  assert.deepEqual(await api.listar("?parent_id=123456"), vacia, "la referencia: un desarrollo que no existe");
  for (const desarrollo of [841, 1293, 401, 301, 999]) {
    assert.deepEqual(await api.listar(`?parent_id=${desarrollo}`), vacia, `${desarrollo}: la misma ausencia que uno que no existe`);
  }
  assert.deepEqual(ids((await api.listar("?parent_id=742")).cuerpo), [745], "la pausada 746 sigue fuera, como hoy");
  assert.deepEqual(ids((await api.listar("?parent_id=701")).cuerpo), [702]);
  assert.deepEqual(ordenadas(ids((await api.listar("?is_unit=true")).cuerpo)), [19, 502, 702, 745, 802]);
  assert.deepEqual(ids((await api.listar("?is_unit=false")).cuerpo).includes(1001), false, "1001 tiene desarrollo aunque diga is_unit false");
});

test("por id: una unidad sin su desarrollo publicado es el mismo 404 que una no publicada o una que no existe", async () => {
  const api = harness();
  const referencia = await api.porId(NO_PUBLICADA);
  assert.deepEqual(referencia, { status: 404, cuerpo: { error: "Propiedad no encontrada" } });
  assert.deepEqual(await api.porId(123456), referencia);
  for (const [id, porque] of OCULTAS) assert.deepEqual(await api.porId(id), referencia, `${id}: ${porque}`);
  for (const id of PUBLICADAS) {
    const { status, cuerpo } = await api.porId(id);
    assert.equal(status, 200, `${id}: como hoy`);
    assert.equal(cuerpo.data.id, id);
  }
  api.lecturas.length = 0;
  await api.porId(842);
  assert.deepEqual(api.lecturas.filter((l) => l.includes("id=in.")), [
    "propiedades?select=id&id=in.(841)&status=eq.activo&or=(origen_propiedad.is.null,origen_propiedad.neq.owner,aprobacion_status.eq.aprobado)&order=id.asc&offset=0&limit=1000",
  ], "una lectura del desarrollo, con el estado y el gate en la consulta");
  api.lecturas.length = 0;
  await api.porId(19);
  assert.equal(api.lecturas.filter((l) => l.startsWith("propiedades?")).length, 1, "una propiedad suelta no paga otra lectura");
});

test("posts: la unidad de un desarrollo no publicado no viaja con su post, como una no publicada; la publicada y la suelta, como hoy", async () => {
  const api = harness();
  const { status, cuerpo } = await api.posts();
  assert.equal(status, 200);
  const propiedadDe = (id) => cuerpo.data.find((post) => post.id === `post-${id}`).property;
  assert.equal(propiedadDe(NO_PUBLICADA), null, "la referencia: una no publicada");
  assert.equal(propiedadDe(842), null, "842: su desarrollo 841 está eliminado");
  assert.equal(propiedadDe(1294), null, "1294: su desarrollo 1293 está eliminado");
  assert.equal(cuerpo.data.length, POSTS.length, "el post sigue; sólo su propiedad no viaja");
  assert.equal(propiedadDe(745).id, "745");
  assert.equal(propiedadDe(745).parent_id, 742);
  assert.equal(propiedadDe(19).id, "19");
});

test("si la base no responde por el desarrollo, cada ruta responde su error, no la unidad ni una ausencia que parezca real", async () => {
  const api = harness({ falla: (tabla, params) => tabla === "propiedades" && (params.get("parent_id") === "not.is.null" || (params.get("id") ?? "").startsWith("in.")) });
  assert.deepEqual(await api.listar(), { status: 500, cuerpo: { error: "Error al obtener propiedades" } });
  assert.deepEqual(await api.porId(842), { status: 500, cuerpo: { error: "Error al obtener la propiedad" } });
  assert.deepEqual(await api.posts(), { status: 500, cuerpo: { error: "Error al obtener posts" } });
  assert.equal((await api.porId(19)).status, 200, "una suelta no depende de esa lectura");
});

test("si sólo falla la lectura de los desarrollos (la segunda de la lista), la lista responde 500, no una lista sin unidades", async () => {
  const api = harness({ falla: (tabla, params) => tabla === "propiedades" && (params.get("id") ?? "").startsWith("in.") });
  assert.deepEqual(await api.listar(), { status: 500, cuerpo: { error: "Error al obtener propiedades" } });
});

test("un inventario sin unidades lista lo suyo como hoy, y uno con todos sus desarrollos borrados sólo sus sueltas", async () => {
  const sinUnidades = await harness({ inventario: [OTRA] }).listar();
  assert.equal(sinUnidades.status, 200);
  assert.deepEqual(ids(sinUnidades.cuerpo), [701], "el filtro queda en parent_id.is.null y lo suelto sale");
  assert.equal(sinUnidades.cuerpo.pagination.total, 1);
  const borrados = await harness({ inventario: [TERCERA] }).listar();
  assert.equal(borrados.status, 200);
  assert.deepEqual(ids(borrados.cuerpo), [903], "902: su desarrollo 901 está eliminado y no hay ningún desarrollo publicado");
  assert.equal(borrados.cuerpo.pagination.total, 1);
});

test("el bloque PropertyGridV2 del constructor no lista unidades: tampoco la que tiene desarrollo aunque su is_unit diga false", async () => {
  const api = harness();
  const vistas = (await api.grid(RUTH)).map((p) => p.id);
  assert.deepEqual(ordenadas(vistas), [501, 742, 801], "los desarrollos publicados de Ruth, sin 1001 ni ninguna unidad");
});

/** Las lecturas previas de la lista: los `parent_id` de las unidades y cuáles de esos desarrollos están publicados. */
const esLecturaPrevia = (tabla, params) =>
  tabla === "propiedades" && (params.get("select") === "parent_id" || (params.get("select") === "id" && (params.get("id") ?? "").startsWith("in.")));

/** Todas las páginas de 2 de la lista, hasta una vacía (sin fiarse del total). */
async function todaLaLista(api) {
  const vistas = [];
  for (let offset = 0; ; offset += 2) {
    const { status, cuerpo } = await api.listar(`?limit=2&offset=${offset}`);
    if (status !== 200) return { status, cuerpo };
    if (!cuerpo.data.length) return { status, vistas };
    vistas.push(...ids(cuerpo));
  }
}

test("si las lecturas previas llegan sin conteo, se siguen leyendo hasta una página vacía: ninguna unidad publicada se pierde", async () => {
  // Sin Content-Range, supabase-js da `count` nulo; con «0-2/*», `parseInt("*")`: NaN. Ninguno de los dos es un total.
  for (const variante of [true, "total *"]) {
    const api = harness({ maxFilas: 3, sinConteo: (tabla, params) => esLecturaPrevia(tabla, params) && variante });
    const { status, vistas } = await todaLaLista(api);
    assert.equal(status, 200, String(variante));
    assert.deepEqual(ordenadas(vistas), ordenadas(PUBLICADAS), `${variante}: con 3 filas por respuesta y sin conteo, todo lo publicado`);
  }
});

test("con conteo, las lecturas previas piden justo sus páginas: ni una de más ni una de menos", async () => {
  // Con 3 filas por respuesta: las 11 unidades publicadas del inventario en 4 páginas y sus 4 desarrollos publicados en 2, sin pedir una
  // página vacía al final. Sin `count: "exact"` o sin parar en el conteo, cada lista pagaría una lectura más en serie.
  const api = harness({ maxFilas: 3 });
  assert.equal((await api.listar("?limit=2")).status, 200);
  const offsets = (select) => api.lecturas
    .filter((l) => l.startsWith(`propiedades?select=${select}&`) && (select !== "id" || l.includes("&id=in.")))
    .map((l) => Number(/&offset=(\d+)/.exec(l)[1]));
  assert.deepEqual(offsets("parent_id"), [0, 3, 6, 9]);
  assert.deepEqual(offsets("id"), [0, 3]);
});

test("un error a media paginación de las lecturas previas es el 500 de la lista, no las filas que alcanzó a leer", async () => {
  for (const select of ["parent_id", "id"]) {
    const api = harness({ maxFilas: 3, falla: (tabla, params) => esLecturaPrevia(tabla, params) && params.get("select") === select && params.get("offset") === "3" });
    assert.deepEqual(await api.listar(), { status: 500, cuerpo: { error: "Error al obtener propiedades" } }, `falla la segunda página de select=${select}`);
  }
});

test("una fila con desarrollo publicado sale aunque su is_unit diga false: la regla es la de parent_id", async () => {
  const api = harness({ inventario: [CUARTA] });
  const { status, cuerpo } = await api.listar();
  assert.equal(status, 200);
  assert.deepEqual(ordenadas(ids(cuerpo)), [1002, 1003]);
  assert.equal(cuerpo.pagination.total, 2);
  assert.equal((await api.porId(1002)).status, 200);
});

test("si la base no avanza de página ni da conteo, la lectura se rinde a las 100 páginas: un 500, no una petición colgada", async () => {
  let previas = 0;
  const api = harness({
    maxFilas: 3, sinConteo: esLecturaPrevia, ignoraRango: esLecturaPrevia,
    // Para que una versión sin tope también termine (y la prueba falle por su aserción, no colgada).
    falla: (tabla, params) => esLecturaPrevia(tabla, params) && ++previas > 300,
  });
  assert.deepEqual(await api.listar(), { status: 500, cuerpo: { error: "Error al obtener propiedades" } });
  assert.equal(api.lecturas.filter((l) => l.startsWith("propiedades?select=parent_id&")).length, 100, "se rinde a las 100 páginas");
});
