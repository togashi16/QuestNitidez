// Iluminacion fisica de three.js r186 (lights_physical_pars_fragment y compania), en el espacio de three.js.
#ifndef OLATURBO_PBR_INCLUDED
#define OLATURBO_PBR_INCLUDED

samplerCUBE _OT_Env;       // cubo de entorno: mip 0 nitido, mips 1..5 = rugosidad 0.2..1.0 (Entorno.cs)
float _OT_EnvMaxMip;
sampler2D _OT_DFG;         // tabla DFG de three.js (16x16 RG)

inline float OT_Pow2(float x) { return x * x; }

// marco tangente por derivadas de pantalla (getTangentFrame de three.js)
float3x3 OT_TangentFrame(float3 eye_pos, float3 surf_norm, float2 uv)
{
    float3 q0 = ddx(eye_pos);
    float3 q1 = ddy(eye_pos);
    float2 st0 = ddx(uv);
    float2 st1 = ddy(uv);
    float3 N = surf_norm;
    float3 q1perp = cross(q1, N);
    float3 q0perp = cross(N, q0);
    float3 Tt = q1perp * st0.x + q0perp * st1.x;
    float3 B = q1perp * st0.y + q0perp * st1.y;
    float det = max(dot(Tt, Tt), dot(B, B));
    float scale = (det == 0.0) ? 0.0 : rsqrt(det);
    // filas = columnas de la mat3 de GLSL
    return float3x3(Tt * scale, B * scale, N);
}

inline float3 OT_FSchlick(float3 f0, float f90, float dotVH)
{
    float fresnel = exp2((-5.55473 * dotVH - 6.98316) * dotVH);
    return f0 * (1.0 - fresnel) + (f90 * fresnel);
}
inline float OT_VGGXSmithCorrelated(float alpha, float dotNL, float dotNV)
{
    float a2 = OT_Pow2(alpha);
    float gv = dotNL * sqrt(a2 + (1.0 - a2) * OT_Pow2(dotNV));
    float gl = dotNV * sqrt(a2 + (1.0 - a2) * OT_Pow2(dotNL));
    return 0.5 / max(gv + gl, 1e-6);
}
inline float OT_DGGX(float alpha, float dotNH)
{
    float a2 = OT_Pow2(alpha);
    float denom = OT_Pow2(dotNH) * (a2 - 1.0) + 1.0;
    return OT_RECIPROCAL_PI * a2 / OT_Pow2(denom);
}
inline float3 OT_BRDF_GGX(float3 L, float3 V, float3 N, float3 f0, float f90, float roughness)
{
    float alpha = OT_Pow2(roughness);
    float3 H = normalize(L + V);
    float dotNL = saturate(dot(N, L));
    float dotNV = saturate(dot(N, V));
    float dotNH = saturate(dot(N, H));
    float dotVH = saturate(dot(V, H));
    float3 F = OT_FSchlick(f0, f90, dotVH);
    float Vis = OT_VGGXSmithCorrelated(alpha, dotNL, dotNV);
    float D = OT_DGGX(alpha, dotNH);
    return F * (Vis * D);
}
inline void OT_Multiscattering(float2 fab, float3 Fr, float f90, inout float3 singleScatter, inout float3 multiScatter)
{
    float3 FssEss = Fr * fab.x + f90 * fab.y;
    float Ess = fab.x + fab.y;
    float Ems = 1.0 - Ess;
    float3 Favg = Fr + (1.0 - Fr) * 0.047619;
    float3 Fms = FssEss * Favg / (1.0 - Ems * Favg);
    singleScatter += FssEss;
    multiScatter += Fms * Ems;
}
// cubo de entorno (direcciones de three.js -> Unity)
inline float3 OT_EnvSample(float3 dirT, float roughness)
{
    float mip = saturate(roughness) * _OT_EnvMaxMip;
    return texCUBElod(_OT_Env, float4(T(dirT), mip)).rgb;
}
inline float3 OT_Hemi(float3 n)
{
    float w = 0.5 * n.y + 0.5;
    return lerp(_OT_HemiGround, _OT_HemiSky, w);
}

// Devuelve la luz saliente (difusa + especular) de un MeshStandardMaterial.
float3 OT_Physical(float3 albedo, float metalness, float roughnessFactor, float3 normal, float3 nonPerturbedNormal,
                   float3 V, float sunShadow, float envIntensity)
{
    float3 dxy = max(abs(ddx(nonPerturbedNormal)), abs(ddy(nonPerturbedNormal)));
    float geometryRoughness = max(max(dxy.x, dxy.y), dxy.z);
    float roughness = min(max(roughnessFactor, 0.0525) + geometryRoughness, 1.0);
    float3 diffuseContribution = albedo * (1.0 - metalness);
    float3 specularColor = 0.04;
    float3 specularColorBlended = lerp(specularColor, albedo, metalness);
    float specularF90 = 1.0;
    float dotNVms = saturate(dot(normal, V));
    float2 dfg = tex2Dlod(_OT_DFG, float4(roughness, dotNVms, 0, 0)).rg;
    float EssMs = dfg.x + dfg.y;
    float3 msComp = 1.0 + specularColorBlended * (1.0 / EssMs - 1.0);

    float3 directDiffuse = 0, directSpecular = 0, indirectDiffuse = 0, indirectSpecular = 0;
    // sol
    {
        float3 L = _OT_SunDir;
        float dotNL = saturate(dot(normal, L));
        float3 irradiance = dotNL * _OT_SunColor * sunShadow;
        directSpecular += irradiance * OT_BRDF_GGX(L, V, normal, specularColorBlended, specularF90, roughness) * msComp;
        float3 H = normalize(L + V);
        float dotVH = saturate(dot(V, H));
        float3 F = OT_FSchlick(specularColor, specularF90, dotVH);
        directDiffuse += irradiance * (OT_RECIPROCAL_PI * diffuseContribution) * (1.0 - F);
    }
    // luz hemisferica (RE_IndirectDiffuse_Physical)
    {
        float3 irradiance = OT_Hemi(normal);
        float3 ss = 0, ms = 0;
        OT_Multiscattering(dfg, specularColor, specularF90, ss, ms);
        indirectDiffuse += irradiance * (OT_RECIPROCAL_PI * diffuseContribution) * (1.0 - ss - ms);
    }
    // entorno (RE_IndirectSpecular_Physical)
    if (envIntensity > 0.0)
    {
        float3 iblIrradiance = OT_PI * OT_EnvSample(normal, 1.0) * envIntensity;
        float3 R = reflect(-V, normal);
        R = normalize(lerp(R, normal, OT_Pow2(OT_Pow2(roughness))));
        float3 radiance = OT_EnvSample(R, roughness) * envIntensity;
        float3 ssD = 0, msD = 0, ssM = 0, msM = 0;
        OT_Multiscattering(dfg, specularColor, specularF90, ssD, msD);
        OT_Multiscattering(dfg, albedo, specularF90, ssM, msM);
        float3 single = lerp(ssD, ssM, metalness);
        float3 multi = lerp(msD, msM, metalness);
        float3 diffuse = diffuseContribution * (1.0 - (ssD + msD));
        float3 cosW = iblIrradiance * OT_RECIPROCAL_PI;
        indirectSpecular += radiance * single + multi * cosW;
        indirectDiffuse += diffuse * cosW;
    }
    return directDiffuse + indirectDiffuse + directSpecular + indirectSpecular;
}

#endif
