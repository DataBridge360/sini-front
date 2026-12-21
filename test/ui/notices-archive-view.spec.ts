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
    expect(html).not.toContain("Archivado");
  });
});
