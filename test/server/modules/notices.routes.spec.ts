import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthUser, OrganizationContext } from "@/server/core/context";
import { MemoryRateLimiter } from "@/server/core/rate-limit";
import { createApiHandler } from "@/server/core/router";
import type { SupabaseService } from "@/server/core/supabase";

const USER: AuthUser = {
  id: "user-1",
  email: "ana@example.com",
  fullName: "Ana",
  avatarUrl: null,
  platformRole: "user"
};
const ORGANIZATION: OrganizationContext = {
  id: "org-1",
  slug: "norte",
  displayName: "Norte",
  primaryColor: null,
  secondaryColor: null,
  role: "productor"
};

// Query builder falso: cada método encadena y el await final devuelve el próximo resultado encolado.
const results: Array<{ data?: unknown; error?: unknown; count?: number }> = [];
const calls: Array<{ method: string; args: unknown[] }> = [];

function builder() {
  const proxy: unknown = new Proxy(
    {},
    {
      get(_target, property) {
        if (property === "then") {
          const next = results.shift() ?? { data: null, error: null };
          return (resolve: (value: unknown) => void) => resolve({ error: null, ...next });
        }
        return (...args: unknown[]) => {
          calls.push({ method: String(property), args });
          return proxy;
        };
      }
    }
  );
  return proxy;
}

vi.mock("@/server/core/supabase", () => ({
  getSupabase: () => ({ admin: { from: () => builder() } }) as unknown as SupabaseService
}));
const rpcResults: Array<{ data?: unknown; error?: unknown }> = [];
const rpcCalls: Array<{ name: string; args: unknown }> = [];

vi.mock("@/server/core/supabase", () => ({
  getSupabase: () =>
    ({
      admin: {
        from: () => builder(),
        rpc: async (name: string, args: unknown) => {
          rpcCalls.push({ name, args });
          return { error: null, ...(rpcResults.shift() ?? { data: null }) };
        }
      }
    }) as unknown as SupabaseService
}));

const { noticesRoutes } = await import("@/server/modules/notices/routes");

function setup() {
  return createApiHandler(noticesRoutes, {
    basePath: "/api/v1",
    authenticate: async () => USER,
    resolveOrganization: async () => ORGANIZATION,
    rateLimiter: new MemoryRateLimiter()
  });
}

function call(path: string, init: RequestInit = {}) {
  return new Request(`https://norte.sinipro.com/api/v1${path}`, init);
}

