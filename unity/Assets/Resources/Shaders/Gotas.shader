// Gotas, bruma y ondas del agua (createSpray de effects.js). Cada particula es un cuadrado
// con sus datos copiados en los cuatro vertices: uv0 = esquina, uv1 = posicion y tamano,
// uv2 = velocidad y vida, uv3 = tipo y semilla.
Shader "OlaTurbo/Gotas"
{
    Properties
    {
        _Sky ("Cielo", 2D) = "white" {}
        _Foam ("Espuma", 2D) = "black" {}
    }
    SubShader
    {
        Tags { "Queue"="Transparent+5" "RenderType"="Transparent" "IgnoreProjector"="True" }
        Cull Off ZWrite Off
        Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.5
            #pragma multi_compile_instancing
            #include "OlaTurbo.cginc"
            sampler2D _Sky, _Foam;
            float3 _SunColor;

            struct appdata
            {
                float4 vertex : POSITION;
                float4 c : TEXCOORD0;
                float4 iPS : TEXCOORD1;
                float4 iVL : TEXCOORD2;
                float4 iTS : TEXCOORD3;
                UNITY_VERTEX_INPUT_INSTANCE_ID
            };
            struct v2f
            {
                float4 pos : SV_POSITION;
                float2 vC : TEXCOORD0;
                float4 a : TEXCOORD1;      // x = alfa, y = tipo, z = largo, w = semilla
                float3 world : TEXCOORD2;
                float4 ax : TEXCOORD3;     // ejes de la gota en vista
                UNITY_VERTEX_OUTPUT_STEREO
            };

            v2f vert(appdata v)
            {
                v2f o;
                UNITY_SETUP_INSTANCE_ID(v);
                UNITY_INITIALIZE_OUTPUT(v2f, o);
                UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(o);
                float2 position = v.c.xy;
                float4 iPS = v.iPS, iVL = v.iVL;
                float type = v.iTS.x, size = iPS.w, life = iVL.w;
                float vLen = 1.0, vA = 0.0;
                float2 vAxX = float2(1.0, 0.0), vAxY = float2(0.0, 1.0);
                float3 cam = T(_WorldSpaceCameraPos);
                if (type > 1.5)
                {
                    float3 n; float crest;
                    float dist = length(iPS.xz - cam.xz);
                    float3 d = OT_Gerstner(iPS.xz, dist, n, crest);
                    float r = size * (0.12 + 0.88 * sqrt(life));
                    float3 w = float3(iPS.x + d.x + position.x * r, d.y + 0.035, iPS.z + d.z + position.y * r);
                    o.world = w;
                    vA = (1.0 - life) * (1.0 - life) * smoothstep(0.0, 0.06, life);
                    o.pos = UnityWorldToClipPos(T(w));
                }
                else
                {
                    float4 mv = mul(UNITY_MATRIX_V, float4(T(iPS.xyz), 1.0));
                    o.world = iPS.xyz;
                    float depth = max(-mv.z, 0.05);
                    if (type < 0.5)
                    {
                        float s = max(size, depth * 0.0011);
                        float3 vv = mul((float3x3)UNITY_MATRIX_V, T(iVL.xyz));
                        float2 dir = vv.xy;
                        float sp = length(dir);
                        float2 ax = sp > 0.001 ? dir / sp : float2(0.0, 1.0);
                        float2 ay = float2(-ax.y, ax.x);
                        float streak = sp * 0.014;
                        float halfL = s + streak * 0.5;
                        mv.xy += ax * (position.x * halfL - streak * 0.5) + ay * position.y * s;
                        vLen = halfL / s;
                        vAxX = ax; vAxY = ay;
                        vA = smoothstep(0.0, 0.04, life) * (1.0 - smoothstep(0.8, 1.0, life)) * smoothstep(0.2, 0.7, depth) * (size / s) * (size / s);
                    }
                    else
                    {
                        float ang = v.iTS.y * 6.283 + life * (v.iTS.y - 0.5) * 2.5;
                        float cs = cos(ang), sn = sin(ang);
                        mv.xy += float2(position.x * cs - position.y * sn, position.x * sn + position.y * cs) * size;
                        vA = pow(1.0 - life, 1.4) * smoothstep(0.0, 0.1, life) * smoothstep(0.8, 3.5, depth);
                    }
                    o.pos = mul(UNITY_MATRIX_P, mv);
                }
                o.vC = position;
                o.a = float4(vA, type, vLen, v.iTS.y);
                o.ax = float4(vAxX, vAxY);
                return o;
            }

            float3 env(float3 d, float lod)
            {
                if (d.y < 0.0) return lerp(float3(0.08, 0.32, 0.36), float3(0.03, 0.15, 0.2), clamp(-d.y * 3.0, 0.0, 1.0));
                return tex2Dlod(_Sky, float4(OT_EquirectUv(d), 0, lod)).rgb;
            }

            float4 frag(v2f i) : SV_Target
            {
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(i);
                float vA = i.a.x, vType = i.a.y, vLen = i.a.z, vSeed = i.a.w;
                float2 vC = i.vC;
                float3 toCam = T(_WorldSpaceCameraPos) - i.world;
                float dist = length(toCam);
                float3 V = toCam / dist;
                float3 col; float a;
                if (vType > 1.5)
                {
                    float r = length(vC);
                    float ring = exp(-pow((r - 0.8) / 0.075, 2.0));
                    float ring2 = exp(-pow((r - 0.56) / 0.09, 2.0)) * 0.45;
                    float3 n = normalize(float3(vC.x, 6.0, vC.y) * float3(ring - ring2, 1.0, ring - ring2) + float3(0.0, 1.0, 0.0));
                    float3 rd = reflect(-V, n);
                    col = env(normalize(float3(rd.x, abs(rd.y) + 0.02, rd.z)), 1.5) * 1.05;
                    a = (ring + ring2) * vA * 0.42 * smoothstep(1.0, 0.9, r);
                }
                else if (vType < 0.5)
                {
                    float x = vC.x * vLen;
                    float dx = sign(x) * max(abs(x) - (vLen - 1.0), 0.0);
                    float2 q = float2(dx, vC.y);
                    float d2 = dot(q, q);
                    if (d2 > 1.0) discard;
                    float3 nv = float3(i.ax.xy * q.x + i.ax.zw * q.y, sqrt(1.0 - d2));
                    float3 n = normalize(T(mul(nv, (float3x3)UNITY_MATRIX_V)));
                    float ndv = max(dot(n, V), 0.0);
                    float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
                    float3 rd = reflect(-V, n);
                    float3 td = normalize(-V - 1.3 * (n - V * dot(n, V)));
                    col = lerp(env(td, 2.0) * 0.9, env(rd, 1.0), F);
                    col = lerp(col, float3(0.78, 0.86, 0.94) * (0.55 + 0.6 * max(_OT_SunDir.y, 0.0)) + _SunColor * 0.25, 0.42);
                    col += _SunColor * pow(max(dot(rd, _OT_SunDir), 0.0), 380.0) * 30.0;
                    col += _SunColor * pow(max(dot(td, _OT_SunDir), 0.0), 28.0) * 2.2;
                    a = vA * (0.5 + 0.5 * F) / pow(vLen, 0.65) * smoothstep(1.0, 0.75, d2);
                }
                else
                {
                    float r = length(vC);
                    float nz = tex2D(_Foam, vC * 0.32 + vSeed * 7.31).r;
                    a = smoothstep(1.0, 0.15, r) * (0.3 + nz * 0.95) * vA * 0.3;
                    float cosT = dot(-V, _OT_SunDir);
                    float g = 0.62;
                    float ph = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * cosT, 1.5) * 0.25;
                    col = float3(0.6, 0.7, 0.8) + _SunColor * (0.42 + ph * 1.5);
                }
                if (a < 0.004) discard;
                return float4(OT_Final(col, OT_FogExp2(dist), _OT_FogSrgb, 1.0), min(a, 1.0));
            }
            ENDCG
        }
    }
}
