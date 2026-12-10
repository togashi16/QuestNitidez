// Lienzo 2D por GPU con la misma API basica que el canvas del navegador (rectangulos, trazados,
// arcos, degradados lineales, trazos, texto y shadowBlur). Lo usan el HUD, los mensajes, la
// pizarra, la pantalla del tablero y el reloj del guante, que en la web se dibujaban con canvas.
// Se pinta en sRGB sin convertir (como el navegador) con alfa premultiplicado; el material que
// lo muestra lo pasa a lineal (_MapDecode).
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

public class Fuente
{
    public string spec;
    public float size, mid;
    public int cw, ch, cols, ox, oy, w, h;
    public Texture2D atlas;
    public Dictionary<int, int> indice = new Dictionary<int, int>();
    public float[] adv;
    public Material mat;

    public float Ancho(string s)
    {
        float a = 0;
        foreach (char c in s) a += adv[Glifo(c)];
        return a;
    }
    public int Glifo(char c)
    {
        int i;
        if (indice.TryGetValue(c, out i)) return i;
        if (indice.TryGetValue('?', out i)) return i;
        return 0;
    }

    public static Dictionary<string, Fuente> Todas = new Dictionary<string, Fuente>();

    public static void Cargar(List<object> lista)
    {
        var sh = Shader.Find("OlaTurbo/Lienzo");
        foreach (var o in lista)
        {
            var f = new Fuente
            {
                spec = J.S(o, "spec"), size = J.F(o, "size"), mid = J.F(o, "mid"),
                cw = J.I(o, "cw"), ch = J.I(o, "ch"), cols = J.I(o, "cols"), ox = J.I(o, "ox"), oy = J.I(o, "oy"),
                w = J.I(o, "w"), h = J.I(o, "h"),
            };
            string file = J.S(o, "file");
            f.atlas = Resources.Load<Texture2D>("OlaTurbo/Fuentes/" + System.IO.Path.GetFileNameWithoutExtension(file));
            var gl = J.L(o, "glyphs");
            f.adv = new float[gl.Count];
            for (int i = 0; i < gl.Count; i++)
            {
                f.indice[J.I(gl[i], "c")] = i;
                f.adv[i] = J.F(gl[i], "adv");
            }
            f.mat = new Material(sh);
            f.mat.SetTexture("_MainTex", f.atlas);
            f.mat.SetFloat("_UseTex", 1);
            f.mat.SetFloat("_ZWrite", 0);
            f.mat.SetFloat("_ZTest", (float)CompareFunction.Always);
            Todas[f.spec] = f;
        }
    }

    // "800 128px system-ui, ..." -> fuente exportada "800 128px"
    public static Fuente De(string css)
    {
        int px = css.IndexOf("px");
        string spec = px > 0 ? css.Substring(0, px + 2).Trim() : css;
        Fuente f;
        if (Todas.TryGetValue(spec, out f)) return f;
        // la mas parecida por tamano
        float size = 0;
        var partes = spec.Split(' ');
        float.TryParse(partes[partes.Length - 1].Replace("px", ""), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out size);
        Fuente best = null;
        foreach (var kv in Todas)
            if (best == null || Mathf.Abs(kv.Value.size - size) < Mathf.Abs(best.size - size)) best = kv.Value;
        return best;
    }
}

public class Degradado
{
    public float x0, y0, x1, y1;
    public List<float> pos = new List<float>();
    public List<Color> col = new List<Color>();
    public Degradado(float x0, float y0, float x1, float y1) { this.x0 = x0; this.y0 = y0; this.x1 = x1; this.y1 = y1; }
    public void Parada(float t, string css) { pos.Add(t); col.Add(Lienzo.Css(css)); }
    public float T(float x, float y)
    {
        float dx = x1 - x0, dy = y1 - y0;
        float l2 = dx * dx + dy * dy;
        return l2 < 1e-9f ? 0 : ((x - x0) * dx + (y - y0) * dy) / l2;
    }
    public Color En(float t)
    {
        if (t <= pos[0]) return col[0];
        for (int i = 1; i < pos.Count; i++)
            if (t <= pos[i]) return Color.Lerp(col[i - 1], col[i], (t - pos[i - 1]) / Mathf.Max(1e-6f, pos[i] - pos[i - 1]));
        return col[col.Count - 1];
    }
}

