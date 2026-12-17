import "server-only";
import { getSupabase } from "@/server/core/supabase";
import { route, type Route } from "@/server/core/router";
import { createPaymentLinkSchema } from "./schemas";
import { PaymentLinksService } from "./service";

const service = () => new PaymentLinksService(getSupabase());

// Cada llamada pega contra la página de La Perseverancia: límites bajos para no
// usarla de forma masiva (y porque cada link crea un pago pendiente en Mercado Pago).
export const paymentLinksRoutes: Route[] = [
  route({
    method: "GET",
    path: "/payment-links/:policyId/options",
    access: "organization",
    rateLimit: { limit: 30, ttlMs: 60_000 },
    handler: ({ organization, uuidParam }) => service().getOptions(organization.id, uuidParam("policyId"))
  }),
  route({
    method: "POST",
    path: "/payment-links/:policyId",
    access: "organization",
    rateLimit: { limit: 10, ttlMs: 60_000 },
    bodyLimitBytes: 1024,
    handler: async ({ organization, uuidParam, body }) =>
      service().createLink(organization.id, uuidParam("policyId"), await body(createPaymentLinkSchema))
  })
];
