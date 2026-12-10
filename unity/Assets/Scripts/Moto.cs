// Fisicas de la moto de agua (craft.js) y pilotos rivales (ai.js), en el espacio de three.js.
using System.Collections.Generic;
using UnityEngine;

public struct Evento
{
    public string type;
    public float impact;
    public Evento(string t, float i) { type = t; impact = i; }
}

public class Moto
{
    public const int LAPS = 3;
    const float THRUST = 9.6f, C1 = 0.05f, C2 = 0.00594f, TURBO = 1.9f, MAX_YAW = 1.6f;

    public string name;
    public bool isPlayer;
    public string color;
    public float skill, thrustMul;
    public float x, y, z, vx, vy, vz, yaw, yawRate, pitch, pitchV, roll, rollV;
    public float throttle, brake, steer, steerVis;
    public bool turboReq, turboOn;
    public float turbo = 0.5f;
    public bool inWater = true;
    public float airTime, prevH, speed, fwd;
    public List<Evento> events = new List<Evento>();
    // carrera
    public int idx, lap;
    public float progress, finishTime, penalty, wrongWay, stuck, lapStart;
    public bool finished;
    public int lastSafe = -1;
    public List<float> lapTimes = new List<float>();
    // IA
    public float lane, lanePhase, corner = 0.85f;
    // piezas en Unity
    public Transform root, bars;

    public Moto(string name, bool isPlayer, string color, float skill)
    {
        this.name = name; this.isPlayer = isPlayer; this.color = color; this.skill = skill; thrustMul = skill;
        ResetRace();
    }

    public void ResetRace()
    {
        idx = -1; lap = 0; progress = 0; finished = false; finishTime = 0;
        penalty = 0; wrongWay = 0; stuck = 0; lastSafe = -1; lapTimes.Clear(); lapStart = 0;
    }

    public void Place(float px, float pz, float pyaw)
    {
        x = px; z = pz; yaw = pyaw;
        y = Olas.Altura(x, z) - 0.12f;
        vx = vz = vy = 0;
        yawRate = pitch = pitchV = roll = rollV = 0;
        prevH = y;
    }

    public float Fx { get { return -Mathf.Sin(yaw); } }
    public float Fz { get { return -Mathf.Cos(yaw); } }

