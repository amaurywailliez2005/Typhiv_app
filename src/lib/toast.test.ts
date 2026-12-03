import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdToast, releaseToast, toast, TOAST_MS, useStore } from "../store";

describe("messages temporaires", () => {
  beforeEach(() => { vi.useFakeTimers(); useStore.setState({ toasts: [] }); });
  afterEach(() => vi.useRealTimers());

  it("disparaissent seuls après 5 secondes", () => {
    toast("success", "Enregistré");
    expect(useStore.getState().toasts).toHaveLength(1);
    vi.advanceTimersByTime(TOAST_MS - 100);
    expect(useStore.getState().toasts).toHaveLength(1);
    vi.advanceTimersByTime(200);
    expect(useStore.getState().toasts).toHaveLength(0);
  });

  it("restent tant que la souris les survole, puis partent peu après", () => {
    toast("info", "Lisez-moi");
    const id = useStore.getState().toasts[0]!.id;
    holdToast(id);
    vi.advanceTimersByTime(60_000);
    expect(useStore.getState().toasts).toHaveLength(1);
    releaseToast(id);
    vi.advanceTimersByTime(2100);
    expect(useStore.getState().toasts).toHaveLength(0);
  });
});
