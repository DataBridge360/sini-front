import { describe, expect, it } from "vitest";
import { noticeDialogKey } from "@/lib/notices";

// The notices view renders its dialogs as keyed siblings of one container. Two
// siblings sharing a key make React lose track of one of them: the payment
// dialog opened from the detail of the same notice stayed in the DOM after
// paying, stuck on "Registrando..." and covering the page.
describe("noticeDialogKey", () => {
  const one = [{ id: "0a4747f4-a028-433a-9f00-d784fdff78a0" }];
  const two = [{ id: "n-1" }, { id: "n-2" }];

  it("never repeats a key between dialogs open on the same notice", () => {
    const keys = [noticeDialogKey("pay", one), noticeDialogKey("detail", one), noticeDialogKey("notify", one)];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("never repeats a key between dialogs open on the same group of notices", () => {
    const keys = [noticeDialogKey("detail", two), noticeDialogKey("notify", two)];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("gives each closed dialog its own stable key", () => {
    const closed = [noticeDialogKey("pay", null), noticeDialogKey("detail", null), noticeDialogKey("notify", null)];
    expect(new Set(closed).size).toBe(closed.length);
    expect(noticeDialogKey("pay", null)).toBe(noticeDialogKey("pay", null));
  });

  it("changes the key when the dialog opens on another notice", () => {
    expect(noticeDialogKey("pay", one)).not.toBe(noticeDialogKey("pay", [{ id: "other" }]));
    expect(noticeDialogKey("detail", two)).not.toBe(noticeDialogKey("detail", [{ id: "n-1" }]));
    expect(noticeDialogKey("pay", one)).not.toBe(noticeDialogKey("pay", null));
  });
});
