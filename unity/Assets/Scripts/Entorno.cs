// Cielo (sky.js), agua (water.js) y reflejos del entorno: un cubo capturado alrededor del jugador
// (una cara cada pocos fotogramas, como en la web) y prefiltrado por rugosidad para los materiales
// metalicos de las motos y los guantes.
using UnityEngine;
using UnityEngine.Rendering;

public class Entorno
{
    public const int CAPA_PREFILTRO = 10;
    const int RES = 128, NIVELES = 6;
    public RenderTexture cap, env;
    readonly RenderTexture[] niv = new RenderTexture[NIVELES];
    readonly Camera cam, pcam;
    readonly Material pre;
    public int face, frame, every = 4;
    public bool full = true;

    public Entorno()
    {
        cap = new RenderTexture(RES, RES, 16, RenderTextureFormat.ARGBHalf) { dimension = TextureDimension.Cube, useMipMap = true, autoGenerateMips = false, name = "capturaEntorno" };
        cap.filterMode = FilterMode.Trilinear;
        cap.Create();
        env = new RenderTexture(RES, RES, 0, RenderTextureFormat.ARGBHalf) { dimension = TextureDimension.Cube, useMipMap = true, autoGenerateMips = false, name = "entorno" };
        env.filterMode = FilterMode.Trilinear;
        env.Create();
        for (int m = 1; m < NIVELES; m++)
        {
            niv[m] = new RenderTexture(RES >> m, RES >> m, 0, RenderTextureFormat.ARGBHalf) { dimension = TextureDimension.Cube, useMipMap = false, name = "entornoNivel" + m };
            niv[m].Create();
        }
        Shader.SetGlobalTexture("_OT_Env", env);
        Shader.SetGlobalFloat("_OT_EnvMaxMip", NIVELES - 1);

        var go = new GameObject("camaraEntorno");
        cam = go.AddComponent<Camera>();
        cam.enabled = false;
        cam.stereoTargetEye = StereoTargetEyeMask.None;
        cam.nearClipPlane = 0.3f;
        cam.farClipPlane = 6000f;
        cam.clearFlags = CameraClearFlags.SolidColor;
        cam.backgroundColor = new Color(0.55f, 0.72f, 0.82f);
        cam.cullingMask = ~((1 << Escena.CAPA_JUGADOR) | (1 << Escena.CAPA_GOTAS) | (1 << CAPA_PREFILTRO));
        cam.allowHDR = false;
        cam.allowMSAA = false;

        // esfera de prefiltrado alrededor de su propia camara, lejos de todo
        var centro = new Vector3(0, -20000, 0);
        pre = new Material(Shader.Find("OlaTurbo/Prefiltro"));
        pre.SetTexture("_Src", cap);
        pre.SetFloat("_SrcRes", RES);
        pre.SetVector("_Centro", centro);
        var tmp = GameObject.CreatePrimitive(PrimitiveType.Sphere);
        var malla = tmp.GetComponent<MeshFilter>().sharedMesh;
        Object.Destroy(tmp);
        var esfera = new GameObject("esferaPrefiltro");
        esfera.layer = CAPA_PREFILTRO;
        esfera.transform.position = centro;
        esfera.AddComponent<MeshFilter>().sharedMesh = malla;
        var r = esfera.AddComponent<MeshRenderer>();
        r.sharedMaterial = pre;
        r.shadowCastingMode = ShadowCastingMode.Off;
        r.receiveShadows = false;
        var pg = new GameObject("camaraPrefiltro");
        pg.transform.position = centro;
        pcam = pg.AddComponent<Camera>();
        pcam.enabled = false;
        pcam.stereoTargetEye = StereoTargetEyeMask.None;
        pcam.nearClipPlane = 0.05f;
        pcam.farClipPlane = 10f;
        pcam.clearFlags = CameraClearFlags.SolidColor;
        pcam.backgroundColor = Color.black;
        pcam.cullingMask = 1 << CAPA_PREFILTRO;
        pcam.allowHDR = false;
        pcam.allowMSAA = false;
    }

    // captura desde el centro de la moto del jugador (espacio de Unity)
    public void Actualizar(Vector3 pos)
    {
        if (full)
        {
            Capturar(pos, 63);
            full = false; face = 0; frame = 0;
        }
        else if (++frame % every == 0)
        {
            Capturar(pos, 1 << face);
            face = (face + 1) % 6;
        }
    }

    void Capturar(Vector3 pos, int mask)
    {
        cam.transform.position = pos;
        cam.transform.rotation = Quaternion.identity;
        Shader.SetGlobalFloat("_OT_Salida", 0);
        cam.RenderToCubemap(cap, mask);
        Shader.SetGlobalFloat("_OT_Salida", 1);
        if ((mask & 32) == 0) return;
        // ciclo completo: prefiltrar
        cap.GenerateMips();
        for (int f = 0; f < 6; f++) Graphics.CopyTexture(cap, f, 0, env, f, 0);
        for (int m = 1; m < NIVELES; m++)
        {
            pre.SetFloat("_Rough", m / (float)(NIVELES - 1));
            pcam.RenderToCubemap(niv[m], 63);
            for (int f = 0; f < 6; f++) Graphics.CopyTexture(niv[m], f, 0, env, f, m);
        }
    }
}

public class CieloAgua
{
    public RenderTexture sky;
    public Material agua, cielo;
    public Transform aguaT, cupula;
    static readonly Vector3 HULL_OFF = new Vector3(0, 0.3f, 0.05f), RIDER_OFF = new Vector3(0, 1.15f, 0.32f);
    const int MAXC = 6;
    readonly Vector4[] hull = new Vector4[MAXC], rider = new Vector4[MAXC], hullCol = new Vector4[MAXC], riderCol = new Vector4[MAXC];