    public void Step(float dt, float t, Terreno ter, List<Obstaculo> colliders)
    {
        float fx = -Mathf.Sin(yaw), fz = -Mathf.Cos(yaw);
        float rx = Mathf.Cos(yaw), rz = -Mathf.Sin(yaw);
        float hF = Olas.Altura(x + fx * 1.25f, z + fz * 1.25f, t);
        float hB = Olas.Altura(x - fx * 1.1f, z - fz * 1.1f, t);
        float hL = Olas.Altura(x - rx * 0.5f, z - rz * 0.5f, t);
        float hR = Olas.Altura(x + rx * 0.5f, z + rz * 0.5f, t);
        float hAvg = (hF + hB + hL + hR) * 0.25f;
        float surfVy = U.Clamp((hAvg - prevH) / dt, -12, 12);
        prevH = hAvg;

        float f = vx * fx + vz * fz;
        float lat = vx * rx + vz * rz;
        float sp = Mathf.Abs(f);

        // vertical
        float lift = 0.1f * U.Smooth(4, 18, sp);
        float target = hAvg - 0.13f + lift;
        float sub = target - y;
        bool wasAir = !inWater;
        if (sub > -0.07f)
        {
            vy += (58 * sub - 7.5f * (vy - surfVy)) * dt;
            if (wasAir && airTime > 0.22f)
            {
                float impact = Mathf.Max(0, -vy + surfVy);
                events.Add(new Evento("land", airTime * 4 + impact));
                f *= 1 - Mathf.Min(0.12f, airTime * 0.08f);
            }
            inWater = true;
            airTime = 0;
        }
        else
        {
            vy -= 9.81f * 1.18f * dt;
            inWater = false;
            airTime += dt;
        }
        y += vy * dt;

        // empuje y resistencia
        turboOn = turboReq && turbo > 0.02f && throttle > 0.3f;
        if (turboOn) turbo = Mathf.Max(0, turbo - dt / 3.2f);
        bool wet = inWater || sub > -0.25f;
        if (wet)
        {
            float thrust = throttle * THRUST * thrustMul * (turboOn ? TURBO : 1);
            f += thrust * dt;
            if (brake > 0)
            {
                if (f > 0.5f) f -= brake * 11 * dt;
                else f = Mathf.Max(-5, f - brake * 3.2f * dt);
            }
            float drag = C1 * f + C2 * f * Mathf.Abs(f);
            if (throttle < 0.05f) drag += Mathf.Sign(f) * Mathf.Min(Mathf.Abs(f) * 2, 1.7f) * (f == 0 ? 0 : 1);
            drag += Mathf.Abs(steer) * f * 0.05f * U.Smooth(8, 30, sp);
            f -= drag * dt;
            float grip = 4.9f - 2.0f * U.Smooth(10, 48, sp);
            lat *= Mathf.Exp(-grip * dt);
        }
        else
        {
            f -= C2 * 0.3f * f * Mathf.Abs(f) * dt;
        }

        // direccion
        float sf = U.Clamp(sp / 7, 0.14f, 1) * (1 - 0.38f * U.Smooth(15, 50, sp));
        float tf = inWater ? 0.5f + 0.5f * Mathf.Max(throttle, turboOn ? 1 : 0) : 0.12f;
        float targetYaw = -steer * MAX_YAW * sf * tf * (f < -0.5f ? -1 : 1);
        yawRate = U.Damp(yawRate, targetYaw, 5.5f, dt);
        yaw = U.Wrap(yaw + yawRate * dt);
        steerVis = U.Damp(steerVis, steer, 8, dt);

        float nfx = -Mathf.Sin(yaw), nfz = -Mathf.Cos(yaw);
        float nrx = Mathf.Cos(yaw), nrz = -Mathf.Sin(yaw);
        vx = nfx * f + nrx * lat;
        vz = nfz * f + nrz * lat;

        // cabeceo y balanceo
        float wavePitch = Mathf.Atan2(hF - hB, 2.35f);
        float waveRoll = Mathf.Atan2(hR - hL, 1.0f);
        if (inWater)
        {
            float tp = wavePitch + 0.075f * U.Smooth(2, 12, sp) * (1 - 0.55f * U.Smooth(18, 45, sp)) + throttle * 0.03f * (1 - U.Smooth(5, 20, sp));
            pitchV += (40 * (tp - pitch) - 7 * pitchV) * dt;
            float tr = waveRoll * 0.6f - steerVis * 0.38f * U.Smooth(3, 20, sp) * tf;
            rollV += (30 * (tr - roll) - 6.5f * rollV) * dt;
        }
        else
        {
            pitchV -= 1.1f * dt;
            pitchV *= Mathf.Exp(-0.8f * dt);
            rollV *= Mathf.Exp(-1.5f * dt);
        }
        pitch = U.Clamp(pitch + pitchV * dt, -0.6f, 0.7f);
        roll = U.Clamp(roll + rollV * dt, -0.8f, 0.8f);

        // mover
        float ox = x, oz = z;
        x += vx * dt;
        z += vz * dt;

        // costa y rocas
        float ht = ter.HeightAt(x, z);
        if (ht > -0.6f)
        {
            float k = U.Clamp((ht + 0.6f) / 0.9f, 0, 1);
            Vector3 n = ter.NormalAt(x, z);
            float decay = Mathf.Exp(-5 * k * dt);
            vx = vx * decay + n.x * 30 * k * dt;
            vz = vz * decay + n.z * 30 * k * dt;
            if (ht > 0.3f)
            {
                x = ox; z = oz;
                float vn = vx * n.x + vz * n.z;
                if (vn < 0) { vx -= vn * n.x * 1.3f; vz -= vn * n.z * 1.3f; }
                if (sp > 6) events.Add(new Evento("bump", sp * 0.1f));
            }
            if (y < ht + 0.05f) { y = ht + 0.05f; vy = Mathf.Max(vy, 0); }
        }
        for (int i = 0; i < colliders.Count; i++)
        {
            var c = colliders[i];
            float dx = x - c.x, dz = z - c.z;
            float rr = c.r + 1.05f;
            float d2 = dx * dx + dz * dz;
            if (d2 < rr * rr && d2 > 1e-6f)
            {
                float d = Mathf.Sqrt(d2), nx = dx / d, nz = dz / d;
                x = c.x + nx * rr; z = c.z + nz * rr;
                float vn = vx * nx + vz * nz;
                if (vn < 0)
                {
                    if (c.boya != null)
                    {
                        c.boya.vx -= nx * -vn * 0.9f; c.boya.vz -= nz * -vn * 0.9f;
                        vx -= vn * nx * 0.6f; vz -= vn * nz * 0.6f;
                    }
                    else
                    {
                        vx -= vn * nx * 1.35f; vz -= vn * nz * 1.35f;
                        vx *= 0.8f; vz *= 0.8f;
                    }
                    if (-vn > 3) events.Add(new Evento("bump", -vn * 0.15f));
                }
            }
        }
        x = U.Clamp(x, ter.x0 + 60, ter.x0 + ter.S - 60);
        z = U.Clamp(z, ter.z0 + 60, ter.z0 + ter.S - 60);

        fwd = vx * nfx + vz * nfz;
        speed = U.Hypot(vx, vz);
    }

    public void AddTurbo(float v) { turbo = U.Clamp(turbo + v, 0, 1); }

    public delegate void AlEvento(Moto c, string type);

