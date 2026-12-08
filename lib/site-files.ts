/**
 * Archivos que adjuntan los sitios satélite: documentos del embudo de un lead y fotos o documentos
 * de una captación de propietario.
 *
 * Owner, 2026-10-16: los sitios no usan Supabase (ni variables ni llaves); sólo el token de CBF, y
 * es CBF quien escribe en Supabase. Por eso el sitio no elige bucket ni ruta: pide permiso a CBF
 * (`POST /api/cbf/uploads`), que decide dónde va el archivo y firma una URL de subida de un solo uso
 * para ESA ruta. El navegador manda los bytes a esa URL (un archivo no cabe en los 4.5 MB que admite
 * el cuerpo de una función de Vercel) y después registra el lead o la captación con la ruta. CBF
 * comprueba que la ruta sea de este sitio y que el archivo exista antes de guardarla.
 *
 * Las rutas llevan el sitio (`sitios/<siteId>/<uuid>/<archivo>`): un sitio no puede registrar como
 * suyo un archivo de otro, ni reemplazar uno ya subido (cada permiso es una ruta nueva, sin upsert).
 *
 * La referencia que se guarda es la URL del objeto con la forma que ya leen la Suite y su
 * deduplicación de expedientes (`…/storage/v1/object/public/<bucket>/<ruta>`). No da acceso por sí
 * misma: en un bucket privado esa dirección no sirve el archivo, y la Suite firma un enlace corto
 * cuando un asesor autorizado lo abre.
 */

const PDF = "application/pdf";
const IMAGENES_DE_DOCUMENTO = ["image/jpeg", "image/png"] as const;
const WORD = ["application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"] as const;
const FOTOS = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/heic", "image/heif"] as const;

/** Para qué se sube el archivo. Cada propósito tiene un bucket y los tipos que aceptan sus formularios. */
export const PROPOSITOS = {
  /** Expediente del embudo de 6 pasos (INE, comprobantes…). */
  lead_document: { bucket: "documentos-leads", tipos: [PDF, ...IMAGENES_DE_DOCUMENTO] },
  /** Documentos de la propiedad en una captación (escrituras, predial…). */
  seller_document: { bucket: "seller-inquiry-docs", tipos: [PDF, ...WORD, ...IMAGENES_DE_DOCUMENTO] },
  /** Fotos de la propiedad en una captación. */
  seller_image: { bucket: "seller-inquiry-images", tipos: FOTOS },
} as const;

export type Proposito = keyof typeof PROPOSITOS;

/**
 * HPY-195 (IMPL-CBF-2; owner, entrada 111): el tope de permisos de subida por sitio (100 por hora y 300 por día) lo decide la base bajo el
 * candado del sitio (`cbf_permitir_subida`, Suite `…_hpy195_a3_limites_de_buckets.sql`), antes de firmar: la llave del sitio es pública y sin
 * él cualquiera pedía permisos sin fin. La base responde `PT429` con este texto; la ruta lo vuelve 429 y el sitio lo muestra tal cual.
 * Los tipos de cada propósito son los mismos que admite su bucket (`allowed_mime_types`, la misma migración): si uno cambia, cambian los dos.
 */
export const MENSAJE_DEL_TOPE_DE_SUBIDAS = "Recibimos muchos archivos desde este sitio; intenta más tarde.";
export type BucketDeSitio = (typeof PROPOSITOS)[Proposito]["bucket"];

/** Si el navegador no sabe el tipo (pasa con HEIC o .docx en algunos sistemas), se toma de la extensión. */
const TIPO_POR_EXTENSION: Record<string, string> = {
  pdf: PDF,
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  heic: "image/heic",
  heif: "image/heif",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const NOMBRE_DE_ARCHIVO = "[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}";
const MAX_NOMBRE = 120;

/** Nombre de objeto válido que conserva la extensión. Sin carpetas ni puntos iniciales: nunca sale de su ruta. */
export function nombreSeguro(nombre: string): string {
  const base = nombre.split(/[\\/]/).pop() ?? "";
  const limpio = base.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "");
  if (!limpio) return "archivo";
  if (limpio.length <= MAX_NOMBRE) return limpio;
  const punto = limpio.lastIndexOf(".");
  const extension = punto > 0 && limpio.length - punto <= 10 ? limpio.slice(punto) : "";
  return limpio.slice(0, MAX_NOMBRE - extension.length) + extension;
}

