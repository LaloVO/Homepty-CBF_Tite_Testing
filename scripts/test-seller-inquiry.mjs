import assert from "node:assert/strict";
import test from "node:test";

import { leerConsultaDeCatalogo } from "../lib/site-catalogs.ts";
import { tipoPropiedadDeTexto } from "../lib/lead-operation.ts";
import {
  AVISOS_DE_PRIVACIDAD, CONSENTIMIENTO_EXIGIDO, columnasDelAviso, consentimientoDeUnLead, cuerpoDeCaptacionDesdeLead, filaDeLaCaptacion, leerCaptacion,
  leerConsentimiento, textoDelConsentimiento,
} from "../lib/seller-inquiry.ts";

/*
 * Por qué importa (owner, 2026-10-16): la captación ya no la escribe el sitio con la llave anónima;
 * la manda a CBF y CBF la guarda a nombre del asesor del sitio. Antes una llave de más (la operación,
 * sin columna) tumbaba la fila entera y la captación se perdía, y cualquiera con la llave anónima
 * podía dejar captaciones a nombre de cualquier asesor. Estas pruebas fallan si el cuerpo vuelve a
 * decidir el asesor, si una llave desconocida vuelve a tirar la captación o si se acepta un archivo
 * que CBF no autorizó.
 */

const RUTA_OK = "sitios/52a40ed8-afe3-4a9a-976c-735d2ae93406/0f8fad5b-d9cb-469f-a165-70867728950e/sala.jpg";
const rutaValida = (ruta) => ruta === RUTA_OK;
const CONTACTO = { nombre_completo: "  Ana Pérez ", email: "ANA@EJEMPLO.MX", telefono: "8440000000" };

test("el asesor no sale del cuerpo y las llaves desconocidas se ignoran", () => {
  const r = leerCaptacion({ ...CONTACTO, advisor_user_id: "otro-asesor", status: "completada", columna_que_no_existe: 1 }, { rutaValida });
  assert.equal(r.ok, true);
  assert.deepEqual(r.captacion.fila, { nombre_completo: "Ana Pérez", email: "ana@ejemplo.mx", telefono: "8440000000", es_herencia: false });
});

test("la operación que quiere el propietario viaja como id del catálogo", () => {
  const r = leerCaptacion({ ...CONTACTO, id_tipo_accion: "3", id_tipo_propiedad: 1, precio_propiedad: "2,500,000", banios_propiedad: 2.5 }, { rutaValida });
  assert.equal(r.captacion.fila.id_tipo_accion, 3, "Traspaso no se vuelve venta ni se pierde");
  assert.equal(r.captacion.fila.precio_propiedad, 2500000);
  assert.equal(r.captacion.fila.banios_propiedad, 2.5);
  for (const malo of [0, -1, 1.5, "venta"]) {
    assert.equal(leerCaptacion({ ...CONTACTO, id_tipo_accion: malo }, { rutaValida }).ok, false, `id_tipo_accion ${malo}`);
  }
});

test("sin contacto no hay captación", () => {
  assert.equal(leerCaptacion({ nombre_completo: "Ana", email: "", telefono: "1" }, { rutaValida }).ok, false);
  assert.equal(leerCaptacion(null, { rutaValida }).ok, false);
});

test("fotos y documentos sólo con rutas que CBF emitió para este sitio", () => {
  const r = leerCaptacion({
    ...CONTACTO,
    imagenes: [{ path: RUTA_OK, nombre_imagen: "sala.jpg" }],
    documentos: [{ path: RUTA_OK, nombre_documento: "Escrituras", required: true }],
    amenidades: [3, "3", 7],
  }, { rutaValida });
  assert.deepEqual(r.captacion.imagenes, [{ ruta: RUTA_OK, nombre_imagen: "sala.jpg", orden: 0 }]);
  assert.deepEqual(r.captacion.documentos, [{ ruta: RUTA_OK, nombre_documento: "Escrituras", required: true }]);
  assert.deepEqual(r.captacion.amenidades, [3, 7], "sin repetidos");

  assert.equal(leerCaptacion({ ...CONTACTO, imagenes: [{ path: "https://otro.host/foto.jpg" }] }, { rutaValida }).ok, false);
  assert.equal(leerCaptacion({ ...CONTACTO, documentos: [{ path: RUTA_OK }] }, { rutaValida }).ok, false, "un documento sin nombre no se guarda");
  assert.equal(leerCaptacion({ ...CONTACTO, amenidades: ["piscina"] }, { rutaValida }).ok, false);
});

