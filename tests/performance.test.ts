import { expect, test } from "bun:test";
import { type Buffer, press, type State } from "../src/engine/engine.ts";

const LINES = Array.from(
  { length: 5000 },
  (_, i) =>
    `line ${i} lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor`,
);

function buffer(cursor: { line: number; col: number }): Buffer {
  return {
    lines: LINES,
    cursor,
    pastes: new Set(),
    view: () => ({ top: 2480, height: 20 }),
  };
}

function applyPress(state: State, key: string, buf: Buffer) {
  const result = press(state, key, buf, undefined);
  let cursor = buf.cursor;
  for (const effect of result.effects)
    if (effect.kind === "move") cursor = effect.to;
  return { state: result.state, cursor };
}

test("word motions stay local on a large transcript", () => {
  let state: State = { mode: "normal", keys: [] };
  let cursor = { line: 2500, col: 0 };
  const start = performance.now();
  for (let i = 0; i < 20; i++) {
    const next = applyPress(state, i % 2 === 0 ? "w" : "e", buffer(cursor));
    state = next.state;
    cursor = next.cursor;
  }
  const elapsed = performance.now() - start;
  expect(cursor.line).toBeGreaterThanOrEqual(2500);
  expect(elapsed).toBeLessThan(500);
});

test("screen motions stay local on a large transcript", () => {
  const start = performance.now();
  let cursor = { line: 2500, col: 10 };
  let state: State = { mode: "normal", keys: [] };
  for (const key of ["H", "M", "L", "gj", "g$", "gk", "g^", "g0"]) {
    const next = applyPress(state, key, buffer(cursor));
    state = next.state;
    cursor = next.cursor;
  }
  expect(performance.now() - start).toBeLessThan(500);
});
