import { qualificationScale } from "../phase1-qualification-report";

const loadScenarios = ["scale", "race", "fault", "parity"] as const;
type Scenario = typeof loadScenarios[number];
type Scale = typeof qualificationScale[number];
type LoadArguments =
  | { scenario: "scale"; seed: number; rows: Scale }
  | { scenario: Exclude<Scenario, "scale">; seed: number };

const argumentNames = ["--scenario", "--seed", "--rows"] as const;
type ArgumentName = typeof argumentNames[number];

export function parseLoadArguments(args: readonly string[]): LoadArguments {
  const values = new Map<ArgumentName, string>();
  for (let index = 0; index < args.length; index += 2) {
    const name = argumentNames.find(option => option === args[index]);
    const value = args[index + 1];
    if (!name || values.has(name) || !value) {
      throw Error("Expected only --scenario, --seed, and optional --rows, each at most once");
    }
    values.set(name, value);
  }

  const scenario = loadScenarios.find(value => value === values.get("--scenario"));
  if (!scenario) throw Error("Expected --scenario scale, race, fault, or parity");

  const rawSeed = values.get("--seed");
  const seed = Number(rawSeed);
  if (!rawSeed || !/^(0|[1-9][0-9]*)$/.test(rawSeed) || !Number.isSafeInteger(seed)) {
    throw Error("Expected a nonnegative safe integer for --seed");
  }

  const rawRows = values.get("--rows");
  if (scenario === "scale") {
    const rows = qualificationScale.find(value => String(value) === rawRows);
    if (rows === undefined) throw Error("Expected --rows 10000, 100000, or 1000000 for scale");
    return { scenario, seed, rows };
  }
  if (rawRows !== undefined) throw Error("--rows is only supported for scale");
  return { scenario, seed };
}

const scaleStages = [
  { name: "cold", clients: 1 },
  { name: "warmup", clients: 10, seconds: 300 },
  { name: "steady", clients: 10, seconds: 900 },
  { name: "steady", clients: 50, seconds: 900 },
  { name: "steady", clients: 100, seconds: 900 },
  { name: "soak", clients: "agreed-peak", seconds: 3600 },
] as const;

const spike = { name: "spike", clients: "twice-agreed-peak", seconds: 120 } as const;
const openLoop = { name: "open-loop", arrivals: "agreed-requests-per-second" } as const;

const scenarioStages = {
  race: [
    { name: "last-seat", clients: 100, repetitions: 20 },
    { name: "competing-seat-transitions" },
    { name: "commit-interruption-and-replay" },
    { name: "capacity-and-request-reconciliation" },
  ],
  fault: [
    { name: "pool-overload-and-drain" },
    { name: "database-outage-and-recovery" },
    { name: "upload-and-map-provider-failures" },
    { name: "mail-acknowledgement-interruption" },
    { name: "delivery-suppression-and-disabled-dispatch" },
  ],
  parity: [
    { name: "direct-sql-vs-independent-oracle" },
    { name: "cross-replica-visibility-under-writes" },
    { name: "delayed-and-reordered-source-updates" },
  ],
} as const;

const trafficMix = {
  suggestions: 30,
  "map-list": 30,
  details: 20,
  "saves-edits": 10,
  "seat-changes": 5,
  timeline: 5,
} as const;

const evidence = [
  "artifact-digests", "host-limits", "postgresql-settings", "fixture-revision-and-seed",
  "timestamp", "replica-identities", "stage-and-concurrency", "offered-and-achieved-throughput",
  "operation-latency", "errors-retries-and-drops", "resource-and-queue-metrics", "invariant-ledger",
] as const;

export function planLoad(options: LoadArguments & { workers: number }) {
  if (!Number.isSafeInteger(options.workers) || options.workers < 2) {
    throw Error("Expected at least two independent API workers");
  }

  const stages = options.scenario === "scale"
    ? [...scaleStages, ...(options.rows === 1000000 ? [spike] : []), openLoop]
    : scenarioStages[options.scenario];

  return { ...options, stages, trafficMix, evidence } as const;
}
