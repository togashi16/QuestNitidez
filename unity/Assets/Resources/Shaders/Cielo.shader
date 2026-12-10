// Cupula del cielo (createSkyDome): el cielo equirectangular con la niebla junto al horizonte.
Shader "OlaTurbo/Cielo"
{
    Properties
    {
        _Sky ("Cielo", 2D) = "white" {}
    }
    SubShader
    {
        Tags { "Queue"="Background" "RenderType"="Background" }
        Cull Front ZWrite Off ZTest Always
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.5
            #pragma multi_compile_instancing
            #include "OlaTurbo.cginc"
            sampler2D _Sky;
            struct appdata { float4 vertex : POSITION; UNITY_VERTEX_INPUT_INSTANCE_ID };
            struct v2f { float4 pos : SV_POSITION; float3 dir : TEXCOORD0; UNITY_VERTEX_OUTPUT_STEREO };
            v2f vert(appdata v)
            {
                v2f o;
                UNITY_SETUP_INSTANCE_ID(v);
                UNITY_INITIALIZE_OUTPUT(v2f, o);
                UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(o);
                o.pos = UnityObjectToClipPos(v.vertex);
                o.dir = T(v.vertex.xyz);
                return o;
            }
            float4 frag(v2f i) : SV_Target
            {
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(i);
                float3 d = normalize(i.dir);
                float3 c = tex2Dlod(_Sky, float4(OT_EquirectUv(d), 0, 0)).rgb;
                float fogF = smoothstep(0.05, -0.01, d.y) * 0.85 + smoothstep(0.12, 0.0, d.y) * 0.15;
                return float4(OT_Final(c, fogF, _OT_FogSrgb, 1.0), 1.0);
            }
            ENDCG
        }
    }
}
