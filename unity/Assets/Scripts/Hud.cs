// HUD holografico, mensajes, pizarra (hud.js), pantalla del tablero (textures.js) y reloj del guante
// (hands.js), dibujados igual que en la web sobre lienzos de GPU.
using System.Collections.Generic;
using UnityEngine;

public struct LineaPizarra
{
    public string text, right;
    public bool hi;
    public LineaPizarra(string t, bool h = false, string r = null) { text = t; hi = h; right = r; }
}

public struct PuntoMapa { public float x, z; public string color; public bool player; }

public class Hud
{
    const string CYAN = "#5fe3ff";
    const string FONT = "system-ui";
    public Lienzo main, msg, board;
    public Transform mainT, msgT, boardT;
    readonly Circuito track;
    float msgTimer;
    string last = "";
    // minimapa
    readonly float sc, ox, oz;

    public Hud(Circuito track)
    {
        this.track = track;
        main = new Lienzo(1024, 310);
        msg = new Lienzo(1024, 256);
        board = new Lienzo(1024, 750);
        float mmx = 832, mmy = 50, mmw = 160, mmh = 210;
        sc = Mathf.Min(mmw / (track.maxX - track.minX), mmh / (track.maxZ - track.minZ)) * 0.86f;
        ox = mmx + mmw / 2 - ((track.minX + track.maxX) / 2) * sc;
        oz = mmy + mmh / 2 - ((track.minZ + track.maxZ) / 2) * sc;
    }
    float Mx(float x) { return ox + x * sc; }
    float Mz(float z) { return oz + z * sc; }

    static void F(Lienzo g, string weightSize) { g.Font(weightSize + " " + FONT); }

    public void Draw(float mph, float turbo, bool turboOn, int lap, int laps, int pos, int total, float time, string mode, List<PuntoMapa> dots)
    {
        var sb = new System.Text.StringBuilder();
        sb.Append(Mathf.RoundToInt(mph)).Append('|').Append(Mathf.RoundToInt(turbo * 20)).Append('|').Append(lap).Append('|').Append(laps).Append('|')
          .Append(pos).Append('|').Append(total).Append('|').Append(Mathf.FloorToInt(time * 10)).Append('|').Append(turboOn).Append('|').Append(mode);
        foreach (var d in dots) sb.Append('|').Append(Mathf.RoundToInt(d.x / 6)).Append(',').Append(Mathf.RoundToInt(d.z / 6));
        string key = sb.ToString();
        if (key == last) return;
        last = key;
        var g = main;
        const float W = 1024, H = 310;
        g.Begin();
        g.Shadow("rgba(0,0,0,0)", 0);
        var grd = new Degradado(0, 0, 0, H);
        grd.Parada(0, "rgba(40,190,255,0.30)");
        grd.Parada(1, "rgba(10,90,160,0.16)");
        g.RoundRect(8, 8, W - 16, H - 16, 46);
        g.Fill(grd);
        g.FillPath();
        g.lineWidth = 5;
        g.Stroke("rgba(120,235,255,0.95)");
        g.Shadow(CYAN, 18);
        g.StrokePath();
        g.shadowBlur = 0;
        g.Stroke("rgba(120,235,255,0.5)");
        g.lineWidth = 3;
        foreach (float x in new float[] { 372, 648 }) { g.BeginPath(); g.MoveTo(x, 40); g.LineTo(x, H - 40); g.StrokePath(); }

        g.Fill("#e9fbff");
        g.Shadow(CYAN, 12);
        g.textBaseline = "alphabetic";
        g.textAlign = "left";
        F(g, "700 40px");
        g.FillText("VELOCIDAD", 46, 82);
        F(g, "800 128px");
        string sp = Mathf.RoundToInt(mph).ToString();
        g.FillText(sp, 40, 236);
        float spW = g.MeasureText(sp);
        F(g, "700 40px");
        g.FillText("MPH", 40 + spW + 14, 236);

        g.textAlign = "center";
        F(g, "700 34px");
        g.FillText(turboOn ? "¡TURBO!" : "TURBO", 510, 82);
        const int segs = 10;
        for (int i = 0; i < segs; i++)
        {
            bool on = turbo * segs > i + 0.25f;
            g.Fill(on ? (turboOn ? "#ffe36b" : "#6ff0ff") : "rgba(120,200,255,0.22)");
            g.RoundRect(392 + i * 24, 108, 17, 56, 5);
            g.FillPath();
        }
        g.Fill("#e9fbff");
        F(g, "800 44px");
        if (mode == "race") g.FillText(pos + "º / " + total, 510, 228);
        F(g, "600 32px");
        if (mode == "race") g.FillText(Tiempo(time), 510, 272);

        g.textAlign = "left";
        if (mode == "race")
        {
            F(g, "700 36px");
            g.FillText("VUELTA", 676, 110);
            F(g, "800 86px");
            g.FillText(Mathf.Max(1, Mathf.Min(lap, laps)) + "/" + laps, 670, 214);
        }
        else
        {
            F(g, "700 34px");
            g.FillText("PASEO", 676, 140);
            g.FillText("LIBRE", 676, 184);
        }
        // minimapa
        g.shadowBlur = 8;
        g.Stroke("rgba(160,240,255,0.9)");
        g.lineWidth = 6;
        g.BeginPath();
        for (int i = 0; i <= track.N; i += 4)
        {
            int k = i % track.N;
            float x = Mx(track.px[k]), y = Mz(track.pz[k]);
            if (i == 0) g.MoveTo(x, y); else g.LineTo(x, y);
        }
        g.ClosePath();
        g.StrokePath();
        foreach (var d in dots)
        {
            g.Fill(d.player ? "#ffffff" : d.color);
            g.BeginPath();
            g.Arc(Mx(d.x), Mz(d.z), d.player ? 11 : 7, 0, Mathf.PI * 2);
            g.FillPath();
            if (d.player) { g.Stroke(CYAN); g.lineWidth = 4; g.StrokePath(); }
        }
        g.shadowBlur = 0;
        g.End();
    }

