#!/usr/bin/env node
/**
 * HPY-224 · Evidencia del contrato de /personaliza contra el SQL REAL de la migración de la Suite, en un Postgres local desechable.
 *
 * Por qué existe: las pruebas de `scripts/test-personaliza.mjs` comparan lo que CBF manda con oráculos escritos a partir del SQL; esto corre
 * el SQL mismo (secciones 6, 7, 8, 13 y 14 de `20261222160000_hpy224_mercado_pago_y_sitio_incluido.sql`: las columnas nuevas de
 * `site_orders`, `site_intake_links`, `arm_handoffs`, `site_intake_open`, `site_intake_submit`, `site_intake_upload_permits` y
 * `site_intake_permitir_subida`) sobre tablas con los tipos y las
 * restricciones de producción (leídos del catálogo el 2026-12-22, sin datos; `cuentas_en_eliminacion` y `papelera_reglas`, de sus migraciones
 * en la Suite, 20261103020000 y 20261104060000). Y corre el código de CBF (lib/personaliza-server.ts y la ruta de subidas) con su
 * `supabase.rpc` sobre este Postgres: lo que CBF entiende de cada respuesta real. Comprueba que:
 * - `site_intake_open` devuelve el prellenado con la forma que lee `datosIniciales` de CBF, y los estados que CBF muestra;
 * - el `p_intake` que arma CBF se guarda en cada columna, pasa la orden a `ready_for_factory`, usa el enlace y encola el aviso al ARM;
 * - cada formulario que el esquema de CBF rechaza también lo rechaza la función, con el error del mismo campo, y lo que CBF deja pasar la
 *   función lo acepta; U+0000 y medio emoji, que CBF marca en su campo, la función ni los puede recibir (22P05 y 22P02);
 * - el permiso de subida: 100 por orden y el 101 negado aunque nada se haya subido, compartido por los enlaces de la orden y bajo su
 *   candado (dos a la vez no pasan los dos); con la ruta de CBF, 100 × 201 y 429; sin la función, «no válido»;
 * - con la cuenta de la orden en eliminación, abrir, pedir permiso y enviar responden `invalid` sin datos ni efectos, y al restaurarla el
 *   mismo enlace vuelve a servir.
 *
 * No va en CI (necesita Postgres). Nunca corre contra una base que no sea local: `PG_PRUEBA_URL` debe apuntar a localhost o a un socket.
 * Uso: PG_PRUEBA_URL=postgresql://postgres@127.0.0.1:54395/postgres node docs/hpy224-sitio-incluido-2026-12-22/contrato-pg.mjs <migración>
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
const { Client } = require("pg");
const { NextResponse } = require("next/server");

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
  vm.runInNewContext(outputText, {
    module: cargado, exports: cargado.exports, URL, crypto, Response, Headers, Promise,
    require: (n) => (Object.hasOwn(dependencies, n) ? dependencies[n] : require(n)),
    process: { env: {} },
    console: { error() {}, warn() {}, log() {} },
  });
  return cargado.exports;
}
const personaliza = loadModule("lib/personaliza.ts", { "@/lib/site-files": loadModule("lib/site-files.ts") });
const plano = (v) => JSON.parse(JSON.stringify(v));

const sql = readFileSync(migracion, "utf8");
const huella = createHash("sha256").update(sql).digest("hex");
/** De `desde` a la primera de `hastas` que aparezca después, o al final del archivo (la migración ya no trae `commit;` propio). */
const seccion = (desde, ...hastas) => {
  const i = sql.indexOf(desde);
  assert.ok(i >= 0, `«${desde}» en la migración`);
  const fin = hastas.map((h) => sql.indexOf(h, i + desde.length)).filter((j) => j > i);
  return sql.slice(i, fin.length ? Math.min(...fin) : sql.length);
};
// 6: lo que la migración agrega a site_orders (su ambiente y su suscripción); 7 y 8: las tablas del enlace y del aviso al ARM; 13: abrir y
// enviar; 14: el permiso de subida (su tabla, su función y su regla del estatuto).
const laOrden = seccion("-- 6. El sitio incluido", "-- 7. ");
const tablasDelContrato = seccion("-- 7. El enlace de un solo uso", "-- 9. Referidos");
const funcionesDelContrato = seccion("-- 13. El formulario de personalización", "-- 14. ", "\ncommit;");
const permisoDelContrato = seccion("-- 14. El permiso de subir un archivo del formulario", "\n-- 15. ", "\ncommit;");

