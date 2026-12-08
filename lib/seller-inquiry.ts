/**
 * Captación de propietarios desde un sitio satélite (`POST /api/cbf/seller-inquiries`).
 *
 * Owner, 2026-10-16: el sitio no escribe en Supabase; manda la captación a CBF con su token y CBF la
 * guarda. Por eso el asesor sale del token (`user_sites.user_id_supabase`), nunca del cuerpo: un
 * sitio no puede dejar captaciones a nombre de otro asesor. Sólo se aceptan columnas de
 * `seller_inquiries`; una llave desconocida se ignora en vez de tumbar la fila (antes PostgREST
 * rechazaba la captación entera por `id_tipo_accion` cuando no existía la columna).
 *
 * `id_tipo_accion` es la operación que el propietario quiere hacer (venta, renta, traspaso…), con
 * los ids de `accionespropiedades`; el llamador comprueba que exista en el catálogo.
 */

const TEXTOS = [
  "titulo_propiedad",
  "estado_nombre",
  "ciudad_nombre",
  "codigo_postal",
  "colonia",
  "direccion",
  "referencias",
  "descripcion_propiedad",
  "descripcion_estado_propiedad",
  "descripcion_inversion_propiedad",
] as const;
/** Ids de catálogo: enteros positivos. */
const IDS = ["id_tipo_accion", "id_tipo_propiedad", "id_estado", "id_ciudad"] as const;
/** Conteos: enteros desde 0. */
const CONTEOS = ["habitaciones_propiedad", "estacionamientos_propiedad", "numero_plantas"] as const;
/** Medidas y precio: números desde 0 (los baños admiten medios). */
const MEDIDAS = ["precio_propiedad", "area_propiedad", "area_construida", "banios_propiedad"] as const;
const COORDENADAS = ["latitud", "longitud"] as const;

export interface CaptacionLeida {
  fila: Record<string, string | number | boolean | null>;
  imagenes: Array<{ ruta: string; nombre_imagen: string | null; orden: number }>;
  documentos: Array<{ ruta: string; nombre_documento: string; required: boolean }>;
  amenidades: number[];
}

export type ResultadoCaptacion = { ok: true; captacion: CaptacionLeida } | { ok: false; error: string };

function texto(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() ? valor.trim() : null;
}

function numero(valor: unknown): number | null | undefined {
  if (valor === undefined || valor === null || valor === "") return undefined;
  const n = typeof valor === "number" ? valor : typeof valor === "string" ? Number(valor.replace(/,/g, "")) : NaN;
  return Number.isFinite(n) ? n : null;
}