public class Lienzo
{
    public readonly int W, H;
    public RenderTexture tex;      // la que usan los materiales (con mipmaps)
    RenderTexture work, mask, tmp;
    Mesh mesh;
    CommandBuffer cmd;
    static Material solido, sombra;

    // estado del contexto 2D
    public Color fill = Color.black, stroke = Color.black, shadowColor = new Color(0, 0, 0, 0);
    public Degradado fillGrad;
    public float lineWidth = 1, shadowBlur = 0;
    public string textAlign = "left", textBaseline = "alphabetic";
    public Fuente font;

    struct Op { public int start, count; public Fuente font; public float blur; public Color shadow; }
    readonly List<Op> ops = new List<Op>();
    readonly List<Vector3> v = new List<Vector3>();
    readonly List<Color32> c = new List<Color32>();
    readonly List<Vector2> uv = new List<Vector2>();
    readonly List<int> idx = new List<int>();
    readonly List<List<Vector2>> path = new List<List<Vector2>>();
    readonly List<bool> closed = new List<bool>();
    List<Vector2> cur;

    public Lienzo(int w, int h, bool mips = true)
    {
        W = w; H = h;
        if (solido == null)
        {
            solido = new Material(Shader.Find("OlaTurbo/Lienzo"));
            solido.SetFloat("_UseTex", 0);
            solido.SetFloat("_ZWrite", 1);
            solido.SetFloat("_ZTest", (float)CompareFunction.Less);
            sombra = new Material(Shader.Find("OlaTurbo/LienzoSombra"));
        }
        var d = new RenderTextureDescriptor(w, h, RenderTextureFormat.ARGB32, 24) { msaaSamples = 4, sRGB = false, useMipMap = false };
        work = new RenderTexture(d) { name = "lienzo" };
        work.Create();
        tex = new RenderTexture(new RenderTextureDescriptor(w, h, RenderTextureFormat.ARGB32, 0) { sRGB = false, useMipMap = mips, autoGenerateMips = mips, msaaSamples = 1 });
        tex.anisoLevel = 4;
        tex.filterMode = mips ? FilterMode.Trilinear : FilterMode.Bilinear;
        tex.wrapMode = TextureWrapMode.Clamp;
        tex.Create();
        mask = new RenderTexture(w, h, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.Linear);
        tmp = new RenderTexture(w, h, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.Linear);
        mask.wrapMode = tmp.wrapMode = TextureWrapMode.Clamp;
        mesh = new Mesh { indexFormat = IndexFormat.UInt32 };
        mesh.MarkDynamic();
        cmd = new CommandBuffer { name = "Lienzo" };
    }

    public static Color Css(string s)
    {
        s = s.Trim();
        if (s.StartsWith("rgba(") || s.StartsWith("rgb("))
        {
            int a = s.IndexOf('(') + 1, b = s.IndexOf(')');
            var p = s.Substring(a, b - a).Split(',');
            System.Func<int, float> num = (k) => float.Parse(p[k].Trim(), System.Globalization.CultureInfo.InvariantCulture);
            return new Color(num(0) / 255f, num(1) / 255f, num(2) / 255f, p.Length > 3 ? num(3) : 1f);
        }
        Color col;
        return ColorUtility.TryParseHtmlString(s, out col) ? col : Color.magenta;
    }

