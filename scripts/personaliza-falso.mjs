/*
 * HPY-224 · La base de /personaliza de mentira y la carga de los módulos reales, para las pruebas de las rutas, la página y el factory
 * (scripts/test-personaliza.mjs) y del formulario del navegador (scripts/test-personaliza-formulario.mjs): una sola base para las dos, así
 * no se separan. El transporte responde como PostgREST y Storage al constructor REAL de supabase-js; `site_intake_permitir_subida` y
 * `site_intake_submit` responden lo que respondería el SQL de la migración de la Suite (los oráculos `comoPermite` y `comoLaFuncion`,
 * escritos a partir de sus secciones 13 y 14, no del esquema de CBF). Sin .env, credenciales, base ni red.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import { createClient } from "@supabase/supabase-js";

const require = createRequire(import.meta.url);
const { NextResponse } = require("next/server");

export const PROYECTO = "https://fixture.supabase.co";
export const ORDEN = "3f1d2c4b-5a69-4e7d-8c1b-2a3e4f5d6c7b";
export const OTRA_ORDEN = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d";
// Con la forma de uno de verdad (32 bytes en base64url), armado aquí: ningún token real.
export const TOKEN = "kV3n_Qp8rT2sXw9yZa1bC4dE5fG6hJ7kL0mN2oP3qR4";
export const TOKEN_USADO = "U".repeat(43);
export const TOKEN_VENCIDO = "V".repeat(43);
export const TOKEN_CAIDA = "C".repeat(43);
export const PRELLENADO = {
  company_name: "Inmobiliaria Ruiz Saltillo",
  location: "Saltillo, Coahuila",
  services: ["Valuación", "Legales"],
  visual_reference_slugs: ["frank-co", "no valida!", "frank-co", "plantilla-retirada"],
  contact: { name: "Ruth Ruiz", email: "ruth@ejemplo.mx", phone: "+52 844 123 4567" },
};

// ── Cargar los módulos reales (TypeScript y TSX) con sus dependencias ────────────────────────────────────────────────────────────
export const registros = [];
const consolaDePrueba = {
  error: (...a) => registros.push(a.map(String).join(" ")),
  warn: (...a) => registros.push(a.map(String).join(" ")),
  log: (...a) => registros.push(a.map(String).join(" ")),
};

/** `globales`: lo que el módulo lee del navegador (`window`, `document`, `fetch`), para el formulario del navegador en jsdom. */
export function loadModule(relativePath, dependencies = {}, globales = {}) {
  const file = new URL(`../${relativePath}`, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: file.pathname,
  });
  const cargado = { exports: {} };
  vm.runInNewContext(outputText, {
    module: cargado, exports: cargado.exports, URL, crypto, Response, Headers, Promise,
    require: (name) => {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      if (name.startsWith("@/") || name.startsWith(".")) throw new Error(`${relativePath} pide ${name} y la prueba no lo dio`);
      return require(name);
    },
    process: { env: {} },
    console: consolaDePrueba,
    ...globales,
  }, { filename: file.pathname });
  return cargado.exports;
}

export const siteFiles = loadModule("lib/site-files.ts");
/** Lo que sale del vm trae el Object.prototype de su contexto: se compara por su contenido. */
export const delMismoReino = (valor) => JSON.parse(JSON.stringify(valor));
export const personaliza = loadModule("lib/personaliza.ts", { "@/lib/site-files": siteFiles });
export const plantillas = loadModule("lib/templates.ts");

// ── La base de mentira: PostgREST (rpc) y Storage con el transporte de supabase-js ───────────────────────────────────────────────
export const json = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } });
export const abierto = (extra = {}) => ({ ok: true, order_id: ORDEN, plan_id: "asesor", subject_type: "user", expires_at: "2027-01-05T00:00:00Z", prefill: PRELLENADO, ...extra });

/**
 * `enlaces`: lo que responde `site_intake_open` por token (lo que no está, `invalid`, como la función). `funcionAusente`: la migración
 * todavía no está (PGRST202 en cada rpc; o sólo en las funciones de la lista). `envio(p_intake)`: lo que responde `site_intake_submit`
 * (por omisión, el oráculo del SQL; una `Response`, tal cual). `permisos`: los permisos de subida que cada orden ya gastó (en otra pestaña,
 * otra instancia de CBF u otro enlace de la orden). `existentes`: los objetos del bucket. `fallaFirma`: el bucket no firma la subida.
 * `fallaRevision`: el bucket no responde al preguntar si un objeto existe (HEAD 500).
 */