/** Ruta nueva para un archivo de este sitio. `uuid` la hace única: nada se sobrescribe. */
export function rutaNueva(siteId: string, nombre: string, uuid: string): string {
  if (!new RegExp(`^${UUID}$`, "i").test(siteId)) throw new Error("siteId inválido");
  if (!new RegExp(`^${UUID}$`, "i").test(uuid)) throw new Error("uuid inválido");
  return `sitios/${siteId.toLowerCase()}/${uuid.toLowerCase()}/${nombreSeguro(nombre)}`;
}

/** ¿La ruta la emitió CBF para ESTE sitio? Cualquier otra forma (otro sitio, `..`, carpetas extra) no vale. */
export function esRutaDelSitio(ruta: unknown, siteId: string): ruta is string {
  if (typeof ruta !== "string" || !new RegExp(`^${UUID}$`, "i").test(siteId)) return false;
  return new RegExp(`^sitios/${siteId.toLowerCase()}/${UUID}/${NOMBRE_DE_ARCHIVO}$`).test(ruta);
}

/** La URL del objeto que se guarda como referencia (ver el encabezado: no da acceso por sí misma). */
export function referenciaDelArchivo(supabaseUrl: string, bucket: BucketDeSitio, ruta: string): string {
  return `${supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/${bucket}/${ruta}`;
}

export type PedidoDeSubida =
  | { ok: true; proposito: Proposito; bucket: BucketDeSitio; nombre: string; tipo: string }
  | { ok: false; status: 400 | 415; error: string };

/** Lee `{ purpose, file_name, content_type }` del sitio. El tipo tiene que ser uno de los que acepta ese formulario. */
export function leerPedidoDeSubida(body: unknown): PedidoDeSubida {
  const datos = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const proposito = datos.purpose;
  if (typeof proposito !== "string" || !Object.hasOwn(PROPOSITOS, proposito)) {
    return { ok: false, status: 400, error: `purpose debe ser uno de: ${Object.keys(PROPOSITOS).join(", ")}` };
  }
  const nombre = typeof datos.file_name === "string" ? datos.file_name.trim() : "";
  if (!nombre || nombre.length > 255) {
    return { ok: false, status: 400, error: "file_name es obligatorio (máximo 255 caracteres)" };
  }
  const { bucket, tipos } = PROPOSITOS[proposito as Proposito];
  const declarado = typeof datos.content_type === "string" ? datos.content_type.toLowerCase().split(";")[0].trim() : "";
  const extension = nombre.includes(".") ? nombre.split(".").pop()!.toLowerCase() : "";
  const tipo = (tipos as readonly string[]).includes(declarado)
    ? declarado
    : !declarado || declarado === "application/octet-stream"
      ? TIPO_POR_EXTENSION[extension] ?? ""
      : "";
  if (!(tipos as readonly string[]).includes(tipo)) {
    return { ok: false, status: 415, error: `Tipo de archivo no admitido para ${proposito}: ${declarado || extension || "desconocido"}` };
  }
  return { ok: true, proposito: proposito as Proposito, bucket, nombre, tipo };
}

export type DocumentosDelLead =
  | { ok: true; documentos: Array<{ clave: string; ruta: string }> }
  | { ok: false; error: string };

/**
 * ¿Una URL de `documentos_urls` (sitios anteriores) apunta a un archivo que CBF emitió para algún
 * sitio? Esos sólo se registran por `documentos`, donde se comprueba que sean de este sitio; si no, un
 * sitio podría colgar en su lead el expediente de otro y la Suite le firmaría el enlace.
 */
export function apuntaARutaDeSitio(valor: unknown, supabaseUrl: string): boolean {
  if (typeof valor !== "string") return false;
  try {
    const url = new URL(valor);
    if (url.origin !== new URL(supabaseUrl).origin) return false;
    return /^\/storage\/v1\/object\/[^/]+\/[^/]+\/sitios\//.test(decodeURIComponent(url.pathname));
  } catch {
    return false;
  }
}