test("catálogos: sólo los conocidos; ciudades siempre por estado", () => {
  assert.equal(leerConsultaDeCatalogo("operaciones", new URLSearchParams()).tabla, "accionespropiedades");
  assert.equal(leerConsultaDeCatalogo("ciudades", new URLSearchParams("id_estado=5")).idEstado, 5);
  assert.equal(leerConsultaDeCatalogo("ciudades", new URLSearchParams()).status, 400, "no se descarga el país entero");
  assert.equal(leerConsultaDeCatalogo("usuarios", new URLSearchParams()).status, 404, "no es un proxy a cualquier tabla");
  assert.equal(leerConsultaDeCatalogo("constructor", new URLSearchParams()).status, 404);
});

/*
 * HPY-195 (DISENO D7; owner, entrada 111): el aviso, el consentimiento expreso y la autorización por canal viajan en el mismo POST. Estas
 * pruebas fallan si un «no acepto» o un aviso desconocido se registran como aceptados, si un canal que no existe se guarda como autorizado,
 * si el sitio, el asesor o el origen vuelven a salir del cuerpo, o si el cierre deja de exigir el aviso.
 */
const SITIO = { userId: "asesor-del-token", siteId: "sitio-del-token", organizationId: "organizacion-del-sitio" };
const AHORA = new Date("2026-12-08T10:00:00.000Z");

test("consentimiento: sólo un sí expreso a un aviso conocido, con los canales que existen, sin repetidos y en orden fijo", () => {
  assert.deepEqual(leerConsentimiento({ aviso_version: "homepty-privacy-2026-09-06", acepta_aviso: true, canales: ["whatsapp", "email", "whatsapp"] }), {
    ok: true, consentimiento: { aviso_version: "homepty-privacy-2026-09-06", canales_autorizados: ["email", "whatsapp"] },
  });
  assert.deepEqual(leerConsentimiento({ aviso_version: "site-shell-1.1", acepta_aviso: true }).consentimiento,
    { aviso_version: "site-shell-1.1", canales_autorizados: [] }, "aceptó el aviso y no autorizó canales");
  assert.deepEqual([...AVISOS_DE_PRIVACIDAD], ["homepty-privacy-2026-09-06", "site-shell-1.1"], "la lista fija de avisos");
  for (const [caso, valor] of [
    ["no aceptó", { aviso_version: "homepty-privacy-2026-09-06", acepta_aviso: false }],
    ["sin acepta_aviso", { aviso_version: "homepty-privacy-2026-09-06" }],
    ["sí como texto", { aviso_version: "homepty-privacy-2026-09-06", acepta_aviso: "sí" }],
    ["aviso desconocido", { aviso_version: "homepty-privacy-2020-01-01", acepta_aviso: true }],
    ["sin versión", { acepta_aviso: true }],
    ["canal desconocido", { aviso_version: "homepty-privacy-2026-09-06", acepta_aviso: true, canales: ["telefono"] }],
    ["canales no lista", { aviso_version: "homepty-privacy-2026-09-06", acepta_aviso: true, canales: { email: true } }],
    ["lista", []],
    ["texto", "acepto"],
  ]) {
    assert.equal(leerConsentimiento(valor).ok, false, caso);
  }
});

test("consentimiento: sin él, hoy se registra sin consentimiento (los sitios publicados todavía no lo mandan); el cierre lo exige", () => {
  assert.equal(CONSENTIMIENTO_EXIGIDO, false, "antes del cierre de D7");
  assert.deepEqual(leerConsentimiento(undefined), { ok: true, consentimiento: null });
  assert.deepEqual(leerConsentimiento(null), { ok: true, consentimiento: null });
  assert.equal(leerConsentimiento(undefined, { exigido: true }).ok, false, "el cierre rechaza la captación sin aviso aceptado");
});

test("fila de la captación: el asesor, el sitio, la organización y el origen son los del token; el aviso, con la hora de CBF", () => {
  const leida = leerCaptacion({ ...CONTACTO, advisor_user_id: "otro", source_site_id: "otro", origen: "homepty_com", aviso_aceptado_en: "2020-01-01" }, { rutaValida });
  const con = filaDeLaCaptacion(leida.captacion, { aviso_version: "homepty-privacy-2026-09-06", canales_autorizados: ["email"] }, SITIO, AHORA);
  assert.equal(con.advisor_user_id, "asesor-del-token");
  assert.equal(con.source_site_id, "sitio-del-token");
  assert.equal(con.organization_id, "organizacion-del-sitio");
  assert.equal(con.origen, "cbf_satellite");
  assert.equal(con.aviso_version, "homepty-privacy-2026-09-06");
  assert.equal(con.aviso_aceptado_en, "2026-12-08T10:00:00.000Z");
  assert.deepEqual(con.canales_autorizados, ["email"]);
  const sin = filaDeLaCaptacion(leida.captacion, null, SITIO, AHORA);
  assert.deepEqual(Object.keys(sin).filter((k) => ["aviso_version", "aviso_aceptado_en", "canales_autorizados"].includes(k)), [],
    "sin consentimiento, sus columnas no se escriben: nulas no es «sin canales»");
});

