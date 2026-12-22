#!/usr/bin/env node
/**
 * HPY-224 · El formulario de /personaliza de punta a punta en un navegador real (Chrome --headless=new, por CDP), contra un Supabase
 * FALSO local (PostgREST y Storage en http://localhost:54400): nunca toca la base compartida. La app corre con `next dev` apuntando a él.
 *
 * Recorre lo que hace una persona: abre su enlace, ve lo prellenado, elige referencias, sube su logo y un PDF (el navegador hace el PUT a la
 * URL firmada), agrega un color y un enlace, intenta seguir sin visión (ve el error del campo), la escribe, usa su teléfono como WhatsApp,
 * envía con la base caída (ve «Lo que escribiste sigue aquí» y lo escrito sigue ahí), vuelve a enviar y ve «¡Listo!». Al final compara lo
 * que recibió site_intake_submit con lo que se escribió, revisa que cada control tenga nombre accesible en cada paso, que la página llegue
 * con `Referrer-Policy: no-referrer` y que ninguna petición de la página (hojas, scripts, fetch y PUT) lleve el token en su Referer, y toma
 * capturas (escritorio y móvil) en /tmp/hpy224-capturas/.
 *
 * Uso: node docs/hpy224-sitio-incluido-2026-12-22/e2e-navegador.mjs   (desde la raíz del worktree; puertos 3225, 54400 y 9333 libres)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";

const RAIZ = new URL("../../", import.meta.url).pathname;
const APP = "http://localhost:3225";
const SUPABASE = "http://localhost:54400";
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CAPTURAS = "/tmp/hpy224-capturas";
const TOKEN = "kV3n_Qp8rT2sXw9yZa1bC4dE5fG6hJ7kL0mN2oP3qR4";
const ORDEN = "3f1d2c4b-5a69-4e7d-8c1b-2a3e4f5d6c7b";
mkdirSync(CAPTURAS, { recursive: true });

// ── Supabase falso ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
const objetos = new Map();
const envios = [];
const permisos = [];
let intentosDeEnvio = 0;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-upsert, cache-control, x-client-info, accept-profile, content-profile, prefer",
};
const servidor = createServer(async (req, res) => {
  const u = new URL(req.url, SUPABASE);
  const partes = [];
  for await (const p of req) partes.push(p);
  const cuerpo = Buffer.concat(partes);
  const json = (dato, status = 200) => { res.writeHead(status, { "Content-Type": "application/json", ...CORS }); res.end(JSON.stringify(dato)); };
  if (req.method === "OPTIONS") { res.writeHead(204, CORS); return res.end(); }
  if (u.pathname === "/rest/v1/rpc/site_intake_open") {
    const { p_token } = JSON.parse(cuerpo.toString() || "{}");
    if (p_token !== TOKEN) return json({ ok: false, error: "invalid" });
    return json({
      ok: true, order_id: ORDEN, plan_id: "asesor", subject_type: "user", expires_at: "2027-01-05T00:00:00Z",
      prefill: {
        company_name: "Inmobiliaria Ruiz", location: "Saltillo, Coahuila", services: ["Valuación", "Legales"],
        visual_reference_slugs: ["frank-co"], contact: { name: "Ruth Ruiz", email: "ruth@ejemplo.mx", phone: "+52 844 123 4567" },
      },
    });
  }
  if (u.pathname === "/rest/v1/rpc/site_intake_submit") {
    const { p_token, p_intake } = JSON.parse(cuerpo.toString());
    // El primer envío encuentra la base caída (como un statement timeout); el segundo se guarda.
    intentosDeEnvio += 1;
    if (intentosDeEnvio === 1) return json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
    envios.push({ p_token, p_intake });
    return json({ ok: true, order_id: ORDEN, intake_id: "intake-e2e" });
  }
  // El permiso de cada subida lo cuenta la base por orden (sección 14 de la migración): del 1 al 100, ok; el 101, limit.
  if (u.pathname === "/rest/v1/rpc/site_intake_permitir_subida") {
    const { p_token } = JSON.parse(cuerpo.toString() || "{}");
    if (p_token !== TOKEN) return json({ ok: false, error: "invalid" });
    permisos.push(p_token);
    if (permisos.length > 100) return json({ ok: false, error: "limit" });
    return json({ ok: true, order_id: ORDEN, remaining: 100 - permisos.length });
  }
  const firma = "/storage/v1/object/upload/sign/site-intake-assets/";
  if (u.pathname.startsWith(firma) && req.method === "POST") {
    const ruta = decodeURIComponent(u.pathname.slice(firma.length));
    return json({ url: `/object/upload/sign/site-intake-assets/${ruta}?token=firma-e2e` });
  }
  if (u.pathname.startsWith(firma) && req.method === "PUT") {
    const ruta = decodeURIComponent(u.pathname.slice(firma.length));
    if (u.searchParams.get("token") !== "firma-e2e") return json({ error: "firma" }, 400);
    objetos.set(ruta, { tipo: req.headers["content-type"], bytes: cuerpo.length });
    return json({ Key: `site-intake-assets/${ruta}` });
  }
  const objeto = "/storage/v1/object/site-intake-assets/";
  if (u.pathname.startsWith(objeto) && req.method === "HEAD") {
    res.writeHead(objetos.has(decodeURIComponent(u.pathname.slice(objeto.length))) ? 200 : 404, CORS);
    return res.end();
  }
  json({ message: `inesperado ${req.method} ${u.pathname}` }, 500);
});
await new Promise((r) => servidor.listen(54400, "127.0.0.1", r));

// ── La app (next dev) y Chrome ───────────────────────────────────────────────────────────────────────────────────────────────────
const procesos = [];
const lanzar = (cmd, args, env = {}) => {
  const p = spawn(cmd, args, { cwd: RAIZ, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let salida = "";
  p.stdout.on("data", (d) => (salida += d));
  p.stderr.on("data", (d) => (salida += d));
  procesos.push(p);
  return { proceso: p, salida: () => salida };
};
const esperar = async (fn, ms = 60000, cada = 200) => {
  const fin = Date.now() + ms;
  for (;;) {
    try { const r = await fn(); if (r) return r; } catch { /* sigue */ }
    if (Date.now() > fin) throw new Error("tiempo agotado");
    await new Promise((r) => setTimeout(r, cada));
  }
};
const app = lanzar(`${RAIZ}node_modules/.bin/next`, ["dev", "-p", "3225"], {
  NEXT_PUBLIC_SUPABASE_URL: SUPABASE, SUPABASE_SERVICE_ROLE_KEY: "llave-falsa-e2e", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "publicable-falsa-e2e",
  NEXT_TELEMETRY_DISABLED: "1",
});
lanzar(CHROME, ["--headless=new", "--remote-debugging-port=9333", "--user-data-dir=/tmp/chrome-hpy224", "--no-first-run",
  "--no-default-browser-check", "--disable-extensions", "--window-size=1280,900", "about:blank"]);

