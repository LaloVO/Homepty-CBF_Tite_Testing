import { NextRequest, NextResponse } from "next/server";
import { authMiddleware, getInventoryUserIds } from "@/lib/auth";
import { conOperacionPublicada } from "@/lib/lead-operation";
import {
  APPROVAL_GATE,
  PUBLIC_STATUS,
  SELECT_PROPIEDAD_PUBLICA,
  filtroDeDesarrolloPublicado,
  proyectarPropiedadPublica,
} from "@/lib/property-publication";
import { supabase } from "@/lib/supabase";

/**
 * GET /api/cbf/properties
 * Obtiene las propiedades publicadas del inventario del sitio, con sus columnas públicas
 * (ver lib/property-publication.ts). Una unidad sale sólo si su desarrollo también está publicado.
 * 
 * Headers requeridos:
 * - Authorization: Bearer <cbf_api_key>
 * 
 * Query params opcionales:
 * - limit: número de resultados (default: 50, max: 100)
 * - offset: offset para paginación (default: 0)
 * - tipo: filtrar por tipo de propiedad
 * - id_tipo_accion: filtrar por tipo de acción (1=Venta, 2=Renta, etc.)
 * - is_unit: filtrar por unidades (true/false)
 * - parent_id: filtrar unidades hijas por desarrollo (también sólo las publicadas)
 */
export async function GET(request: NextRequest) {
  // Autenticar la solicitud
  const authResult = await authMiddleware(request);
  if (authResult instanceof NextResponse) {
    return authResult; // Error de autenticación
  }

  const inventoryUserIds = await getInventoryUserIds(authResult);

  try {
    // Obtener parámetros de query
    const { searchParams } = new URL(request.url);
    const limit = Math.min(parseInt(searchParams.get("limit") || "50"), 100);
    const offset = parseInt(searchParams.get("offset") || "0");
    const tipo = searchParams.get("tipo");
    const idTipoAccion = searchParams.get("id_tipo_accion");
    const isUnit = searchParams.get("is_unit");
    const parentId = searchParams.get("parent_id");

    // Construir query. La llave del sitio es pública: sólo lo publicado, filtrado en la consulta
    // para que el conteo y la paginación (los sitios paginan con `total`) sean los de lo publicado.
    let query = supabase
      .from("propiedades")
      .select(SELECT_PROPIEDAD_PUBLICA, { count: "exact" })
      .in("id_usuario", inventoryUserIds)
      .eq("status", PUBLIC_STATUS)
      .or(APPROVAL_GATE)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    // Aplicar filtros opcionales
    if (tipo) {
      query = query.eq("tipo", tipo);
    }
    if (idTipoAccion) {
      query = query.eq("id_tipo_accion", parseInt(idTipoAccion));
    }
    if (isUnit !== null) {
      query = query.eq("is_unit", isUnit === "true");
    }
    if (parentId !== null) {
      const parsedParentId = Number(parentId);
      if (!Number.isInteger(parsedParentId) || parsedParentId <= 0) {
        return NextResponse.json({ error: "parent_id inválido" }, { status: 400 });
      }
      query = query.eq("parent_id", parsedParentId);
    }

    // Entradas 177 y 178: una unidad sale sólo si su desarrollo también está publicado, también en la consulta.
    const { filtro: conDesarrolloPublicado, error: errorDesarrollos } = await filtroDeDesarrolloPublicado(supabase, inventoryUserIds);
    if (errorDesarrollos || !conDesarrolloPublicado) {
      console.error("Error al obtener los desarrollos publicados:", errorDesarrollos);
      return NextResponse.json(
        { error: "Error al obtener propiedades" },
        { status: 500 }
      );
    }
    query = query.or(conDesarrolloPublicado);

    const { data, error, count } = await query;

    if (error) {
      console.error("Error al obtener propiedades:", error);
      return NextResponse.json(
        { error: "Error al obtener propiedades" },
        { status: 500 }
      );
    }

    // HPY-205 — La operación publicada viaja con su nombre del catálogo: el sitio no mantiene su
    // propia tabla de etiquetas (que hoy llamaba «Venta» a todo lo que no fuera 2 o 4).
    const { data: catalogo } = await supabase
      .from("accionespropiedades")
      .select("id:id_accion_propiedad, nombre:nombre_accion_propiedad, codigo:operation_code");

    return NextResponse.json({
      success: true,
      data: conOperacionPublicada((data || []).map(proyectarPropiedadPublica), catalogo || []),
      pagination: {
        limit,
        offset,
        total: count ?? data?.length ?? 0,
      },
    });
  } catch (error) {
    console.error("Error inesperado:", error);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