    // ---------- estado ----------
    public void Fill(string css) { fill = Css(css); fillGrad = null; }
    public void Fill(Degradado g) { fillGrad = g; }
    public void Stroke(string css) { stroke = Css(css); }
    public void Shadow(string css, float blur) { shadowColor = Css(css); shadowBlur = blur; }
    public void Font(string css) { font = Fuente.De(css); }

    // ---------- trazados ----------
    public void BeginPath() { path.Clear(); closed.Clear(); cur = null; pendiente = null; }
    public void MoveTo(float x, float y)
    {
        cur = new List<Vector2> { new Vector2(x, y) };
        path.Add(cur); closed.Add(false);
    }
    public void LineTo(float x, float y)
    {
        if (cur == null)
        {
            if (pendiente.HasValue) MoveTo(pendiente.Value.x, pendiente.Value.y);
            else { MoveTo(x, y); return; }
        }
        var p = new Vector2(x, y);
        if ((cur[cur.Count - 1] - p).sqrMagnitude > 1e-8f) cur.Add(p);
    }
    // cierra el subtrazado; el siguiente empieza en su primer punto (como el canvas)
    public void ClosePath()
    {
        if (cur == null) return;
        closed[closed.Count - 1] = true;
        pendiente = cur[0];
        cur = null;
    }
    Vector2? pendiente;
    void Asegurar()
    {
        if (cur == null)
        {
            var p = pendiente ?? Vector2.zero;
            MoveTo(p.x, p.y);
        }
    }
    public void Arc(float cx, float cy, float r, float a0, float a1, bool ccw = false)
    {
        float span = a1 - a0;
        if (!ccw && span < 0) span = span % (Mathf.PI * 2) + Mathf.PI * 2;
        if (ccw && span > 0) span = span % (Mathf.PI * 2) - Mathf.PI * 2;
        if (Mathf.Abs(a1 - a0) >= Mathf.PI * 2) span = ccw ? -Mathf.PI * 2 : Mathf.PI * 2;
        int n = Mathf.Max(8, Mathf.CeilToInt(Mathf.Abs(span) * Mathf.Max(r, 1) / 2.5f));
        n = Mathf.Min(n, 256);
        for (int i = 0; i <= n; i++)
        {
            float a = a0 + span * i / n;
            float x = cx + Mathf.Cos(a) * r, y = cy + Mathf.Sin(a) * r;
            if (cur == null) MoveTo(x, y); else LineTo(x, y);
        }
    }
    public void ArcTo(float x1, float y1, float x2, float y2, float r)
    {
        Asegurar();
        Vector2 p0 = cur[cur.Count - 1], p1 = new Vector2(x1, y1), p2 = new Vector2(x2, y2);
        Vector2 d0 = (p0 - p1), d2 = (p2 - p1);
        float l0 = d0.magnitude, l2 = d2.magnitude;
        if (l0 < 1e-6f || l2 < 1e-6f || r <= 0) { LineTo(x1, y1); return; }
        d0 /= l0; d2 /= l2;
        float cosA = Mathf.Clamp(Vector2.Dot(d0, d2), -1, 1);
        float ang = Mathf.Acos(cosA);
        if (ang < 1e-4f || Mathf.Abs(ang - Mathf.PI) < 1e-4f) { LineTo(x1, y1); return; }
        float t = r / Mathf.Tan(ang / 2);
        Vector2 a = p1 + d0 * t, b = p1 + d2 * t;
        Vector2 bis = (d0 + d2).normalized;
        Vector2 ctr = p1 + bis * (r / Mathf.Sin(ang / 2));
        LineTo(a.x, a.y);
        float a0 = Mathf.Atan2(a.y - ctr.y, a.x - ctr.x), a1 = Mathf.Atan2(b.y - ctr.y, b.x - ctr.x);
        float cross = d0.x * d2.y - d0.y * d2.x;
        Arc(ctr.x, ctr.y, r, a0, a1, cross > 0);
    }
    public void RoundRect(float x, float y, float w, float h, float r)
    {
        BeginPath();
        MoveTo(x + r, y);
        ArcTo(x + w, y, x + w, y + h, r);
        ArcTo(x + w, y + h, x, y + h, r);
        ArcTo(x, y + h, x, y, r);
        ArcTo(x, y, x + w, y, r);
        ClosePath();
    }
    public void Poly(float[] xy)
    {
        BeginPath();
        for (int i = 0; i < xy.Length; i += 2) { if (i == 0) MoveTo(xy[0], xy[1]); else LineTo(xy[i], xy[i + 1]); }
        ClosePath();
    }

