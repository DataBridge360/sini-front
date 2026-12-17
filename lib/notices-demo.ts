// Datos y respuestas de ejemplo de la demo pública de avisos (/demo/avisos).
// Todo es ficticio y vive en memoria: no hay sesión, no se toca la base y los
// links de pago son direcciones de ejemplo que no cobran nada.
import { ApiError, type InsuranceCompany, type Notice } from "@/lib/api";
import { LPS_LOOKUP_FAILED, type PaymentLinkResult, type PaymentOptionsResult } from "@/lib/payment-links";

export const DEMO_USER = { id: "demo-user", full_name: "Lucas" };
const OTHER_USER = { id: "demo-ana", full_name: "Ana" };

export const DEMO_COMPANIES: InsuranceCompany[] = [
  { id: "co-lps", name: "La Perseverancia Seguros", is_active: true },
  { id: "co-fp", name: "Federación Patronal", is_active: true },
  { id: "co-rivadavia", name: "Seguros Rivadavia", is_active: true }
];

function company(id: string) {
  const found = DEMO_COMPANIES.find((item) => item.id === id);
  return found ? { id: found.id, name: found.name } : null;
}

function isoDay(offsetDays: number, from = new Date()): string {
  const date = new Date(from);
  date.setDate(date.getDate() + offsetDays);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function hoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 3_600_000).toISOString();
}

type DemoPolicy = NonNullable<Notice["policies"]>;
type DemoClient = NonNullable<DemoPolicy["clients"]>;

function client(id: string, full_name: string, phone: string | null, email: string | null, notes: string | null = null): DemoClient {
  return { id, full_name, phone, email, notes };
}

function notice(
  id: string,
  dueOffset: number,
  status: Notice["status"],
  policy: DemoPolicy,
  extra: Partial<Notice> = {}
): Notice {
  return {
    id,
    due_date: isoDay(dueOffset),
    status,
    paid_interval_months: null,
    notified_at: null,
    payment_processed_at: null,
    notified_by: null,
    payment_processed_by: null,
    notes: [],
    policies: policy,
    ...extra
  };
}

/** Avisos de ejemplo con fechas relativas a hoy, para que siempre caigan en el tablero. */
export function buildDemoNotices(): Notice[] {
  const martina = client("cl-martina", "Martina Gómez", "299 555-0142", "martina.gomez@example.com", "Prefiere WhatsApp después de las 18.");
  const jorge = client("cl-jorge", "Jorge Fernández", "299 555-0178", null);
  const sofia = client("cl-sofia", "Sofía Ramírez", "299 555-0113", "sofia.r@example.com");
  const pablo = client("cl-pablo", "Pablo Herrera", "299 555-0190", null);
  const lucia = client("cl-lucia", "Lucía Torres", null, "lucia.torres@example.com");
  const raul = client("cl-raul", "Raúl Medina", "299 555-0127", null);

  return [
    // Dos pólizas de La Perseverancia del mismo asegurado: se ven juntas.
    notice("n-martina-auto", 2, "avisar", {
      id: "p-martina-auto",
      policy_number: "4500123",
      branch: "Automotores",
      vehicle_plate: "AE 123 KD",
      clients: martina,
      insurance_companies: company("co-lps")
    }),
    notice("n-martina-moto", 2, "avisar", {
      id: "p-martina-moto",
      policy_number: "4500987",
      branch: "Motovehículos",
      vehicle_plate: "A123BCD",
      clients: martina,
      insurance_companies: company("co-lps")
    }),
    // Una de La Perseverancia sola.
    notice("n-jorge", 4, "avisar", {
      id: "p-jorge",
      policy_number: "4511222",
      branch: "Automotores",
      vehicle_plate: "AF 456 GH",
      clients: jorge,
      insurance_companies: company("co-lps"),
      previous_policy_numbers: [{ number: "4400111", replaced_at: hoursAgo(24 * 200), replaced_by_user_id: DEMO_USER.id }]
    }),
    // La Perseverancia que no se encuentra en LPS (como si estuviera renovada).
    notice("n-raul", 6, "avisar", {
      id: "p-raul-renovada",
      policy_number: "4499000",
      branch: "Automotores",
      vehicle_plate: "AC 789 JK",
      clients: raul,
      insurance_companies: company("co-lps")
    }),
    // Otra compañía: el mensaje se arma directo, sin pregunta del link.
    notice("n-sofia", 1, "avisar", {
      id: "p-sofia",
      policy_number: "FP-77881",
      branch: "Hogar",
      vehicle_plate: null,
      clients: sofia,
      insurance_companies: company("co-fp")
    }),
    notice("n-pablo", -1, "avisado", {
      id: "p-pablo",
      policy_number: "RIV-30451",
      branch: "Automotores",
      vehicle_plate: "AB 321 ZX",
      clients: pablo,
      insurance_companies: company("co-rivadavia")
    }, {
      notified_at: hoursAgo(20),
      notified_by: OTHER_USER,
      notes: [{ id: "note-1", note: "Dijo que paga el viernes.", created_at: hoursAgo(19), user_id: OTHER_USER.id, user: OTHER_USER }]
    }),
    notice("n-lucia", 3, "avisado", {
      id: "p-lucia",
      policy_number: "4522333",
      branch: "Automotores",
      vehicle_plate: "AD 654 LM",
      clients: lucia,
      insurance_companies: company("co-lps")
    }, { notified_at: hoursAgo(3), notified_by: DEMO_USER }),
    notice("n-raul-pagado", -3, "pagado", {
      id: "p-raul-hogar",
      policy_number: "FP-55510",
      branch: "Hogar",
      vehicle_plate: null,
      clients: raul,
      insurance_companies: company("co-fp")
    }, {
      paid_interval_months: 3,
      notified_at: hoursAgo(72),
      notified_by: DEMO_USER,
      payment_processed_at: hoursAgo(30),
      payment_processed_by: OTHER_USER
    })
  ];
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const DEMO_TOTALS: Record<string, number> = {
  "p-martina-auto": 48_600,
  "p-martina-moto": 12_350,
  "p-jorge": 61_200,
  "p-lucia": 39_900
};

/** Opciones de pago de ejemplo. La póliza "renovada" responde como LPS cuando no la encuentra. */
export async function demoFetchPaymentOptions(policyId: string, policyNumber: string): Promise<PaymentOptionsResult> {
  await delay(1400);
  if (policyId === "p-raul-renovada") {
    throw new ApiError("La Perseverancia no encontró la póliza.", 404, LPS_LOOKUP_FAILED);
  }
  const quota = DEMO_TOTALS[policyId] ?? 45_000;
  const options = [1, 2, 3].map((count) => ({
    key: `cuotas-${count}`,
    kind: "cuotas" as const,
    installments: Array.from({ length: count }, (_, index) => index + 1),
    total: quota * count,
    dueDate: isoDay(2 + (count - 1) * 30)
  }));
  return {
    policyNumber,
    sectionName: "Automotores",
    options: [...options, { key: "contado", kind: "contado", installments: [0], total: Math.round(quota * 5.4), dueDate: isoDay(2) }],
    defaultKey: "cuotas-1"
  };
}

/** Link de ejemplo: dominio reservado (.invalid), nunca abre una página de pago real. */
export async function demoCreatePaymentLink(
  policyId: string,
  policyNumber: string,
  body: { optionKey: string; expectedTotal: number }
): Promise<PaymentLinkResult> {
  await delay(1600);
  return {
    url: `https://pago.demo.invalid/${policyNumber}/${body.optionKey}`,
    total: body.expectedTotal,
    optionKey: body.optionKey,
    policyNumber
  };
}
