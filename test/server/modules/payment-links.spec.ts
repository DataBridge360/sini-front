import { describe, expect, it } from "vitest";
import { isPerseveranciaInsurer } from "@/lib/payment-links";
import {
  LpsClient,
  LpsLookupError,
  buildPaymentOptions,
  isLpsPaymentUrl,
  type LpsPolicyEntry,
  type LpsSearchResponse
} from "@/server/modules/payment-links/lps";
import { PaymentLinksService } from "@/server/modules/payment-links/service";
import type { SupabaseService } from "@/server/core/supabase";

// Fixtures con la forma real de /buscar_cuotas (montos de una póliza de prueba, datos personales falsos).
function entry(overrides: Record<string, unknown> = {}, cuotas: unknown = []): LpsPolicyEntry {
  return {
    SeccionBase: "0",
    PolizaBase: "0",
    Seccion: "AUTOMOTORES",
    Poliza: "8398210",
    InicioVigencia: "2026-06-12",
    FinVigencia: "2027-06-12",
    Suplemento: "4",
    moneda: "",
    Productor: "999",
    CodigoTomador: "111",
    Tomador: "PEREZ JUAN",
    Cuotas: cuotas,
    ...overrides
  } as LpsPolicyEntry;
}
const cuota = (NroCuota: string, Saldo: string, Estado = "A Vencer", Vencimiento = "2027-01-12") => ({
  NroCuota,
  Vencimiento,
  Estado,
  Importe: Saldo,
  NroCupon: NroCuota === "0" ? "0" : `2242708${NroCuota}`,
  Saldo,
  Endoso: "4414632"
});
const WITH_CONTADO: LpsSearchResponse = {
  errores: [],
  datos: [
    entry({}, [
      cuota("0", "131216.08", "Contado", "2026-12-12"),
      cuota("1", "46848.03", "Vencida", "2026-12-12"),
      cuota("2", "46856.00"),
      cuota("3", "46856.00", "A Vencer", "2027-02-12")
    ])
  ]
};
const EXPECTED = { sectionName: "AUTOMOTORES", policyNumber: "8398210" };

describe("buildPaymentOptions", () => {
  it("offers cumulative installments first, contado last, and defaults to one installment", () => {
    const result = buildPaymentOptions(WITH_CONTADO, EXPECTED);
    expect(result.options.map((option) => [option.key, option.kind, option.installments, option.total])).toEqual([
      ["cuotas-1", "cuotas", [1], 46848.03],
      ["cuotas-2", "cuotas", [1, 2], 93704.03],
      ["cuotas-3", "cuotas", [1, 2, 3], 140560.03],
      ["contado", "contado", [0], 131216.08]
    ]);
    expect(result.defaultKey).toBe("cuotas-1");
  });

  it("ignores installments with no balance", () => {
    const response: LpsSearchResponse = {
      errores: [],
      datos: [entry({}, [cuota("1", "0.00", "Pagada"), cuota("2", "100.50"), cuota("3", "100.50")])]
    };
    const result = buildPaymentOptions(response, EXPECTED);
    expect(result.options.map((option) => option.installments)).toEqual([[2], [2, 3]]);
  });

  it("accepts Cuotas as an object and a policy number with leading zeros", () => {
    const response: LpsSearchResponse = {
      errores: [],
      datos: [entry({}, { a: cuota("3", "72717.00") } as never)]
    };
    const result = buildPaymentOptions(response, { sectionName: "AUTOMOTORES", policyNumber: "08398210" });
    expect(result.options).toHaveLength(1);
    expect(result.options[0]).toMatchObject({ key: "cuotas-1", installments: [3], total: 72717 });
  });

  it("rejects an LPS error (renewed or paid-up policy)", () => {
    expect(() =>
      buildPaymentOptions({ errores: ["No se encontraron cuotas para este documento/póliza"], datos: [] }, EXPECTED)
    ).toThrow(LpsLookupError);
  });

  it("never mixes policies: a different number or section is rejected", () => {
    expect(() =>
      buildPaymentOptions({ errores: [], datos: [entry({ Poliza: "8398211" }, [cuota("1", "10")])] }, EXPECTED)
    ).toThrow(LpsLookupError);
    expect(() =>
      buildPaymentOptions({ errores: [], datos: [entry({ Seccion: "MOTOVEHICULOS" }, [cuota("1", "10")])] }, EXPECTED)
    ).toThrow(LpsLookupError);
  });

  it("rejects ambiguous results (two matching entries, e.g. a renewal) and foreign currency", () => {
    const twice: LpsSearchResponse = {
      errores: [],
      datos: [entry({}, [cuota("1", "10")]), entry({ Suplemento: "5" }, [cuota("1", "12")])]
    };
    expect(() => buildPaymentOptions(twice, EXPECTED)).toThrow(LpsLookupError);
    expect(() =>
      buildPaymentOptions({ errores: [], datos: [entry({ moneda: "D" }, [cuota("1", "10")])] }, EXPECTED)
    ).toThrow(LpsLookupError);
  });

  it("rejects a policy with nothing to pay", () => {
    expect(() => buildPaymentOptions({ errores: [], datos: [entry({}, [cuota("1", "0")])] }, EXPECTED)).toThrow(
      LpsLookupError
    );
  });
});

