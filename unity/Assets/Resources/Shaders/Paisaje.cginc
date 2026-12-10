// MeshLambertMaterial / MeshPhongMaterial del paisaje con la luz horneada por trazado de rayos
// (sombras de las colinas y luz del cielo) y las variantes propias del juego:
// _Kind 0 = normal, 1 = terreno (dosel, arena y roca), 2 = follaje, 3 = roca triplanar.
#include "OlaTurbo.cginc"

float4 _Color;
float _Opacity;
sampler2D _MainTex; float4 _MainTex_ST; float _UseMap;
float _VertexColors, _AlphaTest, _ToneMapped, _Fog, _DoubleSided;
float _Baked, _Translucent, _Phong, _Shininess;
float4 _Specular, _Emissive;
float _Kind;
sampler2D _Canopy, _Sand, _Rock, _RockN;
sampler2D _OT_LM;          // R = sol visible, G = cielo visible
float4 _OT_LMRect;         // x0, z0, tamano, altura maxima

struct appdata
{
    float4 vertex : POSITION;
    float3 normal : NORMAL;
    float2 uv : TEXCOORD0;
    float2 uv2 : TEXCOORD1;   // terreno: aForest, aRock
    float4 color : COLOR;
    UNITY_VERTEX_INPUT_INSTANCE_ID
};
struct v2f
{
    float4 pos : SV_POSITION;
    float2 uv : TEXCOORD0;
    float3 wp : TEXCOORD1;
    float3 wn : TEXCOORD2;
    float4 color : COLOR;
    float depth : TEXCOORD3;
    float2 extra : TEXCOORD4;
    UNITY_VERTEX_OUTPUT_STEREO
};

v2f vert(appdata v)
{
    v2f o;
    UNITY_SETUP_INSTANCE_ID(v);
    UNITY_INITIALIZE_OUTPUT(v2f, o);
    UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(o);
    o.pos = UnityObjectToClipPos(v.vertex);
    o.wp = T(mul(unity_ObjectToWorld, v.vertex).xyz);
    o.wn = T(UnityObjectToWorldNormal(v.normal));
    o.uv = v.uv;
    o.color = float4(OT_SRGBToLinear(v.color.rgb), v.color.a); // colores de vertice guardados en sRGB (8 bits)
    o.extra = v.uv2;
    o.depth = -UnityObjectToViewPos(v.vertex).z;
    return o;
}

