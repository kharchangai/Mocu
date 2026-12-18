export type Point = { x:number; y:number };

export function dragged(start:Point, end:Point) {
  return Math.hypot(end.x-start.x,end.y-start.y) >= 4;
}

// Use screen pixels for the snap distance even when the canvas is zoomed out.
export function snapTarget(point:Point, targets:(Point & {id:string})[], zoom:number) {
  let nearest: string | undefined;
  let distance = Math.max(16, 10 * zoom);
  for (const target of targets) {
    const d = Math.hypot(point.x-target.x,point.y-target.y) * zoom;
    if (d <= distance) { nearest = target.id; distance = d; }
  }
  return nearest;
}
