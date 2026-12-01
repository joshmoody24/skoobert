import { describe, it, expect } from "vitest";
import { parse } from "../src/parser/index.js";
import { interpret } from "../src/interpreter/index.js";
import { type Value } from "../src/interpreter/values.js";

const run = (code: string, input?: string): Value[] => {
  const outputs: Value[] = [];
  interpret(parse(code), { onOutput: (v) => outputs.push(v), input });
  return outputs;
};

const nativeCodes = `console.log(input(c => r => c + "," + r)("end")(0)(n => n + 1));`;

const skEncoding = `
let I = x => x;
let K = x => y => x;
let T = x => f => f(x);
let V = x => y => f => f(x)(y);
let TRUE = K;
let FALSE = K(I);
let ZERO = I;
let SUCC = V(FALSE);
let IS_ZERO = T(TRUE);
let PRED = T(FALSE);
let CONS = V;
let EMPTY = K(TRUE);
let FIRST = T(TRUE);
let REST = T(FALSE);
let IS_EMPTY = T(K(K(FALSE)));
let toNative = n => IS_ZERO(n)(0)(1 + toNative(PRED(n)));
let show = list => IS_EMPTY(list)("end")(toNative(FIRST(list)) + "," + show(REST(list)));
let INPUT = input(CONS)(EMPTY)(ZERO)(SUCC);
console.log(show(INPUT));
`;

describe("interpreter - input", () => {
  it("builds character codes with the program's constructors", () => {
    expect(run(nativeCodes, "A\n1")).toEqual([
      { type: "string", value: "65,10,49,end" },
    ]);
  });

  it("works with an SK-style encoding", () => {
    expect(run(skEncoding, "Hi")).toEqual([
      { type: "string", value: "72,105,end" },
    ]);
  });

  it("gives an empty list for empty input", () => {
    expect(run(nativeCodes, "")).toEqual([{ type: "string", value: "end" }]);
  });

  it("uses code points for non-ASCII characters", () => {
    expect(run(nativeCodes, "é")).toEqual([
      { type: "string", value: "233,end" },
    ]);
  });

  it("does not define input when the option is omitted", () => {
    expect(() => run("console.log(input);")).toThrow(/input/);
  });

  it("lets programs name a variable input when the option is omitted", () => {
    expect(run("let input = 1; console.log(input);")).toEqual([
      { type: "number", value: 1 },
    ]);
  });

  it("does not let program variables leak into the input internals", () => {
    const code = `
let char = 99;
let rest = 99;
let previous = 99;
${nativeCodes}`;
    expect(run(code, "AB")).toEqual([{ type: "string", value: "65,66,end" }]);
  });
});