    public void Track(Circuito track, float raceTime, bool racing, AlEvento onEvent)
    {
        int N = track.N;
        int prev = idx;
        int i = track.Nearest(x, z, prev, prev < 0 ? 0 : 45);
        idx = i;
        if (prev < 0) { progress = lap * N + i; return; }
        int d = i - prev;
        if (d < -N / 2)
        {
            if (racing && !finished)
            {
                if (lap >= 1) lapTimes.Add(raceTime - lapStart);
                lapStart = raceTime;
            }
            lap++;
            float lat0 = track.Lateral(0, x, z);
            if (racing && Mathf.Abs(lat0) > Circuito.GATE_HALF + 3) Miss(onEvent);
            if (racing && !finished && lap > LAPS)
            {
                finished = true;
                finishTime = raceTime + penalty;
                if (onEvent != null) onEvent(this, "finish");
            }
            else if (racing && lap >= 1 && onEvent != null) onEvent(this, "lap");
        }
        else if (d > N / 2)
        {
            lap--;
        }
        else if (d > 0 && racing)
        {
            for (int k = 1; k < track.gates.Length; k++)
            {
                int g = track.gates[k];
                if (prev < g && i >= g)
                {
                    float lat = track.Lateral(g, x, z);
                    if (Mathf.Abs(lat) > Circuito.GATE_HALF + 1.2f) Miss(onEvent);
                    else { AddTurbo(0.07f); if (onEvent != null) onEvent(this, "gate"); }
                }
            }
        }
        progress = lap * N + i;
        float dot = Fx * track.tx[i] + Fz * track.tz[i];
        wrongWay = dot < -0.25f && fwd > 4 ? wrongWay + 1f / 60f : 0;
        if (Mathf.Abs(track.Lateral(i, x, z)) < 30 && inWater) lastSafe = i;
    }

    void Miss(AlEvento onEvent)
    {
        penalty += 2;
        if (onEvent != null) onEvent(this, "miss");
    }

    public static void Colisiones(List<Moto> list)
    {
        for (int i = 0; i < list.Count; i++)
            for (int j = i + 1; j < list.Count; j++)
            {
                Moto a = list[i], b = list[j];
                float dx = b.x - a.x, dz = b.z - a.z;
                float d2 = dx * dx + dz * dz;
                const float R = 2.3f;
                if (d2 < R * R && d2 > 1e-6f && Mathf.Abs(a.y - b.y) < 1.5f)
                {
                    float d = Mathf.Sqrt(d2), nx = dx / d, nz = dz / d;
                    float push = (R - d) * 0.5f;
                    a.x -= nx * push; a.z -= nz * push;
                    b.x += nx * push; b.z += nz * push;
                    float rv = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
                    if (rv < 0)
                    {
                        float jj = -rv * 0.65f;
                        a.vx -= nx * jj; a.vz -= nz * jj;
                        b.vx += nx * jj; b.vz += nz * jj;
                        a.events.Add(new Evento("bump", jj * 0.3f));
                        b.events.Add(new Evento("bump", jj * 0.3f));
                    }
                }
            }
    }

    // ---- IA (ai.js) ----
    public static void Pilotar(Moto c, Circuito track, float dt, float t, float leaderGap)
    {
        int N = track.N;
        float v = Mathf.Max(0, c.fwd);
        if (c.idx < 0) return;
        int look = Mathf.Max(3, Mathf.RoundToInt((9 + v * 0.7f) / track.seg));
        int ti = (c.idx + look) % N;
        float lane = c.lane + Mathf.Sin(t * 0.13f + c.lanePhase) * 4;
        float tx = track.px[ti] + track.LeftX(ti) * lane;
        float tz = track.pz[ti] + track.LeftZ(ti) * lane;
        float desired = Mathf.Atan2(-(tx - c.x), -(tz - c.z));
        float err = U.Wrap(desired - c.yaw);
        c.steer = U.Clamp(-err * 2.6f + c.yawRate * 0.25f, -1, 1);

        float k = 0;
        int span = Mathf.RoundToInt((35 + v * 1.6f) / track.seg);
        for (int s = 0; s < span; s += 2) k = Mathf.Max(k, track.curv[(c.idx + look + s) % N]);
        float yawCap = 1.6f * (1 - 0.38f * U.Smooth(15, 50, v)) * c.corner;
        float vmax = k > 1e-4f ? yawCap / k : 99;
        float targetV = Mathf.Min(vmax, 52);
        if (v < targetV - 1) { c.throttle = 1; c.brake = 0; }
        else if (v > targetV + 5) { c.throttle = 0; c.brake = 0.5f; }
        else { c.throttle = 0.35f; c.brake = 0; }
        if (Mathf.Abs(err) > 1.2f) c.throttle = Mathf.Min(c.throttle, 0.5f);

        c.turboReq = c.turbo > 0.35f && k < 0.004f && v > 22 && Mathf.Abs(err) < 0.2f;
        c.thrustMul = c.skill + U.Clamp(leaderGap / (N * 0.45f), -0.1f, 0.06f);
        if (v < 2) c.stuck += dt; else c.stuck = 0;
    }
}
