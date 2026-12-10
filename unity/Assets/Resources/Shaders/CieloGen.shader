// Genera el cielo tropical equirectangular HDR (sky.js): gradiente, sol y cumulos.
// Se dibuja una sola vez en una RenderTexture de 2048x1024 de media precision.
Shader "OlaTurbo/CieloGen"
{
    SubShader
    {
        Cull Off ZWrite Off ZTest Always
        Pass
        {
            CGPROGRAM
            #pragma vertex vert_img
            #pragma fragment frag
            #pragma target 3.5
            #include "UnityCG.cginc"
            float3 _OT_SunDir;
            float h21(float2 p) { p = frac(p * float2(123.34, 456.21)); p += dot(p, p + 45.32); return frac(p.x * p.y); }
            float vn(float2 p)
            {
                float2 i = floor(p), f = frac(p);
                float2 u = f * f * (3.0 - 2.0 * f);
                return lerp(lerp(h21(i), h21(i + float2(1, 0)), u.x), lerp(h21(i + float2(0, 1)), h21(i + float2(1, 1)), u.x), u.y);
            }
            float fbm(float2 p)
            {
                float s = 0.0, a = 0.5;
                [unroll] for (int i = 0; i < 7; i++) { s += a * vn(p); p = p * 2.03 + float2(17.1, 9.3); a *= 0.5; }
                return s;
            }
            float4 frag(v2f_img i) : SV_Target
            {
                float2 vUv = i.uv;
                float3 uSun = _OT_SunDir;
                float ang = (vUv.x - 0.5) * 6.2831853;
                float lat = (vUv.y - 0.5) * 3.1415926;
                float3 dir = float3(cos(ang) * cos(lat), sin(lat), sin(ang) * cos(lat));
                float y = dir.y;
                float3 zenith = float3(0.045, 0.21, 0.62);
                float3 mid = float3(0.16, 0.45, 0.86);
                float3 horizon = float3(0.62, 0.80, 0.93);
                float t = pow(clamp(y, 0.0, 1.0), 0.5);
                float3 col = lerp(horizon, mid, smoothstep(0.0, 0.45, t));
                col = lerp(col, zenith, smoothstep(0.45, 1.0, t));
                if (y < 0.0) col = lerp(horizon, float3(0.30, 0.50, 0.62), clamp(-y * 2.5, 0.0, 1.0));
                float sd = max(dot(dir, uSun), 0.0);
                float3 sunCol = float3(1.0, 0.95, 0.85);
                col += sunCol * (pow(sd, 6.0) * 0.18 + pow(sd, 60.0) * 0.6);
                if (y > 0.0)
                {
                    float2 cp = dir.xz / (y + 0.09) * 1.15;
                    float2 w = float2(fbm(cp * 0.55 + 3.1), fbm(cp * 0.55 - 7.7));
                    float n = fbm(cp * 0.8 + w * 1.4);
                    float cover = lerp(0.56, 0.47, smoothstep(0.35, 0.02, y));
                    float dens = smoothstep(cover, cover + 0.17, n);
                    float nl = fbm(cp * 0.8 + w * 1.4 + uSun.xz * 0.35);
                    float shade = clamp(0.55 + (n - nl) * 3.5, 0.0, 1.0);
                    float3 cLit = float3(1.08, 1.06, 1.02) * (1.0 + pow(sd, 8.0) * 0.6);
                    float3 cDark = float3(0.55, 0.64, 0.76);
                    float3 cloud = lerp(cDark, cLit, shade);
                    float fadeH = smoothstep(0.0, 0.07, y);
                    col = lerp(col, cloud, dens * fadeH * 0.96);
                    col = lerp(col, horizon * 1.05, smoothstep(0.12, 0.0, y) * 0.55);
                }
                col += sunCol * smoothstep(0.99986, 0.99993, sd) * 40.0 + sunCol * pow(sd, 2200.0) * 3.0;
                return float4(col, 1.0);
            }
            ENDCG
        }
    }
}