    // ---------- dibujo ----------
    public void Begin() { ops.Clear(); v.Clear(); c.Clear(); uv.Clear(); idx.Clear(); BeginPath(); }

    float Z { get { return -(1000f - ops.Count * 0.5f); } }
    int AbrirOp() { return idx.Count; }
    void CerrarOp(int start, Fuente f)
    {
        if (idx.Count == start) return;
        ops.Add(new Op { start = start, count = idx.Count - start, font = f, blur = shadowBlur, shadow = shadowColor });
    }

    Color32 ColorEn(float x, float y)
    {
        return fillGrad != null ? (Color32)fillGrad.En(fillGrad.T(x, y)) : (Color32)fill;
    }

    void PoligonoRelleno(List<Vector2> pts)
    {
        if (pts.Count < 3) return;
        if (fillGrad == null || fillGrad.pos.Count < 3) { Abanico(pts); return; }
        // degradado de varias paradas: se corta el poligono en bandas para que sea exacto
        var cortes = new List<float>(fillGrad.pos);
        var banda = new List<Vector2>(pts);
        float prev = float.NegativeInfinity;
        for (int i = 0; i <= cortes.Count; i++)
        {
            float hi = i < cortes.Count ? cortes[i] : float.PositiveInfinity;
            var trozo = Recortar(Recortar(pts, prev, true), hi, false);
            if (trozo.Count >= 3) Abanico(trozo);
            prev = hi;
        }
    }
    List<Vector2> Recortar(List<Vector2> pts, float t, bool mayor)
    {
        if (float.IsInfinity(t)) return pts;
        var o = new List<Vector2>();
        for (int i = 0; i < pts.Count; i++)
        {
            Vector2 a = pts[i], b = pts[(i + 1) % pts.Count];
            float ta = fillGrad.T(a.x, a.y) - t, tb = fillGrad.T(b.x, b.y) - t;
            if (!mayor) { ta = -ta; tb = -tb; }
            bool ina = ta >= 0, inb = tb >= 0;
            if (ina) o.Add(a);
            if (ina != inb) o.Add(Vector2.Lerp(a, b, ta / (ta - tb)));
        }
        return o;
    }
    void Abanico(List<Vector2> pts)
    {
        int b = v.Count;
        float z = Z;
        foreach (var p in pts) { v.Add(new Vector3(p.x, p.y, z)); c.Add(ColorEn(p.x, p.y)); uv.Add(Vector2.zero); }
        for (int i = 1; i < pts.Count - 1; i++) { idx.Add(b); idx.Add(b + i); idx.Add(b + i + 1); }
    }

    public void FillPath()
    {
        int s = AbrirOp();
        for (int i = 0; i < path.Count; i++) PoligonoRelleno(path[i]);
        CerrarOp(s, null);
    }
    public void FillRect(float x, float y, float w, float h)
    {
        BeginPath();
        MoveTo(x, y); LineTo(x + w, y); LineTo(x + w, y + h); LineTo(x, y + h); ClosePath();
        FillPath();
    }
    public void ClearRect() { /* el lienzo se limpia entero en Begin/End */ }

