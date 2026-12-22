import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
  ENLACES, ORDEN, PRELLENADO, PROYECTO, TOKEN, TOKEN_CAIDA,
  base, delMismoReino, json, loadModule, personaliza, plantillas, registros,
} from "./personaliza-falso.mjs";

/*
 * HPY-224 · El formulario del navegador (`app/personaliza/PersonalizaForm.tsx`) de punta a punta con las rutas reales, en CI (revisión
 * independiente de CBF, hallazgo 7: ninguna prueba de CI lo cargaba; la de la página lo reemplaza por un doble). Por qué importan:
 * - El permiso de cada subida lleva el token del enlace, el archivo va con PUT a la URL firmada y el formulario guarda la ruta que dio CBF:
 *   sin eso el logo y las referencias no llegan al intake, o la subida dice «enlace no válido».
 * - Lo que el navegador manda es lo que revisó con el esquema (recortado, sin campos vacíos) y es exactamente lo que recibe
 *   `site_intake_submit`.
 * - Si la base no responde al enviar o al subir, lo escrito se queda en pantalla y se reintenta (hallazgo 4); un texto con U+0000 se marca
 *   en su campo sin salir del navegador (hallazgo 5).
 *
 * Corre el componente real con React real en el DOM de jsdom; su `fetch` llega a las rutas reales (`POST /api/personaliza/subidas` y
 * `POST /api/personaliza`) sobre la base de mentira de scripts/personaliza-falso.mjs, y el PUT a la URL firmada se guarda en su bucket.
 * Sin servidor, navegador, base ni red. El recorrido en Chrome de verdad está en docs/hpy224-sitio-incluido-2026-12-22/e2e-navegador.mjs.
 */

// react-dom lee `window` y `document` al cargarse: el DOM de jsdom va en el global antes de pedirlo.
const dom = new JSDOM('<!doctype html><html lang="es"><body></body></html>', { url: `https://sites.homepty.com/personaliza?t=${TOKEN}`, pretendToBeVisual: true });
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const require = createRequire(import.meta.url);
const React = require("react");
const { act } = React;
const { createRoot } = require("react-dom/client");

const CSS = new Proxy({}, { get: (_, clave) => (typeof clave === "string" ? clave : undefined) });
const INICIAL = personaliza.datosIniciales(PRELLENADO, "asesor");
const CATALOGO = plantillas.getTemplates().map(({ slug, name, category, tagline, demoUrl }) => ({ slug, name, category, tagline, demoUrl }));
const SITIO = "https://sites.homepty.com";
const FIRMADAS = `${PROYECTO}/storage/v1/object/upload/sign/site-intake-assets/`;

/**
 * El formulario montado con un `fetch` que va a las rutas reales y al bucket de mentira. `pedidos` anota cada petición del navegador
 * (método, URL, cuerpo y Content-Type); `api.llamadas`, lo que llegó a la base.
 */