    public void Message(string text, string sub = "", float dur = 2, string color = "#ffffff")
    {
        var g = msg;
        g.Begin();
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.Shadow("rgba(0,30,60,0.9)", 24);
        g.Fill(color);
        F(g, "900 " + (text.Length > 12 ? 92 : 140) + "px");
        g.FillText(text, 512, string.IsNullOrEmpty(sub) ? 128 : 105);
        if (!string.IsNullOrEmpty(sub))
        {
            F(g, "700 50px");
            g.Fill("#e9fbff");
            g.FillText(sub, 512, 206);
        }
        g.End();
        msgT.gameObject.SetActive(true);
        msgTimer = dur;
    }

    public void ShowBoard(string title, List<LineaPizarra> lines, string foot)
    {
        var g = board;
        const float W = 1024, H = 750;
        g.Begin();
        g.Shadow("rgba(0,0,0,0)", 0);
        g.RoundRect(10, 10, W - 20, H - 20, 40);
        g.Fill("rgba(4,30,52,0.82)");
        g.FillPath();
        g.lineWidth = 5;
        g.Stroke("rgba(120,235,255,0.95)");
        g.StrokePath();
        g.Fill("#ffffff");
        g.textAlign = "center";
        g.textBaseline = "alphabetic";
        F(g, "900 76px");
        g.FillText(title, W / 2, 110);
        F(g, "600 42px");
        g.textAlign = "left";
        for (int i = 0; i < lines.Count; i++)
        {
            var l = lines[i];
            g.Fill(l.hi ? "#7ff0ff" : "#e9fbff");
            g.FillText(l.text, 80, 200 + i * 62);
            if (!string.IsNullOrEmpty(l.right)) { g.textAlign = "right"; g.FillText(l.right, W - 80, 200 + i * 62); g.textAlign = "left"; }
        }
        if (!string.IsNullOrEmpty(foot))
        {
            g.textAlign = "center";
            g.Fill("#ffe36b");
            F(g, "700 38px");
            var fl = foot.Split('\n');
            for (int i = 0; i < fl.Length; i++) g.FillText(fl[i], W / 2, H - 90 + i * 48);
        }
        g.End();
        boardT.gameObject.SetActive(true);
    }

    public void HideBoard() { boardT.gameObject.SetActive(false); }
    public void HideMessage() { msgT.gameObject.SetActive(false); msgTimer = 0; }

    public void Update(float dt)
    {
        if (msgTimer > 0)
        {
            msgTimer -= dt;
            if (msgTimer <= 0) msgT.gameObject.SetActive(false);
        }
    }

    public static string Tiempo(float t)
    {
        if (float.IsNaN(t) || float.IsInfinity(t) || t < 0) t = 0;
        int m = Mathf.FloorToInt(t / 60);
        float s = t - m * 60;
        string ss = s.ToString("0.0", System.Globalization.CultureInfo.InvariantCulture);
        if (ss.Length < 4) ss = "0" + ss;
        return m + ":" + ss;
    }
}

// Pantalla del tablero (makeDashScreen)
public class PantallaTablero
{
    public Lienzo l = new Lienzo(512, 256);
    string last = "";
    const float W = 512;

    void Poly(params float[] xy) { l.Poly(xy); }