/** Por omisión, `site_intake_submit` responde lo que respondería el SQL (el oráculo de abajo) para la orden del enlace. */
const comoResponde = (p_intake) => {
  const r = comoLaFuncion(p_intake, ORDEN);
  return r.ok ? { ok: true, order_id: ORDEN, intake_id: "i-1" } : { ok: false, error: r.error };
};

/**
 * `site_intake_permitir_subida` como el SQL (sección 14 de la migración): el enlace con las reglas de `site_intake_open` (lo que no abre,
 * no permite; responde su error y nada más) y, si abre, el permiso contado por ORDEN: del 1 al 100 `ok`, el 101 en adelante `limit`.
 */
function comoPermite(enlace, usados) {
  if (!enlace?.ok) return { ok: false, error: enlace?.error ?? "invalid" };
  const n = usados.get(enlace.order_id) ?? 0;
  if (n >= 100) return { ok: false, error: "limit" };
  usados.set(enlace.order_id, n + 1);
  return { ok: true, order_id: enlace.order_id, remaining: 100 - n - 1 };
}

let clientes = 0;
export function base({ enlaces = {}, funcionAusente = false, envio = comoResponde, existentes = [], permisos = {}, fallaFirma = false, fallaRevision = false } = {}) {
  const llamadas = [];
  const usados = new Map(Object.entries(permisos));
  const fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const metodo = (init.method ?? "GET").toUpperCase();
    const cuerpo = typeof init.body === "string" && init.body ? JSON.parse(init.body) : undefined;
    if (u.pathname.startsWith("/rest/v1/rpc/")) {
      const funcion = u.pathname.slice("/rest/v1/rpc/".length);
      llamadas.push({ que: funcion, cuerpo });
      if (funcionAusente === true || (Array.isArray(funcionAusente) && funcionAusente.includes(funcion))) {
        return json({ code: "PGRST202", details: null, hint: null, message: `Could not find the function public.${funcion} in the schema cache` }, 404);
      }
      if (cuerpo.p_token === TOKEN_CAIDA) return json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
      if (funcion === "site_intake_open") return json(enlaces[cuerpo.p_token] ?? { ok: false, error: "invalid" });
      if (funcion === "site_intake_permitir_subida") return json(comoPermite(enlaces[cuerpo.p_token], usados));
      if (funcion === "site_intake_submit") {
        const enlace = enlaces[cuerpo.p_token];
        if (!enlace?.ok) return json(enlace ?? { ok: false, error: "invalid" });
        const respuesta = envio(cuerpo.p_intake);
        return respuesta instanceof Response ? respuesta : json(respuesta);
      }
    }
    if (u.pathname.startsWith("/storage/v1/object/upload/sign/site-intake-assets/")) {
      const objeto = decodeURIComponent(u.pathname.slice("/storage/v1/object/upload/sign/site-intake-assets/".length));
      llamadas.push({ que: "firma", objeto });
      if (fallaFirma) return json({ statusCode: "500", error: "internal", message: "boom" }, 500);
      return json({ url: `/object/upload/sign/site-intake-assets/${objeto}?token=firma-de-prueba` });
    }
    if (metodo === "HEAD" && u.pathname.startsWith("/storage/v1/object/site-intake-assets/")) {
      const objeto = decodeURIComponent(u.pathname.slice("/storage/v1/object/site-intake-assets/".length));
      llamadas.push({ que: "existe", objeto });
      if (fallaRevision) return new Response(null, { status: 500 });
      return new Response(null, { status: existentes.includes(objeto) ? 200 : 404 });
    }
    llamadas.push({ que: "otra", metodo, ruta: u.pathname });
    return json({ message: `inesperado ${metodo} ${u.pathname}` }, 500);
  };
  // Una llave de almacenamiento por cliente: con el `window` de jsdom, supabase-js avisa de varios clientes con la misma.
  const client = createClient(PROYECTO, "llave-de-servicio-de-prueba", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `sb-prueba-${++clientes}` },
    global: { fetch },
  });
  const servidor = loadModule("lib/personaliza-server.ts", { "@/lib/supabase": { supabase: client, supabaseUrl: PROYECTO }, "@/lib/personaliza": personaliza });
  const dependencias = { "next/server": { NextResponse }, "@/lib/personaliza": personaliza, "@/lib/personaliza-server": servidor };
  return {
    llamadas,
    servidor,
    enviar: loadModule("app/api/personaliza/route.ts", dependencias).POST,
    subidas: loadModule("app/api/personaliza/subidas/route.ts", dependencias).POST,
  };
}

