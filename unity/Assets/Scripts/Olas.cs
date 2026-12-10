// Olas de Gerstner (waves.js): las mismas en la GPU (shaders) y en la CPU (flotacion).
using UnityEngine;

public static class Olas
{
    const float G = 9.81f, STEEP = 0.62f;
    public const int NW = 5;
    static readonly float[,] DEF = { { 18, 41, 0.46f }, { -38, 23, 0.26f }, { 72, 14.5f, 0.14f }, { 148, 8.3f, 0.075f }, { -105, 5.4f, 0.042f } };
    public static readonly float[] dx = new float[NW], dz = new float[NW], k = new float[NW], A = new float[NW], w = new float[NW], q = new float[NW], L = new float[NW];
    public static float amp = 1f, time = 0f;
    static readonly Vector4[] ua = new Vector4[NW], ub = new Vector4[NW];
    static readonly int idA = Shader.PropertyToID("_OT_WaveA"), idB = Shader.PropertyToID("_OT_WaveB"),
        idT = Shader.PropertyToID("_OT_Time"), idAmp = Shader.PropertyToID("_OT_Amp");

    static Olas()
    {
        for (int i = 0; i < NW; i++)
        {
            float a = DEF[i, 0] * Mathf.PI / 180f;
            k[i] = Mathf.PI * 2f / DEF[i, 1];
            dx[i] = Mathf.Cos(a); dz[i] = Mathf.Sin(a);
            A[i] = DEF[i, 2];
            w[i] = Mathf.Sqrt(G * k[i]);
            q[i] = STEEP / (k[i] * A[i] * NW);
            L[i] = DEF[i, 1];
            ua[i] = new Vector4(dx[i], dz[i], k[i], A[i]);
            ub[i] = new Vector4(w[i], q[i], L[i], 0f);
        }
    }

    public static void Sincronizar()
    {
        Shader.SetGlobalVectorArray(idA, ua);
        Shader.SetGlobalVectorArray(idB, ub);
        Shader.SetGlobalFloat(idT, time);
        Shader.SetGlobalFloat(idAmp, amp);
    }

    static void Desplazar(float x, float z, float t, out float ox, out float oy, out float oz)
    {
        ox = oy = oz = 0f;
        for (int i = 0; i < NW; i++)
        {
            float a = A[i] * amp;
            float th = k[i] * (dx[i] * x + dz[i] * z) - w[i] * t;
            float c = Mathf.Cos(th);
            ox += q[i] * a * dx[i] * c;
            oz += q[i] * a * dz[i] * c;
            oy += a * Mathf.Sin(th);
        }
    }

    public static float AlturaRapida(float x, float z) { return AlturaRapida(x, z, time); }
    public static float AlturaRapida(float x, float z, float t)
    {
        float a, b, c;
        Desplazar(x, z, t, out a, out b, out c);
        return b;
    }

    public static float Altura(float x, float z) { return Altura(x, z, time); }
    public static float Altura(float x, float z, float t)
    {
        float px = x, pz = z, ox, oy, oz;
        for (int i = 0; i < 3; i++)
        {
            Desplazar(px, pz, t, out ox, out oy, out oz);
            px = x - ox; pz = z - oz;
        }
        Desplazar(px, pz, t, out ox, out oy, out oz);
        return oy;
    }
}
