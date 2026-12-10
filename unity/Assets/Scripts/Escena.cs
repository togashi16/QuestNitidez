// Reconstruye en Unity la escena exportada del juego web (herramientas/exportar.js):
// mallas, materiales (con los shaders portados), texturas, jerarquia de nodos y mallas con huesos.
// Los datos estan en el espacio de three.js; aqui se pasan a Unity (z -> -z y triangulos al reves).
using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

public class Escena
{
    public const int CAPA_JUGADOR = 8, CAPA_GOTAS = 9;
    public object J;
    public byte[] B;
    public List<object> texList, matList, geoList, nodeList;
    readonly Dictionary<int, Texture> tex = new Dictionary<int, Texture>();
    readonly Dictionary<string, Material> mats = new Dictionary<string, Material>();
    readonly Dictionary<int, Mesh> mallas = new Dictionary<int, Mesh>();
    public Transform[] nodos;
    public Dictionary<string, Texture> dinamicas = new Dictionary<string, Texture>();
    public List<Material> conMapaDinamico = new List<Material>();
    Shader sEst, sBas, sPai, sPaiA2C;

    public Escena()
    {
        var tj = Resources.Load<TextAsset>("OlaTurbo/escena");
        var tb = Resources.Load<TextAsset>("OlaTurbo/escena_bin");
        J = Json.Leer(tj.text);
        B = tb.bytes;
        Resources.UnloadAsset(tj);
        texList = global::J.L(J, "textures");
        matList = global::J.L(J, "materials");
        geoList = global::J.L(J, "geometries");
        nodeList = global::J.L(J, "nodes");
        sEst = Shader.Find("OlaTurbo/Estandar");
        sBas = Shader.Find("OlaTurbo/Basico");
        sPai = Shader.Find("OlaTurbo/Paisaje");
        sPaiA2C = Shader.Find("OlaTurbo/PaisajeA2C");
    }

    // ---------------- binario ----------------
    public static float[] Floats(byte[] b, int off, int n)
    {
        var r = new float[n];
        Buffer.BlockCopy(b, off, r, 0, n * 4);
        return r;
    }
    static short[] Shorts(byte[] b, int off, int n)
    {
        var r = new short[n];
        Buffer.BlockCopy(b, off, r, 0, n * 2);
        return r;
    }
    static ushort[] UShorts(byte[] b, int off, int n)
    {
        var r = new ushort[n];
        Buffer.BlockCopy(b, off, r, 0, n * 2);
        return r;
    }
    static uint[] UInts(byte[] b, int off, int n)
    {
        var r = new uint[n];
        Buffer.BlockCopy(b, off, r, 0, n * 4);
        return r;
    }

    // ---------------- texturas ----------------
    public Texture Tex(int id)
    {
        if (id < 0 || id >= texList.Count) return null;
        Texture t;
        if (tex.TryGetValue(id, out t)) return t;
        var e = texList[id];
        string kind = global::J.S(e, "kind");
        if (kind == "png")
        {
            string file = global::J.S(e, "file");
            t = Resources.Load<Texture2D>("OlaTurbo/Texturas/" + System.IO.Path.GetFileNameWithoutExtension(file));
        }
        else if (kind == "dinamica")
        {
            dinamicas.TryGetValue(global::J.S(e, "name"), out t);
        }
        else if (kind == "raw")
        {
            int w = global::J.I(e, "w"), h = global::J.I(e, "h");
            string fmt = global::J.S(e, "format"), type = global::J.S(e, "type");
            bool mips = global::J.B(e, "mips");
            TextureFormat tf = TextureFormat.RGBA32;
            if (fmt == "rg") tf = type == "half" ? TextureFormat.RGHalf : type == "float" ? TextureFormat.RGFloat : TextureFormat.RG16;
            else if (fmt == "r") tf = type == "half" ? TextureFormat.RHalf : type == "float" ? TextureFormat.RFloat : TextureFormat.R8;
            else tf = type == "half" ? TextureFormat.RGBAHalf : type == "float" ? TextureFormat.RGBAFloat : TextureFormat.RGBA32;
            var t2 = new Texture2D(w, h, tf, mips, true);
            t2.SetPixelData(B, 0, global::J.I(e, "off"));
            t2.Apply(mips, true);
            t = t2;
        }
        if (t != null && kind != "dinamica")
        {
            string ws = global::J.S(e, "wrapS", "c"), wt = global::J.S(e, "wrapT", "c");
            t.wrapModeU = Envolver(ws);
            t.wrapModeV = Envolver(wt);
            if (kind == "raw")
            {
                bool lin = global::J.B(e, "linearMag", true);
                t.filterMode = !lin ? FilterMode.Point : global::J.B(e, "mips") ? FilterMode.Trilinear : FilterMode.Bilinear;
                t.anisoLevel = Mathf.Max(1, global::J.I(e, "aniso", 1));
            }
        }
        tex[id] = t;
        return t;
    }
    static TextureWrapMode Envolver(string w) { return w == "r" ? TextureWrapMode.Repeat : w == "m" ? TextureWrapMode.Mirror : TextureWrapMode.Clamp; }
    bool TexVolteada(int id) { return id >= 0 && id < texList.Count && global::J.S(texList[id], "kind") == "png" && !global::J.B(texList[id], "flipY", true); }

