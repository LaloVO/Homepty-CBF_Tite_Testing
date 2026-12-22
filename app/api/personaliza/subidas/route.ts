import { NextResponse } from "next/server";
import {
  ESTADOS_DEL_ENLACE,
  MENSAJE_DEL_TOPE_DE_ARCHIVOS,
  SIN_RESPUESTA_DE_LA_BASE,
  leerPedidoDeArchivo,
  tokenDelEnlace,
  type EstadoDelEnlace,
} from "@/lib/personaliza";
import { firmarSubida, permitirSubida } from "@/lib/personaliza-server";

export const dynamic = "force-dynamic";

/**
 * El enlace no sirve: `link` dice cuál de los estados de lib/personaliza.ts mostrar. Si la base no respondió (`unavailable`), el formulario
 * sigue en pantalla con lo escrito y sólo se vuelve a adjuntar el archivo: no se manda a pedir un enlace nuevo.
 */
function respuestaDelEnlace(estado: EstadoDelEnlace) {
  const { titulo, texto, status } = ESTADOS_DEL_ENLACE[estado];
  const error = estado === "unavailable" ? SIN_RESPUESTA_DE_LA_BASE.subida : `${titulo}. ${texto}`;
  return NextResponse.json({ ok: false, link: estado, error }, { status });
}

/**
 * POST /api/personaliza/subidas — permiso para subir un archivo del formulario de personalización (logo o referencia; HPY-224).
 *
 * Body: `{ token, file_name, content_type, size }`. Primero el tipo y el tamaño que admite el bucket `site-intake-assets` (415 y 413, sin
 * tocar la base); después el permiso de la base, `site_intake_permitir_subida`, que revisa el enlace (404 inválido o de una cuenta en
 * eliminación, 409 usado, 410 vencido, en `link`) y cuenta el permiso bajo el candado de su orden: el 101 es 429 aunque ninguno se haya
 * subido. Sin su respuesta, 503 y no se firma. Respuesta 201: `{ ok, path, upload_url, content_type }`. El navegador hace `PUT upload_url`
 * con el archivo y `Content-Type: content_type`, y manda `path` en el formulario. La ruta la decide CBF: `<orden del enlace>/<uuid>-<nombre
 * seguro>`.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "No pudimos leer la solicitud." }, { status: 400 });
  }
  const datos = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;

  const token = tokenDelEnlace(datos.token);
  if (!token) return respuestaDelEnlace("invalid");
  const pedido = leerPedidoDeArchivo(datos);
  if (!pedido.ok) return NextResponse.json({ ok: false, error: pedido.error }, { status: pedido.status });

  const permiso = await permitirSubida(token);
  if (!permiso.ok) {
    if ("tope" in permiso) return NextResponse.json({ ok: false, error: MENSAJE_DEL_TOPE_DE_ARCHIVOS }, { status: 429 });
    return respuestaDelEnlace(permiso.estado);
  }

  const firma = await firmarSubida(permiso.orderId, pedido.nombre);
  if (!firma.ok) return NextResponse.json({ ok: false, error: firma.error }, { status: firma.status });

  return NextResponse.json({ ok: true, path: firma.ruta, upload_url: firma.url, content_type: pedido.tipo }, { status: 201 });
}
