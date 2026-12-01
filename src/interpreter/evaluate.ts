import {
  NodeType,
  type Expression,
  type ConditionalExpression,
  type Literal,
} from "../types/ast.js";
import {
  ValueType,
  type Value,
  type ThunkValue,
  type Environment,
  isThunk,
  lookupVariable,
  createThunk,
  extendEnvironment,
} from "./values.js";

// Evaluation runs on an explicit stack instead of JS recursion, because JS
// engines don't eliminate tail calls and lazy programs nest very deeply
// (e.g. a Scott-encoded 186276 is 186276 nested thunks).
type Step =
  | { kind: "eval"; expr: Node; env: Environment }
  | { kind: "return"; value: Value };

type Frame =
  | { kind: "memoize"; thunk: ThunkValue }
  | { kind: "then"; next: (value: Value) => Step };

type Node = Expression | ConditionalExpression;

// Both return a forced value: never a thunk.
export function evaluate(expr: Expression, env: Environment): Value {
  return run({ kind: "eval", expr, env });
}

export function force(value: Value): Value {
  return run({ kind: "return", value });
}

function run(start: Step): Value {
  const stack: Frame[] = [];
  let step = start;

  for (;;) {
    if (step.kind === "eval") {
      step = evalStep(step.expr, step.env, stack);
      continue;
    }

    const { value } = step;
    if (isThunk(value)) {
      const { state } = value;
      if (state.forced) {
        step = { kind: "return", value: state.value };
      } else {
        stack.push({ kind: "memoize", thunk: value });
        step = { kind: "eval", expr: state.expression, env: state.environment };
      }
      continue;
    }

    const frame = stack.pop();
    if (!frame) return value;
    if (frame.kind === "memoize") {
      frame.thunk.state = { forced: true, value };
    } else {
      step = frame.next(value);
    }
  }
}

function evalStep(expr: Node, env: Environment, stack: Frame[]): Step {
  const evalNext = (next: Node): Step => ({ kind: "eval", expr: next, env });
  const done = (value: Value): Step => ({ kind: "return", value });
  const forceThen = (next: Node, then: (value: Value) => Step): Step => {
    stack.push({ kind: "then", next: then });
    return evalNext(next);
  };
  const forceBoth = (
    left: Node,
    right: Node,
    combine: (left: Value, right: Value) => Value
  ): Step =>
    forceThen(left, (l) => forceThen(right, (r) => done(combine(l, r))));

  switch (expr.type) {
    case NodeType.Expression:
      return evalNext(expr.body);

    case NodeType.Conditional:
      return forceThen(expr.condition, (condition) => {
        if (condition.type !== ValueType.Boolean) {
          throw new Error("Condition must be a boolean");
        }
        return evalNext(condition.value ? expr.valueIfTrue : expr.valueIfFalse);
      });

    case NodeType.LogicalOr:
      return forceThen(expr.left, (left) =>
        left.type === ValueType.Boolean && left.value === true
          ? done(left)
          : evalNext(expr.right)
      );

    case NodeType.LogicalAnd:
      return forceThen(expr.left, (left) =>
        left.type === ValueType.Boolean && left.value === false
          ? done(left)
          : evalNext(expr.right)
      );

    case NodeType.Equality:
      return forceBoth(expr.left, expr.right, (left, right) => ({
        type: ValueType.Boolean,
        value:
          expr.operator === "==="
            ? valuesEqual(left, right)
            : !valuesEqual(left, right),
      }));

    case NodeType.Relational:
      return forceBoth(expr.left, expr.right, (left, right) =>
        applyRelational(expr.operator, left, right)
      );

    case NodeType.Additive:
      return forceBoth(expr.left, expr.right, (left, right) =>
        applyAdditive(expr.operator, left, right)
      );

    case NodeType.Multiplicative:
      return forceBoth(expr.left, expr.right, (left, right) =>
        applyMultiplicative(expr.operator, left, right)
      );

    case NodeType.Unary:
      return forceThen(expr.operand, (operand) =>
        done(applyUnary(expr.operator, operand))
      );

    case NodeType.Literal:
      return done(evaluateLiteral(expr.body));

    case NodeType.Identifier: {
      const value = lookupVariable(env, expr.name);
      if (!value) {
        throw new Error(`Undefined variable: ${expr.name}`);
      }
      return done(value);
    }

    case NodeType.ArrowFunction:
      return done({
        type: ValueType.Function,
        parameter: expr.parameter.name,
        body: expr.body,
        closure: env,
      });

    case NodeType.FunctionCall:
      return forceThen(expr.callee, (func) => {
        if (func.type !== ValueType.Function) {
          throw new Error(
            `Cannot call non-function: attempted to call a ${func.type} value`
          );
        }
        const argThunk = createThunk(expr.argument, env);
        return {
          kind: "eval",
          expr: func.body,
          env: extendEnvironment(func.closure, func.parameter, argThunk),
        };
      });

    case NodeType.ParenthesizedExpression:
      return evalNext(expr.expression);

    default:
      throw new Error(
        `Unknown expression type: ${(expr as { type: unknown }).type}`
      );
  }
}