async function abrirFormulario({ token = TOKEN, ...opciones } = {}) {
  const existentes = [];
  const api = base({ enlaces: ENLACES, existentes, ...opciones });
  const pedidos = [];
  const fetch = async (url, init = {}) => {
    const destino = new URL(String(url), SITIO);
    const metodo = (init.method ?? "GET").toUpperCase();
    pedidos.push({ metodo, url: destino.href, cuerpo: init.body, tipo: new Headers(init.headers).get("content-type") });
    if (destino.origin === SITIO && destino.pathname === "/api/personaliza/subidas") return api.subidas(new Request(destino, init));
    if (destino.origin === SITIO && destino.pathname === "/api/personaliza") return api.enviar(new Request(destino, init));
    if (metodo === "PUT" && destino.href.startsWith(FIRMADAS) && destino.searchParams.get("token") === "firma-de-prueba") {
      const ruta = decodeURIComponent(destino.pathname.slice(new URL(FIRMADAS).pathname.length));
      existentes.push(ruta);
      return json({ Key: `site-intake-assets/${ruta}` });
    }
    return json({ message: `inesperado ${metodo} ${destino.href}` }, 500);
  };
  const { default: PersonalizaForm } = loadModule(
    "app/personaliza/PersonalizaForm.tsx",
    { "@/lib/personaliza": personaliza, "./Personaliza.module.css": { __esModule: true, default: CSS } },
    { window, document: window.document, fetch },
  );
  const contenedor = window.document.createElement("main");
  window.document.body.replaceChildren(contenedor);
  const raiz = createRoot(contenedor);
  await act(async () => raiz.render(React.createElement(PersonalizaForm, { token, inicial: INICIAL, plantillas: CATALOGO })));

  const texto = () => contenedor.textContent;
  const el = (selector) => {
    const e = contenedor.querySelector(selector);
    assert.ok(e, `en pantalla no está ${selector}`);
    return e;
  };
  const boton = (nombre) => {
    const b = [...contenedor.querySelectorAll("button")].find((x) => x.textContent.trim() === nombre);
    assert.ok(b, `en pantalla no está el botón «${nombre}»`);
    return b;
  };
  const clic = async (elemento) => act(async () => elemento.click());
  const escribir = async (selector, valor) => {
    const e = el(selector);
    const prototipo = e.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(prototipo, "value").set.call(e, valor);
      e.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  };
  const adjuntar = async (selector, ...archivos) => {
    const e = el(selector);
    await act(async () => {
      Object.defineProperty(e, "files", { value: archivos, configurable: true });
      e.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
  };
  /** Deja correr las promesas del formulario (fetch, json, PUT) hasta que pase lo esperado. */
  const esperar = async (condicion, que) => {
    for (let i = 0; i < 300; i++) {
      if (condicion()) return;
      await act(async () => new Promise((r) => setTimeout(r, 2)));
    }
    assert.fail(`no pasó: ${que}. En pantalla: «${texto().slice(0, 400)}»`);
  };
  const irAlPaso = async (n) => {
    for (let i = 0; i < 6 && !texto().includes(`Paso ${n} de 6`); i++) await clic(boton(texto().includes("Paso 6 de 6") ? "Atrás" : "Continuar"));
    assert.match(texto(), new RegExp(`Paso ${n} de 6`));
  };
  const cerrar = () => act(async () => raiz.unmount());
  return { api, pedidos, existentes, texto, el, boton, clic, escribir, adjuntar, esperar, irAlPaso, cerrar };
}

const LOGO = () => new window.File(["\x89PNG logo"], "logo ruiz.png", { type: "image/png" });
const MANUAL = () => new window.File(["%PDF-1.4 manual"], "manual de marca.pdf", { type: "application/pdf" });
const VISION = "  Quiero un sitio elegante que muestre mis casas en Saltillo y Monterrey con mapa.  ";

test("el navegador pide cada permiso con el token, sube con PUT a la URL firmada y manda lo que revisó, que es lo que recibe site_intake_submit", async () => {
  const f = await abrirFormulario();
  assert.match(f.texto(), /Paso 1 de 6/);
  assert.equal(f.el('input[name="project_type"]:checked').value, "independent", "el plan Asesor marca «Asesor independiente»");
  await f.irAlPaso(3);
  await f.escribir("#campo-brand-website", "  www.inmobiliariaruiz.mx ");
  await f.adjuntar("#campo-brand-logo_path", LOGO());
  await f.esperar(() => /logo ruiz\.png\s*Listo/.test(f.texto()), "el logo termina de subir");
  await f.adjuntar("#campo-brand-reference_paths", MANUAL());
  await f.esperar(() => /manual de marca\.pdf\s*Listo/.test(f.texto()), "el manual termina de subir");
  await f.clic(f.el('button[aria-label="Color #1E40AF"]'));
  await f.escribir("#campo-brand-reference_urls", "pinterest.com/inmoruiz/ideas");
  await f.clic(f.boton("Agregar"));
  await f.irAlPaso(4);
  await f.escribir("#campo-business-company_name", "  Inmobiliaria Ruiz  ");
  await f.irAlPaso(5);
  await f.escribir("#campo-vision", VISION);
  await f.irAlPaso(6);
  await f.clic(f.boton("Enviar"));
  await f.esperar(() => f.texto().includes("¡Listo! Recibimos tu información."), "el formulario se envía");

  // Cada permiso: el token del enlace y lo que el bucket revisa (nunca una orden ni una ruta: ésas las decide CBF).
  const permisos = f.pedidos.filter((p) => p.url === `${SITIO}/api/personaliza/subidas`);
  assert.deepEqual(permisos.map((p) => JSON.parse(p.cuerpo)), [
    { token: TOKEN, file_name: "logo ruiz.png", content_type: "image/png", size: LOGO().size },
    { token: TOKEN, file_name: "manual de marca.pdf", content_type: "application/pdf", size: MANUAL().size },
  ]);
  const firmas = f.api.llamadas.filter((l) => l.que === "firma").map((l) => l.objeto);
  assert.equal(firmas.length, 2);
  // Cada archivo va completo y con su tipo a SU URL firmada.
  const subidas = f.pedidos.filter((p) => p.metodo === "PUT");
  assert.deepEqual(subidas.map((p) => [p.url, p.tipo, p.cuerpo?.name]), [
    [`${FIRMADAS}${firmas[0]}?token=firma-de-prueba`, "image/png", "logo ruiz.png"],
    [`${FIRMADAS}${firmas[1]}?token=firma-de-prueba`, "application/pdf", "manual de marca.pdf"],
  ]);
  // Lo que manda el navegador ya viene revisado (recortado y sin campos vacíos): es exactamente lo que guarda la función.
  const [envio] = f.pedidos.filter((p) => p.url === `${SITIO}/api/personaliza`).map((p) => JSON.parse(p.cuerpo));
  const { p_token, p_intake } = f.api.llamadas.find((l) => l.que === "site_intake_submit").cuerpo;
  assert.equal(envio.token, TOKEN);
  assert.equal(p_token, TOKEN);
  assert.deepEqual(envio.intake, p_intake, "el navegador manda lo que revisó; la ruta no tuvo que corregir nada");
  assert.deepEqual(p_intake, {
    project_type: "independent",
    reference_slugs: ["frank-co", "plantilla-retirada"],
    brand: {
      website: "www.inmobiliariaruiz.mx", logo_path: firmas[0], colors: ["#1E40AF"],
      reference_urls: ["https://pinterest.com/inmoruiz/ideas"], reference_paths: [firmas[1]],
    },
    business: { company_name: "Inmobiliaria Ruiz", location: "Saltillo, Coahuila", services: "Valuación, Legales" },
    vision: VISION.trim(),
    contact: { name: "Ruth Ruiz", email: "ruth@ejemplo.mx", phone: "+52 844 123 4567" },
    meet: {},
  });
  assert.ok(personaliza.esRutaDeLaOrden(firmas[0], ORDEN) && personaliza.esRutaDeLaOrden(firmas[1], ORDEN), "los dos en la carpeta de la orden");
  await f.cerrar();
});

test("si la base no responde al enviar, lo escrito se queda en pantalla con «inténtalo de nuevo», y al reintentar se envía", async () => {
  let intentos = 0;
  const caidaLaPrimeraVez = () => {
    intentos += 1;
    return intentos === 1 ? json({ code: "57014", message: "canceling statement due to statement timeout" }, 500) : { ok: true, order_id: ORDEN, intake_id: "i-1" };
  };
  const f = await abrirFormulario({ envio: caidaLaPrimeraVez });
  await f.irAlPaso(5);
  await f.escribir("#campo-vision", VISION);
  await f.irAlPaso(6);
  await f.escribir("#campo-meet-availability", "Martes o jueves después de las 5 pm");
  await f.clic(f.boton("Enviar"));
  await f.esperar(() => f.el('[role="alert"]') && !f.texto().includes("Enviando"), "el envío termina");
  assert.equal(f.el('[role="alert"]').textContent, personaliza.SIN_RESPUESTA_DE_LA_BASE.envio);
  assert.doesNotMatch(f.texto(), /No pudimos abrir tu formulario|Pedir un enlace nuevo/, "ni el estado de la página ni pedir otro enlace");
  assert.equal(f.el("#campo-meet-availability").value, "Martes o jueves después de las 5 pm", "lo escrito sigue ahí");
  assert.equal(f.boton("Enviar").disabled, false, "se puede volver a enviar");
  await f.clic(f.boton("Atrás"));
  assert.equal(f.el("#campo-vision").value, VISION, "también lo de los otros pasos");
  await f.irAlPaso(6);
  await f.clic(f.boton("Enviar"));
  await f.esperar(() => f.texto().includes("¡Listo! Recibimos tu información."), "el segundo intento se envía");
  const envios = f.api.llamadas.filter((l) => l.que === "site_intake_submit").map((l) => l.cuerpo.p_intake);
  assert.equal(envios.length, 2);
  assert.deepEqual(envios[1], envios[0], "el segundo intento manda lo mismo que el primero");
  await f.cerrar();
});

test("si la base no da el permiso de una subida (tope o sin respuesta), el aviso va junto al archivo y el formulario sigue", async () => {
  for (const [opciones, mensaje] of [
    [{ permisos: { [ORDEN]: 100 } }, personaliza.MENSAJE_DEL_TOPE_DE_ARCHIVOS],
    [{ token: TOKEN_CAIDA }, personaliza.SIN_RESPUESTA_DE_LA_BASE.subida],
  ]) {
    const f = await abrirFormulario(opciones);
    await f.irAlPaso(3);
    await f.escribir("#campo-brand-instagram", "@inmoruiz");
    await f.adjuntar("#campo-brand-logo_path", LOGO());
    await f.esperar(() => f.texto().includes(mensaje), `«${mensaje}» junto al logo`);
    assert.match(f.texto(), /Paso 3 de 6/, "sigue el formulario, en el mismo paso");
    assert.doesNotMatch(f.texto(), /No pudimos abrir tu formulario|Pedir un enlace nuevo/);
    assert.equal(f.el("#campo-brand-instagram").value, "@inmoruiz");
    assert.ok(!f.pedidos.some((p) => p.metodo === "PUT"), "sin permiso no se sube nada");
    await f.cerrar();
  }
});

test("un texto con U+0000 se marca en su campo y no sale del navegador", async () => {
  const f = await abrirFormulario();
  await f.irAlPaso(5);
  await f.escribir("#campo-vision", "Quiero un sitio elegante\u0000 para mis casas en Saltillo y Monterrey.");
  await f.clic(f.boton("Continuar"));
  assert.match(f.texto(), /Paso 5 de 6/, "no avanza");
  assert.equal(f.el("#campo-vision-error").textContent, personaliza.MENSAJES.caracteres);
  assert.equal(f.el("#campo-vision").getAttribute("aria-invalid"), "true");
  assert.equal(window.document.activeElement?.id, "campo-vision", "el foco va al campo");
  assert.deepEqual(f.pedidos, [], "nada sale del navegador");
  await f.cerrar();
});

test("en los registros de estas pruebas no quedó ningún token ni dato personal", () => {
  const todo = registros.join("\n");
  for (const secreto of [TOKEN, TOKEN_CAIDA, "firma-de-prueba", "Ruth", "ruth@ejemplo.mx", "844 123 4567", "Inmobiliaria Ruiz", "Saltillo"]) {
    assert.ok(!todo.includes(secreto), `«${secreto}» en los registros`);
  }
  assert.deepEqual(delMismoReino(INICIAL.referenceSlugs), ["frank-co", "plantilla-retirada"], "el prellenado de la orden que usan estas pruebas");
});