    public void StrokePath()
    {
        int s = AbrirOp();
        Color32 col = stroke;
        float hw = lineWidth * 0.5f, z = Z;
        for (int k = 0; k < path.Count; k++)
        {
            var p = path[k];
            bool cl = closed[k];
            int n = p.Count;
            if (cl && n > 2 && (p[0] - p[n - 1]).sqrMagnitude < 1e-6f) n--;
            if (n < 2) continue;
            int segs = cl ? n : n - 1;
            for (int i = 0; i < segs; i++)
            {
                Vector2 a = p[i], b = p[(i + 1) % n];
                Vector2 d = (b - a).normalized, nn = new Vector2(-d.y, d.x) * hw;
                Quad(a + nn, b + nn, b - nn, a - nn, col, z);
            }
            // uniones en inglete (miter, limite 10) o biseladas
            int j0 = cl ? 0 : 1, j1 = cl ? n : n - 1;
            for (int i = j0; i < j1; i++)
            {
                Vector2 a = p[(i - 1 + n) % n], m = p[i], b = p[(i + 1) % n];
                Vector2 d0 = (m - a).normalized, d1 = (b - m).normalized;
                float cr = d0.x * d1.y - d0.y * d1.x;
                if (Mathf.Abs(cr) < 1e-5f) continue;
                float side = cr > 0 ? -1 : 1; // lado exterior
                Vector2 n0 = new Vector2(-d0.y, d0.x) * hw * side, n1 = new Vector2(-d1.y, d1.x) * hw * side;
                Vector2 e0 = m + n0, e1 = m + n1;
                float cosT = Vector2.Dot(-d0, d1);
                float miter = 1f / Mathf.Max(1e-4f, Mathf.Sin(Mathf.Acos(Mathf.Clamp(cosT, -1, 1)) / 2));
                if (miter <= 10f)
                {
                    Vector2 bis = (n0 + n1).normalized * hw * miter;
                    Quad(m, e0, m + bis, e1, col, z);
                }
                else Tri(m, e0, e1, col, z);
            }
        }
        CerrarOp(s, null);
    }
    void Quad(Vector2 a, Vector2 b, Vector2 cc, Vector2 d, Color32 col, float z)
    {
        int i = v.Count;
        v.Add(new Vector3(a.x, a.y, z)); v.Add(new Vector3(b.x, b.y, z)); v.Add(new Vector3(cc.x, cc.y, z)); v.Add(new Vector3(d.x, d.y, z));
        for (int k = 0; k < 4; k++) { c.Add(col); uv.Add(Vector2.zero); }
        idx.Add(i); idx.Add(i + 1); idx.Add(i + 2); idx.Add(i); idx.Add(i + 2); idx.Add(i + 3);
    }
    void Tri(Vector2 a, Vector2 b, Vector2 cc, Color32 col, float z)
    {
        int i = v.Count;
        v.Add(new Vector3(a.x, a.y, z)); v.Add(new Vector3(b.x, b.y, z)); v.Add(new Vector3(cc.x, cc.y, z));
        for (int k = 0; k < 3; k++) { c.Add(col); uv.Add(Vector2.zero); }
        idx.Add(i); idx.Add(i + 1); idx.Add(i + 2);
    }

    public float MeasureText(string s) { return font != null ? font.Ancho(s) : 0; }

