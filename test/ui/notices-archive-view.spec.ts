import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Notice } from "@/lib/api";
import { NoticesView } from "@/components/views/notices-view";

// Tablero con datos mock: un impago normal y uno archivado.
function notice(id: string, name: string, overrides: Partial<Notice> = {}): Notice {
  return {
    id,
    due_date: "2026-10-01",
    status: "avisado",
    paid_interval_months: null,
    notified_at: null,
    payment_processed_at: null,
    notified_by: null,
    payment_processed_by: null,
    archived_at: null,
    archived_by: null,
    notes: [],
    policies: {
      id: `p-${id}`,
      policy_number: `N${id}`,
      branch: "Automotor",
      vehicle_plate: null,
      clients: { id: `c-${id}`, full_name: name, phone: null, email: null, notes: null },
      insurance_companies: { id: "co1", name: "Federación Patronal" }
    },
    ...overrides
  };
}

const noop = () => undefined;
const asyncNoop = async () => undefined;

function render(notices: Notice[]) {
  return renderToStaticMarkup(
    createElement(NoticesView, {
      notices,
      companies: [],
      isLoading: false,
      markingNoticeId: null,
      payingNoticeId: null,
      revertingNoticeId: null,
      archivingNoticeId: null,
      error: null,
      noteApi: {
        currentUserId: "u1",
        currentUserName: "Lucas",
        addNote: asyncNoop,
        deleteNote: asyncNoop
      } as never,
      common: {} as never,
      onNotified: noop,
      onNotifiedAsync: asyncNoop,
      onRevert: noop,
      onArchive: noop,
      onUnarchive: noop,
      onPay: asyncNoop,
      onViewPolicy: noop,
      onRenewPolicy: asyncNoop
    })
  );
}

describe("NoticesView con archivados", () => {
  it("sin búsqueda muestra el impago normal y oculta el archivado", () => {
    const html = render([
      notice("1", "Juan Pérez"),
      notice("2", "María Gómez", { archived_at: "2026-12-20T10:00:00.000Z" })
    ]);
    expect(html).toContain("Juan Pérez");
    expect(html).not.toContain("María Gómez");
    expect(html).toContain("1 avisos");
    expect(html).not.toContain(">Archivado<");
  });

  it("muestra el acceso a Archivados con la cantidad", () => {
    const html = render([
      notice("1", "Juan Pérez"),
      notice("2", "María Gómez", { archived_at: "2026-12-20T10:00:00.000Z" })
    ]);
    expect(html).toContain("Archivados (1)");
  });

  it("ofrece Archivar por impago en la tarjeta de un impago vencido", () => {
    const html = render([notice("1", "Juan Pérez", { due_date: "2026-01-10" })]);
    expect(html).toContain("Archivar por impago");
  });

  it("no ofrece archivar en la tarjeta de un aviso que todavía no venció ni en uno pagado", () => {
    const future = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    const html = render([
      notice("1", "Juan Pérez", { due_date: future }),
      notice("2", "María Gómez", { status: "pagado", due_date: future })
    ]);
    expect(html).not.toContain("Archivar por impago");
  });
});
