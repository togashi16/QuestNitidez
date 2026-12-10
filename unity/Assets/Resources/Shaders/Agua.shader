// Oceano con trazado de rayos por pixel (water.js, calidad de las Quest):
// reflejos trazados contra la isla y las motos, refraccion hasta el fondo con absorcion y causticas,
// sombras trazadas, olas de Gerstner + espectro de oleaje, brillo del sol GGX y espuma.
Shader "OlaTurbo/Agua"
{
    Properties
    {
        _Sky ("Cielo", 2D) = "white" {}
        _NormalMap ("Oleaje", 2D) = "bump" {}
        _Caus ("Causticas", 2D) = "black" {}
        _Foam ("Espuma", 2D) = "black" {}
        _HF ("Alturas", 2D) = "black" {}
        _LM ("Luz", 2D) = "white" {}
        _Alb ("Vista cenital", 2D) = "black" {}
    }
    SubShader
    {
        Tags { "RenderType"="Opaque" "Queue"="Geometry+1" }
        Pass
        {
            Cull Back
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.5
            #pragma multi_compile_instancing
            #include "OlaTurbo.cginc"

            #define MAXC 6
            #define RT_STEPS 16
            #define RT_DT0 0.9
            #define RT_GROW 1.46
            #define RT_REFINE 3

            float2 _Offset;
            sampler2D _Sky, _NormalMap, _Foam, _HF, _LM, _Alb, _Caus;
            float4 _Rect;
            float3 _SunColor, _Scatter, _Sigma, _FogLin;
            float4 _Hull[MAXC];
            float4 _Rider[MAXC];
            float4 _HullCol[MAXC];
            float4 _RiderCol[MAXC];

            static const float3 HULL_R = float3(0.62, 0.36, 1.62);
            static const float3 RIDER_R = float3(0.3, 0.52, 0.28);
            static const float4 ROT1 = float4(0.799, 0.602, -0.602, 0.799);
            static const float4 ROT2 = float4(0.326, -0.946, 0.946, 0.326);

            struct appdata { float4 vertex : POSITION; UNITY_VERTEX_INPUT_INSTANCE_ID };
            struct v2f
            {
                float4 pos : SV_POSITION;
                float3 world : TEXCOORD0;
                float3 n : TEXCOORD1;
                float crest : TEXCOORD2;
                UNITY_VERTEX_OUTPUT_STEREO
            };

            v2f vert(appdata v)
            {
                v2f o;
                UNITY_SETUP_INSTANCE_ID(v);
                UNITY_INITIALIZE_OUTPUT(v2f, o);
                UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(o);
                float3 cam = T(_WorldSpaceCameraPos);
                float3 p = T(v.vertex.xyz);
                float2 wp = p.xz + _Offset;
                float dist = length(wp - cam.xz);
                float3 n; float crest;
                float3 d = OT_Gerstner(wp, dist, n, crest);
                float3 world = float3(wp.x + d.x, d.y, wp.y + d.z);
                o.world = world;
                o.n = n;
                o.crest = crest;
                o.pos = UnityWorldToClipPos(T(world));
                return o;
            }

            float2 hfUv(float2 xz) { return (xz - _Rect.xy) / _Rect.z; }
            float hTop(float2 xz) { return tex2Dlod(_HF, float4(hfUv(xz), 0, 0)).g; }
            float hGround(float2 xz) { return tex2Dlod(_HF, float4(hfUv(xz), 0, 0)).r; }
            float3 topView(float2 xz, float lod) { float2 u = hfUv(xz); return tex2Dlod(_Alb, float4(u.x, 1.0 - u.y, 0, lod)).rgb; }
            float3 skyL(float3 d, float lod) { d.y = max(d.y, 0.004); return tex2Dlod(_Sky, float4(OT_EquirectUv(normalize(d)), 0, lod)).rgb; }

            void toLocal(float3 ro, float3 rd, float4 c, float3 rad, out float3 lo, out float3 ld, out float cs, out float sn)
            {
                cs = cos(c.w); sn = sin(c.w);
                float3 o = ro - c.xyz;
                lo = float3(o.x * cs - o.z * sn, o.y, o.x * sn + o.z * cs) / rad;
                ld = float3(rd.x * cs - rd.z * sn, rd.y, rd.x * sn + rd.z * cs) / rad;
            }
            float rayEll(float3 ro, float3 rd, float4 c, float3 rad, out float3 n)
            {
                float3 lo, ld; float cs, sn;
                toLocal(ro, rd, c, rad, lo, ld, cs, sn);
                float a = dot(ld, ld), b = dot(lo, ld), h = b * b - a * (dot(lo, lo) - 1.0);
                n = float3(0.0, 1.0, 0.0);
                if (h < 0.0) return -1.0;
                float t = (-b - sqrt(h)) / a;
                float3 lp = (lo + ld * t) / rad;
                n = normalize(float3(lp.x * cs + lp.z * sn, lp.y, -lp.x * sn + lp.z * cs));
                return t;
            }
            float occEll(float3 ro, float3 rd, float4 c, float3 rad)
            {
                float3 lo, ld; float cs, sn;
                toLocal(ro, rd, c, rad, lo, ld, cs, sn);
                float t = max(-dot(lo, ld) / dot(ld, ld), 0.0);
                return smoothstep(0.72, 1.3, length(lo + ld * t));
            }
            float craftShadow(float3 p)
            {
                float s = 1.0;
                [unroll] for (int i = 0; i < MAXC; i++)
                {
                    float2 d = _Hull[i].xz - p.xz;
                    if (dot(d, d) > 49.0) continue;
                    s *= occEll(p, _OT_SunDir, _Hull[i], HULL_R) * occEll(p, _OT_SunDir, _Rider[i], RIDER_R);
                }
                return s;
            }
            float3 craftShade(float3 base, float3 n, float3 p)
            {
                float d = max(dot(n, _OT_SunDir), 0.0);
                return base * (_SunColor * d * 1.2 + float3(0.3, 0.38, 0.48) * (0.6 + 0.4 * n.y));
            }
            float3 traceRefl(float3 P, float3 R, float lod, float F)
            {
                float tb = 1e5;
                float3 col = 0, n;
                [unroll] for (int i = 0; i < MAXC; i++)
                {
                    float2 d = _Hull[i].xz - P.xz;
                    if (dot(d, d) > 22500.0) continue;
                    float t = rayEll(P, R, _Hull[i], HULL_R, n);
                    if (t > 0.0 && t < tb) { tb = t; col = craftShade(_HullCol[i].rgb, n, P + R * t); }
                    t = rayEll(P, R, _Rider[i], RIDER_R, n);
                    if (t > 0.0 && t < tb) { tb = t; col = craftShade(_RiderCol[i].rgb, n, P + R * t); }
                }
                if (R.y < 0.6 && F > 0.04)
                {
                    float t = 0.0, dt = RT_DT0, tp = 0.0;
                    [loop] for (int i = 0; i < RT_STEPS; i++)
                    {
                        tp = t; t += dt; dt *= RT_GROW;
                        float3 p = P + R * t;
                        if (p.y > _Rect.w || t > tb) break;
                        if (p.y < hTop(p.xz))
                        {
                            float a = tp, b = t;
                            [unroll] for (int k = 0; k < RT_REFINE; k++)
                            {
                                float m = 0.5 * (a + b);
                                float3 q = P + R * m;
                                if (q.y < hTop(q.xz)) b = m; else a = m;
                            }
                            float3 q2 = P + R * b;
                            float3 c = topView(q2.xz, clamp(log2(1.0 + b * 0.03) + lod * 0.4, 0.0, 5.0));
                            float fg = 1.0 - exp(-_OT_FogDensity * _OT_FogDensity * b * b);
                            tb = b;
                            col = lerp(c, _FogLin, fg);
                            break;
                        }
                    }
                }
                return tb < 1e4 ? col : skyL(R, lod);
            }
            float3 traceRefr(float3 P, float3 Tr, float sunV, float dist)
            {
                float ty = max(-Tr.y, 0.25);
                float d0 = P.y - hGround(P.xz);
                float3 deep = _Scatter * lerp(0.5, 1.0, sunV);
                if (d0 > 30.0) return deep;
                float t = max(d0, 0.0) / ty;
                [unroll] for (int k = 0; k < 3; k++)
                {
                    float3 q = P + Tr * min(t, 60.0);
                    t = max(P.y - hGround(q.xz), 0.0) / ty;
                }
                t = min(t, 60.0);
                float3 q = P + Tr * t;
                float dB = max(P.y - q.y, 0.0);
                float lodB = clamp(log2(1.0 + dist * 0.02), 0.0, 4.0);
                float3 bed = topView(q.xz, lodB);
                float lodC = clamp(log2(1.0 + dist * 0.06), 0.0, 6.0);
                float2 cu = q.xz * 0.085;
                float c1 = tex2Dlod(_Caus, float4(cu + float2(_OT_Time * 0.021, _OT_Time * 0.013), 0, lodC)).r;
                float c2 = tex2Dlod(_Caus, float4(cu * 1.17 + float2(-_OT_Time * 0.017, _OT_Time * 0.02) + 0.37, 0, lodC)).r;
                float caus = min(c1, c2) * 4.2;
                float sh = sunV * craftShadow(q);
                float causK = exp(-dB * 0.07) * smoothstep(0.0, 0.8, dB) * smoothstep(400.0, 40.0, dist);
                float3 lit = bed * (0.4 + sh * (0.6 + (caus - 0.5) * 1.1 * causK));
                float3 trans = exp(-_Sigma * (t + dB * 1.2));
                return lit * trans + deep * (1.0 - exp(-_Sigma * t));
            }

            float4 frag(v2f i) : SV_Target
            {
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(i);
                float uTime = _OT_Time;
                float3 cam = T(_WorldSpaceCameraPos);
                float3 V = cam - i.world;
                float dist = length(V);
                V /= dist;
                float2 p = i.world.xz;
                float4 n1 = tex2D(_NormalMap, p * 0.027 + float2(uTime * 0.012, uTime * 0.006));
                float4 n2 = tex2D(_NormalMap, OT_Mul2(ROT1, p * 0.071) + float2(-uTime * 0.017, uTime * 0.021));
                float4 n3 = tex2D(_NormalMap, OT_Mul2(ROT2, p * 0.19) + float2(uTime * 0.034, -uTime * 0.025));
                float2 s1 = (n1.xy * 2.0 - 1.0) / max(n1.z * 2.0 - 1.0, 0.1);
                float2 s2 = OT_Mul2T((n2.xy * 2.0 - 1.0) / max(n2.z * 2.0 - 1.0, 0.1), ROT1);
                float2 s3 = OT_Mul2T((n3.xy * 2.0 - 1.0) / max(n3.z * 2.0 - 1.0, 0.1), ROT2);
                float fade = 1.0 / (1.0 + dist * 0.012);
                float2 slope = (s1 * 0.85 + s2 * 0.6 + s3 * 0.42 * fade) * (0.6 * fade + 0.12);
                float3 N = normalize(i.n + float3(slope.x, 0.0, slope.y));
                float NdV = max(dot(N, V), 0.002);

                float4 lm = tex2D(_LM, hfUv(p));
                float3 P = i.world + float3(0.0, 0.04, 0.0);
                float sunV = lm.r * craftShadow(P);

                float rough = clamp(0.055 + dist * 0.00026, 0.055, 0.2);
                float F = (0.02 + 0.98 * pow(1.0 - NdV, 5.0)) * (1.0 - rough * 0.9);
                float3 Rv = reflect(-V, N);
                Rv.y = abs(Rv.y) + 0.012;
                Rv = normalize(Rv);
                float lodR = rough * 8.0 + log2(1.0 + dist * 0.004);
                float3 refl = traceRefl(P, Rv, lodR, F) * lerp(0.75, 1.0, lm.g);

                float3 Tr = refract(-V, N, 0.7519);
                float3 refr = traceRefr(i.world, Tr, sunV, dist);
                float sss = pow(clamp(dot(-V, _OT_SunDir) * 0.6 + 0.4, 0.0, 1.0), 4.0) * clamp(i.crest * 1.7 + 0.25 + (n1.a - 0.5) * 0.6, 0.0, 1.4);
                refr += float3(0.04, 0.4, 0.36) * _SunColor * sss * 0.55 * sunV;

                float3 col = lerp(refr, refl, F);

                float3 H = normalize(_OT_SunDir + V);
                float nh = clamp(dot(N, H), 0.0, 1.0), nl = clamp(dot(N, _OT_SunDir), 0.0, 1.0), vh = clamp(dot(V, H), 0.0, 1.0);
                float a2 = rough * rough;
                float dd = nh * nh * (a2 - 1.0) + 1.0;
                float D = a2 / (3.14159 * dd * dd);
                float Fs = 0.02 + 0.98 * pow(1.0 - vh, 5.0);
                float kG = rough * 0.5;
                float G = nl / (nl * (1.0 - kG) + kG) * NdV / (NdV * (1.0 - kG) + kG);
                col += _SunColor * min(D * Fs * G / (4.0 * NdV) * 3.4, 70.0) * sunV;

                float depth = max(i.world.y - hGround(p), 0.0);
                float fn = tex2D(_Foam, p * 0.075 + float2(uTime * 0.012, 0.0)).r;
                float fn2 = tex2D(_Foam, p * 0.21 - float2(0.0, uTime * 0.02)).r;
                float crestFoam = smoothstep(0.52, 0.95, i.crest + fn * 0.6 + (n1.a - 0.5) * 0.35) * 0.9;
                float shoreBand = smoothstep(0.9, 0.04, depth);
                float shoreWave = smoothstep(0.2, 0.9, 0.5 + 0.5 * sin(depth * 7.0 - uTime * 1.8));
                float shoreFoam = shoreBand * (0.35 + 0.65 * shoreWave) * smoothstep(0.25, 0.75, fn * 0.7 + fn2 * 0.5);
                float foam = clamp(crestFoam * (fn2 * 0.7 + 0.5) + shoreFoam, 0.0, 1.0);
                foam *= 1.0 / (1.0 + dist * 0.0025);
                float3 foamCol = float3(0.9, 0.95, 1.0) * (_SunColor * (0.35 + 0.65 * max(dot(i.n, _OT_SunDir), 0.0)) * sunV * 0.85 + float3(0.42, 0.5, 0.6) * lm.g);
                col = lerp(col, foamCol, foam);

                float fogF = OT_FogExp2(dist);
                return float4(OT_Final(col, fogF, _OT_FogSrgb, 1.0), 1.0);
            }
            ENDCG
        }
    }
}
