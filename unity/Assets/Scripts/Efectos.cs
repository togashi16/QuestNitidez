// Gotas, bruma y ondas (createSpray / emitCraftSpray / emitSplash) y estelas de espuma
// (createWakes) de effects.js. Las particulas se dibujan como cuadrados orientados en el shader.
using System.Runtime.InteropServices;
using UnityEngine;
using UnityEngine.Rendering;

public class Gotas
{
    public const int DROP = 0, MIST = 1, RING = 2;
    [StructLayout(LayoutKind.Sequential)]
    struct Vert { public Vector3 p; public Vector2 c; public Vector4 ps; public Vector4 vl; public Vector2 ts; }

    readonly int max;
    readonly U.Rng rand;
    readonly float[] pos, vel, age, dur, s0, s1, seed;
    readonly byte[] typ;
    int count, rings;
    readonly Vert[] verts;
    public Mesh mesh;
    public GameObject go;
    static readonly Vector2[] CORNER = { new Vector2(-1, -1), new Vector2(1, -1), new Vector2(1, 1), new Vector2(-1, 1) };

    public Gotas(int max, U.Rng rand, Material mat)
    {
        this.max = max; this.rand = rand;
        pos = new float[max * 3]; vel = new float[max * 3];
        age = new float[max]; dur = new float[max]; s0 = new float[max]; s1 = new float[max]; seed = new float[max];
        typ = new byte[max];
        verts = new Vert[max * 4];
        mesh = new Mesh { name = "gotas", indexFormat = IndexFormat.UInt32 };
        mesh.MarkDynamic();
        mesh.SetVertexBufferParams(max * 4,
            new VertexAttributeDescriptor(VertexAttribute.Position, VertexAttributeFormat.Float32, 3),
            new VertexAttributeDescriptor(VertexAttribute.TexCoord0, VertexAttributeFormat.Float32, 2),
            new VertexAttributeDescriptor(VertexAttribute.TexCoord1, VertexAttributeFormat.Float32, 4),
            new VertexAttributeDescriptor(VertexAttribute.TexCoord2, VertexAttributeFormat.Float32, 4),
            new VertexAttributeDescriptor(VertexAttribute.TexCoord3, VertexAttributeFormat.Float32, 2));
        var idx = new int[max * 6];
        for (int i = 0; i < max; i++)
        {
            int b = i * 4, o = i * 6;
            idx[o] = b; idx[o + 1] = b + 2; idx[o + 2] = b + 1; idx[o + 3] = b; idx[o + 4] = b + 3; idx[o + 5] = b + 2;
            for (int k = 0; k < 4; k++) verts[b + k].c = CORNER[k];
        }
        mesh.SetIndexBufferParams(max * 6, IndexFormat.UInt32);
        mesh.SetIndexBufferData(idx, 0, 0, idx.Length, MeshUpdateFlags.DontRecalculateBounds | MeshUpdateFlags.DontValidateIndices);
        mesh.SetVertexBufferData(verts, 0, 0, verts.Length, 0, MeshUpdateFlags.DontRecalculateBounds | MeshUpdateFlags.DontValidateIndices);
        mesh.subMeshCount = 1;
        mesh.SetSubMesh(0, new SubMeshDescriptor(0, 0), MeshUpdateFlags.DontRecalculateBounds | MeshUpdateFlags.DontValidateIndices);
        mesh.bounds = new Bounds(Vector3.zero, Vector3.one * 2e6f);
        go = new GameObject("gotas");
        go.layer = Escena.CAPA_GOTAS;
        go.AddComponent<MeshFilter>().sharedMesh = mesh;
        var r = go.AddComponent<MeshRenderer>();
        r.sharedMaterial = mat;
        r.shadowCastingMode = ShadowCastingMode.Off;
        r.receiveShadows = false;
        r.lightProbeUsage = LightProbeUsage.Off;
        r.reflectionProbeUsage = ReflectionProbeUsage.Off;
    }

    public int Count { get { return count; } }

    public void Emit(float x, float y, float z, float vx, float vy, float vz, float l, float a, float b, int type = DROP)
    {
        if (count >= max) return;
        if (type == RING) { if (rings > max * 0.15f) return; rings++; }
        int i = count++;
        pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
        vel[i * 3] = vx; vel[i * 3 + 1] = vy; vel[i * 3 + 2] = vz;
        age[i] = 0; dur[i] = l; s0[i] = a; s1[i] = b; typ[i] = (byte)type; seed[i] = rand.Next();
    }

    void Kill(int i)
    {
        if (typ[i] == RING) rings--;
        int j = --count;
        if (i == j) return;
        pos[i * 3] = pos[j * 3]; pos[i * 3 + 1] = pos[j * 3 + 1]; pos[i * 3 + 2] = pos[j * 3 + 2];
        vel[i * 3] = vel[j * 3]; vel[i * 3 + 1] = vel[j * 3 + 1]; vel[i * 3 + 2] = vel[j * 3 + 2];
        age[i] = age[j]; dur[i] = dur[j]; s0[i] = s0[j]; s1[i] = s1[j]; typ[i] = typ[j]; seed[i] = seed[j];
    }

