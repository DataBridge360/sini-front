import "server-only";
import type { PaymentOption } from "@/lib/payment-links";

// Cliente de la página pública de pagos de La Perseverancia (https://pago-poliza.lps.com.ar).
// No es una API oficial: replica lo que hace su JS (buscador.js / revision.js v3.8.3):
//   GET  /                -> cookie de sesión + token CSRF + secciones
//   POST /buscar_cuotas   -> pólizas con sus cuotas impagas
//   POST /pagar           -> { datos: { enlace: ".../ir-a-pagar/<token>" } }
// Nunca paga: solo obtiene el link que después paga el asegurado.

export const LPS_BASE_URL = "https://pago-poliza.lps.com.ar";
const TIMEOUT_MS = 15_000;
const PAYMENT_URL_PATTERN = /^https:\/\/pago-poliza\.lps\.com\.ar\/ir-a-pagar\/[A-Za-z0-9_\-=]+$/;

export type LpsInstallment = {
  NroCuota: string;
  NroCupon: string;
  Vencimiento: string;
  Estado: string;
  Importe: string;
  Saldo: string;
};

export type LpsPolicyEntry = {
  Seccion: string;
  Poliza: string;
  Suplemento: string;
  PolizaBase?: string;
  Multiproducto?: number | string;
  moneda?: string;
  Productor?: string;
  CodigoTomador?: string;
  Cuotas?: LpsInstallment[] | Record<string, LpsInstallment>;
};

export type LpsSearchResponse = { errores: string[]; datos: LpsPolicyEntry[] | null };

export type LpsSession = { cookie: string; token: string; sections: Map<string, number> };

/** La póliza no se pudo resolver de forma inequívoca en LPS: no se genera link. */
export class LpsLookupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LpsLookupError";
  }
}

/** LPS no respondió como esperamos (caída, cambio de la página, link inválido). */
export class LpsUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LpsUnavailableError";
  }
}

export type MatchedPolicy = { entry: LpsPolicyEntry; installments: LpsInstallment[] };

export function normalizeSectionName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** "08398210" y "8398210" son la misma póliza; cualquier cosa no numérica no lo es. */
export function normalizePolicyNumber(value: string): string | null {
  const trimmed = value.trim();
  if (!/^\d{1,12}$/.test(trimmed)) return null;
  return trimmed.replace(/^0+(?=\d)/, "");
}

export function isLpsPaymentUrl(value: unknown): value is string {
  return typeof value === "string" && PAYMENT_URL_PATTERN.test(value);
}

const toCents = (value: string) => Math.round(Number.parseFloat(value) * 100);

/**
 * Busca en la respuesta de LPS exactamente la póliza pedida (misma sección y número) y
 * arma las opciones de pago. Cualquier duda -> LpsLookupError: preferimos no dar link
 * antes que dar el de otra póliza.
 */
export function matchPolicy(
  response: LpsSearchResponse,
  expected: { sectionName: string; policyNumber: string }
): MatchedPolicy {
  if (response.errores?.length) {
    throw new LpsLookupError(response.errores.join(" "));
  }
  const wantedNumber = normalizePolicyNumber(expected.policyNumber);
  const wantedSection = normalizeSectionName(expected.sectionName);
  if (!wantedNumber) throw new LpsLookupError("Número de póliza inválido.");

  const matches = (response.datos ?? []).filter(
    (entry) =>
      normalizeSectionName(String(entry.Seccion ?? "")) === wantedSection &&
      normalizePolicyNumber(String(entry.Poliza ?? "")) === wantedNumber &&
      String(entry.PolizaBase ?? "0") === "0"
  );
  if (matches.length !== 1) {
    throw new LpsLookupError(
      matches.length === 0 ? "LPS no devolvió esta póliza." : "LPS devolvió más de una póliza con ese número."
    );
  }
  const entry = matches[0]!;
  if (entry.moneda && entry.moneda !== "P") {
    throw new LpsLookupError("La póliza no está en pesos.");
  }
  if (String(entry.Multiproducto ?? "0") === "1") {
    throw new LpsLookupError("Las pólizas multiproducto no se pagan con este link.");
  }
  const raw = entry.Cuotas ?? [];
  const installments = (Array.isArray(raw) ? raw : Object.values(raw)).filter(
    (item) => toCents(String(item.Saldo)) > 0 && /^\d+$/.test(String(item.NroCuota))
  );
  if (installments.length === 0) {
    throw new LpsLookupError("La póliza no tiene cuotas pendientes.");
  }
  return { entry, installments };
}

export function optionsFromInstallments(installments: LpsInstallment[]): {
  options: PaymentOption[];
  picks: Map<string, LpsInstallment[]>;
} {
  const monthly = installments
    .filter((item) => Number(item.NroCuota) > 0)
    .sort((a, b) => Number(a.NroCuota) - Number(b.NroCuota));
  const cash = installments.filter((item) => Number(item.NroCuota) === 0);
  const options: PaymentOption[] = [];
  const picks = new Map<string, LpsInstallment[]>();

  // Igual que la página: elegir la cuota N paga todas las anteriores impagas. Por eso cada
  // opción es acumulativa desde la primera, y la primera opción es siempre la cuota más vieja.
  monthly.forEach((_, index) => {
    const chosen = monthly.slice(0, index + 1);
    const key = `cuotas-${index + 1}`;
    options.push({
      key,
      kind: "cuotas",
      installments: chosen.map((item) => Number(item.NroCuota)),
      total: chosen.reduce((sum, item) => sum + toCents(item.Saldo), 0) / 100,
      dueDate: chosen[chosen.length - 1]!.Vencimiento
    });
    picks.set(key, chosen);
  });
  // Contado va siempre al final y nunca es la opción por defecto.
  if (cash.length === 1) {
    options.push({
      key: "contado",
      kind: "contado",
      installments: [0],
      total: toCents(cash[0]!.Saldo) / 100,
      dueDate: cash[0]!.Vencimiento
    });
    picks.set("contado", cash);
  }
  return { options, picks };
}