export function leerCaptacion(body: unknown, opciones: { rutaValida: (ruta: unknown) => boolean }): ResultadoCaptacion {
  const datos = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const fila: CaptacionLeida["fila"] = {};

  const nombre = texto(datos.nombre_completo);
  const email = texto(datos.email);
  const telefono = texto(datos.telefono);
  if (!nombre || !email || !telefono) {
    return { ok: false, error: "Faltan datos de contacto obligatorios (nombre_completo, email, telefono)" };
  }
  fila.nombre_completo = nombre;
  fila.email = email.toLowerCase();
  fila.telefono = telefono;

  for (const campo of TEXTOS) {
    const valor = texto(datos[campo]);
    if (valor !== null) fila[campo] = valor;
  }
  for (const campo of IDS) {
    const valor = numero(datos[campo]);
    if (valor === undefined) continue;
    if (valor === null || !Number.isSafeInteger(valor) || valor <= 0) return { ok: false, error: `${campo} inválido` };
    fila[campo] = valor;
  }
  for (const campo of CONTEOS) {
    const valor = numero(datos[campo]);
    if (valor === undefined) continue;
    if (valor === null || !Number.isSafeInteger(valor) || valor < 0) return { ok: false, error: `${campo} inválido` };
    fila[campo] = valor;
  }
  for (const campo of MEDIDAS) {
    const valor = numero(datos[campo]);
    if (valor === undefined) continue;
    if (valor === null || valor < 0) return { ok: false, error: `${campo} inválido` };
    fila[campo] = valor;
  }
  for (const campo of COORDENADAS) {
    const valor = numero(datos[campo]);
    if (valor === undefined) continue;
    const limite = campo === "latitud" ? 90 : 180;
    if (valor === null || Math.abs(valor) > limite) return { ok: false, error: `${campo} inválida` };
    fila[campo] = valor;
  }
  fila.es_herencia = datos.es_herencia === true;

  const imagenes: CaptacionLeida["imagenes"] = [];
  if (datos.imagenes !== undefined) {
    if (!Array.isArray(datos.imagenes)) return { ok: false, error: "imagenes debe ser una lista" };
    for (const [i, img] of datos.imagenes.entries()) {
      const item = (img && typeof img === "object" ? img : {}) as Record<string, unknown>;
      if (!opciones.rutaValida(item.path)) return { ok: false, error: `La foto ${i + 1} no tiene una ruta emitida por CBF para este sitio` };
      const orden = numero(item.orden);
      imagenes.push({
        ruta: item.path as string,
        nombre_imagen: texto(item.nombre_imagen),
        orden: orden !== undefined && orden !== null && Number.isSafeInteger(orden) ? orden : i,
      });
    }
  }

  const documentos: CaptacionLeida["documentos"] = [];
  if (datos.documentos !== undefined) {
    if (!Array.isArray(datos.documentos)) return { ok: false, error: "documentos debe ser una lista" };
    for (const [i, doc] of datos.documentos.entries()) {
      const item = (doc && typeof doc === "object" ? doc : {}) as Record<string, unknown>;
      const nombreDocumento = texto(item.nombre_documento);
      if (!nombreDocumento) return { ok: false, error: `El documento ${i + 1} no tiene nombre_documento` };
      if (!opciones.rutaValida(item.path)) return { ok: false, error: `El documento ${nombreDocumento} no tiene una ruta emitida por CBF para este sitio` };
      documentos.push({ ruta: item.path as string, nombre_documento: nombreDocumento, required: item.required === true });
    }
  }

  const amenidades: number[] = [];
  if (datos.amenidades !== undefined) {
    if (!Array.isArray(datos.amenidades)) return { ok: false, error: "amenidades debe ser una lista de ids" };
    for (const valor of datos.amenidades) {
      const id = numero(valor);
      if (id === undefined || id === null || !Number.isSafeInteger(id) || id <= 0) return { ok: false, error: "amenidades contiene un id inválido" };
      if (!amenidades.includes(id)) amenidades.push(id);
    }
  }

  return { ok: true, captacion: { fila, imagenes, documentos, amenidades } };
}

/**
 * HPY-195 (DISENO D7; owner, entrada 111): el aviso de privacidad, el consentimiento expreso y la autorización de contacto por canal
 * viajan en el mismo POST que la captación (`consentimiento: { aviso_version, acepta_aviso, canales }`). Hoy los sitios recogen datos y
 * documentos patrimoniales sin aviso ni consentimiento; desde aquí CBF guarda qué aviso se aceptó, cuándo (la hora de CBF, nunca la del
 * navegador) y por qué canales autorizó el propietario que su asesor le escriba sobre esta solicitud.
 *
 * - `aviso_version` sólo de esta lista fija: el aviso de Homepty.com que los sitios enlazan (`https://homepty.com/privacidad`), con la
 *   versión que Welcome pone en sus recibos (`CONSENT_POLICY_VERSION`), y la casilla del shell de sitios (`site-shell-1.1`, la que manda
 *   `/leads` con `lead_kind=seller`). Una versión nueva entra aquí con su prueba; una desconocida no se registra como aceptada.
 * - `acepta_aviso` tiene que ser `true`: quien dijo que no, no deja captación.
 * - `canales` ⊆ {email, whatsapp}; ninguno es válido (aceptó el aviso pero no autorizó que le escriban).
 *
 * Cierre de D7 (su propio commit y su propio `master`, cuando los siete sitios en uso ya publican sus dos formularios con el aviso): una
 * captación o un lead de compra o renta sin el aviso aceptado se rechaza (400), venga de `/seller-inquiries` o de `/leads` (HPY-195,
 * IMPL-CBF-2: el embudo de compra manda el mismo paquete; el shell, su casilla). Antes del cierre se registraban sin columnas de consentimiento
 * mientras los sitios publicados no lo mandaban.
 */
