import { parse } from "../parser/index.js";
import { NodeType, type Expression } from "../types/ast.js";
import { evaluate } from "./evaluate.js";
import {
  type Value,
  type Environment,
  createGlobalEnvironment,
  extendEnvironment,
} from "./values.js";

// Input is Church-encoded: the program passes in its own constructors, so the
// interpreter never decides how lists or numbers are represented. Each
// character becomes its code point, built by applying `succ` to `zero`.
const emptyText = parseExpression("cons => empty => zero => succ => empty");
const nonEmptyText = parseExpression(
  "cons => empty => zero => succ => cons(char(zero)(succ))(rest(cons)(empty)(zero)(succ))"
);
const zeroNumber = parseExpression("zero => succ => zero");
const succNumber = parseExpression(
  "zero => succ => succ(previous(zero)(succ))"
);

const globalEnv = createGlobalEnvironment();
const bind = (bindings: Record<string, Value>) =>
  Object.entries(bindings).reduce<Environment>(
    (env, [name, value]) => extendEnvironment(env, name, value),
    globalEnv
  );

export function textToChurchList(text: string): Value {
  const codePoints = Array.from(text, (char) => char.codePointAt(0)!);
  const numbers = churchNumbersUpTo(
    codePoints.reduce((max, codePoint) => Math.max(max, codePoint), 0)
  );
  return codePoints.reduceRight<Value>(
    (rest, codePoint) =>
      evaluate(nonEmptyText, bind({ char: numbers[codePoint]!, rest })),
    evaluate(emptyText, globalEnv)
  );
}

// Built iteratively and shared between characters; recursion would overflow
// the stack on large code points.
function churchNumbersUpTo(max: number): Value[] {
  const numbers = [evaluate(zeroNumber, globalEnv)];
  while (numbers.length <= max) {
    numbers.push(evaluate(succNumber, bind({ previous: numbers.at(-1)! })));
  }
  return numbers;
}

function parseExpression(source: string): Expression {
  const [statement] = parse(`let x = ${source};`).statements;
  if (statement?.body.type !== NodeType.VariableDeclaration) {
    throw new Error(`Expected an expression: ${source}`);
  }
  return statement.body.expression;
}
