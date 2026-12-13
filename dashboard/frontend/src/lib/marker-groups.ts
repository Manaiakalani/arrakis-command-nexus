// Bucket anchors in screen pixels, then check neighbouring buckets to avoid
// splitting almost coincident targets at a cell boundary. Keep input order.
export function markerGroups<T extends { left: number; top: number }>(points: T[], pixels: number, gap = 48) {
  const groups: T[][] = [];
  if (!pixels) return groups;
  const cells = new Map<string, T[]>();
  const unit = pixels / (100 * gap);
  for (const point of points) {
    const x = Math.floor(point.left * unit);
    const y = Math.floor(point.top * unit);
    let nearby: T[] | undefined;
    for (let i = x - 1; !nearby && i <= x + 1; i++) {
      for (let j = y - 1; j <= y + 1; j++) {
        const group = cells.get(i + ',' + j);
        if (group && Math.max(Math.abs(group[0].left - point.left), Math.abs(group[0].top - point.top)) * unit < 1) {
          nearby = group;
          break;
        }
      }
    }
    if (nearby) nearby.push(point);
    else {
      const group = [point];
      groups.push(group);
      cells.set(x + ',' + y, group);
    }
  }
  return groups;
}
