/** Adds a smooth line through points given as x, y, x, y… */
export function trace(path: Path2D | CanvasRenderingContext2D, p: number[]) {
  path.moveTo(p[0], p[1])
  for (let i = 2; i < p.length - 2; i += 2) path.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2)
  path.lineTo(p[p.length - 2], p[p.length - 1])
}
