import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

/*
 * HPY-224 (owner, entrada 195, 2026-12-22): se eliminó el costo de setup del sitio y la appweb viene incluida desde el plan Asesor de
 * $899 al mes (Agencia, $1,798 al mes). «Edita de paso CBF que aún tiene la promo del buen fin (sites.homepty.com)».
 * Por qué importan: si la promo de noviembre, el setup o una compra aparte del sitio vuelven al landing, o el precio deja de decir
 * «Desde $899 al mes, con tu sitio incluido», o «Crear mi appweb» deja de llevar a Mi sitio (donde se contrata y se llega al formulario de
 * personalización), una prueba falla. También que sites.homepty.com tenga título y descripción reales y que el sitio de un cliente en su
 * dominio no herede los de Homepty.
 *
 * Pinta el landing real con react-dom/server. Sólo son de mentira las fuentes de Google, el CSS y las historias animadas del navegador
 * (SuiteStory, SiteStory, PageMotion): son de cliente, no traen precios y aquí no hay navegador.
 */

const MI_SITIO = "https://app.homepty.com/my-site";
const DIR = "app/components/homepty/redesign";

function loadModule(relativePath, dependencies = {}) {
  const file = new URL(`../${relativePath}`, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: file.pathname,
  });
  const cargado = { exports: {} };
  vm.runInNewContext(outputText, {
    module: cargado, exports: cargado.exports, URL, Headers, Promise,
    require: (name) => {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      if (name.startsWith("@/") || name.startsWith(".")) throw new Error(`${relativePath} pide ${name} y la prueba no lo dio`);
      return require(name);
    },
    process: { env: {} },
    console: { error() {}, warn() {}, log() {} },
  }, { filename: file.pathname });
  return cargado.exports;
}

const porDefecto = (valor) => ({ __esModule: true, default: valor });
const css = porDefecto(new Proxy({}, { get: (_, clave) => (typeof clave === "string" ? clave : undefined) }));
const fuentes = { Manrope: () => ({ variable: "f-cuerpo" }), Space_Grotesk: () => ({ variable: "f-titulos" }), Geist: () => ({ variable: "g" }), Geist_Mono: () => ({ variable: "gm" }) };
const deCliente = (nombre) => porDefecto(({ children }) => React.createElement("div", { "data-cliente": nombre }, children));
/** Lo único que no se pinta de verdad: las historias animadas del navegador. Todo lo demás del landing se carga real. */
const DE_CLIENTE = new Set(["./SuiteStory", "./SiteStory", "./PageMotion"]);

/** Un componente del landing con sus imports relativos reales (cualquiera que se agregue, como una promo, se pinta de verdad). */
function cargarDelLanding(archivo, cache = new Map()) {
  if (cache.has(archivo)) return cache.get(archivo);
  const fuente = readFileSync(new URL(`../${DIR}/${archivo}`, import.meta.url), "utf8");
  const dependencias = { "next/font/google": fuentes, "next/link": porDefecto(({ href, children, ...resto }) => React.createElement("a", { href, ...resto }, children)) };
  for (const [, relativo] of fuente.matchAll(/from\s+["'](\.\/[^"']+)["']/g)) {
    if (relativo.endsWith(".css")) dependencias[relativo] = css;
    else if (DE_CLIENTE.has(relativo)) dependencias[relativo] = deCliente(relativo.slice(2));
    else dependencias[relativo] = cargarDelLanding(
      [".tsx", ".ts"].map((ext) => `${relativo.slice(2)}${ext}`).find((c) => existsSync(new URL(`../${DIR}/${c}`, import.meta.url))) ?? `${relativo.slice(2)}.tsx`,
      cache,
    );
  }
  const cargado = loadModule(`${DIR}/${archivo}`, dependencias);
  cache.set(archivo, cargado);
  return cargado;
}

function landing() {
  return renderToStaticMarkup(React.createElement(cargarDelLanding("SitesLanding.tsx").default));
}

