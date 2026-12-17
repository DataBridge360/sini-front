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

// ---------- Presentación (cliente) ----------

/** Cuotas primero, en el orden que vienen; contado siempre al final (S7). */
export function orderPaymentOptions(options: PaymentOption[]): PaymentOption[] {
  return [
    ...options.filter((option) => option.kind !== "contado"),
    ...options.filter((option) => option.kind === "contado")
  ];
}

/**
 * Opción marcada al abrir: la del servidor si es de cuotas; si no, la primera de
 * cuotas. Contado nunca queda marcado por defecto (S7).
 */
export function defaultPaymentOptionKey(
  result: Pick<PaymentOptionsResult, "options" | "defaultKey">
): string | null {
  const preferred = result.options.find((option) => option.key === result.defaultKey);
  if (preferred && preferred.kind !== "contado") return preferred.key;
  return result.options.find((option) => option.kind !== "contado")?.key ?? null;
}

function shortDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return match ? `${match[3]}/${match[2]}` : "";
}

function joinNumbers(numbers: number[]): string {
  if (numbers.length <= 1) return numbers.join("");
  return `${numbers.slice(0, -1).join(", ")} y ${numbers[numbers.length - 1]}`;
}

/** "Cuotas 2 y 3 · vence 12/01". */
export function paymentOptionDetail(option: PaymentOption): string {
  const what =
    option.kind === "contado"
      ? "Todas las cuotas juntas"
      : `${option.installments.length === 1 ? "Cuota" : "Cuotas"} ${joinNumbers(option.installments)}`;
  const due = shortDate(option.dueDate);
  return due ? `${what} · vence ${due}` : what;
}

const ARS = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", minimumFractionDigits: 2 });

export function formatArs(amount: number): string {
  return ARS.format(amount);
}

export type PaymentLinkErrorKind = "renewal" | "unsupported" | "changed" | "unavailable";

/** Qué mostrar ante un error del servidor de links de pago. */
export function paymentLinkErrorKind(error: unknown): PaymentLinkErrorKind {
  const { status, code } = (error ?? {}) as { status?: unknown; code?: unknown };
  if (code === LPS_LOOKUP_FAILED) return "renewal";
  if (code === "insurer_not_supported") return "unsupported";
  if (status === 409 || code === "payment_option_changed") return "changed";
  return "unavailable";
}
