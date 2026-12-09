// Fisicas de la moto de agua: flotacion sobre las olas (4 puntos), empuje del chorro,
// deriva lateral, saltos con las olas, inclinacion en curvas y choques.
import { waveHeight } from './waves.js';
import { clamp, smoothstep, damp, wrapAngle } from './util.js';
import { GATE_HALF } from './track.js';

export const LAPS = 3;
const THRUST = 9.6, C1 = 0.05, C2 = 0.00594, TURBO = 1.9;
const MAX_YAW = 1.6;

export class Craft {
  constructor({ name, parts, isPlayer = false, color = '#fff', skill = 1 }) {
    this.name = name;
    this.parts = parts;
    this.isPlayer = isPlayer;
    this.color = color;
    this.skill = skill;
    this.thrustMul = skill;
    this.x = 0; this.y = 0; this.z = 0;
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.yaw = 0; this.yawRate = 0;
    this.pitch = 0; this.pitchV = 0; this.roll = 0; this.rollV = 0;
    this.throttle = 0; this.brake = 0; this.steer = 0; this.steerVis = 0; this.turboReq = false;
    this.turbo = 0.5; this.turboOn = false;
    this.inWater = true; this.airTime = 0; this.prevH = 0;
    this.speed = 0; this.fwd = 0;
    this.events = [];
    this.resetRace();
  }

  resetRace() {
    this.idx = -1; this.lap = 0; this.progress = 0; this.finished = false; this.finishTime = 0;
    this.penalty = 0; this.wrongWay = 0; this.stuck = 0; this.lastSafe = null; this.lapTimes = []; this.lapStart = 0;
  }

  place(x, z, yaw) {
    this.x = x; this.z = z; this.yaw = yaw;
    this.y = waveHeight(x, z) - 0.12;
    this.vx = this.vz = this.vy = 0;
    this.yawRate = this.pitch = this.pitchV = this.roll = this.rollV = 0;
    this.prevH = this.y;
  }

  get fx() { return -Math.sin(this.yaw); }
  get fz() { return -Math.cos(this.yaw); }