// Lo que las funciones leen y escriben, con los tipos y las restricciones de producción (information_schema y pg_constraint, 2026-12-22).
const BASE = `
create extension if not exists pgcrypto;
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role service_role; exception when duplicate_object then null; end $$;
create schema private;
create table public.plans (id text primary key);
insert into public.plans values ('asesor'), ('agencia'), ('empresarial');
-- Sólo su llave: la sección 6 hace que la orden apunte a la suscripción de la que viene.
create table public.subscriptions (id uuid primary key default gen_random_uuid());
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
);
-- HPY-216 (Suite 20261103020000 y 20261104060000): el estatuto de borrado. Las funciones del formulario leen cuentas_en_eliminacion y la
-- sección 14 registra su tabla en papelera_reglas.
create table public.papelera (id uuid primary key default gen_random_uuid());
create table public.cuentas_en_eliminacion (
  auth_user_id uuid primary key,
  lote_id uuid not null references public.papelera (id),
  owner_id uuid,
  subject_ref uuid,
  solicitada_en timestamptz not null default now(),
  estado text not null default 'programada' check (estado in ('programada', 'anonimizada'))
);
create table public.papelera_reglas (
  tabla text primary key,
  conservar text[] not null default '{}',
  vaciar text[] not null default '{}',
  redondear text[] not null default '{}',
  archivos text[] not null default '{}',
  politica jsonb not null default '{}'::jsonb,
  descartar text[] not null default '{}'
);`;

const USUARIO = "6f1c0d3e-0000-4000-8000-0000000000a5";
// Otra cuenta para los casos de la cuenta en eliminación: la de los demás casos nunca entra en cuentas_en_eliminacion.
const USUARIO_QUE_SE_VA = "6f1c0d3e-0000-4000-8000-0000000000b7";
const hash = (token) => createHash("sha256").update(token, "utf8").digest("hex");
let n = 0;
async function enlaceDe(db, orden, { vence = "14 days", usado = false } = {}) {
  n += 1;
  const token = `token-de-prueba-${String(n).padStart(4, "0")}-${"x".repeat(24)}`;
  await db.query(
    `insert into public.site_intake_links (site_order_id, token_hash, created_by, expires_at, used_at) values ($1, $2, $3, now() + $4::interval, $5)`,
    [orden, hash(token), USUARIO, vence, usado ? new Date() : null],
  );
  return token;
}
async function ordenConEnlace(db, { pago = "paid", estado = "awaiting_intake", vence = "14 days", usado = false, cuenta = USUARIO } = {}) {
  n += 1;
  const orden = `3f1d2c4b-5a69-4e7d-8c1b-${String(n).padStart(12, "0")}`;
  await db.query(
    `insert into public.site_orders (id, purchaser_user_id, subject_type, subject_id, required_plan_id, payment_status, fulfillment_status, visual_reference_slugs)
     values ($1, $2, 'user', $2, 'asesor', $3, $4, array['frank-co','plantilla-retirada'])`,
    [orden, cuenta, pago, estado],
  );
  return { orden, token: await enlaceDe(db, orden, { vence, usado }) };
}
const abrir = async (db, token) => (await db.query("select public.site_intake_open($1) as r", [token])).rows[0].r;
const enviar = async (db, token, intake) => (await db.query("select public.site_intake_submit($1, $2::jsonb) as r", [token, JSON.stringify(intake)])).rows[0].r;
const permitir = async (db, token) => (await db.query("select public.site_intake_permitir_subida($1) as r", [token])).rows[0].r;
const contar = async (db, consulta, valores) => (await db.query(consulta, valores)).rows[0].n;

/**
 * `supabase` de CBF sobre este Postgres: `rpc` llama la función real con sus argumentos por nombre (como PostgREST) y devuelve el error con
 * su código de Postgres (42883 si la función no existe); el bucket firma sin red. Con esto corren lib/personaliza-server.ts y la ruta de
 * subidas reales contra el SQL real.
 */
