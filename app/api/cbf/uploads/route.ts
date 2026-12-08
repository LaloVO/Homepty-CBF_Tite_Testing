import { NextRequest, NextResponse } from "next/server";
import { authMiddleware } from "@/lib/auth";
import { MENSAJE_DEL_TOPE_DE_SUBIDAS, leerPedidoDeSubida, rutaNueva } from "@/lib/site-files";
import { supabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";

/**
 * POST /api/cbf/uploads
 * Permiso de subida de un archivo del sitio (documento de un lead, foto o documento de una captación).
 *
 * Body: `{ purpose: "lead_document" | "seller_document" | "seller_image", file_name, content_type }`.
 * Respuesta 201: `{ data: { path, upload_url, content_type } }`. El sitio hace `PUT upload_url` con el
 * archivo (cabecera `Content-Type: content_type`) y registra `path` en `/leads` o `/seller-inquiries`.
 * La URL vale para esa ruta y nada más, por 2 horas. Ver lib/site-files.ts.
 *
 * Tope por sitio (HPY-195, IMPL-CBF-2; owner, entrada 111): antes de firmar, la base cuenta el permiso bajo el candado del sitio
 * (`cbf_permitir_subida`: 100 por hora y 300 por día) y rechaza el que se pasa con `PT429`; aquí se responde 429 con su texto. Si la base
 * no lo puede decidir, no se firma (503): sin el conteo no hay tope. Lo que admite cada bucket (tamaño y tipos) lo cierra el bucket.
 *
 * Headers requeridos:
 * - Authorization: Bearer <cbf_api_key>
 */
export async function POST(request: NextRequest) {
  const authResult = await authMiddleware(request);
  if (authResult instanceof NextResponse) return authResult;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "El cuerpo debe ser JSON" }, { status: 400 });
  }

  const pedido = leerPedidoDeSubida(body);
  if (!pedido.ok) return NextResponse.json({ error: pedido.error }, { status: pedido.status });

  const { error: tope } = await supabase.rpc("cbf_permitir_subida", { p_site_id: authResult.siteId, p_proposito: pedido.proposito });
  if (tope?.code === "PT429") return NextResponse.json({ error: MENSAJE_DEL_TOPE_DE_SUBIDAS }, { status: 429 });
  if (tope) {
    console.error("[CBF/uploads] No se pudo contar el permiso de subida — code:", tope.code);
    return NextResponse.json({ error: "No fue posible preparar la subida del archivo" }, { status: 503 });
  }

  const path = rutaNueva(authResult.siteId, pedido.nombre, crypto.randomUUID());
  const { data, error } = await supabase.storage.from(pedido.bucket).createSignedUploadUrl(path);
  if (error || !data) {
    console.error("[CBF/uploads] No se pudo firmar la subida en", pedido.bucket, error?.message);
    return NextResponse.json({ error: "No fue posible preparar la subida del archivo" }, { status: 503 });
  }

  return NextResponse.json(
    { success: true, data: { path, upload_url: data.signedUrl, content_type: pedido.tipo } },
    { status: 201 },
  );
}
