import { ResolverError } from "./types.js";

function normalizeSeed(seed: number | string): number {
  if (typeof seed === "number") {
    if (!Number.isFinite(seed)) {
      throw new ResolverError("INVALID_SCENARIO", "Seed numérica deve ser um número finito.");
    }
    return seed >>> 0;
  }

  if (seed.trim().length === 0) {
    throw new ResolverError("INVALID_SCENARIO", "Seed textual não pode ser vazia.");
  }

  // FNV-1a 32-bit para converter seed textual em inteiro determinístico
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export interface SeededRandom {
  next(): number;
  nextInt(min: number, max: number): number;
}

export function createSeededRandom(seed: number | string): SeededRandom {
  let state = normalizeSeed(seed);

  const next = (): number => {
    // Mulberry32 PRNG determinístico sem dependências externas
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const nextInt = (min: number, max: number): number => {
    const low = Math.ceil(min);
    const high = Math.floor(max);
    if (!Number.isFinite(low) || !Number.isFinite(high) || low > high) {
      throw new ResolverError(
        "INVALID_SCENARIO",
        `Faixa inválida para randomização: [${min}, ${max}].`,
      );
    }
    return low + Math.floor(next() * (high - low + 1));
  };

  return { next, nextInt };
}
