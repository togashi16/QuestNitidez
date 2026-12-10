// Lector de JSON minimo (objetos -> Dictionary, listas -> List<object>, numeros -> double).
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

public static class Json
{
    public static object Leer(string s)
    {
        int i = 0;
        return Valor(s, ref i);
    }

    static void Blancos(string s, ref int i)
    {
        while (i < s.Length && char.IsWhiteSpace(s[i])) i++;
    }

    static object Valor(string s, ref int i)
    {
        Blancos(s, ref i);
        char c = s[i];
        if (c == '{')
        {
            var d = new Dictionary<string, object>();
            i++;
            Blancos(s, ref i);
            if (s[i] == '}') { i++; return d; }
            while (true)
            {
                Blancos(s, ref i);
                string k = Cadena(s, ref i);
                Blancos(s, ref i);
                i++; // :
                d[k] = Valor(s, ref i);
                Blancos(s, ref i);
                if (s[i] == ',') { i++; continue; }
                i++; // }
                return d;
            }
        }
        if (c == '[')
        {
            var l = new List<object>();
            i++;
            Blancos(s, ref i);
            if (s[i] == ']') { i++; return l; }
            while (true)
            {
                l.Add(Valor(s, ref i));
                Blancos(s, ref i);
                if (s[i] == ',') { i++; continue; }
                i++; // ]
                return l;
            }
        }
        if (c == '"') return Cadena(s, ref i);
        if (c == 't') { i += 4; return true; }
        if (c == 'f') { i += 5; return false; }
        if (c == 'n') { i += 4; return null; }
        int a = i;
        while (i < s.Length && "+-0123456789.eE".IndexOf(s[i]) >= 0) i++;
        return double.Parse(s.Substring(a, i - a), NumberStyles.Float, CultureInfo.InvariantCulture);
    }

    static string Cadena(string s, ref int i)
    {
        i++; // "
        var sb = new StringBuilder();
        while (true)
        {
            char c = s[i++];
            if (c == '"') break;
            if (c == '\\')
            {
                char e = s[i++];
                switch (e)
                {
                    case 'n': sb.Append('\n'); break;
                    case 't': sb.Append('\t'); break;
                    case 'r': sb.Append('\r'); break;
                    case 'b': sb.Append('\b'); break;
                    case 'f': sb.Append('\f'); break;
                    case 'u': sb.Append((char)Convert.ToInt32(s.Substring(i, 4), 16)); i += 4; break;
                    default: sb.Append(e); break;
                }
            }
            else sb.Append(c);
        }
        return sb.ToString();
    }
}

// Ayudas para leer los diccionarios del JSON
public static class J
{
    public static Dictionary<string, object> O(object o, string k) { return (o as Dictionary<string, object>)?[k] as Dictionary<string, object>; }
    public static List<object> L(object o, string k)
    {
        var d = o as Dictionary<string, object>;
        object v;
        return d != null && d.TryGetValue(k, out v) ? v as List<object> : null;
    }
    public static bool Tiene(object o, string k)
    {
        var d = o as Dictionary<string, object>;
        object v;
        return d != null && d.TryGetValue(k, out v) && v != null;
    }
    public static object V(object o, string k)
    {
        var d = o as Dictionary<string, object>;
        object v;
        return d != null && d.TryGetValue(k, out v) ? v : null;
    }
    public static float F(object o, string k, float def = 0f)
    {
        object v = V(o, k);
        if (v is double) return (float)(double)v;
        if (v is bool) return (bool)v ? 1f : 0f;
        return def;
    }
    public static double D(object o, string k, double def = 0) { object v = V(o, k); return v is double ? (double)v : def; }
    public static int I(object o, string k, int def = 0) { object v = V(o, k); return v is double ? (int)(double)v : def; }
    public static bool B(object o, string k, bool def = false) { object v = V(o, k); return v is bool ? (bool)v : def; }
    public static string S(object o, string k, string def = "") { object v = V(o, k); return v as string ?? def; }
    public static float[] Fs(object o, string k)
    {
        var l = L(o, k);
        if (l == null) return null;
        var r = new float[l.Count];
        for (int i = 0; i < r.Length; i++) r[i] = l[i] is double ? (float)(double)l[i] : 0f;
        return r;
    }
    public static int[] Is(object o, string k)
    {
        var l = L(o, k);
        if (l == null) return null;
        var r = new int[l.Count];
        for (int i = 0; i < r.Length; i++) r[i] = l[i] is double ? (int)(double)l[i] : -1;
        return r;
    }
    public static float Num(object v) { return v is double ? (float)(double)v : 0f; }
}
