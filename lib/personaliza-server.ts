/**
 * HPY-224: lo que CBF hace en la base para el formulario de personalización (ver lib/personaliza.ts). Sólo servidor: usa el cliente de
 * servicio, que es el único que puede llamar `site_intake_open` / `site_intake_permitir_subida` / `site_intake_submit` y firmar en el
 * bucket privado.
 *
 * En los registros nunca va el token, el formulario ni el prellenado (datos personales): sólo el código del error.
 */
import { supabase } from "@/lib/supabase";
import {
  BUCKET_DEL_FORMULARIO,
  CAMPO_DEL_ERROR_DE_LA_BASE,
  esEstadoDelEnlace,
  rutaDelArchivo,
  tokenDelEnlace,
  type EstadoDelEnlace,
  type FormularioDePersonalizacion,
  type Prellenado,
} from "@/lib/personaliza";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * La función no existe en la base (PostgREST PGRST202, Postgres 42883): pasa antes de aplicar la migración de la Suite. La misma
 * migración crea la tabla de enlaces, así que sin la función ningún enlace puede ser válido y se responde como a uno inválido (no un 500).
 * Cualquier otra falla es «no disponible»: el enlace puede ser bueno y no se le dice a nadie que pida otro por un problema nuestro.
 */
const FUNCION_AUSENTE = new Set(["PGRST202", "42883"]);

function estadoDeLaFalla(funcion: string, code: string | undefined): EstadoDelEnlace {
  console.error(`[CBF/personaliza] ${funcion} falló — code:`, code ?? "sin código");
  return code && FUNCION_AUSENTE.has(code) ? "invalid" : "unavailable";
}

export type EnlaceAbierto =
  | { ok: true; orderId: string; planId: string | null; subjectType: string | null; prellenado: Prellenado }
  | { ok: false; estado: EstadoDelEnlace };

/** `site_intake_open`: el enlace sirve y de qué orden es, con lo que hay para prellenar. Sin un token con forma, no se llama. */
export async function abrirEnlace(valor: unknown): Promise<EnlaceAbierto> {
  const token = tokenDelEnlace(valor);
  if (!token) return { ok: false, estado: "invalid" };
  try {
    const { data, error } = await supabase.rpc("site_intake_open", { p_token: token });
    if (error) return { ok: false, estado: estadoDeLaFalla("site_intake_open", error.code) };
    const r = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
    if (r.ok === true && typeof r.order_id === "string" && UUID.test(r.order_id)) {
      return {
        ok: true,
        orderId: r.order_id,
        planId: typeof r.plan_id === "string" ? r.plan_id : null,
        subjectType: typeof r.subject_type === "string" ? r.subject_type : null,
        prellenado: (r.prefill && typeof r.prefill === "object" ? r.prefill : {}) as Prellenado,
      };
    }
    if (r.ok === false && esEstadoDelEnlace(r.error)) return { ok: false, estado: r.error };
    console.error("[CBF/personaliza] site_intake_open respondió una forma que no se esperaba");
    return { ok: false, estado: "unavailable" };
  } catch (error) {
    console.error("[CBF/personaliza] site_intake_open no respondió:", error instanceof Error ? error.name : "error");
    return { ok: false, estado: "unavailable" };
  }
}

export type EnvioDelFormulario =
  | { ok: true }
  | { ok: false; estado: EstadoDelEnlace }
  | { ok: false; campo: string; mensaje: string };

/** `site_intake_submit`: guarda el formulario, pasa la orden a `ready_for_factory`, usa el enlace y encola el aviso al ARM. */
export async function enviarFormulario(token: string, intake: FormularioDePersonalizacion): Promise<EnvioDelFormulario> {
  try {
    const { data, error } = await supabase.rpc("site_intake_submit", { p_token: token, p_intake: intake });
    if (error) return { ok: false, estado: estadoDeLaFalla("site_intake_submit", error.code) };
    const r = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
    if (r.ok === true) return { ok: true };
    if (r.ok === false && esEstadoDelEnlace(r.error)) return { ok: false, estado: r.error };
    const deCampo = typeof r.error === "string" ? CAMPO_DEL_ERROR_DE_LA_BASE[r.error] : undefined;
    if (deCampo) return { ok: false, campo: deCampo.campo, mensaje: deCampo.mensaje };
    console.error("[CBF/personaliza] site_intake_submit respondió una forma que no se esperaba");
    return { ok: false, estado: "unavailable" };
  } catch (error) {
    console.error("[CBF/personaliza] site_intake_submit no respondió:", error instanceof Error ? error.name : "error");
    return { ok: false, estado: "unavailable" };
  }
}