  step(dt, t, world) {
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    const hF = waveHeight(this.x + fx * 1.25, this.z + fz * 1.25, t);
    const hB = waveHeight(this.x - fx * 1.1, this.z - fz * 1.1, t);
    const hL = waveHeight(this.x - rx * 0.5, this.z - rz * 0.5, t);
    const hR = waveHeight(this.x + rx * 0.5, this.z + rz * 0.5, t);
    const hAvg = (hF + hB + hL + hR) * 0.25;
    const surfVy = clamp((hAvg - this.prevH) / dt, -12, 12);
    this.prevH = hAvg;

    let fwd = this.vx * fx + this.vz * fz;
    let lat = this.vx * rx + this.vz * rz;
    const sp = Math.abs(fwd);

    // --- vertical ---
    const lift = 0.1 * smoothstep(4, 18, sp);
    const target = hAvg - 0.13 + lift;
    const sub = target - this.y;
    const wasAir = !this.inWater;
    if (sub > -0.07) {
      this.vy += (58 * sub - 7.5 * (this.vy - surfVy)) * dt;
      if (wasAir && this.airTime > 0.22) {
        const impact = Math.max(0, -this.vy + surfVy);
        this.events.push({ type: 'land', impact: this.airTime * 4 + impact });
        fwd *= 1 - Math.min(0.12, this.airTime * 0.08);
      }
      this.inWater = true;
      this.airTime = 0;
    } else {
      this.vy -= 9.81 * 1.18 * dt;
      this.inWater = false;
      this.airTime += dt;
    }
    this.y += this.vy * dt;

    // --- empuje y resistencia ---
    this.turboOn = this.turboReq && this.turbo > 0.02 && this.throttle > 0.3;
    if (this.turboOn) this.turbo = Math.max(0, this.turbo - dt / 3.2);
    const wet = this.inWater || sub > -0.25;
    if (wet) {
      const thrust = this.throttle * THRUST * this.thrustMul * (this.turboOn ? TURBO : 1);
      fwd += thrust * dt;
      if (this.brake > 0) {
        if (fwd > 0.5) fwd -= this.brake * 11 * dt;
        else fwd = Math.max(-5, fwd - this.brake * 3.2 * dt);
      }
      let drag = C1 * fwd + C2 * fwd * Math.abs(fwd);
      if (this.throttle < 0.05) drag += Math.sign(fwd) * Math.min(Math.abs(fwd) * 2, 1.7);
      drag += Math.abs(this.steer) * fwd * 0.05 * smoothstep(8, 30, sp);
      fwd -= drag * dt;
      const grip = 4.9 - 2.0 * smoothstep(10, 48, sp);
      lat *= Math.exp(-grip * dt);
    } else {
      fwd -= C2 * 0.3 * fwd * Math.abs(fwd) * dt;
    }

    // --- direccion ---
    const sf = clamp(sp / 7, 0.14, 1) * (1 - 0.38 * smoothstep(15, 50, sp));
    const tf = this.inWater ? 0.5 + 0.5 * Math.max(this.throttle, this.turboOn ? 1 : 0) : 0.12;
    const targetYaw = -this.steer * MAX_YAW * sf * tf * (fwd < -0.5 ? -1 : 1);
    this.yawRate = damp(this.yawRate, targetYaw, 5.5, dt);
    this.yaw = wrapAngle(this.yaw + this.yawRate * dt);
    this.steerVis = damp(this.steerVis, this.steer, 8, dt);

    // recomponer velocidad con la nueva orientacion (el casco "agarra" el agua)
    const nfx = -Math.sin(this.yaw), nfz = -Math.cos(this.yaw);
    const nrx = Math.cos(this.yaw), nrz = -Math.sin(this.yaw);
    this.vx = nfx * fwd + nrx * lat;
    this.vz = nfz * fwd + nrz * lat;

    // --- cabeceo y balanceo ---
    const wavePitch = Math.atan2(hF - hB, 2.35);
    const waveRoll = Math.atan2(hR - hL, 1.0);
    if (this.inWater) {
      const tp = wavePitch + 0.075 * smoothstep(2, 12, sp) * (1 - 0.55 * smoothstep(18, 45, sp)) + this.throttle * 0.03 * (1 - smoothstep(5, 20, sp));
      this.pitchV += (40 * (tp - this.pitch) - 7 * this.pitchV) * dt;
      const tr = waveRoll * 0.6 - this.steerVis * 0.38 * smoothstep(3, 20, sp) * tf;
      this.rollV += (30 * (tr - this.roll) - 6.5 * this.rollV) * dt;
    } else {
      this.pitchV -= 1.1 * dt;
      this.pitchV *= Math.exp(-0.8 * dt);
      this.rollV *= Math.exp(-1.5 * dt);
    }
    this.pitch = clamp(this.pitch + this.pitchV * dt, -0.6, 0.7);
    this.roll = clamp(this.roll + this.rollV * dt, -0.8, 0.8);

    // --- mover ---
    const px = this.x, pz = this.z;
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // --- costa y rocas ---
    const ter = world.terrain;
    const ht = ter.heightAt(this.x, this.z);
    if (ht > -0.6) {
      const k = clamp((ht + 0.6) / 0.9, 0, 1);
      const n = ter.normalAt(this.x, this.z);
      const decay = Math.exp(-5 * k * dt);
      this.vx = this.vx * decay + n.x * 30 * k * dt;
      this.vz = this.vz * decay + n.z * 30 * k * dt;
      if (ht > 0.3) {
        this.x = px; this.z = pz;
        const vn = this.vx * n.x + this.vz * n.z;
        if (vn < 0) { this.vx -= vn * n.x * 1.3; this.vz -= vn * n.z * 1.3; }
        if (sp > 6) this.events.push({ type: 'bump', impact: sp * 0.1 });
      }
      if (this.y < ht + 0.05) { this.y = ht + 0.05; this.vy = Math.max(this.vy, 0); }
    }
    for (const c of world.colliders) {
      const dx = this.x - c.x, dz = this.z - c.z;
      const rr = c.r + 1.05;
      const d2 = dx * dx + dz * dz;
      if (d2 < rr * rr && d2 > 1e-6) {
        const d = Math.sqrt(d2), nx = dx / d, nz = dz / d;
        this.x = c.x + nx * rr; this.z = c.z + nz * rr;
        const vn = this.vx * nx + this.vz * nz;
        if (vn < 0) {
          if (c.buoy) {
            c.buoy.vx -= nx * -vn * 0.9; c.buoy.vz -= nz * -vn * 0.9;
            this.vx -= vn * nx * 0.6; this.vz -= vn * nz * 0.6;
          } else {
            this.vx -= vn * nx * 1.35; this.vz -= vn * nz * 1.35;
            this.vx *= 0.8; this.vz *= 0.8;
          }
          if (-vn > 3) this.events.push({ type: 'bump', impact: -vn * 0.15 });
        }
      }
    }
    // limites del mundo
    const b = ter.bounds;
    this.x = clamp(this.x, b.x0 + 60, b.x0 + b.S - 60);
    this.z = clamp(this.z, b.z0 + 60, b.z0 + b.S - 60);

    this.fwd = this.vx * nfx + this.vz * nfz;
    this.speed = Math.hypot(this.vx, this.vz);
  }

