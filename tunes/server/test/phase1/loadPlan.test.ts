import { expect, it } from "vitest";
import { parseLoadArguments, planLoad } from "../../../scripts/phase1-load/workload";

it("requires an explicit scenario and seed and rejects external target arguments", () => {
  expect(parseLoadArguments(["--scenario", "scale", "--seed", "151226", "--rows", "10000"]))
    .toEqual({ scenario: "scale", seed: 151226, rows: 10000 });
  expect(parseLoadArguments(["--seed", "0", "--scenario", "parity"]))
    .toEqual({ scenario: "parity", seed: 0 });

  for (const args of [
    [],
    ["--scenario", "scale", "--seed", "4"],
    ["--scenario", "scale", "--seed", "4", "--rows", "20000"],
    ["--scenario", "race", "--seed", "4", "--rows", "10000"],
    ["--scenario", "fault", "--seed", "-1"],
    ["--scenario", "fault", "--seed", "9007199254740992"],
    ["--scenario", "fault", "--seed", "4", "--seed", "5"],
    ["--scenario", "fault", "--seed", "4", "--url", "https://example.test"],
    ["--scenario", "fault", "--seed", "4", "https://example.test"],
  ]) expect(() => parseLoadArguments(args)).toThrow();
});

it("pins the progression, traffic mix, and evidence required at the largest scale", () => {
  const options = { scenario: "scale", seed: 151226, rows: 1000000, workers: 2 } as const;
  const plan = planLoad(options);
  expect(planLoad(options)).toEqual(plan);
  expect(plan.stages).toEqual([
    { name: "cold", clients: 1 },
    { name: "warmup", clients: 10, seconds: 300 },
    { name: "steady", clients: 10, seconds: 900 },
    { name: "steady", clients: 50, seconds: 900 },
    { name: "steady", clients: 100, seconds: 900 },
    { name: "soak", clients: "agreed-peak", seconds: 3600 },
    { name: "spike", clients: "twice-agreed-peak", seconds: 120 },
    { name: "open-loop", arrivals: "agreed-requests-per-second" },
  ]);
  expect(Object.values(plan.trafficMix).reduce((sum, weight) => sum + weight, 0)).toBe(100);
  expect(plan.evidence).toEqual(expect.arrayContaining(["artifact-digests", "operation-latency", "invariant-ledger"]));
  expect(planLoad({ ...options, rows: 10000 }).stages).not.toContainEqual(plan.stages[6]);
  expect(() => planLoad({ ...options, workers: 1 })).toThrow();
});

it("identifies separate workloads for race, fault, and parity", () => {
  expect(planLoad({ scenario: "race", seed: 4, workers: 2 }).stages).toContainEqual({
    name: "last-seat", clients: 100, repetitions: 20,
  });
  expect(planLoad({ scenario: "fault", seed: 4, workers: 2 }).stages)
    .toContainEqual({ name: "mail-acknowledgement-interruption" });
  expect(planLoad({ scenario: "parity", seed: 4, workers: 2 }).stages)
    .toContainEqual({ name: "direct-sql-vs-independent-oracle" });
});