function cbfSobre(db) {
  const firmas = [];
  const supabase = {
    rpc: async (funcion, args) => {
      const nombres = Object.keys(args);
      const valores = nombres.map((k) => (args[k] !== null && typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k]));
      try {
        const { rows } = await db.query(`select public.${funcion}(${nombres.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as r`, valores);
        return { data: rows[0].r, error: null };
      } catch (error) {
        return { data: null, error: { code: error.code, message: error.message } };
      }
    },
    storage: {
      from: () => ({
        createSignedUploadUrl: async (ruta) => {
          firmas.push(ruta);
          return { data: { signedUrl: `https://fixture.supabase.co/storage/v1/object/upload/sign/site-intake-assets/${ruta}?token=x` }, error: null };
        },
      }),
    },
  };
  const servidor = loadModule("lib/personaliza-server.ts", { "@/lib/supabase": { supabase }, "@/lib/personaliza": personaliza });
  const { POST } = loadModule("app/api/personaliza/subidas/route.ts", { "next/server": { NextResponse }, "@/lib/personaliza": personaliza, "@/lib/personaliza-server": servidor });
  const subir = (token, i = 0) => POST(new Request("https://sites.homepty.com/api/personaliza/subidas", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, file_name: `referencia-${i}.png`, content_type: "image/png", size: 10_000_000 }),
  }));
  return { servidor, subir, firmas };
}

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
  await db.query(laOrden);
  await db.query(tablasDelContrato);
  await db.query(funcionesDelContrato);
  await db.query(permisoDelContrato);
  await db.query(`insert into public.ciudades values (1, 'Saltillo'); insert into public.estados values (5, 'Coahuila');
    insert into public.usuarios values ('${USUARIO}', 'Ruth Ruiz', 'ruth@ejemplo.mx', '+52 844 123 4567', array['Valuación','Legales'], 1, 5);
    insert into public.usuarios values ('${USUARIO_QUE_SE_VA}', 'Beto Bravo', 'beto@ejemplo.mx', '+52 81 5555 0000', null, 1, 5);`);
  const cbf = cbfSobre(db);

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
    assert.equal(await contar(db, "select count(*)::int as n from public.arm_handoffs where site_order_id = $1 and kind = 'site.intake.completed'", [orden]), 1);
    assert.equal(await contar(db, "select count(*)::int as n from public.site_order_events where site_order_id = $1 and event_type = 'intake.completed' and source = 'cbf'", [orden]), 1);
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

  // ── Lo que Postgres no guarda (revisión independiente de CBF, hallazgo 5) ─────────────────────────────────────────────────────────
  await caso("U+0000 y medio emoji: CBF los marca en su campo y la función ni los puede recibir (22P05 y 22P02); un emoji completo sí", async () => {
    for (const [vision, codigo] of [["Quiero un sitio elegante\u0000 para mis casas en Saltillo.", "22P05"], ["Quiero un sitio elegante \ud83c para mis casas en Saltillo.", "22P02"]]) {
      const { orden, token } = await ordenConEnlace(db);
      const crudo = personaliza.intakeDelFormulario(pantalla(orden, { vision }));
      const deCbf = personaliza.leerFormulario(crudo);
      assert.equal(deCbf.ok, false, "CBF no lo deja pasar");
      assert.equal(deCbf.errores.vision, personaliza.MENSAJES.caracteres, "y lo marca en el campo");
      await assert.rejects(enviar(db, token, crudo), (e) => e.code === codigo, `la función responde ${codigo}`);
      const r = await cbf.servidor.enviarFormulario(token, crudo);
      assert.deepEqual(plano(r), { ok: false, estado: "unavailable" }, "si llegara, CBF sólo podría decir «no disponible», en cada intento");
      assert.equal(await contar(db, "select count(*)::int as n from public.project_intakes where site_order_id = $1", [orden]), 0);
    }
    const { orden, token } = await ordenConEnlace(db);
    const conEmoji = personaliza.leerFormulario(personaliza.intakeDelFormulario(pantalla(orden, { vision: "Quiero un sitio 🏡 claro para mis rentas en Mérida 🌴." })));
    assert.equal(conEmoji.ok, true);
    const r = await enviar(db, token, conEmoji.intake);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal((await db.query("select vision_brief from public.project_intakes where id = $1", [r.intake_id])).rows[0].vision_brief, "Quiero un sitio 🏡 claro para mis rentas en Mérida 🌴.");
  });

  // ── El permiso de subida (sección 14; revisión independiente de CBF, hallazgo 1) ─────────────────────────────────────────────────
  await caso("site_intake_permitir_subida: del 1 al 100 ok con su orden, y el 101 es limit aunque no se haya subido nada", async () => {
    const { orden, token } = await ordenConEnlace(db);
    for (let i = 1; i <= 100; i++) {
      const r = await permitir(db, token);
      assert.deepEqual(r, { ok: true, order_id: orden, remaining: 100 - i }, `permiso ${i}`);
    }
    assert.deepEqual(await permitir(db, token), { ok: false, error: "limit" });
    assert.equal(await contar(db, "select count(*)::int as n from public.site_intake_upload_permits where site_order_id = $1", [orden]), 100);
  });

  await caso("la ruta de subidas de CBF sobre el SQL real: 100 × 201 en la carpeta de la orden y el 101, 429 con su mensaje, sin firma", async () => {
    const { orden, token } = await ordenConEnlace(db);
    const antes = cbf.firmas.length;
    for (let i = 0; i < 100; i++) {
      const r = await cbf.subir(token, i);
      assert.equal(r.status, 201, `pedido ${i + 1}`);
      assert.ok(personaliza.esRutaDeLaOrden((await r.json()).path, orden));
    }
    const r101 = await cbf.subir(token, 100);
    assert.equal(r101.status, 429);
    assert.deepEqual(await r101.json(), { ok: false, error: personaliza.MENSAJE_DEL_TOPE_DE_ARCHIVOS });
    assert.equal(cbf.firmas.length - antes, 100, "ninguna firma después del tope");
  });

  await caso("site_intake_permitir_subida: otro enlace de la misma orden comparte el tope", async () => {
    const { orden, token } = await ordenConEnlace(db);
    const otro = await enlaceDe(db, orden);
    for (let i = 0; i < 60; i++) assert.equal((await permitir(db, token)).ok, true);
    for (let i = 0; i < 40; i++) assert.equal((await permitir(db, otro)).ok, true);
    assert.deepEqual(await permitir(db, otro), { ok: false, error: "limit" }, "el 101 de la orden, con el enlace nuevo");
    assert.deepEqual(await permitir(db, token), { ok: false, error: "limit" });
    assert.equal((await cbf.subir(otro)).status, 429, "y CBF responde 429 con cualquiera de los dos");
  });

  await caso("site_intake_permitir_subida: dos pedidos a la vez con un solo permiso libre: uno ok y el otro limit (el candado de la orden)", async () => {
    const { orden, token } = await ordenConEnlace(db);
    const otro = await enlaceDe(db, orden);
    await db.query("insert into public.site_intake_upload_permits (site_order_id) select $1 from generate_series(1, 99)", [orden]);
    const a = new Client({ connectionString: url });
    const b = new Client({ connectionString: url });
    await a.connect();
    await b.connect();
    try {
      await a.query("begin");
      const primero = await permitir(a, token);
      let segundoListo = false;
      const segundo = permitir(b, otro).then((r) => ((segundoListo = true), r));
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(segundoListo, false, "el segundo espera el candado de la orden mientras el primero no termina");
      await a.query("commit");
      assert.deepEqual(primero, { ok: true, order_id: orden, remaining: 0 });
      assert.deepEqual(await segundo, { ok: false, error: "limit" });
    } finally {
      await a.end();
      await b.end();
    }
    assert.equal(await contar(db, "select count(*)::int as n from public.site_intake_upload_permits where site_order_id = $1", [orden]), 100);
  });

  await caso("site_intake_permitir_subida: inválido, usado, vencido, no pagada o ya enviada son los estados de CBF, sin gastar permisos", async () => {
    const cuantos = () => contar(db, "select count(*)::int as n from public.site_intake_upload_permits", []);
    const antes = await cuantos();
    assert.deepEqual(await permitir(db, "no-existe-".padEnd(43, "z")), { ok: false, error: "invalid" });
    assert.deepEqual(await permitir(db, (await ordenConEnlace(db, { usado: true })).token), { ok: false, error: "used" });
    assert.deepEqual(await permitir(db, (await ordenConEnlace(db, { vence: "-1 minute" })).token), { ok: false, error: "expired" });
    assert.deepEqual(await permitir(db, (await ordenConEnlace(db, { pago: "canceled" })).token), { ok: false, error: "used" });
    // Ya enviada con otro enlace de la orden: este enlace sigue sin usar, pero la orden ya pasó el paso.
    const { orden, token } = await ordenConEnlace(db);
    const otro = await enlaceDe(db, orden);
    const leido = personaliza.leerFormulario(personaliza.intakeDelFormulario(pantalla(orden, { logo: null, archivos: [] })));
    assert.equal((await enviar(db, token, leido.intake)).ok, true);
    assert.deepEqual(await permitir(db, otro), { ok: false, error: "used" });
    assert.equal(await cuantos(), antes, "ninguno gastó un permiso");
    for (const [t, status, link] of [["no-existe-".padEnd(43, "z"), 404, "invalid"], [otro, 409, "used"]]) {
      const r = await cbf.subir(t);
      assert.equal(r.status, status);
      assert.equal((await r.json()).link, link);
    }
  });

  await caso("antes de la sección 14 (la función no existe, 42883), CBF responde «no válido» y no firma", async () => {
    const { token } = await ordenConEnlace(db);
    const antes = cbf.firmas.length;
    await db.query("begin; drop function public.site_intake_permitir_subida(text);");
    try {
      const r = await cbf.subir(token);
      assert.equal(r.status, 404);
      assert.equal((await r.json()).link, "invalid");
    } finally {
      await db.query("rollback");
    }
    assert.equal(cbf.firmas.length, antes);
    assert.equal((await cbf.subir(token)).status, 201, "con la función de vuelta, el mismo enlace sí sube");
  });

  // ── La cuenta de la orden en eliminación (HPY-216; revisión independiente de CBF, hallazgo 3) ─────────────────────────────────────
  await caso("con la cuenta de la orden en eliminación: abrir, pedir permiso y enviar responden invalid, sin datos ni efectos; restaurada, el mismo enlace sirve", async () => {
    const { orden, token } = await ordenConEnlace(db, { cuenta: USUARIO_QUE_SE_VA });
    const lote = (await db.query("insert into public.papelera default values returning id")).rows[0].id;
    await db.query("insert into public.cuentas_en_eliminacion (auth_user_id, lote_id) values ($1, $2)", [USUARIO_QUE_SE_VA, lote]);
    const leido = personaliza.leerFormulario(personaliza.intakeDelFormulario(pantalla(orden, { logo: null, archivos: [] })));
    assert.equal(leido.ok, true);

    assert.deepEqual(await abrir(db, token), { ok: false, error: "invalid" }, "exactamente invalid: ni la orden ni su contacto");
    assert.deepEqual(plano(await cbf.servidor.abrirEnlace(token)), { ok: false, estado: "invalid" }, "CBF pinta «Este enlace no es válido»");
    assert.equal(personaliza.ESTADOS_DEL_ENLACE.invalid.status, 404);
    assert.deepEqual(await permitir(db, token), { ok: false, error: "invalid" });
    const subida = await cbf.subir(token);
    assert.equal(subida.status, 404);
    assert.equal((await subida.json()).link, "invalid");
    assert.deepEqual(await enviar(db, token, leido.intake), { ok: false, error: "invalid" });
    assert.deepEqual(plano(await cbf.servidor.enviarFormulario(token, leido.intake)), { ok: false, estado: "invalid" });
    assert.equal((await db.query("select used_at from public.site_intake_links where site_order_id = $1", [orden])).rows[0].used_at, null, "el enlace no se gasta");
    for (const tabla of ["project_intakes", "arm_handoffs", "site_intake_upload_permits"]) {
      assert.equal(await contar(db, `select count(*)::int as n from public.${tabla} where site_order_id = $1`, [orden]), 0, `nada en ${tabla}`);
    }

    await db.query("delete from public.cuentas_en_eliminacion where auth_user_id = $1", [USUARIO_QUE_SE_VA]);
    const abierto = await abrir(db, token);
    assert.equal(abierto.ok, true);
    assert.equal(abierto.prefill.contact.email, "beto@ejemplo.mx");
    assert.equal((await cbf.subir(token)).status, 201);
    const r = await enviar(db, token, leido.intake);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(await contar(db, "select count(*)::int as n from public.arm_handoffs where site_order_id = $1", [orden]), 1);
  });

  await caso("la sección 14 registra su tabla en el estatuto de borrado (papelera_reglas): su mes y nada más", async () => {
    const regla = (await db.query("select politica, descartar from public.papelera_reglas where tabla = 'site_intake_upload_permits'")).rows[0];
    assert.deepEqual({ ...regla }, { politica: { created_at: "mes" }, descartar: ["id", "site_order_id"] });
  });
} finally {
  await db.end();
}
console.log(`migración: ${migracion.split("/").pop()} (sha256 ${huella})`);
console.log(resultados.join("\n"));
const fallas = resultados.filter((r) => r.startsWith("FALLA")).length;
console.log(`\n${resultados.length - fallas} de ${resultados.length} casos coinciden con el SQL real de ${migracion.split("/").pop()} (sha256 ${huella.slice(0, 8)}…)`);
process.exitCode = fallas ? 1 : 0;
