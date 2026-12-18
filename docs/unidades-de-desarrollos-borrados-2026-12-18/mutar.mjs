// Unidades de desarrollos borrados (2026-12-18) · Una mutación por regla (Regla 9; owner, entradas 118, 177 y 178): cada una cambia la
// regla en el código y corre la prueba que la cuida; la mutación tiene que MORIR por aserción (una prueba falla con ERR_ASSERTION, no
// porque la corrida se caiga). Si alguna vive, la prueba no cuida esa regla.
//
// Uso, desde la raíz de CBF:  node docs/unidades-de-desarrollos-borrados-2026-12-18/mutar.mjs [--solo C01,C02]
// Muta el archivo en su lugar y lo restaura siempre (también con Ctrl-C o SIGTERM); al final comprueba que cada archivo quedó idéntico.
// Escribe `resultado.json` junto a este archivo. Antes de mutar, la prueba tiene que pasar con el código tal cual.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const RAIZ = fileURLToPath(new URL("../../", import.meta.url));
const POLITICA = "lib/property-publication.ts";
const LISTA = "app/api/cbf/properties/route.ts";
const FICHA = "app/api/cbf/properties/[id]/route.ts";
const POSTS = "app/api/cbf/posts/route.ts";
const PRUEBA = ["node", "--no-warnings", "--experimental-strip-types", "--test", "--test-reporter=tap", "scripts/test-unidades-de-desarrollos-borrados.mjs"];

