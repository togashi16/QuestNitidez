// Funciones comunes de los shaders de Ola Turbo VR.
// El juego se escribio con three.js (mano derecha); los datos se cargan en Unity con z -> -z.
// Los shaders pasan posiciones y direcciones al espacio de three.js (T()) y repiten sus mismas
// formulas: luz del sol y del cielo, materiales PBR, niebla exponencial y mapeo de tonos ACES.
#ifndef OLATURBO_INCLUDED
#define OLATURBO_INCLUDED

#include "UnityCG.cginc"

#define OT_PI 3.141592653589793
#define OT_RECIPROCAL_PI 0.3183098861837907

// ---- globales del juego (Juego.cs / Entorno.cs) ----
float _OT_Salida;          // 1 = a la pantalla (tonos ACES + sRGB), 0 = captura lineal (cubo de entorno)
float _OT_Exposure;        // exposicion del mapeo de tonos (1.05)
float3 _OT_FogColor;       // color de la niebla de los materiales estandar (lineal de 0xc4dcea)
float3 _OT_FogSrgb;        // color de la niebla de los shaders propios (sRGB de 0xc4dcea)
float _OT_FogDensity;
float3 _OT_SunDir;         // hacia el sol, espacio de three.js
float3 _OT_SunColor;       // color * intensidad (lineal)
float3 _OT_HemiSky;        // luz hemisferica: cielo (lineal * intensidad)
float3 _OT_HemiGround;     // luz hemisferica: suelo
float3 _OT_CamPos;         // camara (espacio de three.js) para los shaders sin estereo

// espacio de Unity <-> espacio de three.js (espejo en z)
inline float3 T(float3 v) { return float3(v.x, v.y, -v.z); }

// ---- color ----
inline float3 OT_LinearToSRGB(float3 c)
{
    float3 lo = c * 12.92;
    float3 hi = pow(max(c, 0.0), 0.41666) * 1.055 - 0.055;
    return lerp(hi, lo, step(c, 0.0031308));
}
inline float3 OT_SRGBToLinear(float3 c)
{
    float3 lo = c * 0.0773993808;
    float3 hi = pow(c * 0.9478672986 + 0.0521327014, 2.4);
    return lerp(hi, lo, step(c, 0.04045));
}
inline float3 OT_RRTAndODTFit(float3 v)
{
    float3 a = v * (v + 0.0245786) - 0.000090537;
    float3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
    return a / b;
}
inline float3 OT_ACES(float3 color)
{
    // matrices de three.js (columnas)
    const float3x3 ACESInputMat = float3x3(
        0.59719, 0.35458, 0.04823,
        0.07600, 0.90834, 0.01566,
        0.02840, 0.13383, 0.83777);
    const float3x3 ACESOutputMat = float3x3(
        1.60475, -0.53108, -0.07367,
        -0.10208, 1.10813, -0.00605,
        -0.00327, -0.07276, 1.07602);
    color *= _OT_Exposure / 0.6;
    color = mul(ACESInputMat, color);
    color = OT_RRTAndODTFit(color);
    color = mul(ACESOutputMat, color);
    return saturate(color);
}

// Salida final como en three.js: tonos + sRGB (solo a pantalla), niebla mezclada despues,
// y vuelta a lineal porque el framebuffer de Unity ya codifica en sRGB.
inline float3 OT_Final(float3 lin, float fogF, float3 fogCol, float toneMapped)
{
    float3 c = lin;
    if (_OT_Salida > 0.5)
    {
        if (toneMapped > 0.5) c = OT_ACES(c);
        c = OT_LinearToSRGB(c);
    }
    c = lerp(c, fogCol, fogF);
    if (_OT_Salida > 0.5) c = OT_SRGBToLinear(saturate(c));
    return c;
}
inline float OT_FogExp2(float d)
{
    return 1.0 - exp(-_OT_FogDensity * _OT_FogDensity * d * d);
}

// ---- cielo equirectangular ----
inline float2 OT_EquirectUv(float3 d)
{
    return float2(atan2(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
}

// ---- olas de Gerstner (waves.js) ----
#define OT_NW 5
float4 _OT_WaveA[OT_NW];
float4 _OT_WaveB[OT_NW];
float _OT_Time;
float _OT_Amp;
float3 OT_Gerstner(float2 p, float dist, out float3 n, out float crest)
{
    float3 d = 0;
    float3 nn = float3(0.0, 1.0, 0.0);
    crest = 0.0;
    [unroll]
    for (int i = 0; i < OT_NW; i++)
    {
        float4 a = _OT_WaveA[i];
        float4 b = _OT_WaveB[i];
        float fade = 1.0 - smoothstep(b.z * 7.0, b.z * 18.0, dist);
        float A = a.w * _OT_Amp * fade;
        float th = a.z * (a.x * p.x + a.y * p.y) - b.x * _OT_Time;
        float s = sin(th);
        float c = cos(th);
        d.x += b.y * A * a.x * c;
        d.z += b.y * A * a.y * c;
        d.y += A * s;
        float wa = a.z * A;
        nn.x -= a.x * wa * c;
        nn.z -= a.y * wa * c;
        nn.y -= b.y * wa * s;
        crest += b.y * wa * s;
    }
    n = normalize(nn);
    return d;
}

// matriz 2x2 de GLSL (por columnas) aplicada como en three.js: M * v
inline float2 OT_Mul2(float4 colsAB, float2 v) { return float2(colsAB.x * v.x + colsAB.z * v.y, colsAB.y * v.x + colsAB.w * v.y); }
// v * M (GLSL) = transpuesta(M) * v
inline float2 OT_Mul2T(float2 v, float4 colsAB) { return float2(colsAB.x * v.x + colsAB.y * v.y, colsAB.z * v.x + colsAB.w * v.y); }

#endif
