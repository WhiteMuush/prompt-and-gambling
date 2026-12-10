// Hasard cryptographique : aucun tirage ne passe par Math.random.

function u32() {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

// entier uniforme dans [0, n), par rejet pour éviter le biais du modulo
function int(n) {
  if (!Number.isInteger(n) || n <= 0 || n > 2 ** 32) throw new RangeError("borne invalide");
  const limit = 2 ** 32 - (2 ** 32 % n);
  let x;
  do x = u32(); while (x >= limit);
  return x % n;
}

// réel uniforme dans [0, 1) sur 53 bits
function random() {
  const [a, b] = crypto.getRandomValues(new Uint32Array(2));
  return ((a >>> 5) * 67108864 + (b >>> 6)) / 9007199254740992;
}

function choice(items) {
  return items[int(items.length)];
}

function weighted(items, weights) {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = int(total);
  for (let i = 0; i < items.length; i++) {
    r -= weights[i];
    if (r < 0) return items[i];
  }
  return items[items.length - 1];
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = int(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function sample(n, k) {
  return shuffle(Array.from({ length: n }, (_, i) => i)).slice(0, k);
}

export const rng = { int, random, choice, weighted, shuffle, sample };