    void Gauge(int side, float f, bool hot)
    {
        System.Func<float, float> X = (x) => side < 0 ? x : W - x;
        l.lineWidth = 2.5f; l.Stroke("rgba(80,210,255,0.85)");
        Poly(X(158), 22, X(58), 22, X(18), 96, X(58), 170, X(158), 170, X(148), 96);
        l.StrokePath();
        l.lineWidth = 1.5f; l.Stroke("rgba(80,210,255,0.35)");
        Poly(X(150), 32, X(64), 32, X(30), 96, X(64), 160, X(150), 160, X(140), 96);
        l.StrokePath();
        const int N = 9;
        for (int i = 0; i < N; i++)
        {
            bool on = (float)i / N < f - 1e-6f;
            float y0 = 154 - i * 10.5f, y1 = y0 - 7;
            float xa = 70 + Mathf.Abs(i - 4) * 5.5f, xb = 136 - Mathf.Abs(i - 4) * 1.5f;
            l.Fill(on ? (hot && i >= 7 ? "#ff5a48" : "#3fd8ff") : "rgba(60,140,190,0.16)");
            Poly(X(xa), y0, X(xb), y0, X(xb - 4), y1, X(xa - 4), y1);
            l.FillPath();
        }
    }

    public void Draw(float speed, float rpm, float turbo, int pos, int of, int lap, int laps)
    {
        string key = Mathf.RoundToInt(speed) + "|" + Mathf.RoundToInt(rpm * 22) + "|" + Mathf.RoundToInt(turbo * 11) + "|" + pos + "|" + lap;
        if (key == last) return;
        last = key;
        var g = l;
        g.Begin();
        g.Shadow("rgba(0,0,0,0)", 0);
        var grd = new Degradado(0, 0, 0, 192);
        grd.Parada(0, "#06182a"); grd.Parada(1, "#010810");
        g.Fill(grd); g.FillRect(0, 0, W, 192);
        Gauge(-1, rpm, true);
        Gauge(1, turbo, false);
        g.textAlign = "center"; g.textBaseline = "middle";
        g.Fill("#8eeaff"); g.Font("800 15px system-ui, Arial");
        g.FillText("RPM", 98, 178); g.FillText("TURBO", W - 98, 178);
        g.Fill("#eafcff"); g.Font("800 20px system-ui, Arial");
        g.FillText(Mathf.RoundToInt(rpm * 8).ToString(), 104, 44);
        g.FillText(Mathf.RoundToInt(turbo * 100) + "%", W - 104, 44);
        Poly(184, 24, 328, 24, 344, 40, 344, 154, 328, 170, 184, 170, 168, 154, 168, 40);
        var lcd = new Degradado(0, 24, 0, 170);
        lcd.Parada(0, "#c9eef2"); lcd.Parada(0.55f, "#a7dbe2"); lcd.Parada(1, "#7fbfca");
        g.Fill(lcd); g.FillPath();
        g.lineWidth = 3; g.Stroke("#0b2a3a"); g.StrokePath();
        g.Fill("rgba(10,40,55,0.06)");
        for (int y = 26; y < 170; y += 3) g.FillRect(170, y, 174, 1);
        g.Fill("#082233"); g.Font("italic 900 74px system-ui, Arial");
        g.FillText(Mathf.RoundToInt(speed).ToString(), 256, 92);
        g.Font("800 17px system-ui, Arial");
        g.FillText("MPH", 256, 140);
        g.Font("800 15px system-ui, Arial");
        g.FillText("P " + pos + "/" + of + "   ·   " + lap + "/" + laps, 256, 40);
        g.Fill("#020a12"); g.FillRect(0, 192, W, 64);
        g.Fill("#1a8fff"); g.FillRect(8, 200, W - 16, 4);
        g.Fill("#9ff1ff"); g.Font("800 30px system-ui, Arial");
        g.FillText("P " + pos + "/" + of, 120, 230);
        g.FillText("VUELTA " + lap + "/" + laps, 360, 230);
        g.End();
    }
}

// Esfera del reloj del guante izquierdo (makeWatchFace)
public class Reloj
{
    public Lienzo l = new Lienzo(96, 112, false);
    string last = "";

    public void Draw(int pos, int of, float time)
    {
        int s = Mathf.FloorToInt(time);
        string key = pos + "|" + of + "|" + s;
        if (key == last) return;
        last = key;
        var g = l;
        g.Begin();
        g.Shadow("rgba(0,0,0,0)", 0);
        g.Fill("#04121c"); g.FillRect(0, 0, 96, 112);
        g.Stroke("#2fd2ff"); g.lineWidth = 5;
        g.BeginPath();
        g.Arc(48, 56, 40, -Mathf.PI / 2, -Mathf.PI / 2 + Mathf.PI * 2 * (1 - (pos - 1f) / Mathf.Max(1, of - 1)) * 0.999f);
        g.StrokePath();
        g.Fill("#ffffff"); g.textAlign = "center"; g.textBaseline = "middle";
        g.Font("italic 900 40px system-ui, Arial");
        g.FillText("P" + pos, 48, 50);
        g.Fill("#8fefff"); g.Font("700 17px system-ui, Arial");
        g.FillText((s / 60) + ":" + (s % 60).ToString("00"), 48, 82);
        g.End();
    }
}