    public void FillText(string s, float x, float y)
    {
        var f = font;
        if (f == null || string.IsNullOrEmpty(s)) return;
        float w = f.Ancho(s);
        if (textAlign == "center") x -= w / 2; else if (textAlign == "right") x -= w;
        float baseY = textBaseline == "middle" ? y - f.mid : y;
        int st = AbrirOp();
        Color32 col = fillGrad != null ? (Color32)fillGrad.En(0.5f) : (Color32)fill;
        float z = Z;
        foreach (char ch in s)
        {
            int g = f.Glifo(ch);
            if (ch != ' ')
            {
                int cx = g % f.cols, cy = g / f.cols;
                float x0 = x - f.ox, y0 = baseY - f.oy, x1 = x0 + f.cw, y1 = y0 + f.ch;
                float u0 = cx * f.cw / (float)f.w, u1 = (cx + 1) * f.cw / (float)f.w;
                float vt = 1f - cy * f.ch / (float)f.h, vb = 1f - (cy + 1) * f.ch / (float)f.h;
                int i = v.Count;
                v.Add(new Vector3(x0, y0, z)); v.Add(new Vector3(x1, y0, z)); v.Add(new Vector3(x1, y1, z)); v.Add(new Vector3(x0, y1, z));
                uv.Add(new Vector2(u0, vt)); uv.Add(new Vector2(u1, vt)); uv.Add(new Vector2(u1, vb)); uv.Add(new Vector2(u0, vb));
                for (int k = 0; k < 4; k++) c.Add(col);
                idx.Add(i); idx.Add(i + 1); idx.Add(i + 2); idx.Add(i); idx.Add(i + 2); idx.Add(i + 3);
            }
            x += f.adv[g];
        }
        CerrarOp(st, f);
    }

    // pinta todo lo acumulado en la textura
    public void End()
    {
        mesh.Clear();
        mesh.SetVertices(v);
        mesh.SetColors(c);
        mesh.SetUVs(0, uv);
        mesh.subMeshCount = Mathf.Max(1, ops.Count);
        mesh.SetIndices(new int[0], MeshTopology.Triangles, 0, false);
        var all = idx.ToArray();
        for (int i = 0; i < ops.Count; i++)
        {
            var seg = new int[ops[i].count];
            System.Array.Copy(all, ops[i].start, seg, 0, seg.Length);
            mesh.SetIndices(seg, MeshTopology.Triangles, i, false);
        }
        mesh.bounds = new Bounds(new Vector3(W / 2f, H / 2f, -500), new Vector3(W * 2, H * 2, 2000));

        var proj = Matrix4x4.Ortho(0, W, H, 0, 0.5f, 2000f);
        cmd.Clear();
        cmd.SetRenderTarget(work);
        cmd.ClearRenderTarget(true, true, new Color(0, 0, 0, 0));
        cmd.SetViewProjectionMatrices(Matrix4x4.identity, proj);
        int iop = 0;
        while (iop < ops.Count)
        {
            var op = ops[iop];
            int fin = iop + 1;
            if (op.blur > 0.01f && op.shadow.a > 0)
            {
                // sombra del grupo de operaciones seguidas con la misma sombra
                while (fin < ops.Count && Mathf.Abs(ops[fin].blur - op.blur) < 0.01f && ops[fin].shadow == op.shadow) fin++;
                cmd.SetRenderTarget(mask);
                cmd.ClearRenderTarget(false, true, new Color(0, 0, 0, 0));
                cmd.SetViewProjectionMatrices(Matrix4x4.identity, proj);
                for (int k = iop; k < fin; k++) cmd.DrawMesh(mesh, Matrix4x4.identity, ops[k].font != null ? ops[k].font.mat : solido, k, 1);
                cmd.SetGlobalFloat("_LzSigma", op.blur * 0.5f);
                cmd.SetGlobalVector("_LzSombra", new Vector4(op.shadow.r, op.shadow.g, op.shadow.b, op.shadow.a));
                cmd.Blit(mask, tmp, sombra, 0);
                cmd.Blit(tmp, mask, sombra, 1);
                cmd.Blit(mask, work, sombra, 2);
                cmd.SetRenderTarget(work);
                cmd.SetViewProjectionMatrices(Matrix4x4.identity, proj);
            }
            for (int k = iop; k < fin; k++) cmd.DrawMesh(mesh, Matrix4x4.identity, ops[k].font != null ? ops[k].font.mat : solido, k, 0);
            iop = fin;
        }
        cmd.Blit(work, tex, sombra, 3);
        Graphics.ExecuteCommandBuffer(cmd);
    }
}