const decodificar = (html) => html.replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");
/** El texto que se lee: sin etiquetas, con los espacios juntos. */
const textoVisible = (html) => decodificar(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
const enlaces = (html) => [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map(([, attrs, dentro]) => ({ href: /href="([^"]*)"/.exec(attrs)?.[1], texto: textoVisible(dentro).trim() }));
/** Cada sección del landing, como la pinta React: la de entrada (hero) y la de conversión. */
const seccion = (html, clase) => {
  const inicio = html.indexOf(`<section class="${clase}`);
  assert.ok(inicio >= 0, `la sección ${clase}`);
  return html.slice(inicio, html.indexOf("</section>", inicio));
};

// La promo de noviembre y el setup, como estaban (PromoOffer.tsx y PricingSection.tsx) y como suelen volver.
const PROHIBIDO_EN_EL_TEXTO = [
  /buen fin/i, /\$\s?849\b/, /1,?699/, /mitad de precio/i, /descuento/i, /primer mes gratis/i, /noviembre/i, /IVA incluido/i,
  /Solicita la tuya/i, /setup/i, /pago único/i, /creación del sitio/i, /compra (aparte|del sitio)/i, /Contratar sitio/i,
];

test("el landing ya no tiene la promo de noviembre ni el setup: ni en lo que se lee ni en sus clases", () => {
  const html = landing();
  const texto = textoVisible(html);
  for (const prohibido of PROHIBIDO_EN_EL_TEXTO) assert.doesNotMatch(texto, prohibido);
  assert.doesNotMatch(html, /promo/i, "ni la clase promo-offer ni sus partes");
});

test("la entrada (hero) dice «Desde $899 al mes, con tu sitio incluido» y el plan Agencia a $1,798 al mes", () => {
  const hero = textoVisible(seccion(landing(), "hero"));
  assert.match(hero, /Desde \$899 al mes, con tu sitio incluido/);
  assert.match(hero, /Agencia, para equipos, es de \$1,798 al mes y también incluye su sitio/);
  assert.match(hero, /Sin pagos aparte por tu sitio/);
});

test("la sección de conversión repite el precio con el sitio incluido y el de Agencia", () => {
  const cta = textoVisible(seccion(landing(), "cta-section"));
  assert.match(cta, /Desde \$899 al mes, con tu sitio incluido\./);
  assert.match(cta, /Plan Agencia: \$1,798 al mes\./);
});

test("cada «Crear mi appweb» (menú, menú móvil, entrada y conversión) lleva a Mi sitio de la Suite", () => {
  const html = landing();
  const crear = enlaces(html).filter((e) => /Crear mi appweb/.test(e.texto));
  assert.equal(crear.length, 4, JSON.stringify(crear));
  for (const enlace of crear) assert.equal(enlace.href, MI_SITIO);
  assert.ok(seccion(html, "hero").includes(`href="${MI_SITIO}"`), "también el de la entrada");
  assert.ok(seccion(html, "cta-section").includes(`href="${MI_SITIO}"`), "y el de conversión");
});

test("los montos son los de plans.price_mxn_cents de la Suite (89900 y 179800 centavos)", () => {
  const { PRECIO_ASESOR, PRECIO_AGENCIA, CREAR_APPWEB_URL } = loadModule(`${DIR}/PlanPrice.tsx`);
  const pesos = (centavos) => new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(centavos / 100);
  assert.equal(PRECIO_ASESOR, pesos(89900));
  assert.equal(PRECIO_AGENCIA, pesos(179800));
  assert.equal(CREAR_APPWEB_URL, MI_SITIO);
});

test("en el código del landing no queda la promo ni una lectura del setup, y sus componentes ya no existen", () => {
  const raiz = new URL("../", import.meta.url);
  // Todo lo que importa el landing (sus componentes y su CSS), siguiendo los imports relativos desde SitesLanding.tsx.
  const vistos = new Set();
  const pendientes = [`${DIR}/SitesLanding.tsx`];
  while (pendientes.length > 0) {
    const archivo = pendientes.pop();
    if (vistos.has(archivo)) continue;
    vistos.add(archivo);
    const fuente = readFileSync(new URL(archivo, raiz), "utf8");
    for (const [, relativo] of fuente.matchAll(/from\s+["'](\.\/[^"']+)["']/g)) {
      const base = `${DIR}/${relativo.slice(2)}`;
      const destino = [base, `${base}.tsx`, `${base}.ts`].find((c) => existsSync(new URL(c, raiz)));
      assert.ok(destino, `${archivo} importa ${relativo}`);
      pendientes.push(destino);
    }
  }
  assert.ok(vistos.has(`${DIR}/SitesLanding.module.css`) && vistos.has(`${DIR}/PlanPrice.tsx`) && vistos.size >= 10, [...vistos].join(", "));
  for (const archivo of vistos) {
    const fuente = readFileSync(new URL(archivo, raiz), "utf8");
    assert.doesNotMatch(fuente, /promo/i, `${archivo}: la promo volvió`);
    assert.doesNotMatch(fuente, /site_setup_offers|setup/i, `${archivo}: el setup volvió`);
    assert.doesNotMatch(fuente, /buen fin|1,?699|\$849/i, archivo);
  }
  assert.ok(!existsSync(new URL(`${DIR}/PromoOffer.tsx`, raiz)), "PromoOffer.tsx sólo existía para la promo");
  assert.ok(!existsSync(new URL("app/components/homepty/PricingSection.tsx", raiz)), "PricingSection.tsx sólo existía para el setup");
});

test("ninguna página ni componente de CBF lee las ofertas de setup (sólo el contrato interno del factory sigue nombrando la tabla)", () => {
  const raiz = new URL("../", import.meta.url).pathname;
  const archivos = (dir) => readdirSync(join(raiz, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === "node_modules" || e.name.startsWith(".") ? [] : archivos(join(dir, e.name))) : /\.(ts|tsx)$/.test(e.name) ? [join(dir, e.name)] : []);
  const lectores = ["app", "lib", "components"].flatMap(archivos).filter((f) => readFileSync(join(raiz, f), "utf8").includes("site_setup_offers"));
  assert.deepEqual(lectores, ["app/api/internal/site-orders/[orderId]/factory/route.ts"]);
});

test("/plantillas: el menú dice «Crear mi appweb» (no «Contratar sitio») y «Planes» lleva al precio del landing", () => {
  const header = readFileSync(new URL("../app/components/homepty/Header.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(header, /Contratar sitio/);
  assert.equal([...header.matchAll(/href="https:\/\/app\.homepty\.com\/my-site"[^\n]*>Crear mi appweb</g)].length, 2, "el menú de escritorio y el móvil");
  const footer = readFileSync(new URL("../app/components/homepty/Footer.tsx", import.meta.url), "utf8");
  assert.match(footer, /href="\/#precio"/);
  assert.match(landing(), /id="precio"/, "el destino de «Planes» existe en el landing");
});

// ── Metadatos ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function home(sitios = {}) {
  let host = "sites.homepty.com";
  const { generateMetadata } = loadModule("app/page.tsx", {
    "next/headers": { headers: async () => new Headers({ host }) },
    "../lib/db": { getSiteByDomain: async (dominio) => sitios[dominio] ?? null },
    "./components/PageRenderer": { PageRenderer: () => null },
    "./components/homepty/redesign/SitesLanding": porDefecto(() => null),
  });
  return { metadatos: (h) => ((host = h), generateMetadata()) };
}

test("sites.homepty.com tiene título y descripción reales en español, con el precio nuevo", async () => {
  const { metadatos } = home();
  for (const host of ["sites.homepty.com", "www.sites.homepty.com", "localhost:3000"]) {
    const m = await metadatos(host);
    assert.match(m.title, /^Homepty Sites \| Tu appweb inmobiliaria/, host);
    assert.match(m.description, /Desde \$899 al mes, con tu sitio incluido/);
    assert.doesNotMatch(`${m.title} ${m.description}`, /create next app/i);
    assert.equal(m.openGraph.locale, "es_MX");
  }
});

test("el sitio de un cliente en su dominio lleva su propio título y descripción, nunca los de Homepty Sites", async () => {
  const { metadatos } = home({
    "inmobiliariaruiz.mx": { config: { seo: { title: "Inmobiliaria Ruiz | Casas en Saltillo", description: "Casas y terrenos en venta." } } },
  });
  const delMismoReino = (valor) => JSON.parse(JSON.stringify(valor));
  assert.deepEqual(delMismoReino(await metadatos("www.inmobiliariaruiz.mx")), { title: "Inmobiliaria Ruiz | Casas en Saltillo", description: "Casas y terrenos en venta." });
  assert.deepEqual(delMismoReino(await metadatos("nadie.mx")), { title: "Sitio no encontrado" });
});

test("la raíz ya no pone «Create Next App» a todas las páginas y declara el idioma español", () => {
  const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(layout, /Create Next App|Generated by create next app/);
  assert.doesNotMatch(layout, /export const metadata/, "cada página pone los suyos (el sitio de un cliente no hereda los de Homepty)");
  assert.match(layout, /<html lang="es">/);
});