    // ---------------- materiales ----------------
    static Vector4 Col(object m, string k, float mul = 1)
    {
        var c = global::J.Fs(m, k);
        return c == null ? Vector4.zero : new Vector4(c[0] * mul, c[1] * mul, c[2] * mul, 1);
    }
    // el material lleva un mapa con la v invertida (texturas sin flipY): la malla se voltea
    public bool MaterialVolteado(int id)
    {
        if (id < 0) return false;
        var m = matList[id];
        foreach (var k in new[] { "map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap" })
            if (TexVolteada(global::J.I(m, k, -1))) return true;
        return false;
    }

    public Material Mat(int id, bool recv, int order)
    {
        string key = id + "|" + recv + "|" + order;
        Material mat;
        if (mats.TryGetValue(key, out mat)) return mat;
        var m = matList[id];
        string type = global::J.S(m, "type");
        string kind = global::J.S(m, "kind");
        bool lambert = type == "MeshLambertMaterial" || type == "MeshPhongMaterial";
        bool standard = type == "MeshStandardMaterial" || type == "MeshPhysicalMaterial";
        bool a2c = global::J.B(m, "alphaToCoverage");
        mat = new Material(standard ? sEst : lambert ? (a2c ? sPaiA2C : sPai) : sBas);
        mat.name = global::J.S(m, "name", "m" + id);
        mat.SetVector("_Color", Col(m, "color"));
        mat.SetFloat("_Opacity", global::J.F(m, "opacity", 1));
        int map = global::J.I(m, "map", -1);
        Texture tm = Tex(map);
        if (tm != null) { mat.SetTexture("_MainTex", tm); mat.SetFloat("_UseMap", 1); }
        if (map >= 0 && global::J.S(texList[map], "kind") == "dinamica")
        {
            mat.SetFloat("_MapDecode", 1);
            conMapaDinamico.Add(mat);
        }
        mat.SetFloat("_VertexColors", global::J.B(m, "vertexColors") ? 1 : 0);
        mat.SetFloat("_AlphaTest", global::J.F(m, "alphaTest"));
        mat.SetFloat("_ToneMapped", global::J.B(m, "toneMapped", true) ? 1 : 0);
        mat.SetFloat("_Fog", global::J.B(m, "fog", true) ? 1 : 0);
        int side = global::J.I(m, "side");
        mat.SetFloat("_DoubleSided", side == 2 ? 1 : 0);
        mat.SetFloat("_Cull", side == 2 ? (float)CullMode.Off : side == 1 ? (float)CullMode.Front : (float)CullMode.Back);
        bool transparent = global::J.B(m, "transparent");
        string blending = global::J.S(m, "blending", "normal");
        if (transparent && blending != "none")
        {
            mat.SetFloat("_SrcBlend", (float)BlendMode.SrcAlpha);
            mat.SetFloat("_DstBlend", blending == "add" ? (float)BlendMode.One : (float)BlendMode.OneMinusSrcAlpha);
        }
        else
        {
            mat.SetFloat("_SrcBlend", (float)BlendMode.One);
            mat.SetFloat("_DstBlend", (float)BlendMode.Zero);
        }
        mat.SetFloat("_ZWrite", global::J.B(m, "depthWrite", true) ? 1 : 0);
        mat.SetFloat("_ZTest", global::J.B(m, "depthTest", true) ? (float)CompareFunction.LessEqual : (float)CompareFunction.Always);
        mat.renderQueue = transparent ? 3000 + order : (global::J.F(m, "alphaTest") > 0 ? 2450 : 2000) + order;
        if (transparent) mat.SetOverrideTag("RenderType", "Transparent");

        if (standard)
        {
            mat.SetFloat("_Roughness", global::J.F(m, "roughness", 1));
            mat.SetFloat("_Metalness", global::J.F(m, "metalness"));
            mat.SetFloat("_EnvIntensity", global::J.F(m, "envMapIntensity", 1));
            mat.SetFloat("_HasEnv", global::J.B(m, "hasEnv") ? 1 : 0);
            mat.SetVector("_Emissive", Col(m, "emissive", global::J.F(m, "emissiveIntensity", 1)));
            Asignar(mat, "_RoughMap", "_UseRoughMap", global::J.I(m, "roughnessMap", -1));
            Asignar(mat, "_MetalMap", "_UseMetalMap", global::J.I(m, "metalnessMap", -1));
            Asignar(mat, "_EmissiveMap", "_UseEmissiveMap", global::J.I(m, "emissiveMap", -1));
            int nm = global::J.I(m, "normalMap", -1);
            Asignar(mat, "_NormalMap", "_UseNormalMap", nm);
            var ns = global::J.Fs(m, "normalScale") ?? new float[] { 1, 1 };
            // con la v volteada en la malla el eje bitangente cambia de signo
            float sy = MaterialVolteado(id) ? -ns[1] : ns[1];
            mat.SetVector("_NormalScale", new Vector4(ns[0], sy, 0, 0));
            mat.SetFloat("_Recv", recv ? 1 : 0);
            mat.SetFloat("_LightScale", 1);
        }
        else if (lambert)
        {
            mat.SetFloat("_Baked", global::J.B(m, "baked") ? 1 : 0);
            mat.SetFloat("_Translucent", global::J.B(m, "translucent") ? 1 : 0);
            bool phong = type == "MeshPhongMaterial";
            mat.SetFloat("_Phong", phong ? 1 : 0);
            mat.SetFloat("_Shininess", global::J.F(m, "shininess", 30));
            mat.SetVector("_Specular", Col(m, "specular"));
            mat.SetVector("_Emissive", Col(m, "emissive"));
            mat.SetFloat("_Kind", kind == "terreno" ? 1 : kind == "follaje" ? 2 : kind == "roca" ? 3 : 0);
            if (kind == "terreno" || kind == "roca")
            {
                SetTex(mat, "_Canopy", global::J.I(m, "canopy", -1));
                SetTex(mat, "_Sand", global::J.I(m, "sand", -1));
                SetTex(mat, "_Rock", global::J.I(m, "rock", -1));
                SetTex(mat, "_RockN", global::J.I(m, "rockN", -1));
            }
        }
        mats[key] = mat;
        return mat;
    }
    void Asignar(Material mat, string prop, string use, int id)
    {
        var t = Tex(id);
        if (t != null) { mat.SetTexture(prop, t); mat.SetFloat(use, 1); }
        else mat.SetFloat(use, 0);
    }
    void SetTex(Material mat, string prop, int id) { var t = Tex(id); if (t != null) mat.SetTexture(prop, t); }

