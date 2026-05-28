export type DiceSession = {
  sides: number;
  rolls: number[];
  note?: string;
};

export type EntropyPool = DiceSession[];

export type ExtractionAudit = {
  version: string;
  rollCount: number;
  estimatedBits: number;
  usableSeedBytes: number;
  mixedRadixValue: string;
  mixedRadixRange: string;
  acceptedLimit: string;
  rejected: boolean;
  seedHex: string;
  seedHashHex: string;
  steps: string[];
};

export type UniformAudit = {
  label: string;
  upperExclusive: string;
  bitLength: number;
  byteLength: number;
  attempts: Array<{ counter: number; candidate: string; accepted: boolean }>;
};

export type GeneratedValue = {
  value: string;
  audit: UniformAudit;
};

export type PoolSummary = {
  rollCount: number;
  sessionCount: number;
  estimatedBits: number;
  usableSeedBytes: number;
  bitsPerRoll: number;
  longestRun: number;
  dieBreakdown: Array<{ sides: number; rolls: number; bits: number }>;
  faceCounts: Array<{ sides: number; counts: number[]; expected: number }>;
};

const DEFAULT_SECURITY_MARGIN_BITS = 16;
const TEXT_ENCODER = new TextEncoder();

export function parseRolls(input: string, sides: number): number[] {
  assertDieSides(sides);
  const tokens = input.trim().split(/[\s,;|]+/).filter(Boolean);
  if (tokens.length === 0) {
    throw new Error("Enter at least one die roll.");
  }

  return tokens.map((token) => {
    if (!/^\d+$/.test(token)) {
      throw new Error(`Invalid roll "${token}". Rolls must be whole numbers.`);
    }
    const value = Number(token);
    if (!Number.isSafeInteger(value) || value < 1 || value > sides) {
      throw new Error(`Roll "${token}" is outside the valid d${sides} range.`);
    }
    return value;
  });
}

export function estimateEntropyBits(pool: EntropyPool): number {
  return pool.reduce((bits, session) => {
    assertDieSides(session.sides);
    return bits + session.rolls.length * Math.log2(session.sides);
  }, 0);
}

export function countRolls(pool: EntropyPool): number {
  return pool.reduce((sum, session) => sum + session.rolls.length, 0);
}

export function summarizePool(pool: EntropyPool): PoolSummary {
  const rollCount = countRolls(pool);
  const estimatedBits = estimateEntropyBits(pool);
  const breakdown = new Map<number, { sides: number; rolls: number; bits: number; counts: number[] }>();
  let longestRun = 0;
  let currentRun = 0;
  let previousKey = "";

  for (const session of pool) {
    assertDieSides(session.sides);
    if (!breakdown.has(session.sides)) {
      breakdown.set(session.sides, {
        sides: session.sides,
        rolls: 0,
        bits: 0,
        counts: Array.from({ length: session.sides }, () => 0)
      });
    }
    const bucket = breakdown.get(session.sides)!;
    for (const roll of session.rolls) {
      if (!Number.isSafeInteger(roll) || roll < 1 || roll > session.sides) {
        throw new Error(`Invalid d${session.sides} roll: ${roll}`);
      }
      bucket.rolls += 1;
      bucket.bits += Math.log2(session.sides);
      bucket.counts[roll - 1] += 1;

      const key = `${session.sides}:${roll}`;
      currentRun = key === previousKey ? currentRun + 1 : 1;
      longestRun = Math.max(longestRun, currentRun);
      previousKey = key;
    }
  }

  return {
    rollCount,
    sessionCount: pool.length,
    estimatedBits,
    usableSeedBytes: Math.max(0, Math.floor((estimatedBits - DEFAULT_SECURITY_MARGIN_BITS) / 8)),
    bitsPerRoll: rollCount === 0 ? 0 : estimatedBits / rollCount,
    longestRun,
    dieBreakdown: [...breakdown.values()].map((item) => ({ sides: item.sides, rolls: item.rolls, bits: item.bits })),
    faceCounts: [...breakdown.values()].map((item) => ({
      sides: item.sides,
      counts: item.counts,
      expected: item.rolls / item.sides
    }))
  };
}

export function bitsForChoices(choiceCount: bigint): number {
  if (choiceCount <= 1n) {
    return 0;
  }
  return Math.log2(Number(choiceCount));
}

export function requiredRollsForBits(targetBits: number, sides: number): number {
  assertDieSides(sides);
  if (!Number.isFinite(targetBits) || targetBits <= 0) {
    return 0;
  }
  return Math.ceil(targetBits / Math.log2(sides));
}

export function formatBigIntCompact(value: bigint): string {
  const text = value.toString();
  if (text.length <= 18) {
    return text;
  }
  return `${text.slice(0, 8)}...${text.slice(-6)} (${text.length} digits)`;
}

