#!/usr/bin/env node
/**
 * HPY-224 · Evidencia del contrato de /personaliza contra el SQL REAL de la migración de la Suite, en un Postgres local desechable.
 *
 * Por qué existe: las pruebas de `scripts/test-personaliza.mjs` comparan lo que CBF manda con un oráculo escrito a partir del SQL; esto corre el SQL
 * mismo (secciones 7, 8 y 13 de `20261222160000_hpy224_mercado_pago_y_sitio_incluido.sql`: `site_intake_links`, `arm_handoffs`,
 * `site_intake_open` y `site_intake_submit`) sobre tablas con los tipos y las restricciones que tienen en producción (leídas del catálogo
 * el 2026-12-22, sin datos). Comprueba que:
 * - `site_intake_open` devuelve el prellenado con la forma que lee `datosIniciales` de CBF;
 * - el `p_intake` que arma CBF (`intakeDelFormulario` + `leerFormulario`, lo mismo que manda la ruta) se guarda en cada columna, pasa la
 *   orden a `ready_for_factory`, usa el enlace y encola el aviso al ARM;
 * - cada formulario que el esquema de CBF rechaza también lo rechaza la función, con el error del mismo campo, y lo que CBF deja pasar la
 *   función lo acepta.
 *
 * No va en CI (necesita Postgres). Nunca corre contra una base que no sea local: `PG_PRUEBA_URL` debe apuntar a localhost o a un socket.
 * Uso: PG_PRUEBA_URL=postgresql://postgres@localhost:54329/postgres node docs/hpy224-sitio-incluido-2026-12-22/contrato-pg.mjs <migración>
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
const { Client } = require("pg");

const url = process.env.PG_PRUEBA_URL ?? "";
const migracion = process.argv[2];
if (!migracion) throw new Error("Falta la ruta de la migración de la Suite");
const host = new URL(url).hostname;
if (!["localhost", "127.0.0.1", ""].includes(host)) throw new Error(`PG_PRUEBA_URL no es local (${host}): esto sólo corre en un Postgres desechable`);

function loadModule(relativePath, dependencies = {}) {
  const file = new URL(`../../${relativePath}`, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const cargado = { exports: {} };
  vm.runInNewContext(outputText, { module: cargado, exports: cargado.exports, URL, crypto, require: (n) => dependencies[n] ?? require(n), process: { env: {} }, console });
  return cargado.exports;
}
const personaliza = loadModule("lib/personaliza.ts", { "@/lib/site-files": loadModule("lib/site-files.ts") });
const plano = (v) => JSON.parse(JSON.stringify(v));

const sql = readFileSync(migracion, "utf8");
const seccion = (desde, hasta) => {
  const i = sql.indexOf(desde);
  const j = sql.indexOf(hasta, i);
  assert.ok(i >= 0 && j > i, `${desde} … ${hasta} en la migración`);
  return sql.slice(i, j);
};
// 7 y 8: las tablas del enlace y del aviso al ARM; 13: las tres funciones (hasta el `commit;` final).
const tablasDelContrato = seccion("-- 7. El enlace de un solo uso", "-- 9. Referidos");
const funcionesDelContrato = seccion("-- 13. El formulario de personalización", "\ncommit;");

// Lo que las funciones leen y escriben, con los tipos y las restricciones de producción (information_schema y pg_constraint, 2026-12-22).
const BASE = `
create extension if not exists pgcrypto;
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role service_role; exception when duplicate_object then null; end $$;
create schema private;
create table public.plans (id text primary key);
insert into public.plans values ('asesor'), ('agencia'), ('empresarial');
create table public.usuarios (id uuid primary key, nombre_usuario text, email_usuario text, telefono_usuario text, servicios text[], id_ciudad bigint, id_estado bigint);
create table public.organizations (id uuid primary key default gen_random_uuid(), name text, nombre_comercial text);
create table public.ciudades (id_ciudad bigint primary key, nombre_ciudad text);
create table public.estados (id_estado bigint primary key, nombre_estado text);
create table public.site_orders (
  id uuid primary key default gen_random_uuid(),
  purchaser_user_id uuid not null references public.usuarios(id) on delete restrict,
  subject_type text not null check (subject_type = any (array['user','organization'])),
  subject_id uuid,
  requested_organization_name text,
  required_plan_id text references public.plans(id),
  amount_mxn_cents integer not null default 0 check (amount_mxn_cents >= 0),
  currency text not null default 'mxn' check (currency = 'mxn'),
  payment_status text not null check (payment_status = any (array['draft','checkout_pending','paid','failed','canceled','refunded','comped'])),
  fulfillment_status text not null check (fulfillment_status = any (array['awaiting_intake','ready_for_factory','designing','ready_local','release_approved','provisioning','active','blocked'])),
  project_intake_id uuid,
  visual_reference_slugs text[],
  updated_at timestamptz default now(),
  constraint site_orders_subject_shape check (((subject_type = 'user') and (subject_id is not null) and (requested_organization_name is null)) or ((subject_type = 'organization') and ((subject_id is not null) or (requested_organization_name is not null))))
);
create table public.project_intakes (
  id uuid primary key default gen_random_uuid(),
  template_slug text, project_type text, company_name text, website text, instagram text, logo_url text,
  brand_colors jsonb, reference_urls jsonb, business_info jsonb, vision_brief text, contact jsonb, raw_payload jsonb,
  status text not null default 'new', source text not null default 'marketplace',
  user_id uuid references public.usuarios(id) on delete set null,
  site_order_id uuid unique references public.site_orders(id) on delete set null,
  created_at timestamptz default now()
);
alter table public.site_orders add constraint site_orders_project_intake_fkey foreign key (project_intake_id) references public.project_intakes(id) on delete set null;
create table public.site_order_events (
  id uuid primary key default gen_random_uuid(),
  site_order_id uuid references public.site_orders(id) on delete cascade,
  source text not null check (source = any (array['homepty_new','stripe','factory','cbf','operator','lifecycle'])),
  event_type text not null, payload jsonb, provider_event_id text unique, created_at timestamptz default now()
);`;

const USUARIO = "6f1c0d3e-0000-4000-8000-0000000000a5";
const hash = (token) => createHash("sha256").update(token, "utf8").digest("hex");
let n = 0;
async function ordenConEnlace(db, { pago = "paid", estado = "awaiting_intake", vence = "14 days", usado = false } = {}) {
  n += 1;
  const orden = `3f1d2c4b-5a69-4e7d-8c1b-${String(n).padStart(12, "0")}`;
  const token = `token-de-prueba-${String(n).padStart(4, "0")}-${"x".repeat(24)}`;
  await db.query(
    `insert into public.site_orders (id, purchaser_user_id, subject_type, subject_id, required_plan_id, payment_status, fulfillment_status, visual_reference_slugs)
     values ($1, $2, 'user', $2, 'asesor', $3, $4, array['frank-co','plantilla-retirada'])`,
    [orden, USUARIO, pago, estado],
  );
  await db.query(
    `insert into public.site_intake_links (site_order_id, token_hash, created_by, expires_at, used_at) values ($1, $2, $3, now() + $4::interval, $5)`,
    [orden, hash(token), USUARIO, vence, usado ? new Date() : null],
  );
  return { orden, token };
}
const abrir = async (db, token) => (await db.query("select public.site_intake_open($1) as r", [token])).rows[0].r;
const enviar = async (db, token, intake) => (await db.query("select public.site_intake_submit($1, $2::jsonb) as r", [token, JSON.stringify(intake)])).rows[0].r;

const pantalla = (orden, cambios = {}) => ({
  tipo: "agency",
  referencias: ["frank-co", "plantilla-retirada"],
  sitio: "  www.inmobiliariaruiz.mx ",
  instagram: "@inmoruiz",
  logo: { estado: "listo", ruta: `${orden}/1b4e28ba-2fa1-41d2-883f-0016d3cca427-logo_ruiz.png` },
  colores: ["#0B5FFF", "#111827"],
  enlaces: ["https://pinterest.com/inmoruiz/ideas"],
  archivos: [{ estado: "listo", ruta: `${orden}/6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b-manual_de_marca.pdf` }, { estado: "subiendo" }],
  negocio: { company_name: "  Inmobiliaria Ruiz  ", location: "Saltillo, Coahuila", services: "Venta y renta", team_size: "2-5" },
  vision: "Quiero un sitio elegante que muestre mis casas en Saltillo y Monterrey con mapa.",
  contacto: { name: "Ruth Ruiz", email: "ruth@ejemplo.mx", phone: "+52 844 123 4567", whatsapp: "" },
  disponibilidad: "Martes o jueves después de las 5 pm",
  ...cambios,
});

const db = new Client({ connectionString: url });
await db.connect();
const resultados = [];
const caso = async (nombre, fn) => {
  try {
    await fn();
    resultados.push(`ok   ${nombre}`);
  } catch (error) {
    resultados.push(`FALLA ${nombre}: ${error.message}`);
  }
};
try {
  await db.query("drop schema if exists private cascade; drop schema public cascade; create schema public;");
  await db.query(BASE);
  await db.query(tablasDelContrato);
  await db.query(funcionesDelContrato);
  await db.query(`insert into public.ciudades values (1, 'Saltillo'); insert into public.estados values (5, 'Coahuila');
    insert into public.usuarios values ('${USUARIO}', 'Ruth Ruiz', 'ruth@ejemplo.mx', '+52 844 123 4567', array['Valuación','Legales'], 1, 5);`);

  await caso("site_intake_open: el prellenado tiene la forma que lee datosIniciales de CBF", async () => {
    const { orden, token } = await ordenConEnlace(db);
    const r = await abrir(db, token);
    assert.equal(r.ok, true);
    assert.equal(r.order_id, orden);
    assert.equal(r.plan_id, "asesor");
    assert.deepEqual(plano(personaliza.datosIniciales(r.prefill, r.plan_id)), {
      projectType: "independent",
      referenceSlugs: ["frank-co", "plantilla-retirada"],
      companyName: "Ruth Ruiz",
      location: "Saltillo, Coahuila",
      services: "Valuación, Legales",
      contact: { name: "Ruth Ruiz", email: "ruth@ejemplo.mx", phone: "+52 844 123 4567" },
    });
  });

  await caso("site_intake_open: inválido, usado, vencido y orden no pagada son los estados que CBF muestra", async () => {
    assert.equal((await abrir(db, "no-existe-".padEnd(43, "z"))).error, "invalid");
    assert.equal((await abrir(db, "corto")).error, "invalid");
    assert.equal((await abrir(db, (await ordenConEnlace(db, { usado: true })).token)).error, "used");
    assert.equal((await abrir(db, (await ordenConEnlace(db, { vence: "-1 minute" })).token)).error, "expired");
    assert.equal((await abrir(db, (await ordenConEnlace(db, { pago: "canceled" })).token)).error, "used");
    for (const e of ["invalid", "used", "expired"]) assert.ok(personaliza.esEstadoDelEnlace(e));
  });

  await caso("site_intake_submit: el p_intake de CBF se guarda en cada columna, la orden queda ready_for_factory y se avisa al ARM", async () => {
    const { orden, token } = await ordenConEnlace(db);
    const leido = personaliza.leerFormulario(personaliza.intakeDelFormulario(pantalla(orden)));
    assert.equal(leido.ok, true, JSON.stringify(leido.errores));
    const r = await enviar(db, token, leido.intake);
    assert.equal(r.ok, true, JSON.stringify(r));
    const fila = (await db.query("select * from public.project_intakes where id = $1", [r.intake_id])).rows[0];
    assert.equal(fila.template_slug, "frank-co");
    assert.equal(fila.project_type, "agency");
    assert.equal(fila.company_name, "Inmobiliaria Ruiz");
    assert.equal(fila.website, "www.inmobiliariaruiz.mx");
    assert.equal(fila.instagram, "@inmoruiz");
    assert.equal(fila.logo_url, `${orden}/1b4e28ba-2fa1-41d2-883f-0016d3cca427-logo_ruiz.png`);
    assert.deepEqual(fila.brand_colors, ["#0B5FFF", "#111827"]);
    assert.deepEqual(fila.reference_urls, ["https://pinterest.com/inmoruiz/ideas", `${orden}/6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b-manual_de_marca.pdf`]);
    assert.deepEqual(fila.business_info, { location: "Saltillo, Coahuila", services: "Venta y renta", team_size: "2-5", meet_availability: "Martes o jueves después de las 5 pm", subject_type: "user", subject_id: USUARIO });
    assert.equal(fila.vision_brief, "Quiero un sitio elegante que muestre mis casas en Saltillo y Monterrey con mapa.");
    assert.deepEqual(fila.contact, { name: "Ruth Ruiz", email: "ruth@ejemplo.mx", phone: "+52 844 123 4567" });
    assert.equal(fila.status, "ready_for_factory");
    assert.equal(fila.source, "cbf_personaliza");
    assert.deepEqual(fila.raw_payload.form, plano(leido.intake), "lo que se mandó, tal cual");
    const o = (await db.query("select fulfillment_status, project_intake_id from public.site_orders where id = $1", [orden])).rows[0];
    assert.deepEqual({ ...o }, { fulfillment_status: "ready_for_factory", project_intake_id: r.intake_id });
    assert.ok((await db.query("select used_at from public.site_intake_links where site_order_id = $1", [orden])).rows[0].used_at);
    assert.equal((await db.query("select count(*)::int as n from public.arm_handoffs where site_order_id = $1 and kind = 'site.intake.completed'", [orden])).rows[0].n, 1);
    assert.equal((await db.query("select count(*)::int as n from public.site_order_events where site_order_id = $1 and event_type = 'intake.completed' and source = 'cbf'", [orden])).rows[0].n, 1);
    assert.equal((await enviar(db, token, leido.intake)).error, "used", "el enlace sirve una sola vez");
    assert.equal((await abrir(db, token)).error, "used");
  });

  await caso("site_intake_submit: con sólo nombre comercial y visión también se guarda", async () => {
    const { orden, token } = await ordenConEnlace(db);
    const leido = personaliza.leerFormulario(personaliza.intakeDelFormulario({
      ...pantalla(orden), tipo: "", referencias: [], sitio: "", instagram: "", logo: null, colores: [], enlaces: [], archivos: [],
      negocio: { company_name: "Casa Norte", location: "", services: "", team_size: "" }, vision: "Un sitio claro para mis rentas en Mérida.",
      contacto: { name: "", email: "", phone: "", whatsapp: "" }, disponibilidad: "",
    }));
    assert.equal(leido.ok, true);
    const r = await enviar(db, token, leido.intake);
    assert.equal(r.ok, true, JSON.stringify(r));
    const fila = (await db.query("select template_slug, project_type, logo_url, brand_colors, reference_urls, contact from public.project_intakes where id = $1", [r.intake_id])).rows[0];
    assert.deepEqual({ ...fila }, { template_slug: null, project_type: null, logo_url: null, brand_colors: [], reference_urls: [], contact: {} });
  });

  // Lo mismo en los dos lados: si CBF lo rechaza en un campo, la función lo rechaza con el error de ese campo; si CBF lo deja pasar, se guarda.
  const casos = (orden) => [
    ["nombre comercial de 1 carácter", { negocio: { ...pantalla(orden).negocio, company_name: " A " } }],
    ["nombre comercial de 2 caracteres", { negocio: { ...pantalla(orden).negocio, company_name: "AB" } }],
    ["nombre comercial de 201", { negocio: { ...pantalla(orden).negocio, company_name: "x".repeat(201) } }],
    ["visión de 19", { vision: "Quiero un sitio ya." }],
    ["visión de exactamente 20", { vision: "Quiero un sitio ya!!" }],
    ["visión de 10 emojis", { vision: "🏠".repeat(10) }],
    ["visión de 20 emojis", { vision: "🏠".repeat(20) }],
    ["visión de 6001", { vision: "x".repeat(6001) }],
    ["color 'azul'", { colores: ["azul"] }],
    ["color en minúsculas", { colores: ["#0b5fff"] }],
    ["12 colores", { colores: Array.from({ length: 12 }, (_, i) => `#0000${String(i).padStart(2, "0")}`) }],
    ["13 colores", { colores: Array.from({ length: 13 }, (_, i) => `#0000${String(i).padStart(2, "0")}`) }],
    ["enlace http://", { enlaces: ["http://pinterest.com/x"] }],
    ["enlace de 501", { enlaces: [`https://${"a".repeat(493)}`] }],
    ["30 enlaces", { enlaces: Array.from({ length: 30 }, (_, i) => `https://ejemplo.mx/${i}`) }],
    ["31 enlaces", { enlaces: Array.from({ length: 31 }, (_, i) => `https://ejemplo.mx/${i}`) }],
    ["slug con mayúsculas", { referencias: ["Frank-Co"] }],
    ["31 slugs", { referencias: Array.from({ length: 31 }, (_, i) => `ref-${i}`) }],
    ["31 archivos", { archivos: Array.from({ length: 31 }, (_, i) => ({ estado: "listo", ruta: `${orden}/a${i}.png` })) }],
    ["archivo fuera de la orden", { archivos: [{ estado: "listo", ruta: `9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d/x.png` }] }],
    ["logo fuera de la orden", { logo: { estado: "listo", ruta: `9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d/logo.png` } }],
    ["archivo con ..", { archivos: [{ estado: "listo", ruta: "../../otra/cosa.png" }] }],
  ];
  const total = casos("00000000-0000-4000-8000-000000000000").length;
  for (let i = 0; i < total; i++) {
    const { orden, token } = await ordenConEnlace(db);
    const [nombre, cambios] = casos(orden)[i];
    await caso(`CBF y la función coinciden: ${nombre}`, async () => {
      const crudo = personaliza.intakeDelFormulario(pantalla(orden, cambios));
      const deCbf = personaliza.leerFormulario(crudo);
      // La función recibe lo que CBF habría normalizado si lo aceptara; si no, el formulario tal cual (como si CBF no revisara).
      const r = await enviar(db, token, deCbf.ok ? deCbf.intake : crudo);
      const deLaFuncion = r.ok ? null : personaliza.CAMPO_DEL_ERROR_DE_LA_BASE[r.error]?.campo ?? r.error;
      // Los archivos de otra orden pasan el esquema (tienen forma de ruta): la ruta los rechaza con el enlace en la mano (esRutaDeLaOrden).
      const deLaRuta = deCbf.ok
        ? [...(deCbf.intake.brand.logo_path ? [deCbf.intake.brand.logo_path] : []), ...deCbf.intake.brand.reference_paths].some((ruta) => !personaliza.esRutaDeLaOrden(ruta, orden))
        : false;
      if (deCbf.ok && !deLaRuta) {
        assert.equal(r.ok, true, `CBF lo deja pasar y la función respondió ${JSON.stringify(r)}`);
      } else {
        assert.equal(r.ok, false, "CBF lo rechaza y la función lo aceptó");
        const campos = deCbf.ok ? ["brand.logo_path", "brand.reference_paths"] : Object.keys(deCbf.errores);
        const mismo = campos.includes(deLaFuncion) || (deLaFuncion === "brand.reference_paths" && campos.includes("brand.logo_path"));
        assert.ok(mismo, `CBF marca ${campos.join(", ")} y la función respondió ${r.error}`);
      }
    });
  }
} finally {
  await db.end();
}
console.log(resultados.join("\n"));
const fallas = resultados.filter((r) => r.startsWith("FALLA")).length;
console.log(`\n${resultados.length - fallas} de ${resultados.length} casos coinciden con el SQL real de ${migracion.split("/").pop()}`);
process.exitCode = fallas ? 1 : 0;
