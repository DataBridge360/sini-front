import { describe, expect, it } from "vitest";
import { cleanChartText, isDniLabel, undotDniValue, undotLabeledDni } from "@/lib/gesti-text-clean";

describe("undotLabeledDni", () => {
  it("removes the dots of a DNI next to its label", () => {
    expect(undotLabeledDni("DNI: 93.468.728")).toBe("DNI: 93468728");
    expect(undotLabeledDni("D.N.I. N° 5.123.456, vence")).toBe("D.N.I. N° 5123456, vence");
    expect(undotLabeledDni("documento 30.111.222.")).toBe("documento 30111222.");
  });

  it("leaves numbers without a DNI label and amounts alone", () => {
    expect(undotLabeledDni("Suma asegurada 12.500.000")).toBe("Suma asegurada 12.500.000");
    expect(undotLabeledDni("documento por $ 1.500.000")).toBe("documento por $ 1.500.000");
  });
});

describe("undotDniValue / isDniLabel", () => {
  it("undots a bare dotted DNI only", () => {
    expect(undotDniValue("93.468.728")).toBe("93468728");
    expect(undotDniValue("$ 93.468.728")).toBe("$ 93.468.728");
    expect(isDniLabel("DNI")).toBe(true);
    expect(isDniLabel("N° de documento")).toBe(true);
    expect(isDniLabel("Póliza")).toBe(false);
  });
});

describe("cleanChartText", () => {
  it("strips ** from cells and fields and undots DNI columns and fields", () => {
    const table = cleanChartText({
      kind: "table" as const,
      title: "**Asegurados**",
      columns: ["Nombre", "DNI", "Prima"],
      rows: [["**Ana**", "93.468.728", "1.500.000"], ["Juan", null, 3]]
    });
    expect(table.title).toBe("Asegurados");
    expect(table.rows).toEqual([["Ana", "93468728", "1.500.000"], ["Juan", null, 3]]);

    const cards = cleanChartText({
      kind: "cards" as const,
      title: "Datos",
      cards: [{ title: "**Ana Pérez**", fields: [{ label: "DNI", value: "93.468.728" }, { label: "Suma", value: "1.500.000" }] }]
    });
    expect(cards.cards?.[0]).toEqual({
      title: "Ana Pérez",
      subtitle: undefined,
      badge: undefined,
      fields: [{ label: "DNI", value: "93468728" }, { label: "Suma", value: "1.500.000" }]
    });
  });
});