export async function extractEntropy(
  pool: EntropyPool,
  securityMarginBits = DEFAULT_SECURITY_MARGIN_BITS
): Promise<ExtractionAudit> {
  if (pool.length === 0 || countRolls(pool) === 0) {
    throw new Error("The entropy pool is empty. Enter physical dice rolls first.");
  }

  const { value, range, steps } = mixedRadixFromDice(pool);
  const estimatedBits = estimateEntropyBits(pool);
  const usableSeedBytes = Math.max(0, Math.floor((estimatedBits - securityMarginBits) / 8));

  if (usableSeedBytes === 0) {
    return {
      version: "dice-entropy-v1",
      rollCount: countRolls(pool),
      estimatedBits,
      usableSeedBytes,
      mixedRadixValue: value.toString(),
      mixedRadixRange: range.toString(),
      acceptedLimit: "0",
      rejected: false,
      seedHex: "",
      seedHashHex: "",
      steps: [
        ...steps,
        `Collected ${estimatedBits.toFixed(2)} estimated bits.`,
        `Need more than ${securityMarginBits + 8} bits to extract at least one conservative unbiased seed byte.`
      ]
    };
  }

  const byteSpace = 1n << BigInt(usableSeedBytes * 8);
  const acceptedLimit = range - (range % byteSpace);
  const rejected = value >= acceptedLimit;

  if (rejected) {
    return {
      version: "dice-entropy-v1",
      rollCount: countRolls(pool),
      estimatedBits,
      usableSeedBytes,
      mixedRadixValue: value.toString(),
      mixedRadixRange: range.toString(),
      acceptedLimit: acceptedLimit.toString(),
      rejected: true,
      seedHex: "",
      seedHashHex: "",
      steps: [
        ...steps,
        `Selected ${usableSeedBytes} seed byte(s), so byte space is 2^${usableSeedBytes * 8}.`,
        "The mixed-radix value landed in the rejected tail. Add more dice rolls and try again."
      ]
    };
  }

  const seedValue = value % byteSpace;
  const seedBytes = bigIntToFixedBytes(seedValue, usableSeedBytes);
  const seedHash = await sha256(seedBytes);

  return {
    version: "dice-entropy-v1",
    rollCount: countRolls(pool),
    estimatedBits,
    usableSeedBytes,
    mixedRadixValue: value.toString(),
    mixedRadixRange: range.toString(),
    acceptedLimit: acceptedLimit.toString(),
    rejected: false,
    seedHex: bytesToHex(seedBytes),
    seedHashHex: bytesToHex(seedHash),
    steps: [
      ...steps,
      `Selected ${usableSeedBytes} seed byte(s), reserving ${securityMarginBits} safety bits so rejection is extremely unlikely.`,
      `Accepted interval: [0, ${acceptedLimit.toString()}). Rejected tail size: ${(range - acceptedLimit).toString()}.`,
      "Seed bytes are value mod byteSpace after acceptance; this is uniform because acceptedLimit is an exact multiple of byteSpace.",
      `SHA-256(seed bytes) = ${bytesToHex(seedHash)}`
    ]
  };
}

export function seedBytesFromAudit(audit: ExtractionAudit): Uint8Array {
  if (audit.rejected || audit.seedHex.length === 0) {
    throw new Error("No seed bytes are available. Add dice rolls until extraction succeeds.");
  }
  return hexToBytes(audit.seedHex);
}

export async function deriveUniformBigInt(
  seedBytes: Uint8Array,
  upperExclusive: bigint,
  label: string
): Promise<{ value: bigint; audit: UniformAudit }> {
  if (seedBytes.length === 0) {
    throw new Error("Seed bytes are empty. Collect more dice entropy.");
  }
  if (upperExclusive <= 0n) {
    throw new Error("Upper bound must be positive.");
  }

  const bits = bitLength(upperExclusive - 1n);
  const byteLength = Math.max(1, Math.ceil(bits / 8));
  const mask = (1n << BigInt(bits)) - 1n;
  const attempts: UniformAudit["attempts"] = [];

  for (let counter = 0; counter < 10000; counter += 1) {
    const expanded = await expandDeterministic(seedBytes, label, counter, byteLength);
    const candidate = bytesToBigInt(expanded) & mask;
    const accepted = candidate < upperExclusive;
    attempts.push({ counter, candidate: candidate.toString(), accepted });
    if (accepted) {
      return {
        value: candidate,
        audit: {
          label,
          upperExclusive: upperExclusive.toString(),
          bitLength: bits,
          byteLength,
          attempts
        }
      };
    }
  }

  throw new Error("Rejection sampling did not converge. This should be practically unreachable.");
}