const MUTACIONES = [
  // ── La lista ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  { id: "C01", regla: "la lista sin el filtro del desarrollo (la regla sólo por id)", archivo: LISTA,
    cambios: [["    query = query.or(conDesarrolloPublicado);\n", ""]] },
  { id: "C02", regla: "el filtro invertido: deja pasar las unidades de los desarrollos NO publicados", archivo: POLITICA,
    cambios: [["`parent_id.is.null,parent_id.in.(${", "`parent_id.is.null,parent_id.not.in.(${"]] },
  { id: "C03", regla: "el filtro deja fuera toda unidad, también las de un desarrollo publicado", archivo: POLITICA,
    cambios: [["    filtro: publicados.size ? `", "    filtro: false ? `"]] },
  { id: "C04", regla: "el filtro en memoria, después de paginar (el total y las páginas dejan de ser los de lo publicado)", archivo: LISTA,
    cambios: [
      ["    query = query.or(conDesarrolloPublicado);\n", ""],
      ["conOperacionPublicada((data || []).map(proyectarPropiedadPublica), catalogo || [])",
        "conOperacionPublicada((data || []).filter((fila: { parent_id?: unknown }) => fila.parent_id == null || new RegExp(`[(,]${fila.parent_id}[,)]`).test(conDesarrolloPublicado)).map(proyectarPropiedadPublica), catalogo || [])"],
    ] },
  { id: "C05", regla: "las lecturas previas sin páginas: sólo la primera respuesta (el max-rows las corta)", archivo: POLITICA,
    cambios: [["    filas.push(...data);\n    desde += data.length;\n    total = typeof count === \"number\" && Number.isFinite(count) ? count : desde + 1;\n", "    filas.push(...data);\n    break;\n"]] },
  // ── Por id ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  { id: "C06", regla: "por id sin la condición del desarrollo (la regla sólo en la lista)", archivo: FICHA,
    cambios: [["    if (parentIdDeLaFila != null) {", "    if (false) {"]] },
  { id: "C07", regla: "por id con la condición invertida", archivo: FICHA,
    cambios: [["      if (!publicados.has(Number(parentIdDeLaFila))) {", "      if (publicados.has(Number(parentIdDeLaFila))) {"]] },
  { id: "C08", regla: "por id la oculta responde distinto que una no publicada (403)", archivo: FICHA,
    cambios: [["      if (!publicados.has(Number(parentIdDeLaFila))) {\n        return NextResponse.json(\n          { error: \"Propiedad no encontrada\" },\n          { status: 404 }",
      "      if (!publicados.has(Number(parentIdDeLaFila))) {\n        return NextResponse.json(\n          { error: \"Propiedad no encontrada\" },\n          { status: 403 }"]] },
  { id: "C09", regla: "por id, sin respuesta de la base por el desarrollo, la unidad se da por no encontrada (un fallo parece ausencia)", archivo: FICHA,
    cambios: [["      if (errorDesarrollo) {", "      if (false) {"]] },
  // ── Posts ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  { id: "C10", regla: "posts sin la condición del desarrollo", archivo: POSTS,
    cambios: [["      const property = embebida?.parent_id != null && !publicados.has(Number(embebida.parent_id)) ? null : embebida;", "      const property = embebida;"]] },
  { id: "C11", regla: "posts deja de pedir parent_id en el embebido", archivo: POSTS,
    cambios: [["          status, origen_propiedad, aprobacion_status, parent_id,", "          status, origen_propiedad, aprobacion_status,"]] },
  { id: "C12", regla: "posts, sin respuesta de la base por los desarrollos, publica sin la regla", archivo: POSTS,
    cambios: [["    if (errorDesarrollos) {", "    if (false) {"]] },
  // ── La política del desarrollo ────────────────────────────────────────────────────────────────────────────────────────────────
  { id: "C13", regla: "el desarrollo sin el estado en la consulta (un desarrollo eliminado o pausado cuenta como publicado)", archivo: POLITICA,
    cambios: [["      .in(\"id\", unicos)\n      .eq(\"status\", PUBLIC_STATUS)\n", "      .in(\"id\", unicos)\n"]] },
  { id: "C14", regla: "el desarrollo sin el gate de aprobación (el de un propietario sin aprobar cuenta como publicado)", archivo: POLITICA,
    cambios: [["      .in(\"id\", unicos)\n      .eq(\"status\", PUBLIC_STATUS)\n      .or(APPROVAL_GATE)\n", "      .in(\"id\", unicos)\n      .eq(\"status\", PUBLIC_STATUS)\n"]] },
  // ── Revisión del 2026-12-18 (revision/REVIEW.md) ───────────────────────────────────────────────────────────────────────────────
  { id: "C15", regla: "la lista ignora el error de la lectura de los desarrollos (un fallo parece una lista sin unidades)", archivo: POLITICA,
    cambios: [["  if (error) return { filtro: null, error };\n  return {", "  return {"]] },
  { id: "C16", regla: "sin desarrollos publicados el filtro es nulo (500 a todo inventario sin unidades)", archivo: POLITICA,
    cambios: [[": \"parent_id.is.null\",\n", ": null,\n"]] },
  { id: "C17", regla: "sin desarrollos publicados el filtro deja pasar todo (salen las unidades de desarrollos borrados)", archivo: POLITICA,
    cambios: [[": \"parent_id.is.null\",\n", ": \"parent_id.is.null,parent_id.not.is.null\",\n"]] },
  { id: "C18", regla: "los desarrollos publicados se leen siempre desde la primera página", archivo: POLITICA,
    cambios: [["      .order(\"id\", { ascending: true })\n      .range(desde, hasta),\n  );\n  return { publicados", "      .order(\"id\", { ascending: true })\n      .range(0, 999),\n  );\n  return { publicados"]] },
  { id: "C19", regla: "la lectura de las unidades sin el inventario del sitio (lee las de toda la base)", archivo: POLITICA,
    cambios: [["      .select(\"parent_id\", { count: \"exact\" })\n      .in(\"id_usuario\", usuarios)\n", "      .select(\"parent_id\", { count: \"exact\" })\n"]] },
  { id: "C20", regla: "la lectura de las unidades pagina sin un orden estable", archivo: POLITICA,
    cambios: [["      .not(\"parent_id\", \"is\", null)\n      .order(\"id\", { ascending: true })\n", "      .not(\"parent_id\", \"is\", null)\n"]] },
  { id: "C21", regla: "la lectura de los desarrollos pagina sin un orden estable", archivo: POLITICA,
    cambios: [["      .or(APPROVAL_GATE)\n      .order(\"id\", { ascending: true })\n      .range(desde, hasta),\n  );\n  return { publicados", "      .or(APPROVAL_GATE)\n      .range(desde, hasta),\n  );\n  return { publicados"]] },
  { id: "C22", regla: "el grid del constructor reconoce las unidades sólo por is_unit", archivo: "lib/db.ts",
    cambios: [["      .is(\"parent_id\", null) // Una unidad es la que tiene desarrollo (entradas 177 y 178), aunque su `is_unit` no lo diga\n", ""]] },
  // ── Segunda revisión del 2026-12-18 (revision/REVIEW-2.md) ─────────────────────────────────────────────────────────────────────
  { id: "C23", regla: "sin conteo, las lecturas previas se quedan con la primera página", archivo: POLITICA,
    cambios: [["    total = typeof count === \"number\" && Number.isFinite(count) ? count : desde + 1;\n", "    total = count ?? 0;\n"]] },
  { id: "C24", regla: "un error a media paginación se toma como el fin de las filas", archivo: POLITICA,
    cambios: [["    if (error) return { filas, error };\n", "    if (error) break;\n"]] },
  { id: "C25", regla: "la lectura de las unidades exige is_unit (una fila con desarrollo y is_unit false se pierde)", archivo: POLITICA,
    cambios: [["      .not(\"parent_id\", \"is\", null)\n", "      .not(\"parent_id\", \"is\", null)\n      .eq(\"is_unit\", true)\n"]] },
  { id: "C26", regla: "sin el tope de páginas, una base que no avanza deja la petición colgada", archivo: POLITICA,
    cambios: [["    if (pagina === PAGINAS_MAXIMAS) return { filas, error: new Error(`la lectura no terminó en ${PAGINAS_MAXIMAS} páginas`) };\n", ""]] },
  // ── Tercera revisión del 2026-12-18 (revision/REVIEW-3.md) ─────────────────────────────────────────────────────────────────────
  { id: "C27", regla: "un total «*» (NaN) se toma como conteo y la lectura para en la primera página", archivo: POLITICA,
    cambios: [["    total = typeof count === \"number\" && Number.isFinite(count) ? count : desde + 1;\n", "    total = count ?? desde + 1;\n"]] },
  { id: "C28", regla: "la lectura de las unidades no pide el conteo (una lectura más en cada lista)", archivo: POLITICA,
    cambios: [["      .select(\"parent_id\", { count: \"exact\" })\n", "      .select(\"parent_id\")\n"]] },
  { id: "C29", regla: "la lectura de los desarrollos no pide el conteo", archivo: POLITICA,
    cambios: [["      .select(\"id\", { count: \"exact\" })\n", "      .select(\"id\")\n"]] },
  { id: "C30", regla: "las lecturas previas ignoran el conteo y siempre piden una página más", archivo: POLITICA,
    cambios: [["    total = typeof count === \"number\" && Number.isFinite(count) ? count : desde + 1;\n", "    total = desde + 1;\n"]] },
];

