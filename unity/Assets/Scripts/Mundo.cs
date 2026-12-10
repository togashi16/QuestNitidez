// Circuito (track.js) y relieve de la isla (terrain.js) con los datos exportados de la web.
using System.Collections.Generic;
using UnityEngine;

public class Circuito
{
    public const float GATE_HALF = 15f;
    public int N;
    public float length, seg;
    public float[] px, pz, tx, tz, curv;
    public int[] gates;
    public float minX, maxX, minZ, maxZ, cx, cz;

    public Circuito(object j)
    {
        N = J.I(j, "N"); length = J.F(j, "length"); seg = J.F(j, "seg");
        px = J.Fs(j, "px"); pz = J.Fs(j, "pz"); tx = J.Fs(j, "tx"); tz = J.Fs(j, "tz"); curv = J.Fs(j, "curv");
        gates = J.Is(j, "gates");
        var b = J.V(j, "bounds");
        minX = J.F(b, "minX"); maxX = J.F(b, "maxX"); minZ = J.F(b, "minZ"); maxZ = J.F(b, "maxZ");
        var c = J.Fs(j, "center"); cx = c[0]; cz = c[1];
    }
    public float LeftX(int i) { return tz[i]; }
    public float LeftZ(int i) { return -tx[i]; }
    public int Nearest(float x, float z, int hint = -1, int win = 40)
    {
        int best = 0; float bd = 1e12f;
        if (hint < 0)
        {
            for (int i = 0; i < N; i++)
            {
                float d = (px[i] - x) * (px[i] - x) + (pz[i] - z) * (pz[i] - z);
                if (d < bd) { bd = d; best = i; }
            }
        }
        else
        {
            for (int k = -win; k <= win; k++)
            {
                int i = ((hint + k) % N + N) % N;
                float d = (px[i] - x) * (px[i] - x) + (pz[i] - z) * (pz[i] - z);
                if (d < bd) { bd = d; best = i; }
            }
        }
        return best;
    }
    public float Lateral(int i, float x, float z) { return (x - px[i]) * LeftX(i) + (z - pz[i]) * LeftZ(i); }
}

public class Terreno
{
    public float x0, z0, S, step;
    public int N, V;
    public float[] H, C;
    public float isletX, isletZ, isletR;

    public Terreno(object j, byte[] bin)
    {
        x0 = J.F(j, "x0"); z0 = J.F(j, "z0"); S = J.F(j, "S");
        V = J.I(j, "V"); N = J.I(j, "N"); step = J.F(j, "step");
        H = Escena.Floats(bin, J.I(j, "H"), V * V);
        C = Escena.Floats(bin, J.I(j, "C"), V * V);
        var isl = J.V(j, "islet");
        isletX = J.F(isl, "x"); isletZ = J.F(isl, "z"); isletR = J.F(isl, "r");
    }
    public float HeightAt(float x, float z)
    {
        float fx = (x - x0) / step, fz = (z - z0) / step;
        if (fx < 0 || fz < 0 || fx >= N || fz >= N) return -26f;
        int i = (int)fx, j = (int)fz;
        float u = fx - i, v = fz - j;
        float a = H[j * V + i], b = H[j * V + i + 1], c = H[(j + 1) * V + i], d = H[(j + 1) * V + i + 1];
        return U.Lerp(U.Lerp(a, b, u), U.Lerp(c, d, u), v);
    }
    public float CoastAt(float x, float z)
    {
        int i = (int)U.Clamp(Mathf.Round((x - x0) / step), 0, N), j = (int)U.Clamp(Mathf.Round((z - z0) / step), 0, N);
        return C[j * V + i];
    }
    public Vector3 NormalAt(float x, float z)
    {
        const float e = 2f;
        float hx = HeightAt(x + e, z) - HeightAt(x - e, z);
        float hz = HeightAt(x, z + e) - HeightAt(x, z - e);
        return new Vector3(-hx, 2 * e, -hz).normalized;
    }
}

// obstaculos redondos (rocas, boyas, pilares del arco) en el plano XZ de three.js
public class Obstaculo
{
    public float x, z, r;
    public Boya boya;
}
