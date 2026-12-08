import { NextRequest, NextResponse } from "next/server";
import { authMiddleware } from "@/lib/auth";
import { registrarCaptacionDelSitio } from "@/lib/seller-inquiry-server";

export const dynamic = "force-dynamic";

/**
 * POST /api/cbf/seller-inquiries
 * Registra la captación de un propietario (`seller_inquiries` y sus fotos, documentos y amenidades)
 * a nombre del asesor del sitio. Las fotos y documentos se suben antes con `POST /api/cbf/uploads` y
 * aquí llegan por ruta (`imagenes: [{ path, nombre_imagen, orden }]`,
 * `documentos: [{ path, nombre_documento, required }]`). El aviso de privacidad aceptado y los canales
 * por los que el propietario autoriza que su asesor le escriba llegan en el mismo cuerpo
 * (`consentimiento: { aviso_version, acepta_aviso, canales }`, HPY-195). El asesor, el sitio, su
 * organización y el origen salen del token, nunca del cuerpo. Ver lib/seller-inquiry.ts y
 * lib/seller-inquiry-server.ts.
 *
 * Headers requeridos:
 * - Authorization: Bearer <cbf_api_key>
 */
export async function POST(request: NextRequest) {
  const authResult = await authMiddleware(request);
  if (authResult instanceof NextResponse) return authResult;
  const { userId, siteId, organizationId } = authResult;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "El cuerpo debe ser JSON" }, { status: 400 });
  }

  const registrada = await registrarCaptacionDelSitio(body, { userId, siteId, organizationId });
  if (!registrada.ok) return NextResponse.json({ error: registrada.error }, { status: registrada.status });
  return NextResponse.json({ success: true, data: { id: registrada.id } }, { status: 201 });
}