function json(method: string, path: string, body: unknown) {
  return call(path, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
}

beforeEach(() => {
  results.length = 0;
  calls.length = 0;
  rpcResults.length = 0;
  rpcCalls.length = 0;
});

const DEFAULT = { limit: 300, ttlMs: 60_000 };
const NOTICE_ID = "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b";
const NOTE_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

describe("noticesRoutes table", () => {
  it("matches the Nest NoticesController (AuthGuard + OrganizationGuard at class level)", () => {
    expect(noticesRoutes.map((r) => [r.method, r.path, r.access, r.rateLimit])).toEqual([
      ["GET", "/notices", "organization", DEFAULT], // @Get()
      ["PATCH", "/notices/:id/notified", "organization", DEFAULT], // @Patch(":id/notified")
      ["PATCH", "/notices/:id/pay", "organization", DEFAULT], // @Patch(":id/pay")
      ["PATCH", "/notices/:id/revert", "organization", DEFAULT], // @Patch(":id/revert")
      ["PATCH", "/notices/:id/archive", "organization", DEFAULT],
      ["PATCH", "/notices/:id/unarchive", "organization", DEFAULT],
      ["POST", "/notices/:id/notes", "organization", DEFAULT], // @Post(":id/notes")
      ["DELETE", "/notices/:id/notes/:noteId", "organization", DEFAULT] // @Delete(":id/notes/:noteId")
    ]);
  });
});

describe("notices handlers", () => {
  it("reads only the requested notices with ?ids= under the same organization scope", async () => {
    results.push({ data: [{ id: NOTICE_ID, due_date: "2026-01-02" }] });
    const response = await setup()(call(`/notices?ids=${NOTICE_ID}`));

    expect(response.status).toBe(200);
    expect(calls).toContainEqual({ method: "in", args: ["id", [NOTICE_ID]] });
    expect(calls).toContainEqual({ method: "eq", args: ["organization_id", "org-1"] });
    expect(calls).toContainEqual({ method: "is", args: ["deleted_at", null] });
  });

  it("rejects a malformed or oversized ids filter", async () => {
    expect((await setup()(call("/notices?ids=not-a-uuid"))).status).toBe(400);
    const tooMany = Array.from({ length: 21 }, () => NOTICE_ID).join(",");
    expect((await setup()(call(`/notices?ids=${tooMany}`))).status).toBe(400);
  });

  it("sets X-Next-Cursor from the last due_date/id when the page is full", async () => {
    results.push({ data: [{ id: NOTICE_ID, due_date: "2026-01-02" }] });
    const response = await setup()(call("/notices?limit=1&status=avisar"));

    expect(response.status).toBe(200);
    const cursor = response.headers.get("X-Next-Cursor") as string;
    expect(JSON.parse(Buffer.from(cursor, "base64url").toString())).toEqual({
      due_date: "2026-01-02",
      id: NOTICE_ID
    });
    expect(calls).toContainEqual({ method: "eq", args: ["status", "avisar"] });
  });

  it("rejects an unknown status", async () => {
    const response = await setup()(call("/notices?status=nope"));
    expect(response.status).toBe(400);
  });

  it("404 Notice not found when the notice is outside the organization", async () => {
    results.push({ data: null });
    const response = await setup()(call(`/notices/${NOTICE_ID}/notified`, { method: "PATCH" }));
    expect(response.status).toBe(404);
    expect((await response.json()).message).toBe("Notice not found");
  });

  it("pay calls the RPC scoped to the organization and returns the first row", async () => {
    results.push({ data: { id: NOTICE_ID } });
    rpcResults.push({ data: [{ id: "paid" }, { id: "next" }] });
    const response = await setup()(json("PATCH", `/notices/${NOTICE_ID}/pay`, { paymentIntervalMonths: "3" }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: "paid" });
    expect(rpcCalls).toEqual([
      {
        name: "process_policy_notice_payment",
        args: {
          p_notice_id: NOTICE_ID,
          p_interval_months: 3,
          p_processed_by_user_id: "user-1",
          p_organization_id: "org-1"
        }
      }
    ]);
  });

  it("pay clears the archive of that notice only, scoped to the organization", async () => {
    results.push({ data: { id: NOTICE_ID } });
    rpcResults.push({ data: [{ id: "paid" }] });
    const response = await setup()(json("PATCH", `/notices/${NOTICE_ID}/pay`, {}));

    expect(response.status).toBe(200);
    expect(calls).toContainEqual({ method: "update", args: [{ archived_at: null, archived_by_user_id: null }] });
    expect(calls).toContainEqual({ method: "not", args: ["archived_at", "is", null] });
  });

  it("archive stamps who and when on an unpaid notice and returns the full row", async () => {
    results.push(
      { data: { id: NOTICE_ID, status: "avisado", archived_at: null } },
      { data: { id: NOTICE_ID, status: "avisado", archived_at: "2026-12-21T14:00:00.000Z" } }
    );
    const response = await setup()(json("PATCH", `/notices/${NOTICE_ID}/archive`, {}));

    expect(response.status).toBe(200);
    expect((await response.json()).archived_at).toBe("2026-12-21T14:00:00.000Z");
    const update = calls.find((entry) => entry.method === "update");
    expect(update?.args[0]).toMatchObject({ archived_by_user_id: "user-1" });
    expect(typeof (update?.args[0] as { archived_at?: unknown }).archived_at).toBe("string");
    expect(calls).toContainEqual({ method: "eq", args: ["organization_id", "org-1"] });
    expect(calls).toContainEqual({ method: "is", args: ["archived_at", null] });
    expect(calls).toContainEqual({ method: "neq", args: ["status", "pagado"] });
  });

  it("archive returns an already archived notice untouched (no second update)", async () => {
    const archived = { id: NOTICE_ID, status: "avisar", archived_at: "2026-12-01T10:00:00.000Z" };
    results.push({ data: archived });
    const response = await setup()(json("PATCH", `/notices/${NOTICE_ID}/archive`, {}));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(archived);
    expect(calls.some((entry) => entry.method === "update")).toBe(false);
  });

  it("archive rejects a paid notice with a readable message", async () => {
    results.push({ data: { id: NOTICE_ID, status: "pagado", archived_at: null } });
    const response = await setup()(json("PATCH", `/notices/${NOTICE_ID}/archive`, {}));

    expect(response.status).toBe(400);
    expect((await response.json()).message).toBe("Un aviso pagado no se puede archivar.");
    expect(calls.some((entry) => entry.method === "update")).toBe(false);
  });

  it("archive answers 404 for a notice outside the organization", async () => {
    results.push({ data: null });
    const response = await setup()(json("PATCH", `/notices/${NOTICE_ID}/archive`, {}));
    expect(response.status).toBe(404);
    expect((await response.json()).message).toBe("Notice not found");
  });

  it("unarchive clears both columns and returns the notice", async () => {
    results.push(
      { data: { id: NOTICE_ID, status: "avisado", archived_at: "2026-12-01T10:00:00.000Z" } },
      { data: { id: NOTICE_ID, status: "avisado", archived_at: null } }
    );
    const response = await setup()(json("PATCH", `/notices/${NOTICE_ID}/unarchive`, {}));

    expect(response.status).toBe(200);
    expect((await response.json()).archived_at).toBeNull();
    expect(calls).toContainEqual({ method: "update", args: [{ archived_at: null, archived_by_user_id: null }] });
  });

  it("unarchive on a notice that is not archived changes nothing", async () => {
    results.push({ data: { id: NOTICE_ID, status: "avisar", archived_at: null } });
    const response = await setup()(json("PATCH", `/notices/${NOTICE_ID}/unarchive`, {}));
    expect(response.status).toBe(200);
    expect(calls.some((entry) => entry.method === "update")).toBe(false);
  });

  it("POST notes answers 201 and validates the note", async () => {
    results.push({ data: { id: NOTICE_ID } }, { data: { id: "note-1" } });
    const created = await setup()(json("POST", `/notices/${NOTICE_ID}/notes`, { note: "  hola  " }));
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ id: "note-1" });

    const invalid = await setup()(json("POST", `/notices/${NOTICE_ID}/notes`, { note: "   " }));
    expect(invalid.status).toBe(400);
  });

  it("DELETE note: 404 Note not found, then { ok: true }", async () => {
    results.push({ data: { id: NOTICE_ID } }, { data: null });
    const missing = await setup()(call(`/notices/${NOTICE_ID}/notes/${NOTE_ID}`, { method: "DELETE" }));
    expect(missing.status).toBe(404);
    expect((await missing.json()).message).toBe("Note not found");

    results.push({ data: { id: NOTICE_ID } }, { data: { id: "n1" } });
    const ok = await setup()(call(`/notices/${NOTICE_ID}/notes/${NOTE_ID}`, { method: "DELETE" }));
    expect(await ok.json()).toEqual({ ok: true });
  });

  // S4: los ids se validan como UUID antes de leer el body o tocar la base.
  it.each([
    ["PATCH", "/notices/not-a-uuid/notified"],
    ["PATCH", "/notices/not-a-uuid/pay"],
    ["PATCH", "/notices/not-a-uuid/revert"],
    ["PATCH", "/notices/not-a-uuid/archive"],
    ["PATCH", "/notices/not-a-uuid/unarchive"],
    ["POST", "/notices/not-a-uuid/notes"],
    ["DELETE", "/notices/not-a-uuid/notes/" + NOTE_ID],
    ["DELETE", `/notices/${NOTICE_ID}/notes/not-a-uuid`]
  ])("%s %s answers 400 uuid-expected without reading the body or querying", async (method, path) => {
    const response = await setup()(
      call(path, { method, headers: { "content-type": "application/json" }, body: method === "DELETE" ? null : "{not json" })
    );
    expect(response.status).toBe(400);
    expect((await response.json()).message).toBe("Validation failed (uuid is expected)");
    expect(calls).toEqual([]);
    expect(rpcCalls).toEqual([]);
  });
});
