// Sonido sintetizado (audio.js): motor del jugador, rivales en 3D, agua, viento, pitidos y
// salpicaduras, generados muestra a muestra con los mismos osciladores y filtros que WebAudio.
using System.Collections.Generic;
using UnityEngine;

// filtro biquad de WebAudio (formulas del "Audio EQ Cookbook")
public class Biquad
{
    public int tipo; // 0 paso bajo, 1 paso banda, 2 paso alto
    double b0, b1, b2, a1, a2, x1, x2, y1, y2;
    float lf = -1, lq = -1;
    public void Ajustar(float f, float q, float sr)
    {
        if (Mathf.Abs(f - lf) < 0.5f && q == lq) return;
        lf = f; lq = q;
        double w = 2 * System.Math.PI * Mathf.Clamp(f, 10, sr * 0.49f) / sr;
        double cs = System.Math.Cos(w), sn = System.Math.Sin(w);
        double alpha;
        double B0, B1, B2, A0, A1, A2;
        if (tipo == 1)
        {
            alpha = sn / (2 * q);
            B0 = alpha; B1 = 0; B2 = -alpha;
        }
        else
        {
            // WebAudio: Q en dB para paso bajo/alto
            double qq = System.Math.Pow(10, q / 20.0);
            alpha = sn / (2 * qq);
            if (tipo == 0) { B0 = (1 - cs) / 2; B1 = 1 - cs; B2 = (1 - cs) / 2; }
            else { B0 = (1 + cs) / 2; B1 = -(1 + cs); B2 = (1 + cs) / 2; }
        }
        A0 = 1 + alpha; A1 = -2 * cs; A2 = 1 - alpha;
        b0 = B0 / A0; b1 = B1 / A0; b2 = B2 / A0; a1 = A1 / A0; a2 = A2 / A0;
    }
    public float Paso(float x)
    {
        double y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1; x1 = x; y2 = y1; y1 = y;
        return (float)y;
    }
}

// parametro con setTargetAtTime (aproximacion exponencial)
public class Param
{
    public float v, objetivo, tau = 0.1f;
    public Param(float v) { this.v = objetivo = v; }
    public void Hacia(float t, float tc) { objetivo = t; tau = tc; }
    public float Paso(float dt) { v += (objetivo - v) * (1 - Mathf.Exp(-dt / Mathf.Max(1e-4f, tau))); return v; }
}

public class VozMotor
{
    public Param f1, filtro = new Param(900), gan = new Param(0);
    double ph1, ph2;
    readonly Biquad lp = new Biquad { tipo = 0 };
    public VozMotor(float baseF) { f1 = new Param(baseF); }
    public float Muestra(float dt, float sr)
    {
        float f = f1.Paso(dt);
        ph1 += f * dt; ph1 -= System.Math.Floor(ph1);
        ph2 += f * 0.5f * dt; ph2 -= System.Math.Floor(ph2);
        float saw = (float)(2 * ph1 - 1);
        float sq = ph2 < 0.5 ? 1f : -1f;
        lp.Ajustar(filtro.Paso(dt), 3, sr);
        return lp.Paso(saw + sq * 0.35f) * gan.Paso(dt);
    }
}

public class Ruido
{
    public readonly float[] d;
    public Ruido(int sr, System.Random r)
    {
        d = new float[sr * 2];
        float last = 0;
        for (int i = 0; i < d.Length; i++)
        {
            float w = (float)r.NextDouble() * 2 - 1;
            last = last * 0.96f + w * 0.04f;
            d[i] = w * 0.6f + last * 2.5f;
        }
    }
}

// voz de cada rival: un AudioSource 3D que reproduce un clip de unos multiplicado por el motor
public class VozRival : MonoBehaviour
{
    public VozMotor voz;
    public volatile float atenuacion = 0;
    float sr;
    void Awake() { sr = AudioSettings.outputSampleRate; }
    void OnAudioFilterRead(float[] data, int ch)
    {
        if (voz == null) return;
        float dt = 1f / sr;
        float g = atenuacion;
        for (int i = 0; i < data.Length; i += ch)
        {
            float s = voz.Muestra(dt, sr) * g;
            for (int c = 0; c < ch; c++) data[i + c] *= s;
        }
    }
}

public class Sonido : MonoBehaviour
{
    float sr;
    VozMotor eng;
    Biquad aguaF = new Biquad { tipo = 1 }, vientoF = new Biquad { tipo = 2 };
    Param aguaG = new Param(0), aguaFq = new Param(1400), vientoG = new Param(0);
    Ruido ruido;
    int posAgua, posViento;
    public volatile bool mudo;
    readonly object cerrojo = new object();

    class Pitido { public float f, dur, vol, t; public double ph; }
    class Chapuzon { public float vol, t; public int pos; public Biquad lp; }
    readonly List<Pitido> pitidos = new List<Pitido>();
    readonly List<Chapuzon> chapuzones = new List<Chapuzon>();
    readonly List<VozRival> rivales = new List<VozRival>();
    AudioClip unos;

