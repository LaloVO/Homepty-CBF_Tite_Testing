#!/usr/bin/env node
/**
 * HPY-224 · Las rutas internas de una orden en el build de producción (`next start`), contra un Supabase falso local (PostgREST en
 * http://127.0.0.1:54409; nunca la base compartida): la orden de una cuenta viva, la de una cuenta en eliminación, la de una cuenta de la
 * que la base no puede decir nada y una orden que la base no alcanza a leer (500 `query_failed`, no «no existe»). Comprueba lo compilado:
 * las pruebas de scripts/test-personaliza.mjs corren el TypeScript transpilado en un vm. Las lecturas responden como PostgREST
 * (scripts/postgrest-falso.mjs, sólo las columnas pedidas; un embebido sin pista entre site_orders y project_intakes, PGRST201). Las llaves
 * internas son de mentira y nada sale de la máquina.
 *
 * Uso (desde la raíz del worktree; puertos 3242 y 54409 libres). Next fija `NEXT_PUBLIC_SUPABASE_URL` al compilar, así que el build tiene
 * que apuntar a este puerto: `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54409 SUPABASE_SERVICE_ROLE_KEY=ficticia-sin-valor pnpm build`.
 *   node docs/hpy224-sitio-incluido-2026-12-22/rutas-internas-local.mjs > docs/hpy224-sitio-incluido-2026-12-22/rutas-internas-local.txt
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { postgrestFalso } from "../../scripts/postgrest-falso.mjs";

const RAIZ = new URL("../../", import.meta.url).pathname;
const BASE = "http://127.0.0.1:54409";
const CBF = "http://127.0.0.1:3242";
const LLAVES = { CBF_FACTORY_READ_KEY: "factory-local", CBF_FACTORY_STATUS_KEY: "avance-local", CBF_PROVISION_KEY: "provision-local" };
const VIVA = "6f1c0d3e-0000-4000-8000-0000000000a1";
const EN_ELIMINACION = "6f1c0d3e-0000-4000-8000-0000000000a2";
const SIN_RESPUESTA = "6f1c0d3e-0000-4000-8000-0000000000a3";
const NOMBRES = { [VIVA]: "la cuenta viva", [EN_ELIMINACION]: "la cuenta en eliminación", [SIN_RESPUESTA]: "la cuenta sin respuesta" };
const SITIO_NUEVO = "51e51e00-0000-4000-8000-00000000a1a1";
const SITIO_EXISTENTE = "51e51e00-0000-4000-8000-00000000e015";

const orden = (n, comprador, extra = {}) => ({
  id: `3f1d2c4b-5a69-4e7d-8c1b-2a3e4f5d6c${String(n).padStart(2, "0")}`, purchaser_user_id: comprador, subject_type: "user",
  subject_id: comprador, requested_organization_name: null, required_plan_id: "asesor", amount_mxn_cents: 0, currency: "mxn",
  visual_reference_slugs: [], payment_status: "paid", fulfillment_status: "release_approved", factory_slug: "sitio-local",
  site_manifest: { product_shell: "asesor" }, qa_report: { aprobado: true }, user_site_id: null, blocked_reason: null,
  created_at: "2026-12-22T18:00:00Z", ...extra,
});
const O = {
  disenoViva: orden(1, VIVA, { fulfillment_status: "designing" }),
  disenoEliminada: orden(2, EN_ELIMINACION, { fulfillment_status: "designing" }),
  disenoSinRespuesta: orden(3, SIN_RESPUESTA, { fulfillment_status: "designing" }),
  listaViva: orden(4, VIVA, { fulfillment_status: "ready_local" }),
  listaEliminada: orden(5, EN_ELIMINACION, { fulfillment_status: "ready_local" }),
  listaSinRespuesta: orden(6, SIN_RESPUESTA, { fulfillment_status: "ready_local" }),
  aprobadaViva: orden(7, VIVA),
  aprobadaEliminada: orden(8, EN_ELIMINACION),
  conSitioEliminada: orden(9, EN_ELIMINACION, { fulfillment_status: "provisioning", user_site_id: SITIO_EXISTENTE }),
  aprobadaSinRespuesta: orden(10, SIN_RESPUESTA),
  factoryEliminada: orden(11, EN_ELIMINACION, { fulfillment_status: "ready_for_factory" }),
};
const NO_EXISTE = "3f1d2c4b-5a69-4e7d-8c1b-2a3e4f5d6c99";
/** Una orden que la base no alcanza a leer (statement timeout): no es una que no exista. */
const NO_SE_LEE = "3f1d2c4b-5a69-4e7d-8c1b-2a3e4f5d6c98";

