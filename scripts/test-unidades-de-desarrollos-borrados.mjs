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
const RUTH = "52a29e2b-0000-4000-8000-0000000000a5";
const OTRA = "6f1c0d3e-0000-4000-8000-0000000000b7";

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
  comun(19, { is_unit: true, parent_id: null, nombre: "Local en renta", id_tipo_accion: 2, precio: 15_000 }),
  comun(20, { is_unit: true, parent_id: null, status: "pausado" }),
];

/** Las unidades que no se publican por su desarrollo, cada una con su razón. */
const OCULTAS = [
  [842, "su desarrollo 841 está eliminado (Ruth Flores)"],
  [1294, "su desarrollo 1293 está eliminado (Ruth Flores)"],
  [1295, "su desarrollo 1293 está eliminado (Ruth Flores)"],
  [402, "su desarrollo 401 está pausado"],
  [302, "su desarrollo 301 es de un propietario y no está aprobado"],
  [602, "su desarrollo 999 no existe"],
];
/** Lo que el sitio de Ruth publica, como hoy: el desarrollo y su unidad, la de un desarrollo aprobado, la de un desarrollo
 *  publicado de otra cuenta (la regla mira la publicación del desarrollo, no de quién es) y la suelta. */
const PUBLICADAS = [742, 745, 501, 502, 702, 19];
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

// ── PostgREST falso ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Separa por las comas de primer nivel: `a.is.null,b.in.(1,2)` da `["a.is.null", "b.in.(1,2)"]`. */
function porComas(texto) {
  const partes = [];
  let nivel = 0;
  let actual = "";
  for (const c of texto) {
    if (c === "(") nivel++;
    else if (c === ")") nivel--;
    if (c === "," && nivel === 0) {
      partes.push(actual);
      actual = "";
    } else actual += c;
  }
  if (actual !== "") partes.push(actual);
  return partes;
}

/** `op.valor` sobre una celda con la lógica de tres valores de SQL: con NULL, `eq`, `neq` e `in` no son ni verdad ni mentira. */
function cumple(celda, operacion) {
  if (operacion.startsWith("not.")) {
    const r = cumple(celda, operacion.slice(4));
    return r === null ? null : !r;
  }
  const punto = operacion.indexOf(".");
  const op = operacion.slice(0, punto);
  const valor = operacion.slice(punto + 1);
  if (op === "is") {
    if (valor === "null") return celda == null;
    if (valor === "true" || valor === "false") return celda === (valor === "true");
    throw new Error(`is.${valor}: sin soporte en el PostgREST falso`);
  }
  if (celda == null) return null;
  if (op === "eq") return String(celda) === valor;
  if (op === "neq") return String(celda) !== valor;
  if (op === "in") return porComas(valor.slice(1, -1)).map((v) => v.replace(/^"(.*)"$/, "$1")).includes(String(celda));
  throw new Error(`${op}: sin soporte en el PostgREST falso`);
}

function cumpleLogica(fila, tipo, condiciones) {
  const r = condiciones.map((condicion) => {
    const anidada = /^(not\.)?(or|and)\((.*)\)$/.exec(condicion);
    if (anidada) {
      const valor = cumpleLogica(fila, anidada[2], porComas(anidada[3]));
      return anidada[1] && valor !== null ? !valor : valor;
    }
    const punto = condicion.indexOf(".");
    return cumple(fila[condicion.slice(0, punto)], condicion.slice(punto + 1));
  });
  if (tipo === "or") return r.includes(true) ? true : r.includes(null) ? null : false;
  return r.includes(false) ? false : r.includes(null) ? null : true;
}

/** Sólo las columnas pedidas, como PostgREST; un embebido se resuelve con `embebidos[alias]` o llega vacío. */
function proyectar(fila, select, embebidos = {}) {
  const salida = {};
  for (const item of porComas(select)) {
    const embebida = /^(?:(\w+):)?(\w+)(?:!\w+)?\((.*)\)$/.exec(item);
    if (embebida) {
      const nombre = embebida[1] ?? embebida[2];
      const resuelta = embebidos[nombre]?.(fila);
      salida[nombre] = resuelta === undefined ? [] : resuelta && proyectar(resuelta, embebida[3]);
    } else if (item === "*") Object.assign(salida, fila);
    else {
      const [alias, columna] = item.includes(":") ? item.split(":") : [item, item];
      salida[alias] = fila[columna] ?? null;
    }
  }
  return salida;
}

const RESERVADOS = new Set(["select", "order", "limit", "offset"]);