    // ---------------- mallas ----------------
    public Mesh Malla(int id, bool voltearV = false)
    {
        int key = voltearV ? -1 - id : id;
        Mesh m;
        if (mallas.TryGetValue(key, out m)) return m;
        var g = geoList[id];
        int nv = global::J.I(g, "nv"), ni = global::J.I(g, "ni");
        m = new Mesh { name = "g" + id };
        if (nv > 65535) m.indexFormat = IndexFormat.UInt32;
        var p = Floats(B, global::J.I(g, "pos"), nv * 3);
        var vs = new Vector3[nv];
        for (int i = 0; i < nv; i++) vs[i] = new Vector3(p[i * 3], p[i * 3 + 1], -p[i * 3 + 2]);
        m.vertices = vs;
        if (global::J.Tiene(g, "nor"))
        {
            var n = Shorts(B, global::J.I(g, "nor"), nv * 3);
            var ns = new Vector3[nv];
            const float k = 1f / 32767f;
            for (int i = 0; i < nv; i++) ns[i] = new Vector3(n[i * 3] * k, n[i * 3 + 1] * k, -n[i * 3 + 2] * k);
            m.normals = ns;
        }
        if (global::J.Tiene(g, "uv"))
        {
            var u = Floats(B, global::J.I(g, "uv"), nv * 2);
            var us = new Vector2[nv];
            for (int i = 0; i < nv; i++) us[i] = new Vector2(u[i * 2], voltearV ? 1 - u[i * 2 + 1] : u[i * 2 + 1]);
            m.uv = us;
        }
        if (global::J.Tiene(g, "uv2"))
        {
            var u = Floats(B, global::J.I(g, "uv2"), nv * 2);
            var us = new Vector2[nv];
            for (int i = 0; i < nv; i++) us[i] = new Vector2(u[i * 2], u[i * 2 + 1]);
            m.uv2 = us;
        }
        if (global::J.Tiene(g, "col"))
        {
            int off = global::J.I(g, "col");
            var cs = new Color32[nv];
            for (int i = 0; i < nv; i++) cs[i] = new Color32(B[off + i * 4], B[off + i * 4 + 1], B[off + i * 4 + 2], B[off + i * 4 + 3]);
            m.colors32 = cs;
        }
        if (global::J.Tiene(g, "si"))
        {
            int so = global::J.I(g, "si");
            var sw = UShorts(B, global::J.I(g, "sw"), nv * 4);
            var bw = new BoneWeight[nv];
            for (int i = 0; i < nv; i++)
            {
                float w0 = sw[i * 4] / 65535f, w1 = sw[i * 4 + 1] / 65535f, w2 = sw[i * 4 + 2] / 65535f, w3 = sw[i * 4 + 3] / 65535f;
                float s = w0 + w1 + w2 + w3;
                if (s > 1e-6f) { w0 /= s; w1 /= s; w2 /= s; w3 /= s; } else w0 = 1;
                bw[i] = new BoneWeight
                {
                    boneIndex0 = B[so + i * 4], boneIndex1 = B[so + i * 4 + 1], boneIndex2 = B[so + i * 4 + 2], boneIndex3 = B[so + i * 4 + 3],
                    weight0 = w0, weight1 = w1, weight2 = w2, weight3 = w3,
                };
            }
            m.boneWeights = bw;
        }
        int[] tris = new int[ni];
        int io = global::J.I(g, "idx");
        if (global::J.B(g, "idx16"))
        {
            var ix = UShorts(B, io, ni);
            for (int i = 0; i < ni; i++) tris[i] = ix[i];
        }
        else
        {
            var ix = UInts(B, io, ni);
            for (int i = 0; i < ni; i++) tris[i] = (int)ix[i];
        }
        // el espejo en z invierte el sentido de los triangulos
        for (int i = 0; i + 2 < ni; i += 3) { int t = tris[i + 1]; tris[i + 1] = tris[i + 2]; tris[i + 2] = t; }
        m.SetIndices(tris, MeshTopology.Triangles, 0, true);
        m.UploadMeshData(false);
        mallas[key] = m;
        return m;
    }

