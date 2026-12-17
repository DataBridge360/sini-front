import { describe, expect, it } from "vitest";
import type { Notice } from "@/lib/api";
import { buildNoticeReminderMessage } from "@/lib/notices";

type PolicyOverrides = Partial<NonNullable<Notice["policies"]>>;

function notice(id: string, insurer: string, policy: PolicyOverrides = {}): Notice {
  return {
    id: `n-${id}`,
    due_date: "2026-11-10",
    status: "avisar",
    paid_interval_months: null,
    notified_at: null,
    payment_processed_at: null,
    notified_by: null,
    payment_processed_by: null,
    notes: [],
    policies: {
      id,
      policy_number: `N${id}`,
      branch: "Automotores",
      vehicle_plate: "AB123CD",
      clients: { id: "c1", full_name: "Juan Pérez", phone: null, email: null, notes: null },
      insurance_companies: { id: `ic-${insurer}`, name: insurer },
      ...policy
    }
  };
}

const LPS = "La Perseverancia";
const URL_A = "https://pago-poliza.lps.com.ar/ir-a-pagar/token-a";
const URL_B = "https://pago-poliza.lps.com.ar/ir-a-pagar/token-b";

const mpLines = (message: string) => message.split("\n").filter((line) => line.includes("Mercado Pago"));

// Mensaje de hoy para un aviso de La Perseverancia sin link: no tiene que cambiar ni un byte.
const SINGLE_PERSEVERANCIA_WITHOUT_LINK = [
  "*Estimado/a Juan Pérez, esperamos que se encuentre muy bien.* ℹ️",
  "",
  "Se comunica Lucas con usted.",
  "",
  "Le escribimos para recordarle que el pago del seguro de su *vehículo patente AB123CD* tiene como fecha de vencimiento el día *10/11/2026*.",
  "",
  "*💳 Métodos de pago disponibles:*",
  "",
  "- *Efectivo:* En nuestras oficinas.",
  "- *Link de Mercado Pago:* ",
  "",
  "*⚠️ Importante:*",
  "Le recordamos que la falta de pago en término puede ocasionar la suspensión de su cobertura.",
  "",
  "Quedamos a su disposición ante cualquier consulta.",
  "",
  "¡Que tenga un excelente día! ✅",
  "",
  "*Saludos cordiales.*"
].join("\n");

describe("buildNoticeReminderMessage — link de Mercado Pago", () => {
  it("keeps today's message byte-for-byte for one Perseverancia notice without link", () => {
    expect(buildNoticeReminderMessage([notice("p1", LPS)], "Lucas Segura")).toBe(SINGLE_PERSEVERANCIA_WITHOUT_LINK);
  });

  it("drops the Mercado Pago line for other insurers and keeps the rest", () => {
    for (const insurer of ["BBVA", "ATM", "ALLIANZ"]) {
      const message = buildNoticeReminderMessage([notice("p1", insurer)], "Lucas Segura");
      expect(message).toBe(SINGLE_PERSEVERANCIA_WITHOUT_LINK.replace("- *Link de Mercado Pago:* \n", ""));
      expect(mpLines(message)).toEqual([]);
    }
  });

  it("drops the line when the insurer is missing", () => {
    const message = buildNoticeReminderMessage([notice("p1", LPS, { insurance_companies: null })], "Lucas");
    expect(mpLines(message)).toEqual([]);
  });

  it("fills the single Perseverancia line with the link generated for that policy", () => {
    const message = buildNoticeReminderMessage([notice("p1", LPS)], "Lucas Segura", { p1: URL_A });
    expect(message).toBe(
      SINGLE_PERSEVERANCIA_WITHOUT_LINK.replace("- *Link de Mercado Pago:* ", `- *Link de Mercado Pago:* ${URL_A}`)
    );
  });

  it("never places a link generated for another policy (S10)", () => {
    const message = buildNoticeReminderMessage([notice("p1", LPS)], "Lucas Segura", { other: URL_A });
    expect(message).toBe(SINGLE_PERSEVERANCIA_WITHOUT_LINK);
  });

  it("writes one labelled line per Perseverancia policy, each with its own link", () => {
    const notices = [
      notice("p1", LPS),
      notice("p2", LPS, { branch: "Motovehiculos", vehicle_plate: "A123BCD" }),
      notice("p3", "BBVA", { branch: "Hogar", vehicle_plate: null })
    ];
    const message = buildNoticeReminderMessage(notices, "Lucas", { p2: URL_B, p3: URL_A });
    expect(mpLines(message)).toEqual([
      "- *Link de Mercado Pago (Seguro del vehículo patente AB123CD):* ",
      `- *Link de Mercado Pago (Seguro de la moto patente A123BCD):* ${URL_B}`
    ]);
    expect(message).not.toContain(URL_A);
  });

  it("uses the plain single line when only one notice of a group is Perseverancia", () => {
    const notices = [notice("p1", "ATM"), notice("p2", LPS, { branch: "Hogar", vehicle_plate: null })];
    const message = buildNoticeReminderMessage(notices, "Lucas", { p2: URL_B });
    expect(mpLines(message)).toEqual([`- *Link de Mercado Pago:* ${URL_B}`]);
  });
});