    public void Iniciar(int nRivales)
    {
        sr = AudioSettings.outputSampleRate;
        ruido = new Ruido((int)sr, new System.Random(7));
        eng = new VozMotor(60);
        var src = gameObject.AddComponent<AudioSource>();
        src.clip = Unos();
        src.loop = true;
        src.spatialBlend = 0;
        src.Play();
        for (int i = 0; i < nRivales; i++)
        {
            var go = new GameObject("motorRival" + i);
            var s = go.AddComponent<AudioSource>();
            s.clip = Unos();
            s.loop = true;
            s.spatialBlend = 1;
            s.dopplerLevel = 0;
            s.rolloffMode = AudioRolloffMode.Custom;
            s.SetCustomCurve(AudioSourceCurveType.CustomRolloff, AnimationCurve.Constant(0, 1, 1));
            s.maxDistance = 100000;
            var v = go.AddComponent<VozRival>();
            v.voz = new VozMotor(70 + i * 6);
            s.Play();
            rivales.Add(v);
        }
    }

    AudioClip Unos()
    {
        if (unos != null) return unos;
        int n = (int)sr;
        unos = AudioClip.Create("unos", n, 1, (int)sr, false);
        var d = new float[n];
        for (int i = 0; i < n; i++) d[i] = 1;
        unos.SetData(d, 0);
        return unos;
    }

    public void Update_(Moto player, List<Moto> others, Vector3 oyente, bool active)
    {
        if (eng == null) return;
        float sp = player.speed;
        float rpm = active ? 55 + sp * 2.4f + player.throttle * 38 + (player.turboOn ? 25 : 0) + (player.inWater ? 0 : 30) : 0;
        lock (cerrojo)
        {
            eng.f1.Hacia(Mathf.Max(30, rpm), 0.06f);
            eng.filtro.Hacia(500 + player.throttle * 1800 + sp * 20, 0.08f);
            eng.gan.Hacia(active ? 0.06f + player.throttle * 0.12f : 0, 0.1f);
            aguaG.Hacia(active && player.inWater ? Mathf.Min(0.35f, sp * 0.012f) : 0, 0.1f);
            aguaFq.Hacia(900 + sp * 25, 0.1f);
            vientoG.Hacia(active ? Mathf.Min(0.18f, sp * sp * 0.00008f) : 0, 0.2f);
        }
        for (int i = 0; i < rivales.Count; i++)
        {
            var r = rivales[i];
            if (i >= others.Count) { r.atenuacion = 0; continue; }
            var c = others[i];
            r.transform.position = U.P(c.x, c.y + 0.5f, c.z);
            float d = Vector3.Distance(r.transform.position, oyente);
            // modelo 'inverse' de WebAudio: ref 6, rolloff 1.3, max 400
            float dd = Mathf.Clamp(d, 6, 400);
            r.atenuacion = mudo ? 0 : 0.55f * 6 / (6 + 1.3f * (dd - 6));
            float f = 60 + c.speed * 2.3f + c.throttle * 30;
            lock (r)
            {
                r.voz.f1.Hacia(f, 0.1f);
                r.voz.filtro.Hacia(400 + c.throttle * 1400, 0.1f);
                r.voz.gan.Hacia(active ? 0.05f + c.throttle * 0.07f : 0, 0.15f);
            }
        }
    }

    public void Beep(float freq = 660, float dur = 0.18f, float vol = 0.25f)
    {
        lock (cerrojo) pitidos.Add(new Pitido { f = freq, dur = dur, vol = vol });
    }

    public void Splash(float power = 1)
    {
        var rnd = new System.Random();
        lock (cerrojo) chapuzones.Add(new Chapuzon { vol = Mathf.Min(0.6f, 0.15f + power * 0.08f), pos = rnd.Next(ruido.d.Length), lp = new Biquad { tipo = 0 } });
    }

    void OnAudioFilterRead(float[] data, int ch)
    {
        if (eng == null || ruido == null) return;
        float dt = 1f / sr;
        float master = mudo ? 0 : 0.55f;
        var nd = ruido.d;
        lock (cerrojo)
        {
            for (int i = 0; i < data.Length; i += ch)
            {
                float s = eng.Muestra(dt, sr);
                aguaF.Ajustar(aguaFq.Paso(dt), 0.6f, sr);
                s += aguaF.Paso(nd[posAgua]) * aguaG.Paso(dt);
                posAgua = (posAgua + 1) % nd.Length;
                vientoF.Ajustar(2500, 0.4f, sr);
                s += vientoF.Paso(nd[posViento]) * vientoG.Paso(dt);
                posViento = (posViento + 7) % nd.Length;
                for (int k = pitidos.Count - 1; k >= 0; k--)
                {
                    var p = pitidos[k];
                    p.ph += p.f * dt; p.ph -= System.Math.Floor(p.ph);
                    float g = p.vol * Mathf.Pow(0.001f / p.vol, Mathf.Min(1, p.t / p.dur));
                    s += (p.ph < 0.5 ? 1 : -1) * g;
                    p.t += dt;
                    if (p.t > p.dur + 0.02f) pitidos.RemoveAt(k);
                }
                for (int k = chapuzones.Count - 1; k >= 0; k--)
                {
                    var c = chapuzones[k];
                    if (c.t == 0) c.lp.Ajustar(1200, 1, sr);
                    float g = c.vol * Mathf.Pow(0.001f / c.vol, Mathf.Min(1, c.t / 0.6f));
                    s += c.lp.Paso(nd[c.pos]) * g;
                    c.pos = (c.pos + 1) % nd.Length;
                    c.t += dt;
                    if (c.t > 0.7f) chapuzones.RemoveAt(k);
                }
                s *= master;
                for (int c2 = 0; c2 < ch; c2++) data[i + c2] *= s;
            }
        }
    }
}
