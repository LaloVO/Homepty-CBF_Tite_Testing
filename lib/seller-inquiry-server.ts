import { filaDeLaCaptacion, leerCaptacion, leerConsentimiento, type SitioDeLaCaptacion } from "@/lib/seller-inquiry";
import { esRutaDelSitio, referenciaDelArchivo } from "@/lib/site-files";
import { verificarArchivosSubidos } from "@/lib/site-files-server";
import { supabase, supabaseUrl } from "@/lib/supabase";

/** El 429 del tope por sitio (HPY-195, DISENO D7): el mismo texto que la base pone en su error. */
export const MENSAJE_DEL_TOPE = "Recibimos muchas solicitudes desde este sitio; intenta más tarde.";

export type CaptacionRegistrada =
  | { ok: true; id: string; fila: Record<string, unknown> }
  | { ok: false; status: 400 | 429 | 500 | 503; error: string };

/**
 * La captación de un sitio, de punta a punta: la función común de `POST /api/cbf/seller-inquiries` y de `POST /api/cbf/leads` con
 * `lead_kind=seller` (HPY-195, DISENO D7).
 *
 * 1. Lo que declaró el propietario (`leerCaptacion`) y su consentimiento (`leerConsentimiento`), en el mismo cuerpo.
 * 2. La operación existe en el catálogo y cada foto y documento ya está en su bucket, bajo la ruta de ESTE sitio.
 * 3. Una sola llamada a la base, `cbf_registrar_captacion` (Suite, `…_hpy195_a_cbf_captacion_de_sitio.sql`): la captación y sus fotos,
 *    documentos y amenidades en una transacción, con el tope por sitio decidido bajo el candado del sitio. Por qué una transacción: desde
 *    HPY-195 la base reacciona a cada captación nueva (el evento, la notificación al asesor, las autorizaciones del formulario y la corrida
 *    de su Captación, DISENO D5); con escrituras sueltas, una hija que fallara dejaba al asesor avisado de una captación que CBF ya había
 *    borrado, y su agente podía leerla antes de que llegaran sus documentos. Así, o queda completa, o no queda nada (tampoco el aviso).
 *
 * El tope (10 por hora y 50 por día por sitio) lo decide la base: contado aquí, dos peticiones a la vez verían el mismo conteo y pasarían
 * las dos (el precedente es el tope de marketing de HPY-192, WF2b). La base responde `PT429`; aquí se vuelve 429 con su texto.
 */
export async function registrarCaptacionDelSitio(
  body: unknown,
  sitio: SitioDeLaCaptacion,
  ahora: Date = new Date(),
): Promise<CaptacionRegistrada> {
  const leida = leerCaptacion(body, { rutaValida: (ruta) => esRutaDelSitio(ruta, sitio.siteId) });
  if (!leida.ok) return { ok: false, status: 400, error: leida.error };
  const datos = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const consentimiento = leerConsentimiento(datos.consentimiento);
  if (!consentimiento.ok) return { ok: false, status: 400, error: consentimiento.error };
  const { fila, imagenes, documentos, amenidades } = leida.captacion;

  if (fila.id_tipo_accion != null) {
    const { data: operacion, error } = await supabase
      .from("accionespropiedades")
      .select("id_accion_propiedad")
      .eq("id_accion_propiedad", fila.id_tipo_accion)
      .maybeSingle();
    if (error) return { ok: false, status: 503, error: "No se pudo verificar la operación" };
    if (!operacion) return { ok: false, status: 400, error: "La operación no está en el catálogo" };
  }

  for (const [bucket, rutas] of [
    ["seller-inquiry-images", imagenes.map((i) => i.ruta)],
    ["seller-inquiry-docs", documentos.map((d) => d.ruta)],
  ] as const) {
    if (!rutas.length) continue;
    const verificados = await verificarArchivosSubidos(bucket, rutas);
    if (!verificados.ok) return { ok: false, status: verificados.status, error: verificados.error };
  }

  const filaCompleta = filaDeLaCaptacion(leida.captacion, consentimiento.consentimiento, sitio, ahora);
  const { data: id, error } = await supabase.rpc("cbf_registrar_captacion", {
    p_captacion: filaCompleta,
    p_imagenes: imagenes.map((img) => ({
      image_url: referenciaDelArchivo(supabaseUrl, "seller-inquiry-images", img.ruta),
      nombre_imagen: img.nombre_imagen,
      orden: img.orden,
    })),
    p_documentos: documentos.map((doc) => ({
      file_url: referenciaDelArchivo(supabaseUrl, "seller-inquiry-docs", doc.ruta),
      nombre_documento: doc.nombre_documento,
      required: doc.required,
    })),
    p_amenidades: amenidades,
  });
  if (error || typeof id !== "string") {
    if (error?.code === "PT429") return { ok: false, status: 429, error: MENSAJE_DEL_TOPE };
    if (error?.code === "23503" && /id_amenidad/.test(`${error.message} ${error.details ?? ""}`)) {
      return { ok: false, status: 400, error: "Alguna amenidad no está en el catálogo" };
    }
    console.error("[CBF/seller-inquiries] Error registrando captación — code:", error?.code, error?.message);
    return { ok: false, status: 500, error: "No fue posible registrar la captación" };
  }
  return { ok: true, id, fila: filaCompleta };
}
