import { z } from "zod";

// El cliente solo elige la opción y confirma el total que vio; las cuotas las elige el servidor.
export const createPaymentLinkSchema = z.object({
  optionKey: z.string().regex(/^(cuotas-([1-9]|1[0-2])|contado)$/),
  expectedTotal: z.number().positive().max(1_000_000_000)
});

export type CreatePaymentLinkDto = z.infer<typeof createPaymentLinkSchema>;
