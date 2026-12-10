// Lienzo 2D (HUD, tablero, reloj): figuras con color de vertice y letras de los atlas de fuentes.
// Se pinta con valores sRGB tal cual (como el canvas del navegador) en una textura lineal.
Shader "OlaTurbo/Lienzo"
{
    Properties
    {
        _MainTex ("Atlas", 2D) = "white" {}
        _UseTex ("Letras", Float) = 0
        [HideInInspector] _ZWrite ("ZWrite", Float) = 1
        [HideInInspector] _ZTest ("ZTest", Float) = 2
    }
    SubShader
    {
        Tags { "Queue"="Transparent" "RenderType"="Transparent" }
        Cull Off
        // pasada 0: color
        Pass
        {
            ZWrite [_ZWrite]
            ZTest [_ZTest]
            Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "UnityCG.cginc"
            sampler2D _MainTex; float _UseTex;
            struct appdata { float4 vertex : POSITION; float4 color : COLOR; float2 uv : TEXCOORD0; };
            struct v2f { float4 pos : SV_POSITION; float4 color : COLOR; float2 uv : TEXCOORD0; };
            v2f vert(appdata v) { v2f o; o.pos = UnityObjectToClipPos(v.vertex); o.color = v.color; o.uv = v.uv; return o; }
            float4 frag(v2f i) : SV_Target
            {
                float4 c = i.color;
                if (_UseTex > 0.5) c.a *= tex2D(_MainTex, i.uv).a;
                return c;
            }
            ENDCG
        }
        // pasada 1: mascara para la sombra difuminada (shadowBlur)
        Pass
        {
            ZWrite Off
            ZTest Always
            Blend One OneMinusSrcAlpha
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "UnityCG.cginc"
            sampler2D _MainTex; float _UseTex;
            struct appdata { float4 vertex : POSITION; float4 color : COLOR; float2 uv : TEXCOORD0; };
            struct v2f { float4 pos : SV_POSITION; float4 color : COLOR; float2 uv : TEXCOORD0; };
            v2f vert(appdata v) { v2f o; o.pos = UnityObjectToClipPos(v.vertex); o.color = v.color; o.uv = v.uv; return o; }
            float4 frag(v2f i) : SV_Target
            {
                float a = i.color.a;
                if (_UseTex > 0.5) a *= tex2D(_MainTex, i.uv).a;
                return float4(a, a, a, a);
            }
            ENDCG
        }
    }
}