/** `maxFilas`: el `max-rows` de PostgREST. `falla(tabla, params)`: la lectura que debe responder un error de la base. */
function harness({ maxFilas = 1000, falla = () => false } = {}) {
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
    global: { fetch: async (url, init = {}) => {
      const u = new URL(String(url));
      const tabla = u.pathname.split("/").at(-1);
      const metodo = (init.method ?? "GET").toUpperCase();
      if (metodo !== "GET") return Response.json({ message: `el PostgREST falso sólo lee (${metodo} ${tabla})` }, { status: 405 });
      lecturas.push(`${tabla}?${[...u.searchParams].map(([clave, valor]) => `${clave}=${valor}`).join("&")}`);
      if (falla(tabla, u.searchParams)) return Response.json({ code: "57014", message: "canceling statement due to statement timeout" }, { status: 500 });
      const cabeceras = new Headers(init.headers);
      let filas = (tablas[tabla] ?? []).filter((fila) => [...u.searchParams].every(([clave, valor]) => {
        if (RESERVADOS.has(clave)) return true;
        if (clave === "or" || clave === "and") return cumpleLogica(fila, clave, porComas(valor.slice(1, -1))) === true;
        return cumple(fila[clave], valor) === true;
      }));
      const orden = u.searchParams.get("order");
      if (orden) {
        const claves = orden.split(",").map((parte) => parte.split("."));
        filas = [...filas].sort((a, b) => {
          for (const [columna, direccion] of claves) {
            if (a[columna] === b[columna]) continue;
            const c = a[columna] == null ? 1 : b[columna] == null ? -1 : a[columna] < b[columna] ? -1 : 1;
            return direccion === "desc" ? -c : c;
          }
          return 0;
        });
      }
      const offset = Number(u.searchParams.get("offset") ?? 0);
      const limite = Math.min(maxFilas, u.searchParams.has("limit") ? Number(u.searchParams.get("limit")) : Infinity);
      const pagina = filas.slice(offset, offset + limite).map((fila) => proyectar(fila, u.searchParams.get("select") ?? "*", embebidos[tabla]));
      const headers = {};
      if (/count=exact/.test(cabeceras.get("prefer") ?? "")) {
        headers["Content-Range"] = `${pagina.length ? `${offset}-${offset + pagina.length - 1}` : "*"}/${filas.length}`;
      }
      if ((cabeceras.get("accept") ?? "").startsWith("application/vnd.pgrst.object+json")) {
        return pagina.length === 1
          ? Response.json(pagina[0], { headers })
          : Response.json({ code: "PGRST116", details: `The result contains ${pagina.length} rows`, hint: null,
            message: "JSON object requested, multiple (or no) rows returned" }, { status: 406 });
      }
      return Response.json(pagina, { headers });
    } },
  });
  const contexto = { siteId: SITIO, userId: RUTH, organizationId: null, accessBasis: "legacy_grant" };
  const dependencias = {
    "next/server": { NextRequest, NextResponse },
    "@/lib/auth": { authMiddleware: async () => contexto, getInventoryUserIds: async () => [RUTH] },
    "@/lib/lead-operation": loadModule("lib/lead-operation.ts", {}),
    "@/lib/property-publication": loadModule("lib/property-publication.ts", {}),
    "@/lib/supabase": { supabase: cliente },
  };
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
  for (let offset = 0; offset < PUBLICADAS.length + 2; offset += 2) {
    const { status, cuerpo } = await api.listar(`?limit=2&offset=${offset}`);
    assert.equal(status, 200);
    assert.equal(cuerpo.pagination.total, PUBLICADAS.length, `offset ${offset}: el total es el de lo publicado`);
    assert.ok(cuerpo.data.length === 2 || offset + 2 > PUBLICADAS.length, `offset ${offset}: una página llena, no una con huecos`);
    vistas.push(...ids(cuerpo));
  }
  assert.deepEqual(ordenadas(vistas), ordenadas(PUBLICADAS), "las páginas juntas son lo publicado, sin repetir ni saltar");
  const paginadas = api.lecturas.filter((l) => l.startsWith("propiedades?select=id,nombre"));
  assert.equal(paginadas.length, 4);
  for (const lectura of paginadas) {
    const filtro = /&or=\(parent_id\.is\.null,parent_id\.in\.\(([0-9,]+)\)\)/.exec(lectura);
    assert.ok(filtro, "la consulta paginada lleva el filtro del desarrollo");
    assert.deepEqual(ordenadas(filtro[1].split(",").map(Number)), [501, 701, 742], "sólo los desarrollos publicados");
  }
});

test("lista: con el max-rows de PostgREST, los desarrollos de todas las unidades se leen por páginas", async () => {
  // Con 3 filas por respuesta, las 9 unidades publicadas del inventario llegan en 3 páginas; sin leerlas todas, las de los
  // desarrollos publicados (742, 501 y 701) se perderían junto con las ocultas.
  const api = harness({ maxFilas: 3 });
  const vistas = [];
  for (let offset = 0; offset < PUBLICADAS.length; offset += 2) {
    const { cuerpo } = await api.listar(`?limit=2&offset=${offset}`);
    assert.equal(cuerpo.pagination.total, PUBLICADAS.length);
    vistas.push(...ids(cuerpo));
  }
  assert.deepEqual(ordenadas(vistas), ordenadas(PUBLICADAS), "una unidad de un desarrollo publicado no se pierde por el tope de filas");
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
  assert.deepEqual(ordenadas(ids((await api.listar("?is_unit=true")).cuerpo)), [19, 502, 702, 745]);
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
    "propiedades?select=id&id=in.(841)&status=eq.activo&or=(origen_propiedad.is.null,origen_propiedad.neq.owner,aprobacion_status.eq.aprobado)",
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
