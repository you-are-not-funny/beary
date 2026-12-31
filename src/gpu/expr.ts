// Expression builder for mi_MgpuIterate's postfix VM (16-slot stack).

export const Op = {
  CONST: 2, ADD: 3, SUB: 4, MUL: 5, DIV: 6, SIN: 7, COS: 8, TANH: 9, SQRT: 10, ABS: 11, POW: 12,
  EXP: 14, LOG: 15, MIN: 16, MAX: 17, NEG: 18, FLOOR: 19, CEIL: 20, ATAN: 21, COORD: 23,
  LT: 24, LE: 25, GT: 26, GE: 27, EQ: 28, NE: 29, WHERE: 30,
} as const;
export const MAX_STACK = 16;
const COMMUTATIVE = new Set<number>([Op.ADD, Op.MUL, Op.MIN, Op.MAX, Op.EQ, Op.NE]);

export class Expr {
  /** Stack slots needed to evaluate this node. */
  readonly depth: number;
  readonly kids: Expr[];

  constructor(readonly op: number, kids: Expr[] = [], readonly value = 0) {
    // Commutative ops evaluate the deeper side first, which saves a slot.
    this.kids = kids.length === 2 && COMMUTATIVE.has(op) && kids[1]!.depth > kids[0]!.depth ? [kids[1]!, kids[0]!] : kids;
    this.depth = Math.max(1, ...this.kids.map((k, i) => k.depth + i));
  }

  // Chaining: x.div(w).sin() is the same as sin(div(x, w)).
  add(b: Value) { return add(this, b); }
  sub(b: Value) { return sub(this, b); }
  mul(b: Value) { return mul(this, b); }
  div(b: Value) { return div(this, b); }
  mod(b: Value) { return mod(this, b); }
  pow(b: Value) { return pow(this, b); }
  min(b: Value) { return min(this, b); }
  max(b: Value) { return max(this, b); }
  lt(b: Value) { return lt(this, b); }
  le(b: Value) { return le(this, b); }
  gt(b: Value) { return gt(this, b); }
  ge(b: Value) { return ge(this, b); }
  sin() { return sin(this); }
  cos() { return cos(this); }
  tan() { return tan(this); }
  abs() { return abs(this); }
  sqrt() { return sqrt(this); }
  floor() { return floor(this); }
  neg() { return neg(this); }
  exp() { return exp(this); }
  sigmoid() { return sigmoid(this); }
  clamp(lo: Value = 0, hi: Value = 1) { return clamp(this, lo, hi); }
  mix(to: Value, t: Value) { return mix(this, to, t); }
}

export type Value = Expr | number;
export const lit = (v: Value): Expr => (v instanceof Expr ? v : new Expr(Op.CONST, [], v));

// Constant folding and identities shorten the program the GPU interprets for every pixel.
const FOLD: Record<number, (a: number, b: number) => number> = {
  [Op.ADD]: (a, b) => a + b, [Op.SUB]: (a, b) => a - b, [Op.MUL]: (a, b) => a * b, [Op.DIV]: (a, b) => a / b,
  [Op.MIN]: Math.min, [Op.MAX]: Math.max, [Op.POW]: Math.pow,
  [Op.SQRT]: Math.sqrt, [Op.ABS]: Math.abs, [Op.NEG]: (a) => -a, [Op.FLOOR]: Math.floor, [Op.CEIL]: Math.ceil,
};
const constant = (e: Expr) => (e.op === Op.CONST ? e.value : undefined);

function node(op: number, kids: Expr[]): Expr {
  const [a, b] = kids, x = constant(a!), y = b ? constant(b) : undefined;
  if (FOLD[op] && x !== undefined && (!b || y !== undefined)) {
    const v = FOLD[op]!(x, y!);
    if (Number.isFinite(v)) return lit(v);
  }
  if ((op === Op.ADD && x === 0) || (op === Op.MUL && x === 1)) return b!;
  if (((op === Op.ADD || op === Op.SUB) && y === 0) || ((op === Op.MUL || op === Op.DIV || op === Op.POW) && y === 1)) return a!;
  return new Expr(op, kids);
}