    public void CrearCielo(Escena e)
    {
        sky = new RenderTexture(2048, 1024, 0, RenderTextureFormat.ARGBHalf) { useMipMap = true, autoGenerateMips = true, name = "cielo" };
        sky.wrapModeU = TextureWrapMode.Repeat;
        sky.wrapModeV = TextureWrapMode.Clamp;
        sky.filterMode = FilterMode.Trilinear;
        sky.Create();
        var gen = new Material(Shader.Find("OlaTurbo/CieloGen"));
        Graphics.Blit(null, sky, gen);
        cielo = new Material(Shader.Find("OlaTurbo/Cielo"));
        cielo.SetTexture("_Sky", sky);
        int dg = J.I(e.J, "domeGeo", -1);
        if (dg >= 0)
        {
            var go = e.Objeto("cupulaCielo", e.Malla(dg), cielo, null);
            cupula = go.transform;
        }
    }

    public void CrearAgua(Escena e)
    {
        const int SEG = 180;
        const float R = 3200, lin = 0.032f;
        int V = SEG + 1;
        var pos = new Vector3[V * V];
        System.Func<float, float> map = (u) => { float s = Mathf.Sign(u), a = Mathf.Abs(u); return s * R * (lin * a + (1 - lin) * a * a * a); };
        for (int j = 0; j < V; j++)
            for (int i = 0; i < V; i++)
                pos[j * V + i] = U.P(map(i / (float)SEG * 2 - 1), 0, map(j / (float)SEG * 2 - 1));
        var idx = new int[SEG * SEG * 6];
        int k = 0;
        for (int j = 0; j < SEG; j++)
            for (int i = 0; i < SEG; i++)
            {
                int a = j * V + i, b = a + 1, c = a + V, d = c + 1;
                // (a, c, b) y (b, c, d) en three.js; con el espejo en z se invierten
                idx[k++] = a; idx[k++] = b; idx[k++] = c;
                idx[k++] = b; idx[k++] = d; idx[k++] = c;
            }
        var mesh = new Mesh { name = "agua", indexFormat = IndexFormat.UInt32 };
        mesh.vertices = pos;
        mesh.SetIndices(idx, MeshTopology.Triangles, 0, false);
        mesh.bounds = new Bounds(Vector3.zero, Vector3.one * 2e6f);

        agua = new Material(Shader.Find("OlaTurbo/Agua"));
        var tx = J.V(e.J, "tex");
        agua.SetTexture("_Sky", sky);
        agua.SetTexture("_NormalMap", e.Tex(J.I(tx, "normal")));
        agua.SetTexture("_Caus", e.Tex(J.I(tx, "caus")));
        agua.SetTexture("_Foam", e.Tex(J.I(tx, "foam")));
        agua.SetTexture("_HF", e.Tex(J.I(tx, "hf")));
        agua.SetTexture("_LM", e.Tex(J.I(tx, "light")));
        agua.SetTexture("_Alb", e.Tex(J.I(tx, "top")));
        var rect = J.Fs(J.V(e.J, "hf"), "rect");
        agua.SetVector("_Rect", new Vector4(rect[0], rect[1], rect[2], rect[3]));
        agua.SetVector("_SunColor", new Vector4(1.0f, 0.93f, 0.82f, 0) * 1.15f);
        agua.SetVector("_Scatter", new Vector4(0.004f, 0.105f, 0.15f, 0));
        agua.SetVector("_Sigma", new Vector4(0.46f, 0.1f, 0.078f, 0));
        var fog = U.HexSrgb(0xc4dcea);
        agua.SetVector("_FogLin", new Vector4(Mathf.Pow(fog.x, 2.2f), Mathf.Pow(fog.y, 2.2f), Mathf.Pow(fog.z, 2.2f), 0));
        for (int i = 0; i < MAXC; i++) { hull[i] = rider[i] = new Vector4(0, -1000, 0, 0); hullCol[i] = riderCol[i] = Vector4.one; }
        agua.SetVectorArray("_Hull", hull);
        agua.SetVectorArray("_Rider", rider);
        agua.SetVectorArray("_HullCol", hullCol);
        agua.SetVectorArray("_RiderCol", riderCol);
        aguaT = e.Objeto("agua", mesh, agua, null).transform;
    }

    public void Seguir(float x, float z)
    {
        agua.SetVector("_Offset", new Vector4(Mathf.Round(x / 4) * 4, Mathf.Round(z / 4) * 4, 0, 0));
    }

    public void ColoresMoto(int i, Vector4 casco, Vector4 piloto) { hullCol[i] = casco; riderCol[i] = piloto; }

    public void Motos(System.Collections.Generic.List<Moto> crafts)
    {
        for (int i = 0; i < MAXC; i++)
        {
            if (i >= crafts.Count) { hull[i] = rider[i] = new Vector4(0, -1000, 0, 0); continue; }
            var c = crafts[i];
            float cs = Mathf.Cos(c.yaw), sn = Mathf.Sin(c.yaw);
            System.Func<Vector3, Vector4> at = (o) => new Vector4(c.x + cs * o.x + sn * o.z, c.y + o.y, c.z - sn * o.x + cs * o.z, c.yaw);
            hull[i] = at(HULL_OFF);
            rider[i] = at(RIDER_OFF);
        }
        agua.SetVectorArray("_Hull", hull);
        agua.SetVectorArray("_Rider", rider);
        agua.SetVectorArray("_HullCol", hullCol);
        agua.SetVectorArray("_RiderCol", riderCol);
    }
}