    // matriz de three.js (por columnas) -> Unity con el espejo en z
    public static Matrix4x4 Matriz(float[] e)
    {
        var r = new Matrix4x4();
        for (int row = 0; row < 4; row++)
            for (int col = 0; col < 4; col++)
            {
                float s = ((row == 2) ? -1 : 1) * ((col == 2) ? -1 : 1);
                r[row, col] = e[col * 4 + row] * s;
            }
        return r;
    }

    // ---------------- nodos ----------------
    public void CrearNodos()
    {
        nodos = new Transform[nodeList.Count];
        for (int i = 0; i < nodeList.Count; i++)
        {
            var n = nodeList[i];
            var go = new GameObject(global::J.S(n, "name"));
            nodos[i] = go.transform;
        }
        var skins = new List<int>();
        for (int i = 0; i < nodeList.Count; i++)
        {
            var n = nodeList[i];
            var t = nodos[i];
            int parent = global::J.I(n, "parent", -1);
            if (parent >= 0) t.SetParent(nodos[parent], false);
            var p = global::J.Fs(n, "p"); var q = global::J.Fs(n, "q"); var s = global::J.Fs(n, "s");
            t.localPosition = U.P(p[0], p[1], p[2]);
            t.localRotation = U.Q(q[0], q[1], q[2], q[3]);
            t.localScale = new Vector3(s[0], s[1], s[2]);
            if (global::J.Tiene(n, "geo"))
            {
                int gi = global::J.I(n, "geo"), mi = global::J.I(n, "mat");
                bool recv = global::J.B(n, "recv"), cast = global::J.B(n, "cast");
                var mat = Mat(mi, recv, global::J.I(n, "order"));
                var mesh = Malla(gi, MaterialVolteado(mi));
                Renderer r;
                if (global::J.Tiene(n, "skin")) { skins.Add(i); r = t.gameObject.AddComponent<SkinnedMeshRenderer>(); ((SkinnedMeshRenderer)r).sharedMesh = mesh; }
                else { t.gameObject.AddComponent<MeshFilter>().sharedMesh = mesh; r = t.gameObject.AddComponent<MeshRenderer>(); }
                r.sharedMaterial = mat;
                r.shadowCastingMode = cast ? ShadowCastingMode.On : ShadowCastingMode.Off;
                r.receiveShadows = recv;
                r.lightProbeUsage = LightProbeUsage.Off;
                r.reflectionProbeUsage = ReflectionProbeUsage.Off;
            }
        }
        foreach (int i in skins)
        {
            var sk = global::J.V(nodeList[i], "skin");
            var bones = global::J.Is(sk, "bones");
            var bind = global::J.L(sk, "bind");
            var smr = nodos[i].GetComponent<SkinnedMeshRenderer>();
            var tb = new Transform[bones.Length];
            for (int b = 0; b < bones.Length; b++) tb[b] = nodos[bones[b]];
            var bp = new Matrix4x4[bind.Count];
            for (int b = 0; b < bind.Count; b++)
            {
                var l = (List<object>)bind[b];
                var e = new float[16];
                for (int k = 0; k < 16; k++) e[k] = global::J.Num(l[k]);
                bp[b] = Matriz(e);
            }
            var mesh = smr.sharedMesh;
            mesh.bindposes = bp;
            smr.bones = tb;
            smr.rootBone = tb[0];
            smr.updateWhenOffscreen = true;
            smr.quality = SkinQuality.Bone4;
        }
        for (int i = 0; i < nodeList.Count; i++)
            if (!global::J.B(nodeList[i], "visible", true)) nodos[i].gameObject.SetActive(false);
    }