const resultados = [];
const paso = (texto) => { resultados.push(texto); console.log(texto); };
try {
  await esperar(async () => (await fetch(`${APP}/personaliza`)).ok, 120000, 500);
  const destino = await esperar(async () => (await (await fetch("http://127.0.0.1:9333/json/list")).json()).find((t) => t.type === "page"));
  const ws = new WebSocket(destino.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let id = 0;
  const pendientes = new Map();
  const peticiones = [];
  const cabecerasEnviadas = [];
  const respuestas = [];
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pendientes.has(m.id)) { pendientes.get(m.id)(m); pendientes.delete(m.id); }
    if (m.method === "Network.requestWillBeSent") peticiones.push(m.params);
    if (m.method === "Network.requestWillBeSentExtraInfo") cabecerasEnviadas.push(m.params);
    if (m.method === "Network.responseReceived") respuestas.push(m.params);
  });
  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const n = ++id;
    pendientes.set(n, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  const evaluar = async (expr) => {
    const r = await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`${expr.slice(0, 80)}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  };
  const texto = () => evaluar("document.body.innerText");
  const ver = (t, ms = 20000) => esperar(async () => (await texto()).includes(t), ms);
  const clic = (selector) => evaluar(`(() => { const s = ${JSON.stringify(selector)}; const e = document.querySelector(s); if (!e) throw new Error("no está: " + s); e.click(); return true; })()`);
  const boton = (nombre) => evaluar(`(() => { const n = ${JSON.stringify(nombre)}; const b = [...document.querySelectorAll("button")].find((x) => x.innerText.trim() === n); if (!b) throw new Error("sin botón " + n); b.click(); return true; })()`);
  const escribir = async (selector, valor) => {
    await evaluar(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.focus(); e.select?.(); return true; })()`);
    await cdp("Input.insertText", { text: valor });
  };
  const valor = (selector) => evaluar(`document.querySelector(${JSON.stringify(selector)})?.value ?? null`);
  const subirArchivo = async (selector, ruta) => {
    const { root } = await cdp("DOM.getDocument", { depth: -1 });
    const { nodeId } = await cdp("DOM.querySelector", { nodeId: root.nodeId, selector });
    await cdp("DOM.setFileInputFiles", { nodeId, files: [ruta] });
  };
  const captura = async (nombre, completa = true) => {
    const { data } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: completa });
    writeFileSync(`${CAPTURAS}/${nombre}.png`, Buffer.from(data, "base64"));
  };
  /** Controles visibles sin nombre accesible (etiqueta, aria-label o aria-labelledby). */
  const sinNombre = () => evaluar(`[...document.querySelectorAll("input, select, textarea, button")].filter((e) => {
    if (e.type === "hidden") return false;
    const nombre = e.labels?.length || e.getAttribute("aria-label") || e.getAttribute("aria-labelledby") || (e.tagName === "BUTTON" && e.innerText.trim());
    return !nombre;
  }).map((e) => e.outerHTML.slice(0, 80))`);

  await cdp("Page.enable");
  await cdp("Runtime.enable");
  await cdp("DOM.enable");
  await cdp("Network.enable");
  writeFileSync("/tmp/hpy224-logo.png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
  writeFileSync("/tmp/hpy224-manual.pdf", "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

  // 1. Enlace inválido: su estado y el botón a Mi sitio, sin formulario.
  await cdp("Page.navigate", { url: `${APP}/personaliza?t=${"Z".repeat(43)}` });
  await ver("Este enlace no es válido");
  assert.equal(await evaluar(`document.querySelector('a[href="https://app.homepty.com/my-site"]')?.innerText`), "Pedir un enlace nuevo");
  assert.ok(!(await texto()).includes("Paso 1 de 6"));
  await captura("0-enlace-invalido");
  paso("ok  enlace inválido: «Este enlace no es válido» y «Pedir un enlace nuevo» → Mi sitio, sin formulario");

  // 2. Enlace válido: prellenado.
  const desde = peticiones.length;
  await cdp("Page.navigate", { url: `${APP}/personaliza?t=${TOKEN}` });
  await ver("Paso 1 de 6");
  assert.equal(await evaluar(`document.querySelector('input[name="project_type"]:checked')?.value`), "independent");
  assert.deepEqual(await sinNombre(), []);
  await captura("1-tipo-de-proyecto");
  paso("ok  paso 1: «Asesor independiente» marcado por el plan Asesor; todos los controles con nombre accesible");

  await boton("Continuar");
  await ver("Paso 2 de 6");
  assert.ok((await texto()).includes("1 elegida (hasta 30)."), "la referencia de la orden ya viene elegida");
  await evaluar(`(() => { const l = [...document.querySelectorAll("label")].find((x) => x.innerText.includes("Raquel Meléndez")); l.click(); return true; })()`);
  await ver("2 elegidas (hasta 30).");
  assert.deepEqual(await sinNombre(), []);
  // Los checkbox ocultos de las 47 tarjetas no alargan la página más allá del formulario (quedan dentro de su tarjeta y de la lista).
  const sobra = await evaluar("document.documentElement.scrollHeight - (document.querySelector('form').getBoundingClientRect().bottom + window.scrollY)");
  assert.ok(sobra < 200, `la página sigue ${sobra}px después del formulario`);
  await captura("2-referencias");
  paso("ok  paso 2: «frank-co» de la orden ya elegida; se agrega «Raquel Meléndez» (2 elegidas)");

  await boton("Continuar");
  await ver("Paso 3 de 6");
  await escribir("#campo-brand-website", "www.inmobiliariaruiz.mx");
  await escribir("#campo-brand-instagram", "@inmoruiz");
  await subirArchivo("#campo-brand-logo_path", "/tmp/hpy224-logo.png");
  await esperar(async () => (await texto()).includes("hpy224-logo.png") && (await texto()).includes("Listo"));
  await clic('button[aria-label="Color #1E40AF"]');
  await escribir("#campo-brand-reference_urls", "pinterest.com/inmoruiz/ideas");
  await boton("Agregar");
  await ver("https://pinterest.com/inmoruiz/ideas");
  await subirArchivo("#campo-brand-reference_paths", "/tmp/hpy224-manual.pdf");
  await esperar(async () => (await evaluar(`[...document.querySelectorAll("li")].filter((l) => l.innerText.includes("Listo")).length`)) === 2);
  assert.deepEqual(await sinNombre(), []);
  await captura("3-tu-marca");
  paso("ok  paso 3: logo y PDF subidos directo a la URL firmada (PUT), color #1E40AF, enlace normalizado a https://");

  await boton("Continuar");
  await ver("Paso 4 de 6");
  assert.equal(await valor("#campo-business-company_name"), "Inmobiliaria Ruiz");
  assert.equal(await valor("#campo-business-services"), "Valuación, Legales");
  await evaluar(`(() => { const s = document.querySelector("#campo-business-team_size"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, "2-5"); s.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
  await captura("4-tu-negocio");
  paso("ok  paso 4: nombre comercial, ubicación y servicios prellenados de la cuenta; equipo «2 a 5 personas»");

  await boton("Continuar");
  await ver("Paso 5 de 6");
  await boton("Continuar");
  await ver("Cuéntanos tu visión con al menos 20 caracteres");
  assert.equal(await evaluar(`document.activeElement?.id`), "campo-vision", "el foco va al campo con error");
  assert.equal(await evaluar(`document.querySelector("#campo-vision").getAttribute("aria-invalid")`), "true");
  await captura("5-vision-con-error");
  await escribir("#campo-vision", "Quiero un sitio elegante que muestre mis casas en Saltillo y Monterrey con mapa.");
  paso("ok  paso 5: sin visión no avanza; el error se dice en el campo (aria-invalid) y el foco va ahí");

  await boton("Continuar");
  await ver("Paso 6 de 6");
  assert.equal(await valor("#campo-contact-email"), "ruth@ejemplo.mx");
  await boton("Usar mi teléfono");
  assert.equal(await valor("#campo-contact-whatsapp"), "+52 844 123 4567");
  await escribir("#campo-meet-availability", "Martes o jueves después de las 5 pm");
  assert.deepEqual(await sinNombre(), []);
  await captura("6-contacto");
  paso("ok  paso 6: contacto prellenado; «Usar mi teléfono» llena el WhatsApp; disponibilidad para el meet");

  // La base no responde al enviar: el aviso dice que lo escrito sigue ahí, nada manda a pedir otro enlace y se reintenta.
  await boton("Enviar");
  await ver("No pudimos enviar tu información. Lo que escribiste sigue aquí; inténtalo de nuevo en unos minutos.");
  assert.ok(!(await texto()).includes("No pudimos abrir tu formulario"), "no es el estado de la página");
  assert.ok(!(await texto()).includes("Pedir un enlace nuevo"));
  assert.equal(await valor("#campo-meet-availability"), "Martes o jueves después de las 5 pm", "lo escrito sigue ahí");
  await captura("6b-envio-sin-base");
  paso("ok  la base no responde al enviar: «No pudimos enviar tu información. Lo que escribiste sigue aquí…» y el formulario sigue con lo escrito");

  await boton("Enviar");
  await ver("¡Listo! Recibimos tu información.");
  assert.ok((await texto()).includes("El equipo de Homepty te contactará para agendar tu primer meet de ajustes."));
  assert.equal(await evaluar(`[...document.querySelectorAll("a")].find((a) => a.innerText === "Volver a Homepty")?.href`), "https://app.homepty.com/my-site");
  await captura("7-listo");
  paso("ok  enviar: «¡Listo! Recibimos tu información…» y «Volver a Homepty» → Mi sitio");

  // Lo que recibió la base: lo que la persona escribió, con los archivos en la carpeta de su orden.
  assert.equal(envios.length, 1);
  const { p_token, p_intake } = envios[0];
  assert.equal(p_token, TOKEN);
  const [logo, manual] = [p_intake.brand.logo_path, p_intake.brand.reference_paths[0]];
  assert.match(logo, new RegExp(`^${ORDEN}/[0-9a-f-]{36}-hpy224-logo\\.png$`));
  assert.match(manual, new RegExp(`^${ORDEN}/[0-9a-f-]{36}-hpy224-manual\\.pdf$`));
  assert.deepEqual(objetos.get(logo), { tipo: "image/png", bytes: statSync("/tmp/hpy224-logo.png").size }, "el archivo completo, con su tipo");
  assert.deepEqual(objetos.get(manual), { tipo: "application/pdf", bytes: statSync("/tmp/hpy224-manual.pdf").size });
  assert.deepEqual(p_intake, {
    project_type: "independent",
    reference_slugs: ["frank-co", "raquel-melendez"],
    brand: { website: "www.inmobiliariaruiz.mx", instagram: "@inmoruiz", logo_path: logo, colors: ["#1E40AF"], reference_urls: ["https://pinterest.com/inmoruiz/ideas"], reference_paths: [manual] },
    business: { company_name: "Inmobiliaria Ruiz", location: "Saltillo, Coahuila", services: "Valuación, Legales", team_size: "2-5" },
    vision: "Quiero un sitio elegante que muestre mis casas en Saltillo y Monterrey con mapa.",
    contact: { name: "Ruth Ruiz", email: "ruth@ejemplo.mx", phone: "+52 844 123 4567", whatsapp: "+52 844 123 4567" },
    meet: { availability: "Martes o jueves después de las 5 pm" },
  });
  paso(`ok  site_intake_submit recibió el p_intake de lo que se escribió (logo ${logo.split("/")[1].slice(37)}, PDF ${manual.split("/")[1].slice(37)})`);

  // El token no sale en el Referer de ninguna petición de la página: hojas, fuentes, scripts, los fetch a CBF y los PUT al bucket.
  const documento = respuestas.find((r) => r.type === "Document" && r.response.url === `${APP}/personaliza?t=${TOKEN}`);
  assert.ok(documento, "la respuesta de la página");
  const politica = Object.entries(documento.response.headers).find(([k]) => k.toLowerCase() === "referrer-policy")?.[1];
  assert.equal(politica, "no-referrer", "la página llega con Referrer-Policy: no-referrer");
  const deLaPagina = peticiones.slice(desde).filter((p) => p.type !== "Document");
  const ids = new Set(deLaPagina.map((p) => p.requestId));
  const enviadas = cabecerasEnviadas.filter((c) => ids.has(c.requestId));
  const conToken = [...deLaPagina.map((p) => [p.request.url, p.request.headers]), ...enviadas.map((c) => [c.requestId, c.headers])]
    .filter(([, h]) => Object.entries(h).some(([k, v]) => k.toLowerCase() === "referer" && String(v).includes(TOKEN)));
  assert.deepEqual(conToken, [], "ninguna petición lleva el token en su Referer");
  // DevTools anota `Referer: ""` en la petición cuando la política lo quita; lo que de verdad sale está en requestWillBeSentExtraInfo. Las
  // `data:` (los SVG del CSS) no salen a la red.
  const conValor = (h) => Object.entries(h ?? {}).some(([k, v]) => k.toLowerCase() === "referer" && String(v) !== "");
  const http = deLaPagina.filter((p) => /^https?:/.test(p.request.url));
  const propias = http.filter((p) => p.request.url.startsWith(`${APP}/_next/`));
  const conReferer = http.filter((p) => conValor(p.request.headers) || enviadas.some((c) => c.requestId === p.requestId && conValor(c.headers)));
  assert.ok(propias.length >= 5, `las hojas y scripts de la página (${propias.length})`);
  assert.deepEqual(conReferer.map((p) => p.request.url), [], "ninguna sale con Referer");
  assert.deepEqual([...new Set(http.map((p) => p.request.referrerPolicy))], ["no-referrer"], "todas con la política de la cabecera");
  const subidasAlBucket = deLaPagina.filter((p) => p.request.method === "PUT" && p.request.url.startsWith(SUPABASE));
  assert.equal(subidasAlBucket.length, 2, "los dos PUT al bucket, también sin Referer");
  paso(`ok  /personaliza llega con Referrer-Policy: no-referrer; ninguna de sus ${http.length} peticiones a la red (${propias.length} a /_next, los fetch a CBF y los 2 PUT) lleva Referer`);

  // Móvil (390 × 844): el mismo formulario en una columna, con los botones al pie.
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await cdp("Page.navigate", { url: `${APP}/personaliza?t=${TOKEN}` });
  await ver("Paso 1 de 6");
  const desborde = await evaluar("document.documentElement.scrollWidth - document.documentElement.clientWidth");
  assert.ok(desborde <= 0, `sin desborde horizontal en móvil (${desborde}px)`);
  const filas = await evaluar("new Set([...document.querySelectorAll('nav[aria-label=\"Pasos del formulario\"] button')].map((b) => Math.round(b.getBoundingClientRect().top))).size");
  assert.equal(filas, 1, "los seis pasos caben en una fila");
  assert.deepEqual(await sinNombre(), [], "cada paso conserva su nombre para el lector de pantalla");
  await captura("m1-tipo-de-proyecto", false);
  await boton("Continuar");
  await ver("Paso 2 de 6");
  await captura("m2-referencias", false);
  await boton("Continuar");
  await ver("Paso 3 de 6");
  assert.ok((await evaluar("document.documentElement.scrollWidth - document.documentElement.clientWidth")) <= 0);
  await captura("m3-tu-marca", false);
  paso("ok  móvil 390 px: una columna, los seis pasos en una fila (con nombre accesible), sin desborde horizontal en los pasos 1 a 3");
  ws.close();
} catch (error) {
  paso(`FALLA ${error.message}${error.actual !== undefined ? `\n  recibido: ${JSON.stringify(error.actual)}\n  esperado: ${JSON.stringify(error.expected)}` : ""}`);
  process.exitCode = 1;
  console.error(app.salida().slice(-3000));
} finally {
  for (const p of procesos) p.kill("SIGTERM");
  servidor.close();
}
writeFileSync(`${CAPTURAS}/resultado.txt`, resultados.join("\n") + "\n");
