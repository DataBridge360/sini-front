import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Notice } from "@/lib/api";
import {
  activeNotices,
  canArchiveNotice,
  countUrgentNotices,
  EMPTY_NOTICE_FILTERS,
  isNoticeArchived,
  isNoticeOnBoard,
  matchesNoticeFilters
} from "@/lib/notices";

// Datos mock: "hoy" fijo en el 21/12/2026.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 21, 12, 0, 0));
});
afterEach(() => vi.useRealTimers());

function notice(overrides: Partial<Notice> = {}): Notice {
  return {
    id: "n1",
    due_date: "2026-09-10",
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
      id: "p1",
      policy_number: "8435084",
      branch: "Automotor",
      vehicle_plate: "AB123CD",
      clients: { id: "c1", full_name: "Juan Pérez", phone: null, email: null, notes: null },
      insurance_companies: { id: "co1", name: "La Perseverancia" }
    },
    ...overrides
  };
}

const archived = (overrides: Partial<Notice> = {}) =>
  notice({ archived_at: "2026-12-20T10:00:00.000Z", archived_by: { id: "u1", full_name: "Ana" }, ...overrides });

const search = (term: string) => ({ ...EMPTY_NOTICE_FILTERS, search: term });
const board = (notices: Notice[], term = "") =>
  notices.filter((item) => isNoticeOnBoard(item, search(term)) && matchesNoticeFilters(item, search(term)));

describe("avisos archivados", () => {
  it("un impago viejo sin archivar sigue en el tablero", () => {
    expect(board([notice()])).toHaveLength(1);
  });

  it("un archivado no aparece en el tablero sin búsqueda", () => {
    expect(board([archived()])).toEqual([]);
  });

  it("un archivado aparece al buscarlo por asegurado, póliza o patente", () => {
    const list = [archived(), notice({ id: "n2", policies: { ...notice().policies!, clients: { id: "c2", full_name: "María Gómez", phone: null, email: null, notes: null }, policy_number: "111", vehicle_plate: null } })];
    expect(board(list, "pérez").map((item) => item.id)).toEqual(["n1"]);
    expect(board(list, "8435084").map((item) => item.id)).toEqual(["n1"]);
    expect(board(list, "ab123").map((item) => item.id)).toEqual(["n1"]);
  });

  it("solo espacios en el buscador no cuenta como búsqueda", () => {
    expect(board([archived()], "   ")).toEqual([]);
  });

  it("un archivado buscado aparece aunque esté fuera de la ventana del tablero", () => {
    const old = archived({ status: "pagado", due_date: "2026-01-10" });
    expect(isNoticeOnBoard(old, search("juan"))).toBe(true);
  });

  it("solo se archiva lo impago y lo que no está archivado", () => {
    expect(canArchiveNotice(notice({ status: "avisar" }))).toBe(true);
    expect(canArchiveNotice(notice({ status: "avisado" }))).toBe(true);
    expect(canArchiveNotice(notice({ status: "pagado" }))).toBe(false);
    expect(canArchiveNotice(archived())).toBe(false);
  });

  it("el dashboard y el contador de urgentes no cuentan archivados", () => {
    const list = [notice(), archived({ id: "n2" })];
    expect(activeNotices(list).map((item) => item.id)).toEqual(["n1"]);
    expect(countUrgentNotices(list)).toBe(1);
    expect(isNoticeArchived(list[1]!)).toBe(true);
  });

  it("activeNotices devuelve la misma lista si no hay archivados", () => {
    const list = [notice()];
    expect(activeNotices(list)).toBe(list);
  });
});