function applyRelational(
  operator: "<" | "<=" | ">" | ">=",
  left: Value,
  right: Value
): Value {
  if (left.type !== ValueType.Number || right.type !== ValueType.Number) {
    throw new Error("Relational operators require numbers");
  }
  const result = (() => {
    switch (operator) {
      case "<":
        return left.value < right.value;
      case "<=":
        return left.value <= right.value;
      case ">":
        return left.value > right.value;
      case ">=":
        return left.value >= right.value;
    }
  })();
  return { type: ValueType.Boolean, value: result };
}

function applyAdditive(operator: "+" | "-", left: Value, right: Value): Value {
  if (operator === "+") {
    if (left.type === ValueType.String || right.type === ValueType.String) {
      return {
        type: ValueType.String,
        value: valueToString(left) + valueToString(right),
      };
    }
    if (left.type === ValueType.Number && right.type === ValueType.Number) {
      return { type: ValueType.Number, value: left.value + right.value };
    }
    throw new Error("Invalid types for + operator");
  }

  if (left.type !== ValueType.Number || right.type !== ValueType.Number) {
    throw new Error("- operator requires numbers");
  }
  return { type: ValueType.Number, value: left.value - right.value };
}

function applyMultiplicative(
  operator: "*" | "/" | "%",
  left: Value,
  right: Value
): Value {
  if (left.type !== ValueType.Number || right.type !== ValueType.Number) {
    throw new Error(`${operator} operator requires numbers`);
  }
  const result = (() => {
    switch (operator) {
      case "*":
        return left.value * right.value;
      case "/":
        if (right.value === 0) throw new Error("Division by zero");
        return left.value / right.value;
      case "%":
        if (right.value === 0) throw new Error("Modulo by zero");
        return left.value % right.value;
    }
  })();
  return { type: ValueType.Number, value: result };
}

function applyUnary(operator: "!" | "-", operand: Value): Value {
  switch (operator) {
    case "!":
      if (operand.type !== ValueType.Boolean) {
        throw new Error("! operator requires boolean");
      }
      return { type: ValueType.Boolean, value: !operand.value };
    case "-":
      if (operand.type !== ValueType.Number) {
        throw new Error("- operator requires number");
      }
      return { type: ValueType.Number, value: -operand.value };
  }
}

function evaluateLiteral(literal: Literal["body"]): Value {
  switch (literal.type) {
    case NodeType.Number:
      return { type: ValueType.Number, value: literal.value };
    case NodeType.String:
      return { type: ValueType.String, value: literal.value };
    case NodeType.Boolean:
      return { type: ValueType.Boolean, value: literal.value };
    default:
      throw new Error(
        `Unknown literal type: ${(literal as { type: unknown }).type}`
      );
  }
}

function valuesEqual(a: Value, b: Value): boolean {
  if (a.type !== b.type) return false;

  switch (a.type) {
    case ValueType.Number:
    case ValueType.String:
    case ValueType.Boolean:
      return a.value === (b as typeof a).value;
    case ValueType.Function:
    case ValueType.Thunk:
      return a === b;
    default:
      return false;
  }
}

function valueToString(value: Value): string {
  switch (value.type) {
    case ValueType.Number:
    case ValueType.Boolean:
      return String(value.value);
    case ValueType.String:
      return value.value;
    case ValueType.Function:
      return "[Function]";
    case ValueType.Thunk:
      return "[Thunk]";
    default:
      throw new Error(
        `Unknown value type: ${(value as { type: unknown }).type}`
      );
  }
}