    public void Update(float dt)
    {
        float dragD = Mathf.Exp(-0.35f * dt), dragM = Mathf.Exp(-2.4f * dt);
        int i = 0;
        while (i < count)
        {
            age[i] += dt;
            if (age[i] >= dur[i]) { Kill(i); continue; }
            int k = i * 3, ty = typ[i];
            if (ty == DROP)
            {
                vel[k] *= dragD; vel[k + 2] *= dragD;
                vel[k + 1] = vel[k + 1] * dragD - 9.81f * dt;
                pos[k] += vel[k] * dt; pos[k + 1] += vel[k + 1] * dt; pos[k + 2] += vel[k + 2] * dt;
                if (vel[k + 1] < 0 && pos[k + 1] < 1.6f)
                {
                    float wy = Olas.AlturaRapida(pos[k], pos[k + 2]);
                    if (pos[k + 1] < wy)
                    {
                        float sz = s0[i], x = pos[k], z = pos[k + 2];
                        if (sz > 0.011f && rand.Next() < 0.42f) Emit(x, wy, z, 0, 0, 0, 0.75f + rand.Next() * 0.5f, 0.16f + sz * 13 * (0.7f + rand.Next() * 0.6f), 0, RING);
                        if (sz > 0.028f && rand.Next() < 0.3f) Emit(x, wy + 0.02f, z, (rand.Next() - 0.5f) * 0.8f, 0.9f + rand.Next() * 0.9f, (rand.Next() - 0.5f) * 0.8f, 0.5f, sz * 0.4f, sz * 0.4f, DROP);
                        Kill(i);
                        continue;
                    }
                }
            }
            else if (ty == MIST)
            {
                vel[k] *= dragM; vel[k + 2] *= dragM;
                vel[k + 1] = vel[k + 1] * dragM - 1.6f * dt;
                pos[k] += vel[k] * dt; pos[k + 1] += vel[k + 1] * dt; pos[k + 2] += vel[k + 2] * dt;
            }
            float t = age[i] / dur[i];
            float size = ty == DROP ? s0[i] : ty == RING ? s0[i] : s0[i] + (s1[i] - s0[i]) * t;
            var ps = new Vector4(pos[k], pos[k + 1], pos[k + 2], size);
            var vl = new Vector4(vel[k], vel[k + 1], vel[k + 2], t);
            var ts = new Vector2(ty, seed[i]);
            int b = i * 4;
            for (int q = 0; q < 4; q++) { verts[b + q].ps = ps; verts[b + q].vl = vl; verts[b + q].ts = ts; }
            i++;
        }
        var fl = MeshUpdateFlags.DontRecalculateBounds | MeshUpdateFlags.DontValidateIndices | MeshUpdateFlags.DontNotifyMeshUsers;
        if (count > 0) mesh.SetVertexBufferData(verts, 0, 0, count * 4, 0, fl);
        mesh.SetSubMesh(0, new SubMeshDescriptor(0, count * 6), fl);
    }