  addTurbo(v) { this.turbo = clamp(this.turbo + v, 0, 1); }

  // progreso en el circuito, vueltas y puertas de boyas
  track(track, raceTime, racing, onEvent) {
    const N = track.N;
    const prev = this.idx;
    const idx = track.nearest(this.x, this.z, prev, prev < 0 ? 0 : 45);
    this.idx = idx;
    if (prev < 0) { this.progress = this.lap * N + idx; return; }
    let d = idx - prev;
    if (d < -N / 2) {
      // cruzo la linea hacia adelante
      if (racing && !this.finished) {
        if (this.lap >= 1) this.lapTimes.push(raceTime - this.lapStart);
        this.lapStart = raceTime;
      }
      this.lap++;
      const lat = track.lateral(0, this.x, this.z);
      if (racing && Math.abs(lat) > GATE_HALF + 3) this.miss(onEvent);
      if (racing && !this.finished && this.lap > LAPS) {
        this.finished = true;
        this.finishTime = raceTime + this.penalty;
        onEvent && onEvent(this, 'finish');
      } else if (racing && this.lap >= 1) onEvent && onEvent(this, 'lap');
    } else if (d > N / 2) {
      this.lap--;
    } else if (d > 0 && racing) {
      for (let k = 1; k < track.gates.length; k++) {
        const g = track.gates[k];
        if (prev < g && idx >= g) {
          const lat = track.lateral(g, this.x, this.z);
          if (Math.abs(lat) > GATE_HALF + 1.2) this.miss(onEvent);
          else { this.addTurbo(0.07); onEvent && onEvent(this, 'gate'); }
        }
      }
    }
    this.progress = this.lap * N + idx;
    const dot = this.fx * track.tx[idx] + this.fz * track.tz[idx];
    this.wrongWay = dot < -0.25 && this.fwd > 4 ? this.wrongWay + 1 / 60 : 0;
    if (Math.abs(track.lateral(idx, this.x, this.z)) < 30 && this.inWater) this.lastSafe = idx;
  }

  miss(onEvent) {
    this.penalty += 2;
    onEvent && onEvent(this, 'miss');
  }
}

export function collideCrafts(list) {
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j];
    const dx = b.x - a.x, dz = b.z - a.z;
    const d2 = dx * dx + dz * dz;
    const R = 2.3;
    if (d2 < R * R && d2 > 1e-6 && Math.abs(a.y - b.y) < 1.5) {
      const d = Math.sqrt(d2), nx = dx / d, nz = dz / d;
      const push = (R - d) * 0.5;
      a.x -= nx * push; a.z -= nz * push;
      b.x += nx * push; b.z += nz * push;
      const rv = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
      if (rv < 0) {
        const j = -rv * 0.65;
        a.vx -= nx * j; a.vz -= nz * j;
        b.vx += nx * j; b.vz += nz * j;
        a.events.push({ type: 'bump', impact: j * 0.3 });
        b.events.push({ type: 'bump', impact: j * 0.3 });
      }
    }
  }
}
