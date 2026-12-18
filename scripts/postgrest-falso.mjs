/*
 * Un PostgREST falso para las pruebas que corren las rutas de CBF con el constructor de consultas REAL de supabase-js
 * (`createClient(..., { global: { fetch: postgrestFalso({ tablas }) } })`).
 *
 * Por qué existe: una prueba que fija el texto de la consulta pasa aunque el filtro esté mal escrito o falte una columna en el
 * `select`. Aquí la URL que de verdad arma supabase-js se evalúa sobre tablas en memoria con la lógica de PostgREST: los filtros de
 * columna (`eq`, `neq`, `is`, `in` y su `not.`), los `or=(…)` y `and=(…)` (varios a la vez se suman con AND, como en PostgREST), el
 * orden, `offset`/`limit`, `Prefer: count=exact` (su `Content-Range`), `.single()` (406 PGRST116 si no es exactamente una fila) y el
 * `max-rows` (cada respuesta se corta en `maxFilas`). Devuelve sólo las columnas pedidas: si una lectura deja de pedir una columna, la
 * fila llega sin ella. Un embebido se resuelve con `embebidos[tabla][alias](fila)` o llega vacío. Sólo lee: una escritura responde 405.
 *
 * `lecturas` recibe cada lectura como `tabla?param=valor&…`, con los valores ya decodificados; `falla(tabla, params)` dice qué lectura
 * responde un error de la base, `sinConteo(tabla, params)` cuál llega sin conteo aunque pida `count=exact` (`true`: sin
 * `Content-Range`; `"total *"`: con el rango y `*` por total), e
 * `ignoraRango(tabla, params)` cuál responde siempre desde la primera fila.
 */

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

export function postgrestFalso({
  tablas, embebidos = {}, maxFilas = 1000, falla = () => false, sinConteo = () => false, ignoraRango = () => false, lecturas = [],
}) {
  return async (url, init = {}) => {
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
    const offset = ignoraRango(tabla, u.searchParams) ? 0 : Number(u.searchParams.get("offset") ?? 0);
    const limite = Math.min(maxFilas, u.searchParams.has("limit") ? Number(u.searchParams.get("limit")) : Infinity);
    const pagina = filas.slice(offset, offset + limite).map((fila) => proyectar(fila, u.searchParams.get("select") ?? "*", embebidos[tabla]));
    const headers = {};
    const conteo = sinConteo(tabla, u.searchParams); // false; true (sin Content-Range); o "total *" (Content-Range sin total)
    if (/count=exact/.test(cabeceras.get("prefer") ?? "") && (!conteo || conteo === "total *")) {
      headers["Content-Range"] = `${pagina.length ? `${offset}-${offset + pagina.length - 1}` : "*"}/${conteo === "total *" ? "*" : filas.length}`;
    }
    if ((cabeceras.get("accept") ?? "").startsWith("application/vnd.pgrst.object+json")) {
      return pagina.length === 1
        ? Response.json(pagina[0], { headers })
        : Response.json({ code: "PGRST116", details: `The result contains ${pagina.length} rows`, hint: null,
          message: "JSON object requested, multiple (or no) rows returned" }, { status: 406 });
    }
    return Response.json(pagina, { headers });
  };
}
