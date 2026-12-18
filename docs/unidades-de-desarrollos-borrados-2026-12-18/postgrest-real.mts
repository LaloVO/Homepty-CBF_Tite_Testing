// Prueba en SÓLO LECTURA contra el PostgREST real de la Suite (producción): ¿dos `.or()` en una consulta de supabase-js se combinan con AND
// (la puerta de aprobación sigue) y el filtro de la rama deja fuera las 13 unidades de Ruth? Sólo imprime conteos y booleanos.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const RAIZ = "/Users/eduardovo/Developer/homepty-cbf/.claude/worktrees/unidades-borradas";
const req = createRequire(`${RAIZ}/package.json`);
const { createClient } = req("@supabase/supabase-js");
const env = Object.fromEntries(readFileSync(`${RAIZ}/.env.local`, "utf8").split("\n").map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]));
if (!env.NEXT_PUBLIC_SUPABASE_URL?.includes("nxouqoyppkiqrhfzovny")) throw new Error("no es la base esperada");
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const pub = await import(`${RAIZ}/lib/property-publication.ts`);
const { data: duena } = await sb.from("propiedades").select("id_usuario").eq("id", 842).single();
const usuarios = [duena.id_usuario];
const RUTH_13 = [842, 1291, 1190, 1193, 1209, 1210, 1214, 1217, 1218, 1227, 1221, 1294, 1295];
const base = () => sb.from("propiedades").select("id, parent_id, status, origen_propiedad, aprobacion_status", { count: "exact" })
  .in("id_usuario", usuarios).eq("status", pub.PUBLIC_STATUS).or(pub.APPROVAL_GATE).order("id").range(0, 999);
const antes = await base();
const { filtro, error: e1 } = await pub.filtroDeDesarrolloPublicado(sb, usuarios);
const despues = await base().or(filtro);
const fallaPuerta = (rows) => rows.filter((r) => !pub.esPublicable(r)).length;
console.log(JSON.stringify({
  antes: { error: antes.error?.message ?? null, total: antes.count, filas: antes.data?.length, de_las_13: antes.data?.filter((r) => RUTH_13.includes(r.id)).length, sin_pasar_la_puerta: fallaPuerta(antes.data ?? []) },
  filtro: { error: e1 ? String(e1.message ?? e1) : null, desarrollos_publicados: filtro === "parent_id.is.null" ? 0 : filtro.split(",").length - 1 },
  despues: { error: despues.error?.message ?? null, total: despues.count, filas: despues.data?.length, de_las_13: despues.data?.filter((r) => RUTH_13.includes(r.id)).length, sin_pasar_la_puerta: fallaPuerta(despues.data ?? []),
    unidades: despues.data?.filter((r) => r.parent_id != null).length },
}));
// La puerta con dos .or(): una consulta que SÓLO la puerta debería filtrar (propiedades de origen owner sin aprobar), con y sin el segundo .or().
const sinAprobar = await sb.from("propiedades").select("id", { count: "exact", head: true }).eq("status", "activo").eq("origen_propiedad", "owner").neq("aprobacion_status", "aprobado");
const conDosOr = await sb.from("propiedades").select("id", { count: "exact", head: true }).eq("status", "activo").eq("origen_propiedad", "owner").neq("aprobacion_status", "aprobado").or(pub.APPROVAL_GATE).or("parent_id.is.null");
console.log(JSON.stringify({ owner_activas_sin_aprobar: sinAprobar.count, las_mismas_con_la_puerta_y_el_segundo_or: conDosOr.count, error: conDosOr.error?.message ?? null }));