export const AVISOS_DE_PRIVACIDAD = ["homepty-privacy-2026-09-06", "site-shell-1.1"] as const;
export const CANALES_DE_CONTACTO = ["email", "whatsapp"] as const;
export const CONSENTIMIENTO_EXIGIDO = true;

export type CanalDeContacto = (typeof CANALES_DE_CONTACTO)[number];
export interface ConsentimientoLeido {
  aviso_version: (typeof AVISOS_DE_PRIVACIDAD)[number];
  canales_autorizados: CanalDeContacto[];
}
export type ResultadoConsentimiento = { ok: true; consentimiento: ConsentimientoLeido | null } | { ok: false; error: string };

export function leerConsentimiento(valor: unknown, opciones: { exigido?: boolean } = {}): ResultadoConsentimiento {
  const exigido = opciones.exigido ?? CONSENTIMIENTO_EXIGIDO;
  if (valor === undefined || valor === null) {
    return exigido
      ? { ok: false, error: "Para enviar la solicitud hace falta aceptar el aviso de privacidad (consentimiento.acepta_aviso)" }
      : { ok: true, consentimiento: null };
  }
  if (typeof valor !== "object" || Array.isArray(valor)) return { ok: false, error: "consentimiento debe ser un objeto" };
  const datos = valor as Record<string, unknown>;
  if (datos.acepta_aviso !== true) {
    return { ok: false, error: "Para enviar la solicitud hace falta aceptar el aviso de privacidad (consentimiento.acepta_aviso)" };
  }
  const version = AVISOS_DE_PRIVACIDAD.find((v) => v === datos.aviso_version);
  if (!version) return { ok: false, error: "consentimiento.aviso_version no es un aviso de privacidad conocido" };
  const canales: CanalDeContacto[] = [];
  if (datos.canales !== undefined) {
    if (!Array.isArray(datos.canales)) return { ok: false, error: "consentimiento.canales debe ser una lista" };
    for (const canal of datos.canales) {
      const conocido = CANALES_DE_CONTACTO.find((c) => c === canal);
      if (!conocido) return { ok: false, error: "consentimiento.canales sólo admite email y whatsapp" };
      if (!canales.includes(conocido)) canales.push(conocido);
    }
  }
  // Orden fijo: la misma autorización se guarda igual venga en el orden que venga.
  canales.sort((a, b) => CANALES_DE_CONTACTO.indexOf(a) - CANALES_DE_CONTACTO.indexOf(b));
  return { ok: true, consentimiento: { aviso_version: version, canales_autorizados: canales } };
}

/** El sitio que mandó la captación, tal como lo resolvió `authMiddleware` con su llave (nunca el cuerpo). */
export interface SitioDeLaCaptacion {
  userId: string;
  siteId: string;
  organizationId: string | null;
}

/**
 * La fila de `seller_inquiries` que CBF escribe (HPY-195, DISENO D7 y D18): lo que declaró el propietario, más lo que sólo CBF sabe y el
 * cuerpo nunca decide: el asesor (el titular del sitio), el sitio (`source_site_id`), su organización y el origen `cbf_satellite`. Con
 * consentimiento, su versión, la hora de CBF y los canales; sin él, esas columnas no se escriben (quedan nulas: «no se sabe», distinto de
 * una lista vacía, que es «aceptó el aviso y no autorizó ningún canal»).
 */
export function filaDeLaCaptacion(
  captacion: CaptacionLeida,
  consentimiento: ConsentimientoLeido | null,
  sitio: SitioDeLaCaptacion,
  ahora: Date,
): Record<string, unknown> {
  const fila: Record<string, unknown> = {
    ...captacion.fila,
    advisor_user_id: sitio.userId,
    source_site_id: sitio.siteId,
    organization_id: sitio.organizationId,
    origen: "cbf_satellite",
  };
  return { ...fila, ...columnasDelAviso(consentimiento, ahora) };
}

