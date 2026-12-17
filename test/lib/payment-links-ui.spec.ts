import { describe, expect, it } from "vitest";
import {
  defaultPaymentOptionKey,
  formatArs,
  orderPaymentOptions,
  paymentLinkErrorKind,
  paymentOptionDetail,
  type PaymentOption
} from "@/lib/payment-links";

const cuotas = (key: string, installments: number[], total: number, dueDate = "2027-01-12"): PaymentOption => ({
  key,
  kind: "cuotas",
  installments,
  total,
  dueDate
});
const contado: PaymentOption = { key: "contado", kind: "contado", installments: [0], total: 131216.08, dueDate: "2026-12-12" };

describe("orderPaymentOptions (S7)", () => {
  it("keeps the installment options in order and always puts contado last", () => {
    const one = cuotas("cuotas-1", [1], 46800);
    const two = cuotas("cuotas-2", [1, 2], 93600);
    expect(orderPaymentOptions([contado, one, two]).map((option) => option.key)).toEqual([
      "cuotas-1",
      "cuotas-2",
      "contado"
    ]);
  });
});

describe("defaultPaymentOptionKey (S7)", () => {
  const options = [contado, cuotas("cuotas-1", [1], 1), cuotas("cuotas-2", [1, 2], 2)];

  it("uses the server default when it is an installment option", () => {
    expect(defaultPaymentOptionKey({ options, defaultKey: "cuotas-2" })).toBe("cuotas-2");
  });

  it("never preselects contado: falls back to the first installment option", () => {
    expect(defaultPaymentOptionKey({ options, defaultKey: "contado" })).toBe("cuotas-1");
    expect(defaultPaymentOptionKey({ options, defaultKey: "missing" })).toBe("cuotas-1");
  });

  it("preselects nothing when contado is the only option", () => {
    expect(defaultPaymentOptionKey({ options: [contado], defaultKey: "contado" })).toBeNull();
  });
});

describe("paymentOptionDetail", () => {
  it("names the installments and the due date", () => {
    expect(paymentOptionDetail(cuotas("cuotas-1", [2], 1))).toBe("Cuota 2 · vence 12/01");
    expect(paymentOptionDetail(cuotas("cuotas-2", [2, 3], 1))).toBe("Cuotas 2 y 3 · vence 12/01");
    expect(paymentOptionDetail(cuotas("cuotas-3", [1, 2, 3], 1))).toBe("Cuotas 1, 2 y 3 · vence 12/01");
    expect(paymentOptionDetail(contado)).toBe("Todas las cuotas juntas · vence 12/12");
  });
});

describe("formatArs", () => {
  it("formats pesos with two decimals", () => {
    expect(formatArs(131216.08).replace(/\s/g, " ")).toBe("$ 131.216,08");
  });
});

describe("paymentLinkErrorKind (S9)", () => {
  it("classifies the server errors", () => {
    expect(paymentLinkErrorKind({ status: 422, code: "lps_lookup_failed" })).toBe("renewal");
    expect(paymentLinkErrorKind({ status: 422, code: "insurer_not_supported" })).toBe("unsupported");
    expect(paymentLinkErrorKind({ status: 409, code: "payment_option_changed" })).toBe("changed");
    expect(paymentLinkErrorKind({ status: 502, code: "lps_unavailable" })).toBe("unavailable");
    expect(paymentLinkErrorKind(new Error("network"))).toBe("unavailable");
  });
});