export const pedir = (handler, cuerpo) =>
  handler(new Request("https://sites.homepty.com/api/personaliza", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo),
  }));

export const ENLACES = {
  [TOKEN]: abierto(),
  [TOKEN_USADO]: { ok: false, error: "used" },
  [TOKEN_VENCIDO]: { ok: false, error: "expired" },
};

// ── El oráculo: lo que `site_intake_submit` hace con p_intake, leído del SQL de la migración ────────────────────────────────────
/** `#>` / `->`: undefined si la clave no está (SQL NULL); `null` si está con JSON null (jsonb 'null', que `coalesce` no reemplaza). */
const ruta = (objeto, ...claves) => claves.reduce((o, k) => (o !== null && typeof o === "object" && !Array.isArray(o) ? o[k] : undefined), objeto);
/** `#>>` / `->>`: el texto del valor (un número o un objeto, como JSON); SQL NULL si no está o es JSON null. */
const texto = (v) => (v === undefined || v === null ? null : typeof v === "string" ? v : JSON.stringify(v));
const btrim = (s) => s.replace(/^ +| +$/g, ""); // btrim(text) de Postgres sólo quita espacios
const caracteres = (s) => [...s].length;
const left = (s, n) => (s === null ? null : [...s].slice(0, n).join(""));
const nullif = (s) => (s === "" ? null : s);
const opcional = (v, n) => left(nullif(btrim(texto(v) ?? "")), n);
const sinNulos = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));
const coalesceArreglo = (v) => (v === undefined ? [] : v);

export function comoLaFuncion(p, orden) {
  if (p === null || typeof p !== "object" || Array.isArray(p)) return { error: "invalid_payload" };
  const company = btrim(texto(ruta(p, "business", "company_name")) ?? "");
  const vision = btrim(texto(ruta(p, "vision")) ?? "");
  const colors = coalesceArreglo(ruta(p, "brand", "colors"));
  const refs = coalesceArreglo(ruta(p, "brand", "reference_urls"));
  const refPaths = coalesceArreglo(ruta(p, "brand", "reference_paths"));
  const logo = nullif(btrim(texto(ruta(p, "brand", "logo_path")) ?? ""));
  const slugs = coalesceArreglo(ruta(p, "reference_slugs"));
  if (caracteres(company) < 2 || caracteres(company) > 200) return { error: "company_name" };
  if (caracteres(vision) < 20 || caracteres(vision) > 6000) return { error: "vision" };
  if (!Array.isArray(colors) || colors.length > 12 || colors.some((c) => typeof c !== "string" || !/^#[0-9A-Fa-f]{6}$/.test(c))) return { error: "colors" };
  if (!Array.isArray(refs) || refs.length > 30 || refs.some((r) => typeof r !== "string" || !/^https:\/\//.test(r) || caracteres(r) > 500)) return { error: "reference_urls" };
  if (!Array.isArray(slugs) || slugs.length > 30 || slugs.some((s) => typeof s !== "string" || !/^[a-z0-9][a-z0-9-]{0,80}$/.test(s))) return { error: "reference_slugs" };
  if (!Array.isArray(refPaths) || refPaths.length > 30) return { error: "reference_paths" };
  for (const path of [...refPaths.map(texto), ...(logo !== null ? [logo] : [])]) {
    if (path === null || !new RegExp(`^${orden}/[A-Za-z0-9._-]{1,200}$`).test(path)) return { error: "files" };
  }
  return {
    ok: true,
    fila: {
      template_slug: texto(slugs[0]),
      project_type: opcional(ruta(p, "project_type"), 80),
      company_name: company,
      website: opcional(ruta(p, "brand", "website"), 500),
      instagram: opcional(ruta(p, "brand", "instagram"), 200),
      logo_url: logo,
      brand_colors: colors,
      reference_urls: [...refs, ...refPaths],
      business_info: sinNulos({
        location: opcional(ruta(p, "business", "location"), 300),
        services: opcional(ruta(p, "business", "services"), 2000),
        team_size: opcional(ruta(p, "business", "team_size"), 40),
        meet_availability: opcional(ruta(p, "meet", "availability"), 1000),
      }),
      vision_brief: vision,
      contact: sinNulos({
        name: opcional(ruta(p, "contact", "name"), 200),
        email: opcional(ruta(p, "contact", "email"), 320),
        phone: opcional(ruta(p, "contact", "phone"), 40),
        whatsapp: opcional(ruta(p, "contact", "whatsapp"), 40),
      }),
    },
  };
}