export function buildPaymentOptions(
  response: LpsSearchResponse,
  expected: { sectionName: string; policyNumber: string }
) {
  const { installments } = matchPolicy(response, expected);
  const { options } = optionsFromInstallments(installments);
  if (options.length === 0) throw new LpsLookupError("La póliza no tiene cuotas pendientes.");
  return { options, defaultKey: options[0]!.key };
}

function parseSession(html: string, setCookies: string[]): LpsSession {
  const token =
    html.match(/<input[^>]*value="([^"]+)"[^>]*id=['"]token-buscar-cuotas['"]/)?.[1] ??
    html.match(/<input[^>]*id=['"]token-buscar-cuotas['"][^>]*value="([^"]+)"/)?.[1];
  if (!token) throw new LpsUnavailableError("La página de LPS cambió (sin token).");

  const sections = new Map<string, number>();
  for (const match of html.matchAll(/<option value="(\d+)">([^<]+)<\/option>/g)) {
    sections.set(normalizeSectionName(match[2]!), Number(match[1]));
  }
  if (sections.size === 0) throw new LpsUnavailableError("La página de LPS cambió (sin secciones).");

  const cookie = setCookies
    .map((value) => value.split(";")[0]!.trim())
    .filter(Boolean)
    .join("; ");
  return { cookie, token, sections };
}

export class LpsClient {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    try {
      const response = await this.fetchImpl(`${LPS_BASE_URL}${path}`, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
      if (!response.ok) throw new LpsUnavailableError(`LPS respondió ${response.status}.`);
      return response;
    } catch (error) {
      if (error instanceof LpsUnavailableError) throw error;
      throw new LpsUnavailableError("No se pudo conectar con LPS.");
    }
  }

  private async json<T>(response: Response): Promise<T> {
    try {
      return (await response.json()) as T;
    } catch {
      throw new LpsUnavailableError("LPS devolvió una respuesta inesperada.");
    }
  }

  async openSession(): Promise<LpsSession> {
    const response = await this.request("/", { headers: { Accept: "text/html" } });
    const setCookies =
      typeof response.headers.getSetCookie === "function"
        ? response.headers.getSetCookie()
        : [response.headers.get("set-cookie") ?? ""];
    return parseSession(await response.text(), setCookies);
  }

  async searchInstallments(session: LpsSession, sectionCode: number, policyNumber: string) {
    const form = new FormData();
    form.append("poliza", policyNumber);
    form.append("seccion", String(sectionCode));
    form.append("documento", "");
    form.append("_token", session.token);
    const response = await this.request("/buscar_cuotas", {
      method: "POST",
      headers: { Accept: "application/json", cookie: session.cookie },
      body: form
    });
    const data = await this.json<LpsSearchResponse>(response);
    if (!data || !Array.isArray(data.errores)) {
      throw new LpsUnavailableError("LPS devolvió una respuesta inesperada.");
    }
    return data;
  }

  async createPaymentLink(
    session: LpsSession,
    input: { sectionCode: number; entry: LpsPolicyEntry; installments: LpsInstallment[] }
  ): Promise<string> {
    const { entry, installments, sectionCode } = input;
    const form = new FormData();
    form.append("telefono_asegurado", "");
    form.append("email_asegurado", "");
    form.append("origen", "web-lps");
    for (const kind of ["success", "failure", "pending"]) {
      form.append(`back_urls[0][${kind}]`, "https://lps.com.ar/");
    }
    form.append("productor", String(entry.Productor ?? ""));
    form.append("asegurado", String(entry.CodigoTomador ?? ""));
    form.append("nro_poliza", String(entry.Poliza));
    form.append("rama", String(sectionCode));
    installments.forEach((item, index) => {
      form.append(`cuotas[${index}][nro_cuota]`, item.NroCuota);
      form.append(`cuotas[${index}][nro_cupon]`, item.NroCupon);
      form.append(`cuotas[${index}][suplemento]`, String(entry.Suplemento));
      form.append(`cuotas[${index}][vencimiento]`, item.Vencimiento);
      form.append(`cuotas[${index}][estado]`, item.Estado);
      form.append(`cuotas[${index}][importe]`, item.Importe);
    });
    form.append("metodo_pago", "mp");
    form.append("_token", session.token);

    const response = await this.request("/pagar", {
      method: "POST",
      headers: { Accept: "application/json", cookie: session.cookie },
      body: form
    });
    const data = await this.json<{ errores?: string[]; datos?: { enlace?: unknown } }>(response);
    if (data?.errores?.length) throw new LpsLookupError(data.errores.join(" "));
    const link = data?.datos?.enlace;
    if (!isLpsPaymentUrl(link)) throw new LpsUnavailableError("LPS devolvió un link inválido.");
    return link;
  }
}