float4 frag(v2f i, float facing : VFACE) : SV_Target
{
    UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(i);
    float3 camT = T(_WorldSpaceCameraPos);
    float4 diffuseColor = float4(_Color.rgb, _Opacity);
    float3 wp = i.wp;
    float faceDirection = facing > 0 ? 1.0 : -1.0;
    float3 normal = normalize(i.wn);
    // el follaje usa la normal "volumetrica" de la copa por las dos caras
    if (_DoubleSided > 0.5 && _Kind != 2) normal *= faceDirection;

    if (_Kind == 1)
    {
        float vForest = i.extra.x, vRock = i.extra.y;
        float3 can = tex2D(_Canopy, wp.xz * 0.019).rgb;
        float3 can2 = tex2D(_Canopy, wp.xz * 0.0051 + 0.37).rgb;
        float3 canopyC = (can * 0.62 + can2 * 0.5) * 1.5;
        float3 sd = (tex2D(_Sand, wp.xz * 0.21).rgb * 0.6 + tex2D(_Sand, wp.xz * 0.047 + 0.31).rgb * 0.4) * 2.0;
        float3 rk = (tex2D(_Rock, wp.xz * 0.05).rgb + tex2D(_Rock, float2(wp.x + wp.z, wp.y) * 0.07).rgb) * 1.0;
        sd = lerp(sd, rk * 1.15, smoothstep(0.1, 0.6, vRock));
        diffuseColor.rgb *= lerp(sd, canopyC, vForest);
        diffuseColor.rgb *= lerp(float3(1.0, 1.0, 1.0), float3(0.62, 0.6, 0.56), smoothstep(0.75, 0.05, wp.y) * smoothstep(-0.5, 0.0, wp.y) * (1.0 - vForest));
    }
    else if (_Kind == 3)
    {
        float3 triN = normalize(i.wn);
        float3 triB = pow(abs(triN), 4.0);
        triB /= triB.x + triB.y + triB.z;
        float2 uvX = wp.zy * 0.22, uvY = wp.xz * 0.22, uvZ = wp.xy * 0.22;
        float3 rockC = tex2D(_Rock, uvX).rgb * triB.x + tex2D(_Rock, uvY).rgb * triB.y + tex2D(_Rock, uvZ).rgb * triB.z;
        diffuseColor.rgb *= rockC * 2.0;
        float3 tX = tex2D(_RockN, uvX).xyz * 2.0 - 1.0;
        float3 tY = tex2D(_RockN, uvY).xyz * 2.0 - 1.0;
        float3 tZ = tex2D(_RockN, uvZ).xyz * 2.0 - 1.0;
        float3 nX = float3(abs(triN.x), tX.y * 0.9 + triN.y, tX.x * 0.9 + triN.z);
        float3 nY = float3(tY.x * 0.9 + triN.x, abs(triN.y), tY.y * 0.9 + triN.z);
        float3 nZ = float3(tZ.x * 0.9 + triN.x, tZ.y * 0.9 + triN.y, abs(triN.z));
        nX.x *= sign(triN.x); nY.y *= sign(triN.y); nZ.z *= sign(triN.z);
        normal = normalize(nX * triB.x + nY * triB.y + nZ * triB.z);
    }
    else if (_UseMap > 0.5)
    {
        diffuseColor *= tex2D(_MainTex, i.uv * _MainTex_ST.xy + _MainTex_ST.zw);
    }
    if (_VertexColors > 0.5) diffuseColor.rgb *= i.color.rgb;

#ifdef OT_A2C
    diffuseColor.a = smoothstep(_AlphaTest, _AlphaTest + fwidth(diffuseColor.a), diffuseColor.a);
    if (diffuseColor.a == 0.0) discard;
#else
    if (_AlphaTest > 0.0 && diffuseColor.a < _AlphaTest) discard;
#endif

    float3 V = normalize(camT - wp);
    float3 albedo = diffuseColor.rgb;
    float3 directDiffuse = 0, directSpecular = 0, indirectDiffuse = 0;
    {
        float3 L = _OT_SunDir;
        float dotNL = saturate(dot(normal, L));
        float3 irradiance = dotNL * _OT_SunColor;
        directDiffuse += irradiance * OT_RECIPROCAL_PI * albedo;
        if (_Phong > 0.5)
        {
            float3 H = normalize(L + V);
            float dotNH = saturate(dot(normal, H));
            float dotVH = saturate(dot(V, H));
            float fresnel = exp2((-5.55473 * dotVH - 6.98316) * dotVH);
            float3 F = _Specular.rgb * (1.0 - fresnel) + fresnel;
            float D = OT_RECIPROCAL_PI * (_Shininess * 0.5 + 1.0) * pow(dotNH, _Shininess);
            directSpecular += irradiance * F * (0.25 * D);
        }
    }
    {
        float w = 0.5 * normal.y + 0.5;
        float3 irradiance = lerp(_OT_HemiGround, _OT_HemiSky, w);
        indirectDiffuse += irradiance * OT_RECIPROCAL_PI * albedo;
    }
    if (_Translucent > 0.5)
    {
        // hojas a contraluz: el sol las atraviesa y brillan verde-amarillo
        float back = pow(saturate(dot(-V, _OT_SunDir)), 3.0);
        directDiffuse += albedo * _OT_SunColor * back * float3(0.55, 0.62, 0.22);
    }
    if (_Baked > 0.5)
    {
        float4 lm = tex2D(_OT_LM, (wp.xz - _OT_LMRect.xy) / _OT_LMRect.z);
        directDiffuse *= lm.r;
        directSpecular *= lm.r;
        indirectDiffuse *= lerp(0.3, 1.08, lm.g);
    }
    float3 col = directDiffuse + indirectDiffuse + directSpecular + _Emissive.rgb;
    float fogF = _Fog > 0.5 ? OT_FogExp2(i.depth) : 0.0;
    return float4(OT_Final(col, fogF, _OT_FogColor, _ToneMapped), diffuseColor.a);
}
