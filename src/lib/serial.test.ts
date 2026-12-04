import { describe, expect, it } from "vitest";
import { makeSerial } from "./serial";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("file d'attente par clé", () => {
  it("une écriture lente puis une rapide sur le même fichier arrivent dans l'ordre d'appel", async () => {
    const serial = makeSerial();
    const disk: string[] = [];
    const a = serial("f", async () => { await wait(30); disk.push("v1"); });
    const b = serial("f", async () => { await wait(1); disk.push("v2"); });
    await Promise.all([a, b]);
    expect(disk).toEqual(["v1", "v2"]);
  });

  it("deux fichiers différents ne s'attendent pas", async () => {
    const serial = makeSerial();
    const order: string[] = [];
    const a = serial("a", async () => { await wait(30); order.push("a"); });
    const b = serial("b", async () => { await wait(1); order.push("b"); });
    await Promise.all([a, b]);
    expect(order).toEqual(["b", "a"]);
  });

  it("un échec ne bloque pas la suite et reste visible pour l'appelant", async () => {
    const serial = makeSerial();
    const a = serial("f", async () => { throw new Error("disque plein"); });
    const b = serial("f", async () => "ok");
    await expect(a).rejects.toThrow("disque plein");
    await expect(b).resolves.toBe("ok");
  });
});