    // laminas de gotas en la proa, cola de gallo del chorro y bruma
    public void EmitirMoto(Moto c, float dt, float camDist)
    {
        if (!c.inWater) return;
        float sp = c.speed;
        if (sp < 3) return;
        float lod = camDist < 60 ? 1 : camDist < 180 ? 0.45f : camDist < 350 ? 0.15f : 0;
        if (lod == 0) return;
        float fx = -Mathf.Sin(c.yaw), fz = -Mathf.Cos(c.yaw);
        float rx = Mathf.Cos(c.yaw), rz = -Mathf.Sin(c.yaw);
        float k = U.Smooth(3, 30, sp);
        float nSide = sp * 7 * dt * lod * (1 + Mathf.Abs(c.steer) * 0.6f);
        for (int s = -1; s <= 1; s += 2)
        {
            float n = nSide * (1 + c.steer * s * 0.8f);
            for (float m = n * 3.2f; m > 0; m -= 1)
            {
                if (m < 1 && rand.Next() > m) break;
                float along = -0.2f + rand.Next() * 0.9f;
                float x = c.x + fx * along + rx * s * 0.62f, z = c.z + fz * along + rz * s * 0.62f;
                float o = 1.4f + sp * 0.1f * (0.4f + rand.Next());
                float up = 1.0f + sp * 0.08f * rand.Next() + rand.Next() * 1.2f;
                float r1 = rand.Next(), r2 = rand.Next(), r3 = rand.Next(), r4 = rand.Next();
                Emit(x, c.y + 0.08f, z, c.vx * 0.45f + rx * s * o + (r1 - 0.5f) * 0.8f, up, c.vz * 0.45f + rz * s * o + (r2 - 0.5f) * 0.8f,
                    1.6f, 0.007f + r3 * r4 * 0.03f, 0, DROP);
            }
            for (float m = n * 0.45f; m > 0; m -= 1)
            {
                if (m < 1 && rand.Next() > m) break;
                float along = -0.1f + rand.Next() * 0.8f;
                float x = c.x + fx * along + rx * s * 0.75f, z = c.z + fz * along + rz * s * 0.75f;
                float vy = 0.8f + rand.Next() * 1.4f;
                float l = 0.5f + rand.Next() * 0.5f, a = 0.16f + rand.Next() * 0.12f, b = 0.5f + k * 0.7f * rand.Next();
                Emit(x, c.y + 0.12f, z, c.vx * 0.5f + rx * s * (1.2f + sp * 0.06f), vy, c.vz * 0.5f + rz * s * (1.2f + sp * 0.06f), l, a, b, MIST);
            }
        }
        float nTail = (0.2f + c.throttle) * sp * 4.5f * dt * lod * (c.turboOn ? 1.6f : 1);
        for (float m = nTail * 3; m > 0; m -= 1)
        {
            if (m < 1 && rand.Next() > m) break;
            float x = c.x - fx * 1.65f + rx * (rand.Next() - 0.5f) * 0.3f, z = c.z - fz * 1.65f + rz * (rand.Next() - 0.5f) * 0.3f;
            float back = 3 + sp * 0.22f * (0.5f + rand.Next() * 0.6f);
            float r1 = rand.Next(), r2 = rand.Next(), r3 = rand.Next(), r4 = rand.Next(), r5 = rand.Next();
            Emit(x, c.y + 0.25f, z, c.vx * 0.55f - fx * back + rx * (r1 - 0.5f) * 2.4f, 2.2f + sp * 0.17f * (0.4f + r2 * 0.8f), c.vz * 0.55f - fz * back + rz * (r3 - 0.5f) * 2.4f,
                2.2f, 0.009f + r4 * r5 * 0.04f, 0, DROP);
        }
        for (float m = nTail * 0.6f; m > 0; m -= 1)
        {
            if (m < 1 && rand.Next() > m) break;
            float x = c.x - fx * 1.7f, z = c.z - fz * 1.7f;
            float back = 3 + sp * 0.2f * (0.5f + rand.Next() * 0.6f);
            float r1 = rand.Next(), r2 = rand.Next(), r3 = rand.Next();
            float l = 0.8f + rand.Next() * 0.7f, a = 0.3f + rand.Next() * 0.25f, b = 1.1f + k * 1.6f * rand.Next();
            Emit(x, c.y + 0.3f, z, c.vx * 0.55f - fx * back + rx * (r1 - 0.5f) * 2, 2 + sp * 0.14f * (0.4f + r2 * 0.8f), c.vz * 0.55f - fz * back + rz * (r3 - 0.5f) * 2, l, a, b, MIST);
        }
    }

    // salpicadura al caer de un salto: corona de gotas, bruma y ondas
    public void Salpicar(Moto c, float power)
    {
        float n = Mathf.Min(420, 80 + power * 60);
        for (int i = 0; i < n; i++)
        {
            float a = rand.Next() * Mathf.PI * 2, r = 1 + rand.Next() * 3 + power * 0.45f;
            float vy = 1.5f + rand.Next() * (2.5f + power);
            float r1 = rand.Next(), r2 = rand.Next();
            Emit(c.x + Mathf.Cos(a) * 0.9f, c.y + 0.1f, c.z + Mathf.Sin(a) * 0.9f, c.vx * 0.35f + Mathf.Cos(a) * r, vy, c.vz * 0.35f + Mathf.Sin(a) * r,
                2.5f, 0.008f + r1 * r2 * 0.05f, 0, DROP);
        }
        for (int i = 0; i < n * 0.25f; i++)
        {
            float a = rand.Next() * Mathf.PI * 2, r = 0.8f + rand.Next() * 2 + power * 0.3f;
            float vy = 1 + rand.Next() * (1.5f + power * 0.5f);
            float l = 0.7f + rand.Next() * 0.8f, b = 0.9f + rand.Next() * 0.9f;
            Emit(c.x + Mathf.Cos(a) * 0.8f, c.y + 0.15f, c.z + Mathf.Sin(a) * 0.8f, c.vx * 0.3f + Mathf.Cos(a) * r, vy, c.vz * 0.3f + Mathf.Sin(a) * r, l, 0.3f, b, MIST);
        }
        for (int i = 0; i < 3; i++) Emit(c.x, c.y, c.z, 0, 0, 0, 1.2f + i * 0.3f, 1.6f + i * 1.3f + power * 0.4f, 0, RING);
    }
}

