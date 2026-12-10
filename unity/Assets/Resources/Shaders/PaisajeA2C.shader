// Paisaje de la isla (Lambert/Phong con luz horneada). La variante A2C es el follaje con
// alfa a cobertura (bordes de las hojas suaves con el antialiasing MSAA).
Shader "OlaTurbo/PaisajeA2C"
{
    Properties
    {
        _Color ("Color", Color) = (1,1,1,1)
        _Opacity ("Opacidad", Float) = 1
        _MainTex ("Mapa", 2D) = "white" {}
        _UseMap ("Usa mapa", Float) = 0
        _VertexColors ("Colores de vertice", Float) = 0
        _AlphaTest ("Corte alfa", Float) = 0
        _ToneMapped ("Mapeo de tonos", Float) = 1
        _Fog ("Niebla", Float) = 1
        _DoubleSided ("Doble cara", Float) = 0
        _Baked ("Luz horneada", Float) = 1
        _Translucent ("Contraluz", Float) = 0
        _Phong ("Phong", Float) = 0
        _Shininess ("Brillo", Float) = 30
        _Specular ("Especular", Color) = (0.07,0.07,0.07,1)
        _Emissive ("Emision", Color) = (0,0,0,0)
        _Kind ("Tipo", Float) = 0
        _Canopy ("Dosel", 2D) = "white" {}
        _Sand ("Arena", 2D) = "white" {}
        _Rock ("Roca", 2D) = "white" {}
        _RockN ("Roca normales", 2D) = "bump" {}
        [HideInInspector] _Cull ("Cull", Float) = 2
        [HideInInspector] _ZWrite ("ZWrite", Float) = 1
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
            Blend [_SrcBlend] [_DstBlend], One OneMinusSrcAlpha
            AlphaToMask On
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.5
            #pragma multi_compile_instancing
            #define OT_A2C
            #include "Paisaje.cginc"
            ENDCG
        }
    }
}