// ── Supabase falso ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
const lecturas = [];
const escrituras = [];
const preguntas = [];
const leer = postgrestFalso({
  tablas: {
    site_orders: Object.values(O),
    user_sites: [{ id: SITIO_EXISTENTE, site_order_id: O.conSitioEliminada.id, cbf_api_key: `cbf_live_${"e".repeat(43)}` }],
    usuarios: [],
    organization_members: [],
  },
  embebidos: { site_orders: { project_intakes: () => ({ company_name: "Sitio Local", vision_brief: "Un sitio claro para mis rentas." }) } },
});
const base = createServer(async (req, res) => {
  const partes = [];
  for await (const parte of req) partes.push(parte);
  const texto = Buffer.concat(partes).toString();
  const u = new URL(req.url, BASE);
  const tabla = u.pathname.split("/").at(-1);
  const responder = async (r) => {
    res.writeHead(r.status, { "Content-Type": "application/json", ...Object.fromEntries(r.headers) });
    res.end(await r.text());
  };
  if (u.pathname === "/rest/v1/rpc/usuario_eliminado") {
    const { p_user } = JSON.parse(texto);
    preguntas.push(p_user);
    if (p_user === SIN_RESPUESTA) return responder(Response.json({ code: "57014", message: "canceling statement due to statement timeout" }, { status: 500 }));
    return responder(Response.json(p_user === EN_ELIMINACION));
  }
  if (req.method === "GET") {
    lecturas.push(tabla);
    if (tabla === "site_orders" && u.searchParams.get("id") === `eq.${NO_SE_LEE}`) {
      return responder(Response.json({ code: "57014", message: "canceling statement due to statement timeout" }, { status: 500 }));
    }
    if (tabla === "site_orders" && /project_intakes\(/.test(u.searchParams.get("select") ?? "")) {
      return responder(Response.json({ code: "PGRST201", message: "Could not embed because more than one relationship was found for 'site_orders' and 'project_intakes'" }, { status: 300 }));
    }
    return responder(await leer(u.href, { method: "GET", headers: req.headers }));
  }
  escrituras.push(`${req.method} ${tabla}`);
  if (req.method === "POST" && tabla === "user_sites") return responder(Response.json({ id: SITIO_NUEVO }, { status: 201 }));
  res.writeHead(req.method === "POST" ? 201 : 204);
  res.end();
});
await new Promise((listo) => base.listen(54409, "127.0.0.1", listo));

// ── CBF compilado ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const registrosDelServidor = [];
const cbf = spawn(`${RAIZ}node_modules/.bin/next`, ["start", "-p", "3242", "-H", "127.0.0.1"], {
  cwd: RAIZ,
  env: { ...process.env, ...LLAVES, NEXT_PUBLIC_SUPABASE_URL: BASE, SUPABASE_SERVICE_ROLE_KEY: "ficticia-sin-valor", NEXT_TELEMETRY_DISABLED: "1" },
});
for (const flujo of [cbf.stdout, cbf.stderr]) flujo.on("data", (d) => registrosDelServidor.push(...String(d).split("\n").filter(Boolean)));
let codigo = 1;
try {
  for (let intento = 0; ; intento++) {
    try {
      await fetch(`${CBF}/api/internal/site-orders/${NO_EXISTE}/factory`);
      break;
    } catch (error) {
      if (intento > 240) throw error;
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  const lineas = ["# HPY-224 · las rutas internas de una orden en el build de producción (next start -p 3242) contra un Supabase falso en 127.0.0.1:54409", ""];
  const pedir = async (que, metodo, ruta, orderId, { llave, cuerpo } = {}) => {
    const antes = [lecturas.length, escrituras.length, preguntas.length];
    const r = await fetch(`${CBF}/api/internal/site-orders/${orderId}/${ruta}`, {
      method: metodo,
      headers: { ...(llave ? { authorization: `Bearer ${llave}` } : {}), "Content-Type": "application/json" },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    const cuerpoDeLaRespuesta = await r.json();
    const hecho = {
      status: r.status, cuerpo: cuerpoDeLaRespuesta, lecturas: lecturas.slice(antes[0]), escrituras: escrituras.slice(antes[1]),
      preguntas: preguntas.slice(antes[2]),
    };
    const visible = { ...cuerpoDeLaRespuesta, ...(typeof cuerpoDeLaRespuesta.cbf_api_key === "string" ? { cbf_api_key: `cbf_live_<${cuerpoDeLaRespuesta.cbf_api_key.length - 9} caracteres>` } : {}) };
    lineas.push(`${que} → ${r.status} ${JSON.stringify(visible)} · escrituras: ${hecho.escrituras.join(", ") || "ninguna"}`
      + ` · lee user_sites: ${hecho.lecturas.includes("user_sites") ? "sí" : "no"} · usuario_eliminado: ${hecho.preguntas.map((p) => NOMBRES[p] ?? p).join(", ") || "no se pregunta"}`);
    return hecho;
  };
  const NO_ENCONTRADA = { ok: false, error: "order_not_found" };
  const SIN_SABER = { ok: false, error: "account_status_unavailable" };
  const SIN_LEER = { ok: false, error: "query_failed" };
  const AVANCE = { status: "ready_local", factory_slug: "sitio-local", site_manifest: { product_shell: "asesor" }, qa_report: { aprobado: true } };
  const APROBACION = { approved_by: "5e1e5e1e-0000-4000-8000-0000000000e1", reason: "QA revisado con el cliente" };

  lineas.push("## PATCH …/progress (CBF_FACTORY_STATUS_KEY)");
  let h = await pedir("sin llave", "PATCH", "progress", O.disenoEliminada.id, { cuerpo: AVANCE });
  assert.deepEqual([h.status, h.lecturas, h.preguntas], [401, [], []]);
  h = await pedir("orden que no existe", "PATCH", "progress", NO_EXISTE, { llave: LLAVES.CBF_FACTORY_STATUS_KEY, cuerpo: AVANCE });
  assert.deepEqual([h.status, h.cuerpo], [404, NO_ENCONTRADA]);
  h = await pedir("la base no responde al leer la orden", "PATCH", "progress", NO_SE_LEE, { llave: LLAVES.CBF_FACTORY_STATUS_KEY, cuerpo: AVANCE });
  assert.deepEqual([h.status, h.cuerpo, h.preguntas, h.escrituras], [500, SIN_LEER, [], []]);
  h = await pedir("cuenta viva, designing → ready_local", "PATCH", "progress", O.disenoViva.id, { llave: LLAVES.CBF_FACTORY_STATUS_KEY, cuerpo: AVANCE });
  assert.deepEqual([h.status, h.escrituras], [200, ["PATCH site_orders", "POST site_order_events"]]);
  h = await pedir("cuenta en eliminación, designing → ready_local", "PATCH", "progress", O.disenoEliminada.id, { llave: LLAVES.CBF_FACTORY_STATUS_KEY, cuerpo: AVANCE });
  assert.deepEqual([h.status, h.cuerpo, h.escrituras, h.preguntas], [404, NO_ENCONTRADA, [], [EN_ELIMINACION]]);
  h = await pedir("cuenta sin respuesta", "PATCH", "progress", O.disenoSinRespuesta.id, { llave: LLAVES.CBF_FACTORY_STATUS_KEY, cuerpo: AVANCE });
  assert.deepEqual([h.status, h.cuerpo, h.escrituras], [503, SIN_SABER, []]);

  lineas.push("", "## POST …/release-approval (CBF_PROVISION_KEY)");
  h = await pedir("sin llave", "POST", "release-approval", O.listaEliminada.id, { cuerpo: APROBACION });
  assert.deepEqual([h.status, h.lecturas, h.preguntas], [401, [], []]);
  h = await pedir("orden que no existe", "POST", "release-approval", NO_EXISTE, { llave: LLAVES.CBF_PROVISION_KEY, cuerpo: APROBACION });
  assert.deepEqual([h.status, h.cuerpo], [404, NO_ENCONTRADA]);
  h = await pedir("la base no responde al leer la orden", "POST", "release-approval", NO_SE_LEE, { llave: LLAVES.CBF_PROVISION_KEY, cuerpo: APROBACION });
  assert.deepEqual([h.status, h.cuerpo, h.preguntas, h.escrituras], [500, SIN_LEER, [], []]);
  h = await pedir("cuenta viva, ready_local", "POST", "release-approval", O.listaViva.id, { llave: LLAVES.CBF_PROVISION_KEY, cuerpo: APROBACION });
  assert.deepEqual([h.status, h.escrituras], [200, ["PATCH site_orders", "POST site_order_events"]]);
  h = await pedir("cuenta en eliminación, ready_local", "POST", "release-approval", O.listaEliminada.id, { llave: LLAVES.CBF_PROVISION_KEY, cuerpo: APROBACION });
  assert.deepEqual([h.status, h.cuerpo, h.escrituras, h.preguntas], [404, NO_ENCONTRADA, [], [EN_ELIMINACION]]);
  h = await pedir("cuenta sin respuesta", "POST", "release-approval", O.listaSinRespuesta.id, { llave: LLAVES.CBF_PROVISION_KEY, cuerpo: APROBACION });
  assert.deepEqual([h.status, h.cuerpo, h.escrituras], [503, SIN_SABER, []]);

  lineas.push("", "## POST …/provision (CBF_PROVISION_KEY)");
  h = await pedir("sin llave", "POST", "provision", O.aprobadaEliminada.id);
  assert.deepEqual([h.status, h.lecturas, h.preguntas], [401, [], []]);
  h = await pedir("orden que no existe", "POST", "provision", NO_EXISTE, { llave: LLAVES.CBF_PROVISION_KEY });
  assert.deepEqual([h.status, h.cuerpo], [404, NO_ENCONTRADA]);
  h = await pedir("la base no responde al leer la orden", "POST", "provision", NO_SE_LEE, { llave: LLAVES.CBF_PROVISION_KEY });
  assert.deepEqual([h.status, h.cuerpo, h.preguntas, h.escrituras], [500, SIN_LEER, [], []]);
  h = await pedir("cuenta viva, release_approved", "POST", "provision", O.aprobadaViva.id, { llave: LLAVES.CBF_PROVISION_KEY });
  assert.equal(h.status, 200);
  assert.match(h.cuerpo.cbf_api_key, /^cbf_live_[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(h.escrituras, ["PATCH site_orders", "POST site_order_events", "POST user_sites", "POST site_inventory_sources", "PATCH site_orders", "POST site_order_events"]);
  h = await pedir("cuenta en eliminación, release_approved", "POST", "provision", O.aprobadaEliminada.id, { llave: LLAVES.CBF_PROVISION_KEY });
  assert.deepEqual([h.status, h.cuerpo, h.escrituras, h.preguntas], [404, NO_ENCONTRADA, [], [EN_ELIMINACION]]);
  h = await pedir("cuenta en eliminación, provisioning con su sitio ya creado", "POST", "provision", O.conSitioEliminada.id, { llave: LLAVES.CBF_PROVISION_KEY });
  assert.deepEqual([h.status, h.cuerpo, h.escrituras, h.lecturas.includes("user_sites")], [404, NO_ENCONTRADA, [], false]);
  h = await pedir("cuenta sin respuesta", "POST", "provision", O.aprobadaSinRespuesta.id, { llave: LLAVES.CBF_PROVISION_KEY });
  assert.deepEqual([h.status, h.cuerpo, h.escrituras], [503, SIN_SABER, []]);

  lineas.push("", "## GET …/factory (CBF_FACTORY_READ_KEY), el mismo criterio");
  h = await pedir("cuenta en eliminación, ready_for_factory", "GET", "factory", O.factoryEliminada.id, { llave: LLAVES.CBF_FACTORY_READ_KEY });
  assert.deepEqual([h.status, h.cuerpo, h.preguntas], [404, NO_ENCONTRADA, [EN_ELIMINACION]]);

  const delServidor = registrosDelServidor.filter((l) => l.includes("[CBF/"));
  lineas.push("", "## Registros del servidor con «[CBF/» (sólo el código del error, sin la cuenta)", ...delServidor);
  for (const cuenta of [VIVA, EN_ELIMINACION, SIN_RESPUESTA]) assert.ok(!registrosDelServidor.join("\n").includes(cuenta), "ninguna cuenta en los registros");
  assert.equal(delServidor.filter((l) => l.includes("No se pudo saber si la cuenta de la orden está en eliminación: usuario_eliminado: 57014")).length, 3);
  lineas.push("", "todas las comprobaciones pasaron");
  console.log(lineas.join("\n"));
  codigo = 0;
} finally {
  cbf.kill("SIGTERM");
  base.close();
  process.exitCode = codigo;
}