    public Transform Raiz(string nombre)
    {
        var roots = global::J.V(J, "roots");
        return nodos[global::J.I(roots, nombre)];
    }
    public static Transform Buscar(Transform t, string nombre)
    {
        if (t.name == nombre) return t;
        for (int i = 0; i < t.childCount; i++)
        {
            var r = Buscar(t.GetChild(i), nombre);
            if (r != null) return r;
        }
        return null;
    }
    public static void Capa(Transform t, int capa)
    {
        t.gameObject.layer = capa;
        for (int i = 0; i < t.childCount; i++) Capa(t.GetChild(i), capa);
    }

    // ---------------- mundo estatico ----------------
    public Transform CrearMundo()
    {
        var raiz = new GameObject("Mundo").transform;
        foreach (var w in global::J.L(J, "world"))
        {
            int gi = global::J.I(w, "geo"), mi = global::J.I(w, "mat");
            var go = new GameObject(global::J.S(w, "name", "pieza"));
            go.transform.SetParent(raiz, false);
            go.AddComponent<MeshFilter>().sharedMesh = Malla(gi, MaterialVolteado(mi));
            var r = go.AddComponent<MeshRenderer>();
            r.sharedMaterial = Mat(mi, false, global::J.I(w, "order"));
            r.shadowCastingMode = ShadowCastingMode.Off;
            r.receiveShadows = false;
            r.lightProbeUsage = LightProbeUsage.Off;
            r.reflectionProbeUsage = ReflectionProbeUsage.Off;
            go.isStatic = true;
        }
        return raiz;
    }

    public GameObject Objeto(string nombre, Mesh mesh, Material mat, Transform padre)
    {
        var go = new GameObject(nombre);
        if (padre != null) go.transform.SetParent(padre, false);
        go.AddComponent<MeshFilter>().sharedMesh = mesh;
        var r = go.AddComponent<MeshRenderer>();
        r.sharedMaterial = mat;
        r.shadowCastingMode = ShadowCastingMode.Off;
        r.receiveShadows = false;
        r.lightProbeUsage = LightProbeUsage.Off;
        r.reflectionProbeUsage = ReflectionProbeUsage.Off;
        return go;
    }
}