/**
 * `documentos` del lead: `{ <documento>: <ruta> }` con rutas que CBF emitió para este sitio. Ausente
 * = el lead no trae archivos subidos con permiso de CBF (los sitios anteriores mandan
 * `documentos_urls`, que se guarda como antes).
 */
export function leerDocumentosDelLead(valor: unknown, siteId: string): DocumentosDelLead {
  if (valor === undefined || valor === null) return { ok: true, documentos: [] };
  if (typeof valor !== "object" || Array.isArray(valor)) return { ok: false, error: "documentos debe ser un objeto { documento: ruta }" };
  const documentos: Array<{ clave: string; ruta: string }> = [];
  for (const [clave, ruta] of Object.entries(valor)) {
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(clave)) return { ok: false, error: `Documento inválido: ${clave.slice(0, 40)}` };
    if (!esRutaDelSitio(ruta, siteId)) return { ok: false, error: `La ruta del documento ${clave} no la emitió CBF para este sitio` };
    documentos.push({ clave, ruta });
  }
  return { ok: true, documentos };
}

/**
 * HPY-216 (estatuto de borrado de la Suite, enmienda del 2026-11-06) — lo que el estatuto necesita para extraer del día 30 al 90 y
 * purgar el día 90 los documentos de una solicitud de un sitio. Antes sólo quedaban como enlaces en el texto de la solicitud
 * (`detalles_adicionales`), que el estatuto no vuelve a leer: el día 90 del asesor la solicitud se iba y los archivos se quedaban.
 *
 * Una fila por documento en `solicitud_documentos_de_sitio`, una tabla que sólo escribe el servidor (con el cliente de servicio):
 * el sitio del token, la casilla y la URL del objeto. Entra cualquier objeto de `documentos-leads` bajo el prefijo de ESTE sitio
 * (`documentos`, rutas `sitios/<sitio>/<uuid>/<nombre>` que existen), no sólo los que CBF emitió: las políticas de INSERT y SELECT
 * para anon del bucket dejan que cualquiera con la llave pública del sitio (va en su bundle) plante objetos bajo ese prefijo, o liste
 * los que hay y cuelgue en una solicitud suya el de otra solicitud del mismo sitio; CBF sólo revisa la forma de la ruta y que el
 * objeto exista. Lo que sí se cumple: la Suite sólo lee o purga el archivo que va bajo el sitio de la fila, nunca el de otro sitio, y
 * mientras una referencia viva lo nombre la purga no lo borra por otro registro. Lo que los sitios de antes suben con la llave
 * pública (`documentos_urls`, bajo `leads/<correo>/…`) no se puede atar al sitio que lo manda y no se registra como suyo (sigue en el
 * texto, como antes).
 *
 * HPY-195 (IMPL-CBF-2): la solicitud, sus referencias y las autorizaciones de su formulario se escriben en una sola llamada a la base
 * (`cbf_registrar_lead`, Suite `…_hpy195_a3_lead_de_compra_con_aviso.sql`): o queda todo o nada. Antes eran dos inserts y un borrado de
 * compensación, que dejaba una solicitud sin referencias si el borrado fallaba (y, con las autorizaciones, las de un formulario que ya no existe).
 */
export type ReferenciaDeDocumento = { site_id: string; tipo_documento: string; file_url: string };

/** La referencia de cada documento del lead que es de este sitio. Una ruta que no lo es no se registra como suya. */
export function referenciasDeDocumentos(
  supabaseUrl: string,
  siteId: string,
  documentos: ReadonlyArray<{ clave: string; ruta: string }>,
): ReferenciaDeDocumento[] {
  return documentos
    .filter((d) => esRutaDelSitio(d.ruta, siteId))
    .map((d) => ({ site_id: siteId, tipo_documento: d.clave, file_url: referenciaDelArchivo(supabaseUrl, "documentos-leads", d.ruta) }));
}
