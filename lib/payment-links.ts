// Contrato compartido (cliente y servidor) de los links de pago de La Perseverancia (LPS).
// Solo esa aseguradora tiene la página pública de pago con link de Mercado Pago.

export type PaymentOptionKind = "cuotas" | "contado";

export type PaymentOption = {
  /** "cuotas-1", "cuotas-2", ... o "contado". El servidor vuelve a calcularla al generar el link. */
  key: string;
  kind: PaymentOptionKind;
  /** Números de cuota que paga esta opción (0 = contado). */
  installments: number[];
  /** Suma de los saldos, en pesos. */
  total: number;
  /** Vencimiento (YYYY-MM-DD) de la última cuota incluida. */
  dueDate: string;
};

export type PaymentOptionsResult = {
  policyNumber: string;
  sectionName: string;
  options: PaymentOption[];
  defaultKey: string;
};

export type PaymentLinkResult = {
  url: string;
  total: number;
  optionKey: string;
  policyNumber: string;
};

/** Código de error del servidor cuando LPS no encuentra la póliza (renovada, pagada, etc.). */
export const LPS_LOOKUP_FAILED = "lps_lookup_failed";

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .trim();
}

export function isPerseveranciaInsurer(name: string | null | undefined): boolean {
  return !!name && normalize(name).includes("PERSEVERANCIA");
}

export function paymentOptionLabel(option: PaymentOption): string {
  if (option.kind === "contado") return "Contado";
  const count = option.installments.length;
  return count === 1 ? "1 cuota" : `${count} cuotas`;
}