const unary = (op: number) => (a: Value) => node(op, [lit(a)]);
const binary = (op: number) => (a: Value, b: Value) => node(op, [lit(a), lit(b)]);

export const add = binary(Op.ADD), sub = binary(Op.SUB), mul = binary(Op.MUL), div = binary(Op.DIV);
export const pow = binary(Op.POW), min = binary(Op.MIN), max = binary(Op.MAX);
export const lt = binary(Op.LT), le = binary(Op.LE), gt = binary(Op.GT), ge = binary(Op.GE), eq = binary(Op.EQ), ne = binary(Op.NE);
export const sin = unary(Op.SIN), cos = unary(Op.COS), tanh = unary(Op.TANH), sqrt = unary(Op.SQRT), abs = unary(Op.ABS);
export const exp = unary(Op.EXP), log = unary(Op.LOG), neg = unary(Op.NEG), floor = unary(Op.FLOOR), ceil = unary(Op.CEIL), atan = unary(Op.ATAN);
export const where = (c: Value, a: Value, b: Value) => new Expr(Op.WHERE, [lit(c), lit(a), lit(b)]);
/** Index along an axis of the 4-D grid: 3 = column, 2 = row. */
export const coord = (axis: 2 | 3) => new Expr(Op.COORD, [], axis);

export const mod = (a: Value, b: Value): Expr => sub(a, mul(b, floor(div(a, b))));
export const tan = (a: Value): Expr => div(sin(a), cos(a));
export const sigmoid = (a: Value): Expr => div(1, add(1, exp(neg(a))));
export const clamp = (v: Value, lo: Value = 0, hi: Value = 1) => min(max(v, lo), hi);
export const mix = (a: Value, b: Value, t: Value) => add(a, mul(sub(b, a), t));
/** Note: t is evaluated three times, so keep edge expressions small. */
export const smoothstep = (lo: number, hi: number, v: Value) => {
  const t = clamp(div(sub(v, lo), hi - lo));
  return mul(mul(t, t), sub(3, mul(2, t)));
};
/** Signed distance from (x, y) to a rounded rectangle centred at (cx, cy) with half size (hw, hh). */
export function sdRoundRect(x: Value, y: Value, cx: Value, cy: Value, hw: Value, hh: Value, r: Value): Expr {
  const qx = sub(abs(sub(x, cx)), sub(hw, r)), qy = sub(abs(sub(y, cy)), sub(hh, r));
  const outside = sqrt(add(pow(max(qx, 0), 2), pow(max(qy, 0), 2)));
  return sub(add(outside, min(max(qx, qy), 0)), r);
}

/** Packs 0..1 channels into one 0xRRGGBB integer, which float32 holds exactly. */
export function packRgb(r: Value, g: Value, b: Value): Expr {
  const byte = (v: Value) => floor(add(mul(clamp(v), 255), 0.5));
  return add(add(mul(byte(r), 65536), mul(byte(g), 256)), byte(b));
}

export interface Program { ops: Int32Array; args: Int32Array; consts: Float64Array }

export function compile(root: Expr): Program {
  if (root.depth > MAX_STACK) throw new Error(`Expression needs ${root.depth} stack slots; mgpu allows ${MAX_STACK}`);
  const ops: number[] = [], args: number[] = [], consts: number[] = [];
  const emit = (n: Expr) => {
    for (const k of n.kids) emit(k);
    ops.push(n.op);
    args.push(n.op === Op.CONST ? consts.push(n.value) - 1 : n.op === Op.COORD ? n.value : 0);
  };
  emit(root);
  return { ops: Int32Array.from(ops), args: Int32Array.from(args), consts: Float64Array.from(consts) };
}
