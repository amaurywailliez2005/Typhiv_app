import { describe, expect, it } from "vitest";
import { isDue, makeSchedule } from "./schedule";

const MIN = 60_000;

/** Ancienne règle (avant correction) : « la minute courante est un multiple de N ». */
const oldRule = (now: number, minutes: number) => Math.floor(now / MIN) % minutes === 0;

/** Simule des vérifications toutes les ~60 s, chacune légèrement en retard (minuterie du moteur web). */
function ticks(from: number, count: number, lateMs: (i: number) => number): number[] {
  const out: number[] = [];
  let t = from;
  for (let i = 0; i < count; i++) {
    t += MIN + lateMs(i);
    out.push(t);
  }
  return out;
}

describe("tâches périodiques", () => {
  it("isDue : intervalle écoulé ou non", () => {
    expect(isDue(0, 10 * MIN - 1, 10 * MIN)).toBe(false);
    expect(isDue(0, 10 * MIN, 10 * MIN)).toBe(true);
    expect(isDue(0, 25 * MIN, 10 * MIN)).toBe(true);
  });

  it("isDue : intervalle nul, négatif ou invalide = jamais", () => {
    for (const every of [0, -5, Number.NaN]) expect(isDue(0, 1e12, every)).toBe(false);
  });

  it("isDue : une horloge qui recule ne bloque pas la tâche pour toujours", () => {
    expect(isDue(5_000_000, 1_000, 10 * MIN)).toBe(true);
  });

  it("l'ancienne règle sautait des sauvegardes quand la minuterie prenait du retard (preuve du bug)", () => {
    // 2 h de vérifications, chacune 1,5 s en retard : la minute « multiple de 10 » finit par être sautée.
    const times = ticks(0, 120, () => 1_500);
    const fired = times.filter((t) => oldRule(t, 10)).length;
    const minutesCovered = Math.floor(times[times.length - 1]! / MIN);
    expect(fired).toBeLessThan(Math.floor(minutesCovered / 10));
  });

  it("la nouvelle règle ne saute aucun passage, même avec des retards irréguliers", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      let x = seed;
      const rand = () => ((x = (x * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
      const s = makeSchedule(0);
      let runs = 0;
      let lastRun = 0;
      // Retards de 0 à 20 s, et de temps en temps une « mise en veille » de 45 min.
      const times = ticks(0, 600, () => (rand() < 0.01 ? 45 * MIN : rand() * 20_000));
      for (const t of times) {
        if (s.due("p", t, 10 * MIN)) {
          // Jamais plus souvent que l'intervalle…
          if (runs > 0) expect(t - lastRun).toBeGreaterThanOrEqual(10 * MIN);
          s.done("p", t);
          lastRun = t;
          runs++;
        }
        // …et jamais plus de 10 min + un tick (en retard) sans passage, sauf pendant une mise en veille.
        if (t - lastRun > 10 * MIN + MIN + 20_000) {
          const prev = times[times.indexOf(t) - 1] ?? 0;
          expect(t - prev, "seule une mise en veille peut expliquer un si long silence").toBeGreaterThan(20 * MIN);
        }
      }
      expect(runs).toBeGreaterThan(30);
    }
  });

  it("la première exécution a lieu un intervalle après le départ, puis chaque projet a son propre rythme", () => {
    const s = makeSchedule(1_000);
    expect(s.due("a", 1_000 + 9 * MIN, 10 * MIN)).toBe(false);
    expect(s.due("a", 1_000 + 10 * MIN, 10 * MIN)).toBe(true);
    s.done("a", 1_000 + 10 * MIN);
    expect(s.due("a", 1_000 + 11 * MIN, 10 * MIN)).toBe(false);
    expect(s.due("b", 1_000 + 11 * MIN, 10 * MIN)).toBe(true);
  });
});
