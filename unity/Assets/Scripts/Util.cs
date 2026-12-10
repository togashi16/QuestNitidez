// Funciones de util.js y conversiones entre el espacio de three.js (donde vive toda la logica del
// juego, igual que en la web) y el de Unity (z invertida).
using UnityEngine;

public static class U
{
    public const float PI = Mathf.PI;
    public static float Clamp(float v, float a, float b) { return v < a ? a : v > b ? b : v; }
    public static float Lerp(float a, float b, float t) { return a + (b - a) * t; }
    public static float Smooth(float a, float b, float v)
    {
        float t = Clamp((v - a) / (b - a), 0f, 1f);
        return t * t * (3f - 2f * t);
    }
    public static float Damp(float a, float b, float rate, float dt) { return b + (a - b) * Mathf.Exp(-rate * dt); }
    public static float Wrap(float a)
    {
        while (a > Mathf.PI) a -= Mathf.PI * 2f;
        while (a < -Mathf.PI) a += Mathf.PI * 2f;
        return a;
    }
    public static float Hypot(float a, float b) { return Mathf.Sqrt(a * a + b * b); }

    // posicion / direccion de three.js -> Unity
    public static Vector3 P(float x, float y, float z) { return new Vector3(x, y, -z); }
    public static Vector3 P(Vector3 t) { return new Vector3(t.x, t.y, -t.z); }
    // cuaternion de three.js -> Unity
    public static Quaternion Q(float x, float y, float z, float w) { return new Quaternion(-x, -y, z, w); }
    public static Quaternion Q(Quaternion t) { return new Quaternion(-t.x, -t.y, t.z, t.w); }

    // Euler 'YXZ' de three.js (en espacio de three.js)
    public static Quaternion EulerYXZ(float x, float y, float z)
    {
        float c1 = Mathf.Cos(x / 2), c2 = Mathf.Cos(y / 2), c3 = Mathf.Cos(z / 2);
        float s1 = Mathf.Sin(x / 2), s2 = Mathf.Sin(y / 2), s3 = Mathf.Sin(z / 2);
        return new Quaternion(
            s1 * c2 * c3 + c1 * s2 * s3,
            c1 * s2 * c3 - s1 * c2 * s3,
            c1 * c2 * s3 - s1 * s2 * c3,
            c1 * c2 * c3 + s1 * s2 * s3);
    }
    // giro de three.js (Euler YXZ) ya pasado a Unity
    public static Quaternion RotYXZ(float x, float y, float z) { return Q(EulerYXZ(x, y, z)); }
    // Euler XYZ de three.js (orden por defecto de Object3D.rotation)
    public static Quaternion EulerXYZ(float x, float y, float z)
    {
        float c1 = Mathf.Cos(x / 2), c2 = Mathf.Cos(y / 2), c3 = Mathf.Cos(z / 2);
        float s1 = Mathf.Sin(x / 2), s2 = Mathf.Sin(y / 2), s3 = Mathf.Sin(z / 2);
        return new Quaternion(
            s1 * c2 * c3 + c1 * s2 * s3,
            c1 * s2 * c3 - s1 * c2 * s3,
            c1 * c2 * s3 + s1 * s2 * c3,
            c1 * c2 * c3 - s1 * s2 * s3);
    }

    // color hexadecimal -> lineal (como THREE.Color en el espacio de trabajo lineal)
    public static float SrgbToLin(float c) { return c <= 0.04045f ? c * 0.0773993808f : Mathf.Pow(c * 0.9478672986f + 0.0521327014f, 2.4f); }
    public static Vector4 Hex(int hex)
    {
        return new Vector4(SrgbToLin(((hex >> 16) & 255) / 255f), SrgbToLin(((hex >> 8) & 255) / 255f), SrgbToLin((hex & 255) / 255f), 1f);
    }
    public static Vector3 HexSrgb(int hex) { return new Vector3(((hex >> 16) & 255) / 255f, ((hex >> 8) & 255) / 255f, (hex & 255) / 255f); }
    // "#rrggbb" -> Color sRGB
    public static Color Css(string s)
    {
        Color c;
        if (ColorUtility.TryParseHtmlString(s, out c)) return c;
        return Color.white;
    }

    // generador pseudoaleatorio de util.js (mulberry32)
    public class Rng
    {
        uint s;
        public Rng(uint seed) { s = seed; }
        public float Next()
        {
            s = s + 0x6d2b79f5u;
            uint t = s;
            t = (t ^ (t >> 15)) * (t | 1u);
            t ^= t + (t ^ (t >> 7)) * (t | 61u);
            return ((t ^ (t >> 14))) / 4294967296f;
        }
    }
}