/**
 * Las columnas del recibo del aviso, iguales en `seller_inquiries` (D7) y en `solicitudes` (IMPL-CBF-2): la versión aceptada, la hora de CBF
 * (nunca la del navegador) y los canales. Sin consentimiento no se escribe ninguna: quedan nulas, «no se sabe», distinto de una lista vacía.
 */
export function columnasDelAviso(consentimiento: ConsentimientoLeido | null, ahora: Date): Record<string, unknown> {
  if (!consentimiento) return {};
  return {
    aviso_version: consentimiento.aviso_version,
    aviso_aceptado_en: ahora.toISOString(),
    canales_autorizados: consentimiento.canales_autorizados,
  };
}

/**
 * HPY-195 (IMPL-CBF-2): el consentimiento de un cuerpo de `POST /api/cbf/leads`, de compra o de venta. Los siete sitios lo mandan como la
 * captación (`consentimiento: { aviso_version, acepta_aviso, canales }`); el shell de sitios (`cassou-hipotecas-cbf`,
 * `src/product-shell/pages.tsx:154`) manda su casilla del aviso como `consent: { version }`, que se lee como el aviso aceptado sin canales (el
 * shell no los pide). Lo que llega se valida con `leerConsentimiento`: una versión que CBF no conoce no se registra como aceptada.
 */
export function consentimientoDeUnLead(body: Record<string, unknown>): unknown {
  if (body.consentimiento !== undefined && body.consentimiento !== null) return body.consentimiento;
  const consent = body.consent && typeof body.consent === "object" ? (body.consent as Record<string, unknown>) : null;
  if (consent && typeof consent.version === "string" && consent.version.trim()) {
    return { aviso_version: consent.version.trim(), acepta_aviso: true, canales: [] };
  }
  return undefined;
}

/** Lo que el asesor lee del consentimiento en el texto de la solicitud (`detalles_adicionales`), con la hora de CBF. */
export function textoDelConsentimiento(consentimiento: ConsentimientoLeido | null, ahora: Date): string {
  if (!consentimiento) return "No registrado (embudo anterior a la versión con consentimiento)";
  const canales = consentimiento.canales_autorizados.map((c) => (c === "email" ? "correo" : "WhatsApp"));
  return `Aviso de privacidad aceptado, con el consentimiento expreso del formulario — versión ${consentimiento.aviso_version}, fecha ${ahora.toISOString()}. ` +
    (canales.length ? `Autorizó que le escriban sobre esta solicitud por: ${canales.join(" y ")}.` : "No autorizó que le escriban por correo ni por WhatsApp.");
}

/**
 * HPY-195 (DISENO D7): `POST /api/cbf/leads` con `lead_kind=seller` deja de crear una `solicitudes` (los propietarios van a
 * `/requests/vendedores`, decisión del owner del 2026-10-13) y arma la misma captación que `/seller-inquiries`, con el cuerpo que manda el
 * shell de sitios (`cassou-hipotecas-cbf`, `src/product-shell/pages.tsx:134-164`): contacto, el tipo de propiedad que escribió, la zona como
 * referencia de ubicación, sus detalles como descripción y la casilla del aviso (`consent.version`) como aviso aceptado, sin canales (el
 * shell no los pide). Nada se infiere: un tipo que no reconoce el catálogo queda sin tipo, nunca «Casa» por omisión, y sin operación (el shell
 * no la pregunta al propietario).
 */
export function cuerpoDeCaptacionDesdeLead(body: Record<string, unknown>, idTipoPropiedad: number | null): Record<string, unknown> {
  const consentimiento = consentimientoDeUnLead(body);
  const cuerpo: Record<string, unknown> = {
    nombre_completo: body.nombre_completo,
    email: body.email,
    telefono: body.telefono,
    descripcion_propiedad: body.estilo_vida_descripcion,
    referencias: body.zonas_especificas,
  };
  if (idTipoPropiedad !== null) cuerpo.id_tipo_propiedad = idTipoPropiedad;
  if (consentimiento !== undefined) cuerpo.consentimiento = consentimiento;
  return cuerpo;
}