test("/leads seller: el cuerpo del shell se vuelve una captación sin inventar operación ni tipo", () => {
  const cuerpo = cuerpoDeCaptacionDesdeLead({
    ...CONTACTO, tipo_operacion: "compra", zonas_especificas: "Centro", estilo_vida_descripcion: "Jardín", consent: { version: "site-shell-1.1", acceptedAt: "x" },
  }, null);
  assert.deepEqual(cuerpo, {
    ...CONTACTO, descripcion_propiedad: "Jardín", referencias: "Centro",
    consentimiento: { aviso_version: "site-shell-1.1", acepta_aviso: true, canales: [] },
  });
  assert.equal(cuerpoDeCaptacionDesdeLead({ ...CONTACTO }, 2).id_tipo_propiedad, 2);
  assert.equal(Object.hasOwn(cuerpoDeCaptacionDesdeLead({ ...CONTACTO, consent: {} }, null), "consentimiento"), false, "sin versión no hay aviso aceptado");
  assert.equal(tipoPropiedadDeTexto("Casa con local"), 5, "el lead de compra conserva su clasificación de antes");
  assert.equal(tipoPropiedadDeTexto("casa"), 1);
  assert.equal(tipoPropiedadDeTexto("Rancho"), null, "sin tipo, nunca Casa por omisión");
  assert.equal(tipoPropiedadDeTexto(""), null);
});

test("lead (IMPL-CBF-2): el consentimiento de los sitios manda sobre la casilla del shell; la casilla es el aviso aceptado sin canales", () => {
  const sitio = { aviso_version: "homepty-privacy-2026-09-06", acepta_aviso: true, canales: ["whatsapp"] };
  assert.deepEqual(consentimientoDeUnLead({ consentimiento: sitio, consent: { version: "site-shell-1.1" } }), sitio);
  assert.deepEqual(consentimientoDeUnLead({ consent: { version: " site-shell-1.1 ", acceptedAt: "2020-01-01T00:00:00Z" } }),
    { aviso_version: "site-shell-1.1", acepta_aviso: true, canales: [] }, "la hora del navegador no viaja");
  assert.equal(consentimientoDeUnLead({}), undefined, "sin nada, «no se sabe»");
  assert.equal(consentimientoDeUnLead({ consent: { version: "" } }), undefined);
  assert.equal(consentimientoDeUnLead({ consentimiento: null, consent: null }), undefined);
  assert.equal(leerConsentimiento(consentimientoDeUnLead({ consent: { version: "2026-10" } })).ok, false, "una casilla con un aviso desconocido no vale");
});

test("lead (IMPL-CBF-2): el recibo del aviso son las mismas columnas que en la captación, con la hora de CBF; el texto para el asesor lo dice", () => {
  const ahora = new Date("2026-12-08T18:00:00.000Z");
  const leido = { aviso_version: "homepty-privacy-2026-09-06", canales_autorizados: ["email", "whatsapp"] };
  assert.deepEqual(columnasDelAviso(leido, ahora),
    { aviso_version: "homepty-privacy-2026-09-06", aviso_aceptado_en: "2026-12-08T18:00:00.000Z", canales_autorizados: ["email", "whatsapp"] });
  assert.deepEqual(columnasDelAviso(null, ahora), {}, "sin consentimiento no se escribe ninguna (nulas: «no se sabe»)");
  assert.equal(textoDelConsentimiento(leido, ahora), "Aviso de privacidad aceptado, con el consentimiento expreso del formulario — versión " +
    "homepty-privacy-2026-09-06, fecha 2026-12-08T18:00:00.000Z. Autorizó que le escriban sobre esta solicitud por: correo y WhatsApp.");
  assert.match(textoDelConsentimiento({ ...leido, canales_autorizados: [] }, ahora), /No autorizó que le escriban por correo ni por WhatsApp\.$/);
  assert.equal(textoDelConsentimiento(null, ahora), "No registrado (embudo anterior a la versión con consentimiento)");
});