export type PermisoDeSubida =
  | { ok: true; orderId: string }
  | { ok: false; estado: EstadoDelEnlace }
  | { ok: false; tope: true };

/**
 * `site_intake_permitir_subida`: antes de firmar cada subida, la base revisa el enlace con las reglas de `site_intake_open` (inválido, de
 * una cuenta en eliminación, usado, vencido o de una orden que ya pasó este paso) y cuenta el permiso bajo el candado de la orden: el 101
 * se niega (`limit`) aunque ninguno se haya subido todavía, y dos enlaces de la misma orden comparten el tope. Cada respuesta `ok` gasta un
 * permiso. Sin la función (antes de la migración) es «no válido», como en `site_intake_open`; cualquier otra falla, «no disponible», y no
 * se firma.
 */
export async function permitirSubida(token: string): Promise<PermisoDeSubida> {
  try {
    const { data, error } = await supabase.rpc("site_intake_permitir_subida", { p_token: token });
    if (error) return { ok: false, estado: estadoDeLaFalla("site_intake_permitir_subida", error.code) };
    const r = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
    if (r.ok === true && typeof r.order_id === "string" && UUID.test(r.order_id)) return { ok: true, orderId: r.order_id };
    if (r.ok === false && r.error === "limit") return { ok: false, tope: true };
    if (r.ok === false && esEstadoDelEnlace(r.error)) return { ok: false, estado: r.error };
    console.error("[CBF/personaliza] site_intake_permitir_subida respondió una forma que no se esperaba");
    return { ok: false, estado: "unavailable" };
  } catch (error) {
    console.error("[CBF/personaliza] site_intake_permitir_subida no respondió:", error instanceof Error ? error.name : "error");
    return { ok: false, estado: "unavailable" };
  }
}

export type SubidaFirmada =
  | { ok: true; ruta: string; url: string }
  | { ok: false; status: 503; error: string };

const SIN_FIRMA = "No pudimos preparar la subida del archivo. Intenta de nuevo en unos minutos.";

/**
 * Una URL de subida de un solo uso para un archivo nuevo de la orden (`<orden>/<uuid>-<nombre>`). Sólo después de su permiso
 * (`permitirSubida`): la orden es la que respondió la base para el enlace, nunca una que mande el navegador.
 */
export async function firmarSubida(orderId: string, nombre: string): Promise<SubidaFirmada> {
  try {
    const ruta = rutaDelArchivo(orderId, nombre, crypto.randomUUID());
    const { data, error } = await supabase.storage.from(BUCKET_DEL_FORMULARIO).createSignedUploadUrl(ruta);
    if (error || !data?.signedUrl) {
      console.error("[CBF/personaliza] No se pudo firmar la subida");
      return { ok: false, status: 503, error: SIN_FIRMA };
    }
    return { ok: true, ruta, url: data.signedUrl };
  } catch (error) {
    console.error("[CBF/personaliza] La subida no se pudo preparar:", error instanceof Error ? error.name : "error");
    return { ok: false, status: 503, error: SIN_FIRMA };
  }
}

export type ArchivosDelFormulario =
  | { ok: true }
  | { ok: false; status: 422; error: string; ruta: string }
  | { ok: false; status: 503; error: string };

/** Cada archivo que el formulario nombra existe en el bucket: no se guarda una referencia a algo que el navegador no alcanzó a subir. */
export async function verificarArchivos(rutas: string[]): Promise<ArchivosDelFormulario> {
  try {
    const bucket = supabase.storage.from(BUCKET_DEL_FORMULARIO);
    const resultados = await Promise.all(rutas.map((ruta) => bucket.exists(ruta)));
    const faltante = resultados.findIndex((r) => r.data !== true);
    if (faltante >= 0) {
      const nombre = rutas[faltante].split("/").pop()?.replace(/^[0-9a-f-]{37}/, "") || "archivo";
      return { ok: false, status: 422, error: `El archivo ${nombre} no se subió: vuelve a adjuntarlo.`, ruta: rutas[faltante] };
    }
    return { ok: true };
  } catch (error) {
    console.error("[CBF/personaliza] No se pudieron verificar los archivos:", error instanceof Error ? error.name : "error");
    return { ok: false, status: 503, error: "No pudimos revisar tus archivos. Intenta de nuevo en unos minutos." };
  }
}