const solo = process.argv.includes("--solo") ? new Set(process.argv[process.argv.indexOf("--solo") + 1].split(",")) : null;
const originales = new Map();
const leer = (archivo) => readFileSync(new URL(archivo, `file://${RAIZ}`), "utf8");
const escribir = (archivo, texto) => writeFileSync(new URL(archivo, `file://${RAIZ}`), texto);
for (const { archivo } of MUTACIONES) if (!originales.has(archivo)) originales.set(archivo, leer(archivo));
const restaurar = () => { for (const [archivo, texto] of originales) escribir(archivo, texto); };
// También con SIGTERM (un comando cortado por tiempo): ningún archivo mutado se queda en el worktree.
for (const senal of ["SIGINT", "SIGTERM"]) process.on(senal, () => { restaurar(); process.exit(130); });

const correr = () => spawnSync(PRUEBA[0], PRUEBA.slice(1), { cwd: RAIZ, encoding: "utf8", timeout: 180_000 });
/** Las pruebas que fallan, cada una con si falló por una aserción (su bloque YAML de TAP trae `code: 'ERR_ASSERTION'`). */
function fallidas(salida) {
  const lineas = salida.split("\n");
  const resultado = [];
  for (let i = 0; i < lineas.length; i++) {
    const m = /^not ok \d+ - (.+)$/.exec(lineas[i]);
    if (!m) continue;
    let bloque = "";
    for (let j = i + 1; j < lineas.length && !/^(ok|not ok) \d+ /.test(lineas[j]) && !/^# /.test(lineas[j]); j++) bloque += `${lineas[j]}\n`;
    resultado.push({ prueba: m[1], porAsercion: /code: 'ERR_ASSERTION'/.test(bloque) });
  }
  return resultado;
}

const base = correr();
if (base.status !== 0) {
  console.error("La prueba no pasa con el código tal cual; no se muta nada.\n", fallidas(base.stdout).map((f) => f.prueba).join("\n"));
  process.exit(1);
}

const resultado = [];
try {
  for (const mutacion of MUTACIONES) {
    if (solo && !solo.has(mutacion.id)) continue;
    let texto = originales.get(mutacion.archivo);
    for (const [viejo, nuevo] of mutacion.cambios) {
      const veces = texto.split(viejo).length - 1;
      if (veces !== 1) throw new Error(`${mutacion.id}: «${viejo.slice(0, 60)}» aparece ${veces} veces en ${mutacion.archivo}`);
      texto = texto.replace(viejo, nuevo);
    }
    escribir(mutacion.archivo, texto);
    const corrida = correr();
    escribir(mutacion.archivo, originales.get(mutacion.archivo));
    const pruebas = fallidas(corrida.stdout);
    // Muere sólo si una prueba falla por una aserción, no si la corrida se cae por otra razón.
    const muere = corrida.status !== 0 && pruebas.some((p) => p.porAsercion);
    resultado.push({ id: mutacion.id, regla: mutacion.regla, archivo: mutacion.archivo, muere, salida: corrida.status, signal: corrida.signal, fallan: pruebas });
    console.log(`${mutacion.id} ${muere ? "MUERE" : "VIVE "} · ${mutacion.regla}${pruebas.length ? ` · ${pruebas.length} prueba(s), ${pruebas.filter((p) => p.porAsercion).length} por aserción` : ""}`);
  }
} finally {
  restaurar();
}
for (const [archivo, texto] of originales) if (leer(archivo) !== texto) throw new Error(`${archivo} no quedó idéntico`);
const vivas = resultado.filter((r) => !r.muere);
writeFileSync(new URL("resultado.json", import.meta.url), `${JSON.stringify({ fecha: new Date().toISOString(), muertas: resultado.length - vivas.length, total: resultado.length, resultado }, null, 2)}\n`);
console.log(`\n${resultado.length - vivas.length} de ${resultado.length} mueren por aserción; cada archivo restaurado e idéntico.`);
process.exit(vivas.length ? 1 : 0);
