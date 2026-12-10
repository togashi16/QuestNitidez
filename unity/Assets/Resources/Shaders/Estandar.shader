// MeshStandardMaterial de three.js (r186): GGX con compensacion de dispersion multiple, tabla DFG,
// reflejos del cubo de entorno prefiltrado por rugosidad, luz del sol con sombras y luz hemisferica.
Shader "OlaTurbo/Estandar"
{
    Properties
    {
        _Color ("Color", Color) = (1,1,1,1)
        _Opacity ("Opacidad", Float) = 1
        _MainTex ("Mapa", 2D) = "white" {}
        _MapDecode ("Mapa en sRGB crudo", Float) = 0
        _UseMap ("Usa mapa", Float) = 0
        _RoughMap ("Rugosidad (G)", 2D) = "white" {}
        _UseRoughMap ("Usa rugosidad", Float) = 0
        _MetalMap ("Metal (B)", 2D) = "white" {}
        _UseMetalMap ("Usa metal", Float) = 0
        _NormalMap ("Normales", 2D) = "bump" {}
        _UseNormalMap ("Usa normales", Float) = 0
        _NormalScale ("Escala normales", Vector) = (1,1,0,0)
        _EmissiveMap ("Emision", 2D) = "white" {}
        _UseEmissiveMap ("Usa emision", Float) = 0
        _Emissive ("Color emision", Color) = (0,0,0,0)
        _Roughness ("Rugosidad", Float) = 1
        _Metalness ("Metal", Float) = 0
        _EnvIntensity ("Intensidad entorno", Float) = 1
        _HasEnv ("Tiene entorno", Float) = 1
        _VertexColors ("Colores de vertice", Float) = 0
        _AlphaTest ("Corte alfa", Float) = 0
        _ToneMapped ("Mapeo de tonos", Float) = 1
        _Fog ("Niebla", Float) = 1
        _Recv ("Recibe sombras", Float) = 0
        _DoubleSided ("Doble cara", Float) = 0
        _LightScale ("Luz del sol", Float) = 1
        [HideInInspector] _Cull ("Cull", Float) = 2
        [HideInInspector] _ZWrite ("ZWrite", Float) = 1
        [HideInInspector] _ZTest ("ZTest", Float) = 4
        [HideInInspector] _SrcBlend ("Src", Float) = 1
        [HideInInspector] _DstBlend ("Dst", Float) = 0
    }
    SubShader
    {
        Tags { "RenderType"="Opaque" "Queue"="Geometry" }
        Pass
        {
            Tags { "LightMode"="ForwardBase" }
            Cull [_Cull]
            ZWrite [_ZWrite]
            ZTest [_ZTest]
            Blend [_SrcBlend] [_DstBlend], One OneMinusSrcAlpha
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.5
            #pragma multi_compile_fwdbase nolightmap nodirlightmap nodynlightmap novertexlight
            #pragma multi_compile_instancing
            #include "OlaTurbo.cginc"
            #include "Lighting.cginc"
            #include "AutoLight.cginc"
            #include "Pbr.cginc"

            float4 _Color;
            float _Opacity;
            sampler2D _MainTex; float4 _MainTex_ST; float _UseMap; float _MapDecode;
            sampler2D _RoughMap; float4 _RoughMap_ST; float _UseRoughMap;
            sampler2D _MetalMap; float4 _MetalMap_ST; float _UseMetalMap;
            sampler2D _NormalMap; float4 _NormalMap_ST; float _UseNormalMap; float4 _NormalScale;
            sampler2D _EmissiveMap; float4 _EmissiveMap_ST; float _UseEmissiveMap; float4 _Emissive;
            float _Roughness, _Metalness, _EnvIntensity, _HasEnv, _VertexColors, _AlphaTest, _ToneMapped, _Fog, _Recv, _DoubleSided, _LightScale;

            struct appdata
            {
                float4 vertex : POSITION;
                float3 normal : NORMAL;
                float2 uv : TEXCOORD0;
                float4 color : COLOR;
                UNITY_VERTEX_INPUT_INSTANCE_ID
            };
            struct v2f
            {
                float4 pos : SV_POSITION;
                float2 uv : TEXCOORD0;
                float3 wp : TEXCOORD1;   // espacio de three.js
                float3 wn : TEXCOORD2;   // espacio de three.js
                float4 color : COLOR;
                float depth : TEXCOORD3;
                SHADOW_COORDS(4)
                UNITY_VERTEX_OUTPUT_STEREO
            };

            v2f vert(appdata v)
            {
                v2f o;
                UNITY_SETUP_INSTANCE_ID(v);
                UNITY_INITIALIZE_OUTPUT(v2f, o);
                UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(o);
                o.pos = UnityObjectToClipPos(v.vertex);
                float3 w = mul(unity_ObjectToWorld, v.vertex).xyz;
                o.wp = T(w);
                o.wn = T(UnityObjectToWorldNormal(v.normal));
                o.uv = v.uv;
                o.color = float4(OT_SRGBToLinear(v.color.rgb), v.color.a); // colores de vertice guardados en sRGB (8 bits)
                o.depth = -UnityObjectToViewPos(v.vertex).z;
                TRANSFER_SHADOW(o);
                return o;
            }

            float4 frag(v2f i, float facing : VFACE) : SV_Target
            {
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(i);
                float3 camT = T(_WorldSpaceCameraPos);
                float4 diffuseColor = float4(_Color.rgb, _Opacity);
                if (_UseMap > 0.5)
                {
                    float4 mt = tex2D(_MainTex, i.uv * _MainTex_ST.xy + _MainTex_ST.zw);
                    if (_MapDecode > 0.5) mt.rgb = OT_SRGBToLinear(saturate(mt.rgb / max(mt.a, 1e-4))); // lienzo: sRGB con alfa premultiplicado
                    diffuseColor *= mt;
                }
                if (_VertexColors > 0.5) diffuseColor.rgb *= i.color.rgb;
                if (_AlphaTest > 0.0 && diffuseColor.a < _AlphaTest) discard;

                float roughnessFactor = _Roughness;
                if (_UseRoughMap > 0.5) roughnessFactor *= tex2D(_RoughMap, i.uv * _RoughMap_ST.xy + _RoughMap_ST.zw).g;
                float metalnessFactor = _Metalness;
                if (_UseMetalMap > 0.5) metalnessFactor *= tex2D(_MetalMap, i.uv * _MetalMap_ST.xy + _MetalMap_ST.zw).b;

                float faceDirection = facing > 0 ? 1.0 : -1.0;
                float3 normal = normalize(i.wn);
                if (_DoubleSided > 0.5) normal *= faceDirection;
                float3 nonPerturbedNormal = normal;
                if (_UseNormalMap > 0.5)
                {
                    float2 nuv = i.uv * _NormalMap_ST.xy + _NormalMap_ST.zw;
                    float3x3 tbn = OT_TangentFrame(i.wp, normal, nuv);
                    if (_DoubleSided > 0.5) { tbn[0] *= faceDirection; tbn[1] *= faceDirection; }
                    float3 mapN = tex2D(_NormalMap, nuv).xyz * 2.0 - 1.0;
                    mapN.xy *= _NormalScale.xy;
                    normal = normalize(tbn[0] * mapN.x + tbn[1] * mapN.y + tbn[2] * mapN.z);
                }
                float3 emissive = _Emissive.rgb;
                if (_UseEmissiveMap > 0.5) emissive *= tex2D(_EmissiveMap, i.uv * _EmissiveMap_ST.xy + _EmissiveMap_ST.zw).rgb;

                float3 V = normalize(camT - i.wp);
                float shadow = 1.0;
                if (_Recv > 0.5) shadow = SHADOW_ATTENUATION(i);

                float3 col = OT_Physical(diffuseColor.rgb, metalnessFactor, roughnessFactor, normal, nonPerturbedNormal, V,
                    shadow * _LightScale, _EnvIntensity * _HasEnv) + emissive;
                float fogF = _Fog > 0.5 ? OT_FogExp2(i.depth) : 0.0;
                return float4(OT_Final(col, fogF, _OT_FogColor, _ToneMapped), diffuseColor.a);
            }
            ENDCG
        }
        Pass
        {
            Tags { "LightMode"="ShadowCaster" }
            ZWrite On ZTest LEqual
            Cull [_Cull]
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.5
            #pragma multi_compile_shadowcaster
            #pragma multi_compile_instancing
            #include "UnityCG.cginc"
            struct v2f { V2F_SHADOW_CASTER; UNITY_VERTEX_OUTPUT_STEREO };
            v2f vert(appdata_base v)
            {
                v2f o;
                UNITY_SETUP_INSTANCE_ID(v);
                UNITY_INITIALIZE_OUTPUT(v2f, o);
                UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(o);
                TRANSFER_SHADOW_CASTER_NORMALOFFSET(o)
                return o;
            }
            float4 frag(v2f i) : SV_Target { SHADOW_CASTER_FRAGMENT(i) }
            ENDCG
        }
    }
}