describe("isLpsPaymentUrl / isPerseveranciaInsurer", () => {
  it("accepts only LPS ir-a-pagar links", () => {
    expect(isLpsPaymentUrl("https://pago-poliza.lps.com.ar/ir-a-pagar/TkRjbWJudkpVeUd4R3l4Y1ZXekF1QT09")).toBe(true);
    expect(isLpsPaymentUrl("http://pago-poliza.lps.com.ar/ir-a-pagar/abc")).toBe(false);
    expect(isLpsPaymentUrl("https://evil.example/ir-a-pagar/abc")).toBe(false);
    expect(isLpsPaymentUrl("https://pago-poliza.lps.com.ar/ir-a-pagar/abc?x=<script>")).toBe(false);
  });

  it("recognizes La Perseverancia only", () => {
    expect(isPerseveranciaInsurer("La Perseverancia")).toBe(true);
    expect(isPerseveranciaInsurer("LA PERSEVERANCIA SEGUROS")).toBe(true);
    expect(isPerseveranciaInsurer("BBVA")).toBe(false);
    expect(isPerseveranciaInsurer(null)).toBe(false);
  });
});

// ---- LpsClient + service with a fake LPS server ----

const PAGE = `<select id="seccion"><option value="4">AUTOMOTORES</option><option value="18">MOTOVEHICULOS</option></select>
<input type="hidden" name="token" value="tok-123" id='token-buscar-cuotas'/>`;
const LINK = "https://pago-poliza.lps.com.ar/ir-a-pagar/N1RvZVBkdkV4SExWcVA2Slo4NUxPdz09";

function fakeLps(search: LpsSearchResponse, pay: unknown = { errores: [], datos: { enlace: LINK } }) {
  const requests: Array<{ url: string; form: FormData | undefined; cookie: string | null }> = [];
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    requests.push({ url, form: init?.body as FormData | undefined, cookie: headers.get("cookie") });
    if (url.endsWith("/buscar_cuotas")) return Response.json(search);
    if (url.endsWith("/pagar")) return Response.json(pay);
    return new Response(PAGE, { headers: { "set-cookie": "lps_session=abc; path=/; httponly" } });
  };
  return { client: new LpsClient(fetchImpl as typeof fetch), requests };
}

function fakeSupabase(policy: unknown) {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const make = (): unknown =>
    new Proxy(
      {},
      {
        get(_t, property) {
          if (property === "then") {
            return (resolve: (value: unknown) => void) => resolve({ data: policy, error: null });
          }
          return (...args: unknown[]) => {
            calls.push({ method: String(property), args });
            return make();
          };
        }
      }
    );
  return { supabase: { admin: make() } as unknown as SupabaseService, calls };
}

const POLICY = {
  id: "11111111-1111-4111-8111-111111111111",
  policy_number: "8398210",
  branch: "Automotores",
  is_active: true,
  insurance_companies: { name: "La Perseverancia" }
};

