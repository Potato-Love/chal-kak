interface TransformMatrix {
  readonly rows: number;
  readonly columns: number;
  readonly data: readonly number[];
}

/** Diagnostic only. Angles describe the canonical-to-observed rotation in the metric camera frame. */
export function decomposeFaceMatrix({ rows, columns, data }: TransformMatrix) {
  if (rows !== 4 || columns !== 4 || data.length !== 16 || !data.every(Number.isFinite)) return;
  const homogeneous = (a: number, b: number, c: number) =>
    Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(data[15] - 1)) < 1e-4;
  const rowMajor = homogeneous(data[12], data[13], data[14]);
  const columnMajor = homogeneous(data[3], data[7], data[11]);
  // A translation of zero makes the layout ambiguous.
  if (rowMajor === columnMajor) return;
  const r = (row: number, column: number) => data[rowMajor ? row * 4 + column : column * 4 + row];
  const basis = [0, 1, 2].map(column => [r(0, column), r(1, column), r(2, column)]);
  const scales = basis.map(vector => Math.hypot(...vector));
  if (Math.min(...scales) < 1e-5 || Math.max(...scales) / Math.min(...scales) > 1.05) return;
  const [x, y, z] = basis.map((vector, i) => vector.map(value => value / scales[i]));
  const dot = (a: number[], b: number[]) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  if ([dot(x, y), dot(y, z), dot(x, z)].some(value => Math.abs(value) > 0.03)) return;
  const determinant = dot(x, [y[1] * z[2] - y[2] * z[1], y[2] * z[0] - y[0] * z[2], y[0] * z[1] - y[1] * z[0]]);
  if (Math.abs(determinant - 1) > 0.04 || Math.hypot(x[0], x[1]) < 0.02) return;
  const degrees = 180 / Math.PI;
  return {
    layout: rowMajor ? "row-major" : "column-major",
    pitchDegrees: Math.atan2(y[2], z[2]) * degrees,
    yawDegrees: Math.atan2(-x[2], Math.hypot(x[0], x[1])) * degrees,
    rollDegrees: Math.atan2(x[1], x[0]) * degrees,
  };
}
