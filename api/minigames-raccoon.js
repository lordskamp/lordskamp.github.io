// Same branch sequence and clock as the offline game. Verify every successful chop.
export function branch(seed, i) {
  if (i < 2 || i % 2) return 0;
  let x = Math.imul(seed + i, 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return (x ^ (x >>> 16)) & 1 ? 1 : -1;
}

export function replay(seed, moves, elapsed) {
  if (!Array.isArray(moves) || !moves.length || moves.length > 5000) return 0;
  let time = 4800;
  let last = 0;
  for (const [i, move] of moves.entries()) {
    if (!Array.isArray(move) || move.length !== 2) return 0;
    const [t, side] = move;
    if (!Number.isSafeInteger(t) || (i ? t - last < 45 : t !== 0)) return 0;
    if ((side !== 1 && side !== -1) || branch(seed, i + 1) === side) return 0;
    time -= t - last;
    if (time <= 0) return 0;
    time = Math.min(4800, time + Math.max(160, 560 - i * 4));
    last = t;
  }
  return last <= elapsed + 100 ? moves.length : 0;
}
