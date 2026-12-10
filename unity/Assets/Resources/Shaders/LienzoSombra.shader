// Sombra difuminada del lienzo: desenfoque gaussiano separable (sigma = shadowBlur / 2, como el
// canvas) y mezcla con el color de la sombra.
Shader "OlaTurbo/LienzoSombra"
{
    Properties { _MainTex ("Mascara", 2D) = "black" {} }
    SubShader
    {
        Cull Off ZWrite Off ZTest Always
        CGINCLUDE
        #include "UnityCG.cginc"
        sampler2D _MainTex; float4 _MainTex_TexelSize;
        float _LzSigma;
        float4 _LzSombra;
        float blur(float2 uv, float2 dir)
        {
            float s = max(_LzSigma, 0.5);
            int r = (int)min(ceil(s * 3.0), 60.0);
            float acc = 0, wsum = 0;
            for (int k = -r; k <= r; k++)
            {
                float w = exp(-0.5 * k * k / (s * s));
                acc += tex2D(_MainTex, uv + dir * _MainTex_TexelSize.xy * k).a * w;
                wsum += w;
            }
            return acc / wsum;
        }
        ENDCG
        Pass
        {
            CGPROGRAM
            #pragma vertex vert_img
            #pragma fragment frag
            #pragma target 3.5
            float4 frag(v2f_img i) : SV_Target { float a = blur(i.uv, float2(1, 0)); return float4(a, a, a, a); }
            ENDCG
        }
        Pass
        {
            CGPROGRAM
            #pragma vertex vert_img
            #pragma fragment frag
            #pragma target 3.5
            float4 frag(v2f_img i) : SV_Target { float a = blur(i.uv, float2(0, 1)); return float4(a, a, a, a); }
            ENDCG
        }
        // mezcla sobre el lienzo
        Pass
        {
            Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
            CGPROGRAM
            #pragma vertex vert_img
            #pragma fragment frag
            float4 frag(v2f_img i) : SV_Target { return float4(_LzSombra.rgb, _LzSombra.a * tex2D(_MainTex, i.uv).a); }
            ENDCG
        }
        // copia
        Pass
        {
            CGPROGRAM
            #pragma vertex vert_img
            #pragma fragment frag
            float4 frag(v2f_img i) : SV_Target { return tex2D(_MainTex, i.uv); }
            ENDCG
        }
    }
}
