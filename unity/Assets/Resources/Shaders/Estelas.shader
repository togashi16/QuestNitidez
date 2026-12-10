// Estelas de espuma de las motos sobre las olas (createWakes de effects.js).
// uv0 = (aXZ, aPerp), uv1 = (aSide, aBirth, aInt, aOdo)
Shader "OlaTurbo/Estelas"
{
    Properties
    {
        _Foam ("Espuma", 2D) = "black" {}
    }
    SubShader
    {
        Tags { "Queue"="Transparent+2" "RenderType"="Transparent" "IgnoreProjector"="True" }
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
            sampler2D _Foam;
            struct appdata
            {
                float4 vertex : POSITION;
                float4 a : TEXCOORD0;
                float4 b : TEXCOORD1;
                UNITY_VERTEX_INPUT_INSTANCE_ID
            };
            struct v2f
            {
                float4 pos : SV_POSITION;
                float3 world : TEXCOORD0;
                float4 d : TEXCOORD1;   // vA, vSide, vAge
                float2 uv : TEXCOORD2;
                UNITY_VERTEX_OUTPUT_STEREO
            };
            v2f vert(appdata v)
            {
                v2f o;
                UNITY_SETUP_INSTANCE_ID(v);
                UNITY_INITIALIZE_OUTPUT(v2f, o);
                UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(o);
                float2 aXZ = v.a.xy, aPerp = v.a.zw;
                float aSide = v.b.x, aBirth = v.b.y, aInt = v.b.z, aOdo = v.b.w;
                float age = max(_OT_Time - aBirth, 0.0);
                float w = 0.6 + age * 1.6;
                o.uv = float2(aSide * w * 0.18, aOdo * 0.022);
                float2 p = aXZ + aPerp * aSide * w;
                float3 cam = T(_WorldSpaceCameraPos);
                float dist = length(p - cam.xz);
                float3 n; float crest;
                float3 d = OT_Gerstner(p, dist, n, crest);
                float3 world = float3(p.x + d.x, d.y + 0.06 + dist * 0.0006, p.y + d.z);
                o.world = world;
                o.d = float4(aInt * pow(clamp(1.0 - age / 9.0, 0.0, 1.0), 1.7), aSide, age, 0);
                o.pos = UnityWorldToClipPos(T(world));
                return o;
            }
            float4 frag(v2f i) : SV_Target
            {
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(i);
                float vA = i.d.x, vSide = i.d.y, vAge = i.d.z;
                float f = tex2D(_Foam, i.uv + float2(0.0, vAge * 0.01)).r;
                float f2 = tex2D(_Foam, i.world.xz * 0.09 + 0.3).r;
                float s = abs(vSide);
                float edges = smoothstep(0.45, 0.9, s) * smoothstep(1.0, 0.88, s);
                float center = smoothstep(0.7, 0.0, s) * smoothstep(3.5, 0.0, vAge);
                float a = vA * clamp((edges * 1.0 + center * 1.2) * (0.25 + f * 1.1) * (0.6 + f2 * 0.6), 0.0, 1.0);
                if (a < 0.01) discard;
                float dist = length(T(_WorldSpaceCameraPos) - i.world);
                return float4(OT_Final(float3(0.95, 0.98, 1.0), OT_FogExp2(dist), _OT_FogSrgb, 1.0), a);
            }
            ENDCG
        }
    }
}
