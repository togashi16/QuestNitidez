// MeshBasicMaterial de three.js: color * mapa * color de vertice, sin luz.
Shader "OlaTurbo/Basico"
{
    Properties
    {
        _Color ("Color", Color) = (1,1,1,1)
        _Opacity ("Opacidad", Float) = 1
        _MainTex ("Mapa", 2D) = "white" {}
        _MapDecode ("Mapa en sRGB crudo", Float) = 0
        _UseMap ("Usa mapa", Float) = 0
        _VertexColors ("Colores de vertice", Float) = 0
        _AlphaTest ("Corte alfa", Float) = 0
        _ToneMapped ("Mapeo de tonos", Float) = 1
        _Fog ("Niebla", Float) = 1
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
            Cull [_Cull]
            ZWrite [_ZWrite]
            ZTest [_ZTest]
            Blend [_SrcBlend] [_DstBlend], One OneMinusSrcAlpha
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.5
            #pragma multi_compile_instancing
            #include "OlaTurbo.cginc"

            float4 _Color;
            float _Opacity;
            sampler2D _MainTex; float4 _MainTex_ST; float _UseMap; float _MapDecode;
            float _VertexColors, _AlphaTest, _ToneMapped, _Fog;

            struct appdata
            {
                float4 vertex : POSITION;
                float2 uv : TEXCOORD0;
                float4 color : COLOR;
                UNITY_VERTEX_INPUT_INSTANCE_ID
            };
            struct v2f
            {
                float4 pos : SV_POSITION;
                float2 uv : TEXCOORD0;
                float4 color : COLOR;
                float depth : TEXCOORD1;
                UNITY_VERTEX_OUTPUT_STEREO
            };
            v2f vert(appdata v)
            {
                v2f o;
                UNITY_SETUP_INSTANCE_ID(v);
                UNITY_INITIALIZE_OUTPUT(v2f, o);
                UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(o);
                o.pos = UnityObjectToClipPos(v.vertex);
                o.uv = v.uv;
                o.color = float4(OT_SRGBToLinear(v.color.rgb), v.color.a); // colores de vertice guardados en sRGB (8 bits)
                o.depth = -UnityObjectToViewPos(v.vertex).z;
                return o;
            }
            float4 frag(v2f i) : SV_Target
            {
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(i);
                float4 c = float4(_Color.rgb, _Opacity);
                if (_UseMap > 0.5)
                {
                    float4 mt = tex2D(_MainTex, i.uv * _MainTex_ST.xy + _MainTex_ST.zw);
                    if (_MapDecode > 0.5) mt.rgb = OT_SRGBToLinear(saturate(mt.rgb / max(mt.a, 1e-4))); // lienzo: sRGB con alfa premultiplicado
                    c *= mt;
                }
                if (_VertexColors > 0.5) c.rgb *= i.color.rgb;
                if (_AlphaTest > 0.0 && c.a < _AlphaTest) discard;
                float fogF = _Fog > 0.5 ? OT_FogExp2(i.depth) : 0.0;
                return float4(OT_Final(c.rgb, fogF, _OT_FogColor, _ToneMapped), c.a);
            }
            ENDCG
        }
    }
}
