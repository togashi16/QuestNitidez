// Pilotos rivales: siguen la linea de carrera, frenan antes de las curvas y usan turbo en las rectas.
import { clamp, wrapAngle, smoothstep } from './util.js';

export function driveAI(c, track, dt, t, leaderGap) {
  const N = track.N;
  const v = Math.max(0, c.fwd);
  if (c.idx < 0) return;
  const look = Math.max(3, Math.round((9 + v * 0.7) / track.seg));
  const ti = (c.idx + look) % N;
  const lane = c.lane + Math.sin(t * 0.13 + c.lanePhase) * 4;
  const tx = track.px[ti] + track.leftX(ti) * lane;
  const tz = track.pz[ti] + track.leftZ(ti) * lane;
  const desired = Math.atan2(-(tx - c.x), -(tz - c.z));
  const err = wrapAngle(desired - c.yaw);
  c.steer = clamp(-err * 2.6 + c.yawRate * 0.25, -1, 1);

  // planificar velocidad segun la curvatura que viene
  let k = 0;
  const span = Math.round((35 + v * 1.6) / track.seg);
  for (let s = 0; s < span; s += 2) k = Math.max(k, track.curv[(c.idx + look + s) % N]);
  const yawCap = 1.6 * (1 - 0.38 * smoothstep(15, 50, v)) * c.corner;
  const vmax = k > 1e-4 ? yawCap / k : 99;
  const targetV = Math.min(vmax, 52);
  if (v < targetV - 1) { c.throttle = 1; c.brake = 0; }
  else if (v > targetV + 5) { c.throttle = 0; c.brake = 0.5; }
  else { c.throttle = 0.35; c.brake = 0; }
  if (Math.abs(err) > 1.2) c.throttle = Math.min(c.throttle, 0.5);

  // turbo en rectas
  c.turboReq = c.turbo > 0.35 && k < 0.004 && v > 22 && Math.abs(err) < 0.2;

  // ligera compensacion para mantener la carrera emocionante
  c.thrustMul = c.skill + clamp(leaderGap / (N * 0.45), -0.1, 0.06);

  // atascado -> volver al circuito
  if (v < 2) c.stuck += dt; else c.stuck = 0;
}
