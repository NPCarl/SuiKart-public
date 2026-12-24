// Authoring a track's centreline as "go straight, turn left, ..." with named marks along the way.
//
// Downpour Drift, Area Fifty-Fun and Sno-Fi Summit lay out their roads with a PathBuilder; ribbon.ts's buildPath then
// turns the commands into vertices. Pure arithmetic on exactMath, like the rest of the sim: the same layout comes
// out in every engine, so a race replays bit for bit.
//
// Conventions match ribbon.ts: forward is (sin h, cos h), a positive angle turns LEFT.
import * as Exact from './exactMath.ts';
import type { PathCommand } from './ribbon.ts';

/** A position on the ground and the heading there. */
export type Pose = { x: number; z: number; h: number };

/** The unit vector a heading points along. */
export const headingVector = (h: number) => ({ x: Exact.sin(h), z: Exact.cos(h) });

/** How far an arc of `radius` turning `angle` (positive = left) moves you, starting at heading `h`. */
export function arcDisplacement(h: number, radius: number, angle: number) {
  const k = (angle < 0 ? -1 : 1) / radius;
  return { x: (Exact.cos(h) - Exact.cos(h + angle)) / k, z: (Exact.sin(h + angle) - Exact.sin(h)) / k };
}

/** The pose after driving one command. */
export function advancePose(p: Pose, c: PathCommand): Pose {
  if ('line' in c) {
    const d = headingVector(p.h);
    return { x: p.x + d.x * c.line, z: p.z + d.z * c.line, h: p.h };
  }
  const d = arcDisplacement(p.h, c.arc.radius, c.arc.angle);
  return { x: p.x + d.x, z: p.z + d.z, h: p.h + c.arc.angle };
}

/** Metres of road one command lays. */
export const commandLength = (c: PathCommand) => ('line' in c ? c.line : Math.abs(c.arc.angle) * c.arc.radius);

/**
 * Line L1, arc (radius, angle), line L2 from `p` to the target pose. The arc angle closes the heading; L1 and L2 solve
 * the position (a 2x2 linear system). Throws if the target needs a negative straight (the layout must change).
 * `wrapAngle`: turn the short way round (the heading difference folded into (-pi, pi]) instead of by the plain
 * difference.
 */
export function closePath(p: Pose, target: Pose, radius: number, label: string, wrapAngle = false): PathCommand[] {
  let angle = wrapAngle ? Exact.atan2(Exact.sin(target.h - p.h), Exact.cos(target.h - p.h)) : target.h - p.h;
  if (Math.abs(angle) < 1e-9) angle = 0;
  const a = headingVector(p.h),
    b = headingVector(p.h + angle);
  const arc = angle === 0 ? { x: 0, z: 0 } : arcDisplacement(p.h, radius, angle);
  const rx = target.x - p.x - arc.x,
    rz = target.z - p.z - arc.z;
  const det = a.x * b.z - a.z * b.x;
  if (Math.abs(det) < 1e-9) throw new Error(label + ': parallel closure, add a turn');
  const l1 = (rx * b.z - rz * b.x) / det,
    l2 = (a.x * rz - a.z * rx) / det;
  if (l1 < -1e-6 || l2 < -1e-6) throw new Error(label + ': closure needs L1=' + l1.toFixed(2) + ' L2=' + l2.toFixed(2));
  const out: PathCommand[] = [];
  if (l1 > 1e-6) out.push({ line: l1 });
  if (angle !== 0) out.push({ arc: { radius, angle } });
  if (l2 > 1e-6) out.push({ line: l2 });
  return out;
}

/** A centreline built command by command, with the station (`u`, metres from the start) of each named mark. */
export class PathBuilder {
  readonly cmds: PathCommand[] = [];
  readonly marks: Record<string, number> = {};
  pose: Pose;
  u = 0;
  private readonly wrapAngle: boolean;
  /** `wrapAngle`: close() turns the short way round (see closePath). */
  constructor(start: Pose, opts: { wrapAngle?: boolean } = {}) {
    this.pose = start;
    this.wrapAngle = opts.wrapAngle ?? false;
  }
  mark(name: string) {
    this.marks[name] = this.u;
    return this;
  }
  line(l: number) {
    return this.push({ line: l });
  }
  /** Turn `deg` degrees (positive = left) on a centreline radius. */
  turn(radius: number, deg: number) {
    return this.push({ arc: { radius, angle: (deg * Math.PI) / 180 } });
  }
  push(c: PathCommand) {
    this.cmds.push(c);
    this.pose = advancePose(this.pose, c);
    this.u += commandLength(c);
    return this;
  }
  /** Parallel target: a lane change (S-bend of two equal arcs) then a straight onto the target pose. */
  shift(target: Pose, radius: number, label: string) {
    const left = { x: Exact.cos(this.pose.h), z: -Exact.sin(this.pose.h) },
      f = headingVector(this.pose.h);
    const dx = target.x - this.pose.x,
      dz = target.z - this.pose.z;
    const off = dx * left.x + dz * left.z,
      ahead = dx * f.x + dz * f.z;
    if (Math.abs(off) > 4 * radius) throw new Error(label + ': lane change too wide');
    const a = Exact.acos(1 - Math.abs(off) / (2 * radius)),
      sign = Math.sign(off);
    const run = ahead - 2 * radius * Exact.sin(a);
    if (run < -1e-6) throw new Error(label + ': lane change needs ' + (-run).toFixed(1) + ' m more room');
    // Straight first, then the lane change right before the target.
    if (run > 1e-6) this.line(run);
    this.turn(radius, (sign * a * 180) / Math.PI).turn(radius, (-sign * a * 180) / Math.PI);
    return this;
  }
  /** Line, arc, line onto `target` (closePath); a failure says where the path had got to. */
  close(target: Pose, radius: number, label: string) {
    const at =
      ' (from x ' +
      this.pose.x.toFixed(1) +
      ' z ' +
      this.pose.z.toFixed(1) +
      ' h ' +
      ((this.pose.h * 180) / Math.PI).toFixed(0) +
      ')';
    let cmds: PathCommand[];
    try {
      cmds = closePath(this.pose, target, radius, label, this.wrapAngle);
    } catch (e) {
      throw new Error(String((e as Error).message) + at);
    }
    for (const c of cmds) this.push(c);
    return this;
  }
}