export async function generateInteger(
  seedBytes: Uint8Array,
  min: bigint,
  max: bigint,
  label: string
): Promise<GeneratedValue> {
  if (min > max) {
    throw new Error("Minimum must be less than or equal to maximum.");
  }
  const span = max - min + 1n;
  const result = await deriveUniformBigInt(seedBytes, span, label);
  return { value: (min + result.value).toString(), audit: result.audit };
}

export async function chooseIndex(
  seedBytes: Uint8Array,
  length: number,
  label: string
): Promise<{ index: number; audit: UniformAudit }> {
  if (!Number.isSafeInteger(length) || length <= 0) {
    throw new Error("List must contain at least one item.");
  }
  const result = await deriveUniformBigInt(seedBytes, BigInt(length), label);
  return { index: Number(result.value), audit: result.audit };
}

export function parseItems(input: string): string[] {
  return input
    .split(/\r?\n|,/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function parseBigIntStrict(input: string, label: string): bigint {
  const trimmed = input.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new Error(`${label} must be an integer.`);
  }
  return BigInt(trimmed);
}

export function parseIsoDateAsUtcDay(input: string, label: string): bigint {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input)) {
    throw new Error(`${label} must use YYYY-MM-DD format.`);
  }
  const date = new Date(`${input}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== input) {
    throw new Error(`${label} is not a valid calendar date.`);
  }
  return BigInt(Math.floor(date.getTime() / 86400000));
}

export function utcDayToIso(day: bigint): string {
  const millis = Number(day) * 86400000;
  if (!Number.isSafeInteger(millis)) {
    throw new Error("Date is outside the supported JavaScript Date range.");
  }
  return new Date(millis).toISOString().slice(0, 10);
}

export function exportPool(pool: EntropyPool): string {
  return JSON.stringify({ version: "dice-entropy-pool-v1", pool }, null, 2);
}

export function importPool(json: string): EntropyPool {
  const parsed = JSON.parse(json);
  if (parsed?.version !== "dice-entropy-pool-v1" || !Array.isArray(parsed.pool)) {
    throw new Error("Unsupported entropy pool export.");
  }
  parsed.pool.forEach((session: DiceSession) => {
    assertDieSides(session.sides);
    if (!Array.isArray(session.rolls) || session.rolls.some((roll) => !Number.isSafeInteger(roll) || roll < 1 || roll > session.sides)) {
      throw new Error("Imported pool contains invalid dice rolls.");
    }
  });
  return parsed.pool;
}

export function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function mixedRadixFromDice(pool: EntropyPool): { value: bigint; range: bigint; steps: string[] } {
  let value = 0n;
  let range = 1n;
  const steps: string[] = [];

  for (const [sessionIndex, session] of pool.entries()) {
    assertDieSides(session.sides);
    if (session.rolls.length === 0) {
      continue;
    }
    steps.push(`Session ${sessionIndex + 1}: d${session.sides} rolls ${session.rolls.join(" ")}.`);
    for (const roll of session.rolls) {
      if (!Number.isSafeInteger(roll) || roll < 1 || roll > session.sides) {
        throw new Error(`Invalid d${session.sides} roll: ${roll}`);
      }
      value = value * BigInt(session.sides) + BigInt(roll - 1);
      range *= BigInt(session.sides);
    }
  }

  return { value, range, steps };
}

async function expandDeterministic(seedBytes: Uint8Array, label: string, counter: number, byteLength: number): Promise<Uint8Array> {
  const output = new Uint8Array(byteLength);
  let written = 0;
  let block = 0;

  while (written < byteLength) {
    const blockInput = concatBytes(
      seedBytes,
      TEXT_ENCODER.encode(`|${label}|candidate=${counter}|block=${block}|dice-entropy-v1|`)
    );
    const digest = await sha256(blockInput);
    const count = Math.min(digest.length, byteLength - written);
    output.set(digest.slice(0, count), written);
    written += count;
    block += 1;
  }

  return output;
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  if (globalThis.crypto?.subtle) {
    return new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
  }
  const { createHash } = await import("node:crypto");
  return new Uint8Array(createHash("sha256").update(bytes).digest());
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function bigIntToFixedBytes(value: bigint, length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  let working = value;
  for (let index = length - 1; index >= 0; index -= 1) {
    bytes[index] = Number(working & 0xffn);
    working >>= 8n;
  }
  return bytes;
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let value = 0n;
  for (const byte of bytes) {
    value = (value << 8n) + BigInt(byte);
  }
  return value;
}

function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(hex)) {
    throw new Error("Invalid hex string.");
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function bitLength(value: bigint): number {
  if (value <= 0n) {
    return 1;
  }
  return value.toString(2).length;
}

function assertDieSides(sides: number): void {
  if (!Number.isSafeInteger(sides) || sides < 2 || sides > 1000) {
    throw new Error("Die sides must be an integer from 2 to 1000.");
  }
}