public class Estelas
{
    const int M = 60;
    readonly int nCrafts;
    readonly Vector4[] a, b;
    readonly Vector3[] p;
    public Mesh mesh;
    public GameObject go;
    class Rastro { public float[] x = new float[M], z = new float[M], b = new float[M], i = new float[M], px = new float[M], pz = new float[M], o = new float[M]; public float odo, lx, lz; }
    readonly Rastro[] trails;

    public Estelas(int nCrafts, Material mat)
    {
        this.nCrafts = nCrafts;
        int V = nCrafts * M * 2;
        a = new Vector4[V]; b = new Vector4[V]; p = new Vector3[V];
        var idx = new System.Collections.Generic.List<int>();
        for (int c = 0; c < nCrafts; c++)
            for (int k = 0; k < M; k++)
            {
                int bb = (c * M + k) * 2;
                b[bb].x = -1; b[bb + 1].x = 1;
                if (k < M - 1) { idx.Add(bb); idx.Add(bb + 1); idx.Add(bb + 2); idx.Add(bb + 1); idx.Add(bb + 3); idx.Add(bb + 2); }
            }
        mesh = new Mesh { name = "estelas" };
        mesh.MarkDynamic();
        mesh.vertices = p;
        mesh.SetUVs(0, a);
        mesh.SetUVs(1, b);
        mesh.SetIndices(idx.ToArray(), MeshTopology.Triangles, 0, false);
        mesh.bounds = new Bounds(Vector3.zero, Vector3.one * 2e6f);
        trails = new Rastro[nCrafts];
        for (int c = 0; c < nCrafts; c++) { trails[c] = new Rastro(); for (int k = 0; k < M; k++) trails[c].b[k] = -99; }
        go = new GameObject("estelas");
        go.layer = Escena.CAPA_GOTAS;
        go.AddComponent<MeshFilter>().sharedMesh = mesh;
        var r = go.AddComponent<MeshRenderer>();
        r.sharedMaterial = mat;
        r.shadowCastingMode = ShadowCastingMode.Off;
        r.receiveShadows = false;
        r.lightProbeUsage = LightProbeUsage.Off;
        r.reflectionProbeUsage = ReflectionProbeUsage.Off;
    }

    public void Reset(int c, float x, float z)
    {
        var tr = trails[c];
        for (int k = 0; k < M; k++) { tr.x[k] = x; tr.z[k] = z; tr.b[k] = -99; tr.i[k] = 0; }
        tr.lx = x; tr.lz = z;
    }

    public void Update(System.Collections.Generic.List<Moto> crafts, float t)
    {
        for (int ci = 0; ci < crafts.Count && ci < nCrafts; ci++)
        {
            var c = crafts[ci];
            var tr = trails[ci];
            float fx = -Mathf.Sin(c.yaw), fz = -Mathf.Cos(c.yaw);
            float sx = c.x - fx * 1.5f, sz = c.z - fz * 1.5f;
            float inten = c.inWater ? U.Smooth(2, 18, c.speed) : 0;
            tr.odo += U.Hypot(sx - tr.lx, sz - tr.lz);
            tr.lx = sx; tr.lz = sz;
            float dx = sx - tr.x[1], dz = sz - tr.z[1];
            if (dx * dx + dz * dz > 2.2f * 2.2f)
            {
                for (int k = M - 1; k > 1; k--)
                {
                    tr.x[k] = tr.x[k - 1]; tr.z[k] = tr.z[k - 1]; tr.b[k] = tr.b[k - 1]; tr.i[k] = tr.i[k - 1];
                    tr.px[k] = tr.px[k - 1]; tr.pz[k] = tr.pz[k - 1]; tr.o[k] = tr.o[k - 1];
                }
                tr.x[1] = sx; tr.z[1] = sz; tr.b[1] = t; tr.i[1] = inten; tr.px[1] = -fz; tr.pz[1] = fx; tr.o[1] = tr.odo;
            }
            tr.x[0] = sx; tr.z[0] = sz; tr.b[0] = t; tr.i[0] = inten * 0.6f; tr.px[0] = -fz; tr.pz[0] = fx; tr.o[0] = tr.odo;
            tr.i[M - 1] = 0;
            for (int k = 0; k < M; k++)
            {
                int bb = (ci * M + k) * 2;
                float taper = U.Smooth(M - 1, M - 14, k);
                for (int s = 0; s < 2; s++)
                {
                    a[bb + s] = new Vector4(tr.x[k], tr.z[k], tr.px[k], tr.pz[k]);
                    b[bb + s] = new Vector4(s == 0 ? -1 : 1, tr.b[k], tr.i[k] * taper, tr.o[k]);
                }
            }
        }
        mesh.SetUVs(0, a);
        mesh.SetUVs(1, b);
    }
}