describe("PaymentLinksService", () => {
  it("scopes the policy to the organization and returns options from LPS", async () => {
    const { supabase, calls } = fakeSupabase(POLICY);
    const { client, requests } = fakeLps(WITH_CONTADO);
    const result = await new PaymentLinksService(supabase, client).getOptions("org-1", POLICY.id);
    expect(calls).toContainEqual({ method: "eq", args: ["organization_id", "org-1"] });
    expect(calls).toContainEqual({ method: "eq", args: ["id", POLICY.id] });
    // policies has no deleted_at column (only notices do): filtering on it made the real query fail.
    expect(calls.some((call) => call.args[0] === "deleted_at")).toBe(false);
    expect(result.policyNumber).toBe("8398210");
    expect(result.defaultKey).toBe("cuotas-1");
    const searchForm = requests.find((r) => r.url.endsWith("/buscar_cuotas"))!;
    expect(searchForm.form?.get("seccion")).toBe("4");
    expect(searchForm.form?.get("poliza")).toBe("8398210");
    expect(searchForm.form?.get("_token")).toBe("tok-123");
    expect(searchForm.cookie).toContain("lps_session=abc");
  });

  it("refuses policies from other insurers without calling LPS", async () => {
    const { supabase } = fakeSupabase({ ...POLICY, insurance_companies: { name: "BBVA" } });
    const { client, requests } = fakeLps(WITH_CONTADO);
    await expect(new PaymentLinksService(supabase, client).getOptions("org-1", POLICY.id)).rejects.toMatchObject({
      status: 422
    });
    expect(requests).toHaveLength(0);
  });

  it("maps an LPS lookup failure to the renewal message", async () => {
    const { supabase } = fakeSupabase(POLICY);
    const { client } = fakeLps({ errores: ["No se encontraron cuotas para este documento/póliza"], datos: [] });
    await expect(new PaymentLinksService(supabase, client).getOptions("org-1", POLICY.id)).rejects.toMatchObject({
      status: 422,
      body: { code: "lps_lookup_failed" }
    });
  });

  it("creates the link from server-picked installments of the same policy", async () => {
    const { supabase } = fakeSupabase(POLICY);
    const { client, requests } = fakeLps(WITH_CONTADO);
    const result = await new PaymentLinksService(supabase, client).createLink("org-1", POLICY.id, {
      optionKey: "cuotas-2",
      expectedTotal: 93704.03
    });
    expect(result).toMatchObject({ url: LINK, total: 93704.03, optionKey: "cuotas-2", policyNumber: "8398210" });
    const pay = requests.find((r) => r.url.endsWith("/pagar"))!.form!;
    expect(pay.get("nro_poliza")).toBe("8398210");
    expect(pay.get("rama")).toBe("4");
    expect(pay.get("metodo_pago")).toBe("mp");
    expect(pay.get("asegurado")).toBe("111");
    expect(pay.get("cuotas[0][nro_cuota]")).toBe("1");
    expect(pay.get("cuotas[1][nro_cuota]")).toBe("2");
    expect(pay.get("cuotas[2][nro_cuota]")).toBeNull();
  });

  it("refuses to create a link when the total changed since the user saw it", async () => {
    const { supabase } = fakeSupabase(POLICY);
    const { client, requests } = fakeLps(WITH_CONTADO);
    await expect(
      new PaymentLinksService(supabase, client).createLink("org-1", POLICY.id, {
        optionKey: "cuotas-2",
        expectedTotal: 90000
      })
    ).rejects.toMatchObject({ status: 409 });
    expect(requests.some((r) => r.url.endsWith("/pagar"))).toBe(false);
  });

  it("rejects an unknown option and a malformed link", async () => {
    const { supabase } = fakeSupabase(POLICY);
    const service = new PaymentLinksService(supabase, fakeLps(WITH_CONTADO).client);
    await expect(service.createLink("org-1", POLICY.id, { optionKey: "cuotas-9", expectedTotal: 1 })).rejects.toMatchObject({
      status: 409
    });
    const bad = new PaymentLinksService(
      supabase,
      fakeLps(WITH_CONTADO, { errores: [], datos: { enlace: "https://evil.example/x" } }).client
    );
    await expect(bad.createLink("org-1", POLICY.id, { optionKey: "cuotas-1", expectedTotal: 46848.03 })).rejects.toMatchObject({
      status: 502
    });
  });
});
