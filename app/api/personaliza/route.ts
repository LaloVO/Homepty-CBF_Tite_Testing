import { NextResponse } from "next/server";
import {
  ESTADOS_DEL_ENLACE,
  MENSAJES,
  SIN_RESPUESTA_DE_LA_BASE,
  esRutaDeLaOrden,
  leerFormulario,
  rutasDelFormulario,
  tokenDelEnlace,
  type EstadoDelEnlace,
} from "@/lib/personaliza";
import { abrirEnlace, enviarFormulario, verificarArchivos } from "@/lib/personaliza-server";

export const dynamic = "force-dynamic";

/**
 * El enlace no sirve: `link` dice cuál de los estados de lib/personaliza.ts mostrar. Si la base no respondió (`unavailable`), el formulario
 * sigue en pantalla con lo escrito y sólo se reintenta el envío: no se manda a pedir un enlace nuevo.
 */
function respuestaDelEnlace(estado: EstadoDelEnlace) {
  const { titulo, texto, status } = ESTADOS_DEL_ENLACE[estado];
  const error = estado === "unavailable" ? SIN_RESPUESTA_DE_LA_BASE.envio : `${titulo}. ${texto}`;
  return NextResponse.json({ ok: false, link: estado, error }, { status });
}

function deCampos(fields: Record<string, string>) {
  return NextResponse.json({ ok: false, error: Object.values(fields)[0] ?? MENSAJES.formulario, fields }, { status: 422 });
}

/**
 * POST /api/personaliza — envía el formulario de personalización del sitio incluido (HPY-224, D12).
 *
 * Body: `{ token, intake }`; `intake` es `p_intake` de `site_intake_submit` (ver lib/personaliza.ts). Antes de llamar a la función se
 * revisan las mismas reglas que ella (422 con el error de cada campo en `fields`), que el enlace sirva (404 inválido, 409 usado, 410
 * vencido, en `link`), que cada archivo sea de la orden del enlace y que exista en el bucket. La función guarda el intake, pasa la orden a
 * `ready_for_factory`, marca el enlace usado y encola el aviso al ARM en una transacción. 200 `{ ok: true }`; 503 si la base no responde.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: MENSAJES.formulario, fields: { formulario: MENSAJES.formulario } }, { status: 400 });
  }
  const datos = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;

  const token = tokenDelEnlace(datos.token);
  if (!token) return respuestaDelEnlace("invalid");

  const leido = leerFormulario(datos.intake);
  if (!leido.ok) return deCampos(leido.errores);

  const enlace = await abrirEnlace(token);
  if (!enlace.ok) return respuestaDelEnlace(enlace.estado);

  const { logo_path, reference_paths } = leido.intake.brand;
  if (logo_path && !esRutaDeLaOrden(logo_path, enlace.orderId)) return deCampos({ "brand.logo_path": MENSAJES.logo_path });
  if (reference_paths.some((ruta) => !esRutaDeLaOrden(ruta, enlace.orderId))) return deCampos({ "brand.reference_paths": MENSAJES.files });
  const rutas = rutasDelFormulario(leido.intake);
  if (rutas.length > 0) {
    const archivos = await verificarArchivos(rutas);
    if (!archivos.ok && archivos.status === 503) return NextResponse.json({ ok: false, error: archivos.error }, { status: 503 });
    if (!archivos.ok) return deCampos({ [archivos.ruta === logo_path ? "brand.logo_path" : "brand.reference_paths"]: archivos.error });
  }

  const envio = await enviarFormulario(token, leido.intake);
  if (envio.ok) return NextResponse.json({ ok: true });
  if ("estado" in envio) return respuestaDelEnlace(envio.estado);
  return deCampos({ [envio.campo]: envio.mensaje });
}
