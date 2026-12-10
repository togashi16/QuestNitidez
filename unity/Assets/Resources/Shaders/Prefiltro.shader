// Prefiltrado GGX del cubo de entorno (equivalente al PMREM de three.js). Se dibuja en una esfera
// alrededor de una camara que la captura con RenderToCubemap: cada direccion de la esfera recoge
// la luz del cubo capturado repartida segun el lobulo especular de la rugosidad _Rough.
Shader "OlaTurbo/Prefiltro"
{
    Properties
    {
        _Src ("Cubo", Cube) = "black" {}
    }
    SubShader
    {
        Tags { "Queue"="Geometry" "RenderType"="Opaque" }
        Cull Off ZWrite Off ZTest Always
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.5
            #include "UnityCG.cginc"
            samplerCUBE _Src;
            float _Rough;
            float _SrcRes;
            float3 _Centro;
            struct v2f { float4 pos : SV_POSITION; float3 dir : TEXCOORD0; };
            v2f vert(float4 v : POSITION)
            {
                v2f o;
                o.pos = UnityObjectToClipPos(v);
                o.dir = mul(unity_ObjectToWorld, v).xyz - _Centro;
                return o;
            }
            float2 hammersley(uint i, uint n)
            {
                uint b = i;
                b = (b << 16u) | (b >> 16u);
                b = ((b & 0x55555555u) << 1u) | ((b & 0xAAAAAAAAu) >> 1u);
                b = ((b & 0x33333333u) << 2u) | ((b & 0xCCCCCCCCu) >> 2u);
                b = ((b & 0x0F0F0F0Fu) << 4u) | ((b & 0xF0F0F0F0u) >> 4u);
                b = ((b & 0x00FF00FFu) << 8u) | ((b & 0xFF00FF00u) >> 8u);
                return float2(float(i) / float(n), float(b) * 2.3283064365386963e-10);
            }
            float4 frag(v2f i) : SV_Target
            {
                float3 N = normalize(i.dir);
                float a = max(_Rough * _Rough, 0.002);
                float a2 = a * a;
                float3 up = abs(N.y) < 0.999 ? float3(0, 1, 0) : float3(1, 0, 0);
                float3 tx = normalize(cross(up, N));
                float3 ty = cross(N, tx);
                const uint COUNT = 48u;
                float3 acc = 0;
                float wsum = 0;
                float texel = 4.0 * UNITY_PI / (6.0 * _SrcRes * _SrcRes);
                for (uint k = 0u; k < COUNT; k++)
                {
                    float2 u = hammersley(k, COUNT);
                    float phi = 2.0 * UNITY_PI * u.x;
                    float cosT = sqrt((1.0 - u.y) / (1.0 + (a2 - 1.0) * u.y));
                    float sinT = sqrt(1.0 - cosT * cosT);
                    float3 H = tx * (sinT * cos(phi)) + ty * (sinT * sin(phi)) + N * cosT;
                    float3 L = 2.0 * dot(N, H) * H - N;
                    float nl = dot(N, L);
                    if (nl <= 0.0) continue;
                    float nh = saturate(dot(N, H));
                    float d = (nh * nh * (a2 - 1.0) + 1.0);
                    float D = a2 / (UNITY_PI * d * d);
                    float pdf = D * 0.25;
                    float sa = 1.0 / (float(COUNT) * pdf + 1e-4);
                    float lod = clamp(0.5 * log2(sa / texel) + 1.0, 0.0, 7.0);
                    acc += texCUBElod(_Src, float4(L, lod)).rgb * nl;
                    wsum += nl;
                }
                return float4(acc / max(wsum, 1e-4), 1.0);
            }
            ENDCG
        }
    }
}
