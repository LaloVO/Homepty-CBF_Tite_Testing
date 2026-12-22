import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { hasInternalCredential } from "@/lib/internal-auth";
import { cuentaDelSitioEliminada } from "@/lib/site-owner";
import { supabase } from "@/lib/supabase";

function generateCbfApiKey() {
  return `cbf_live_${randomBytes(32).toString("base64url")}`;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ orderId: string }> },
) {
  if (!hasInternalCredential(request, "CBF_PROVISION_KEY")) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const { orderId } = await params;
  // Hay dos llaves entre site_orders y project_intakes (site_orders.project_intake_id y project_intakes.site_order_id): sin decir cuál,
  // PostgREST responde PGRST201 y, como el error no se leía, esta ruta respondía 404 a toda orden. El intake es el que la orden apunta,
  // como en el factory.
  const { data: order, error: errorAlLeer } = await supabase
    .from("site_orders")
    .select("*, project_intakes!site_orders_project_intake_fkey(company_name, vision_brief)")
    .eq("id", orderId)
    .maybeSingle();
  // Una orden que no se pudo leer no es una que no existe: el 404 dice «no existe (o su cuenta está en eliminación)», como en el factory.
  if (errorAlLeer) return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  if (!order) return NextResponse.json({ ok: false, error: "order_not_found" }, { status: 404 });
  // HPY-216 (lo que alguien borró deja de usarse): no se crea el sitio de una cuenta en eliminación ni se entrega la llave del que ya
  // tiene (su sitio tampoco se sirve); la orden responde como una que no existe, antes de decir nada más de ella, con el mismo criterio
  // que el factory. Si la base no lo puede decir, no se provisiona (falla cerrado). Restaurada la cuenta, se provisiona como siempre.
  let eliminada: boolean;
  try {
    eliminada = await cuentaDelSitioEliminada(order.purchaser_user_id);
  } catch (errorDeLaCuenta) {
    console.error("[CBF/provision] No se pudo saber si la cuenta de la orden está en eliminación:", (errorDeLaCuenta as Error).message);
    return NextResponse.json({ ok: false, error: "account_status_unavailable" }, { status: 503 });
  }
  if (eliminada) return NextResponse.json({ ok: false, error: "order_not_found" }, { status: 404 });
  if (!["paid", "comped"].includes(order.payment_status)) {
    return NextResponse.json({ ok: false, error: "order_not_paid" }, { status: 409 });
  }
  if (!["release_approved", "provisioning"].includes(order.fulfillment_status) || !order.site_manifest || !order.qa_report) {
    return NextResponse.json({ ok: false, error: "release_not_approved" }, { status: 409 });
  }
  if (order.user_site_id) {
    const { data: existing } = await supabase
      .from("user_sites")
      .select("id, cbf_api_key")
      .eq("id", order.user_site_id)
      .maybeSingle();
    return NextResponse.json({
      ok: true,
      site_id: order.user_site_id,
      status: "active",
      cbf_api_key: existing?.cbf_api_key ?? null,
      idempotent: true,
    });
  }
  if (!order.subject_id || !order.factory_slug) {
    return NextResponse.json({ ok: false, error: "order_subject_or_slug_missing" }, { status: 409 });
  }

  const apiKey = generateCbfApiKey();
  const ownerId = order.purchaser_user_id;
  const organizationId = order.subject_type === "organization" ? order.subject_id : null;
  if (order.fulfillment_status === "release_approved") {
    const { error: transitionError } = await supabase.from("site_orders").update({
      fulfillment_status: "provisioning",
      blocked_reason: null,
      updated_at: new Date().toISOString(),
    }).eq("id", order.id).eq("fulfillment_status", "release_approved");
    if (transitionError) {
      return NextResponse.json({ ok: false, error: "provision_transition_failed" }, { status: 500 });
    }
    await supabase.from("site_order_events").insert({
      site_order_id: order.id,
      source: "cbf",
      event_type: "site.provisioning",
      payload: {},
    });
  }
  const { data: site, error } = await supabase.from("user_sites").insert({
    user_id_supabase: ownerId,
    organization_id: organizationId,
    site_order_id: order.id,
    factory_slug: order.factory_slug,
    site_name: order.project_intakes?.company_name ?? order.factory_slug,
    subdomain: order.factory_slug,
    cbf_api_key: apiKey,
    is_active: true,
    lifecycle_status: "active",
    platform_config: { product_shell: order.site_manifest?.product_shell ?? null, order_id: order.id },
    theme_config: {},
    seo_config: { title: order.project_intakes?.company_name ?? order.factory_slug, description: order.project_intakes?.vision_brief ?? null },
  }).select("id").single();
  if (error || !site) {
    const { data: existing } = await supabase.from("user_sites").select("id, cbf_api_key").eq("site_order_id", order.id).maybeSingle();
    if (existing) {
      await supabase.from("site_orders").update({
        user_site_id: existing.id,
        fulfillment_status: "active",
        blocked_reason: null,
        updated_at: new Date().toISOString(),
      }).eq("id", order.id);
      return NextResponse.json({
        ok: true,
        site_id: existing.id,
        status: "active",
        cbf_api_key: existing.cbf_api_key,
        idempotent: true,
      });
    }
    await supabase.from("site_orders").update({
      fulfillment_status: "blocked",
      blocked_reason: "site_creation_failed",
      updated_at: new Date().toISOString(),
    }).eq("id", order.id);
    return NextResponse.json({ ok: false, error: "site_creation_failed" }, { status: 500 });
  }

  const sources = new Map<string, "owner" | "managed_agent" | "authorized_member">([[ownerId, "owner"]]);
  if (organizationId) {
    const [{ data: managed }, { data: members }] = await Promise.all([
      supabase.from("usuarios").select("id").eq("managed_by_org_id", organizationId),
      supabase.from("organization_members").select("user_id, role").eq("organization_id", organizationId),
    ]);
    for (const user of managed ?? []) sources.set(user.id, "managed_agent");
    for (const member of members ?? []) if (!sources.has(member.user_id)) sources.set(member.user_id, "authorized_member");
  }
  await supabase.from("site_inventory_sources").upsert(
    [...sources].map(([user_id, source_type]) => ({ site_id: site.id, user_id, source_type, enabled: true })),
    { onConflict: "site_id,user_id" },
  );
  await supabase.from("site_orders").update({
    user_site_id: site.id,
    fulfillment_status: "active",
    updated_at: new Date().toISOString(),
  }).eq("id", order.id);
  await supabase.from("site_order_events").insert({
    site_order_id: order.id,
    source: "cbf",
    event_type: "site.provisioned",
    payload: { site_id: site.id },
  });

  // No deployment occurs here. The one-time API key is returned only to the
  // separately authorized provision caller that will configure the released frontend.
  return NextResponse.json({ ok: true, site_id: site.id, status: "active", cbf_api_key: apiKey });
}
