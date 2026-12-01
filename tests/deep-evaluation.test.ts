import { describe, it, expect } from "vitest";
import { parse } from "../src/parser/index.js";
import { interpret } from "../src/interpreter/index.js";
import { type Value } from "../src/interpreter/values.js";

const run = (code: string, input?: string): Value[] => {
  const outputs: Value[] = [];
  interpret(parse(code), { onOutput: (v) => outputs.push(v), input });
  return outputs;
};

describe("interpreter - deep evaluation", () => {
  it("handles deep non-tail recursion through operators", () => {
    const code = `
let count = n => n === 0 ? 0 : 1 + count(n - 1);
console.log(count(100000));`;
    expect(run(code)).toEqual([{ type: "number", value: 100000 }]);
  });

  it("handles deep chains of nested calls", () => {
    const code = `
let pred = n => n - 1;
let down = n => k => k === 0 ? n : down(pred(n))(k - 1);
console.log(down(100000)(100000));`;
    expect(run(code)).toEqual([{ type: "number", value: 0 }]);
  });

  it("handles large Scott-encoded numbers", () => {
    const code = `
let T = x => f => f(x);
let TRUE = x => y => x;
let FALSE = x => y => y;
let ZERO = x => x;
let SUCC = n => f => f(FALSE)(n);
let IS_ZERO = T(TRUE);
let PRED = T(FALSE);
let toNative = n => IS_ZERO(n)(0)(1 + toNative(PRED(n)));
let fromNative = k => k === 0 ? ZERO : SUCC(fromNative(k - 1));
console.log(toNative(fromNative(186276)));`;
    expect(run(code)).toEqual([{ type: "number", value: 186276 }]);
  });

  it("handles large character codes in input", () => {
    const code = `console.log(input(c => r => c)(0)(0)(n => n + 1));`;
    expect(run(code, "😀")).toEqual([{ type: "number", value: 128512 }]);
  });
});
