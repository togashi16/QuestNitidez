// Mandos de Meta Quest (input.js, parte WebXR): gatillos, agarres, joysticks, botones y vibracion,
// leidos con UnityEngine.XR.InputDevices. La pose de cada mando es la del agarre (grip), como
// getControllerGrip() en la web.
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.XR;

public class LecturaEntrada
{
    public float throttle, brake, steer;
    public bool turbo, stickUsed;
    public HashSet<string> actions = new HashSet<string>();
    public float squeezeL, squeezeR, trigL, trigR;
}

public class Entrada
{
    class Mando
    {
        public InputDevice dev;
        public bool ok;
        public bool[] prev = new bool[6];
        public Vector3 pos;
        public Quaternion rot = Quaternion.identity;
        public bool tracked;
    }
    readonly Mando izq = new Mando(), der = new Mando();
    InputDevice cabeza;
    readonly List<InputDevice> lista = new List<InputDevice>();

    public bool ConIzquierdo { get { return izq.ok && izq.tracked; } }
    public bool ConDerecho { get { return der.ok && der.tracked; } }
    public Vector3 PosIzq { get { return izq.pos; } }
    public Vector3 PosDer { get { return der.pos; } }
    public Quaternion RotIzq { get { return izq.rot; } }
    public Quaternion RotDer { get { return der.rot; } }

    void Buscar(Mando m, InputDeviceCharacteristics lado)
    {
        if (m.ok && m.dev.isValid) return;
        lista.Clear();
        InputDevices.GetDevicesWithCharacteristics(lado | InputDeviceCharacteristics.Controller, lista);
        m.ok = lista.Count > 0;
        if (m.ok) m.dev = lista[0];
    }

    // pose de la cabeza en el espacio de seguimiento (Unity)
    public bool Cabeza(out Vector3 p, out Quaternion q)
    {
        p = Vector3.zero; q = Quaternion.identity;
        if (!cabeza.isValid)
        {
            lista.Clear();
            InputDevices.GetDevicesAtXRNode(XRNode.CenterEye, lista);
            if (lista.Count == 0) InputDevices.GetDevicesAtXRNode(XRNode.Head, lista);
            if (lista.Count == 0) return false;
            cabeza = lista[0];
        }
        bool a = cabeza.TryGetFeatureValue(CommonUsages.centerEyePosition, out p) || cabeza.TryGetFeatureValue(CommonUsages.devicePosition, out p);
        bool b = cabeza.TryGetFeatureValue(CommonUsages.centerEyeRotation, out q) || cabeza.TryGetFeatureValue(CommonUsages.deviceRotation, out q);
        return a && b;
    }

    public void Poses()
    {
        Buscar(izq, InputDeviceCharacteristics.Left);
        Buscar(der, InputDeviceCharacteristics.Right);
        foreach (var m in new[] { izq, der })
        {
            if (!m.ok) { m.tracked = false; continue; }
            bool tr;
            m.tracked = (!m.dev.TryGetFeatureValue(CommonUsages.isTracked, out tr) || tr)
                && m.dev.TryGetFeatureValue(CommonUsages.devicePosition, out m.pos)
                && m.dev.TryGetFeatureValue(CommonUsages.deviceRotation, out m.rot);
        }
    }

    float F(Mando m, InputFeatureUsage<float> u) { float v; return m.ok && m.dev.TryGetFeatureValue(u, out v) ? v : 0; }
    bool Bt(Mando m, InputFeatureUsage<bool> u) { bool v; return m.ok && m.dev.TryGetFeatureValue(u, out v) && v; }

    public LecturaEntrada Leer()
    {
        Poses();
        var o = new LecturaEntrada();
        foreach (var m in new[] { der, izq })
        {
            if (!m.ok) continue;
            bool right = m == der;
            float trig = F(m, CommonUsages.trigger), grip = F(m, CommonUsages.grip);
            bool a = Bt(m, CommonUsages.primaryButton), b = Bt(m, CommonUsages.secondaryButton), st = Bt(m, CommonUsages.primary2DAxisClick);
            bool[] now = { trig > 0.5f, grip > 0.5f, false, st, a, b };
            System.Func<int, bool> edge = (i) => now[i] && !m.prev[i];
            Vector2 ax;
            if (m.dev.TryGetFeatureValue(CommonUsages.primary2DAxis, out ax) && Mathf.Abs(ax.x) > 0.15f) { o.steer += ax.x; o.stickUsed = true; }
            if (right)
            {
                o.throttle = Mathf.Max(o.throttle, trig);
                o.squeezeR = grip;
                o.trigR = trig;
                if (a) o.turbo = true;
                if (edge(0)) o.actions.Add("trigger");
                if (edge(4)) o.actions.Add("free");
                if (edge(5)) o.actions.Add("recenter");
            }
            else
            {
                o.brake = Mathf.Max(o.brake, trig);
                o.squeezeL = grip;
                o.trigL = trig;
                if (edge(4)) o.actions.Add("menu");
                if (edge(5)) o.actions.Add("reset");
                if (st) o.turbo = true;
            }
            m.prev = now;
        }
        o.steer = U.Clamp(o.steer, -1, 1);
        return o;
    }

    // hand: "left", "right" o "both"; ms en milisegundos
    public void Vibrar(string hand, float intensity, float ms)
    {
        foreach (var m in new[] { izq, der })
        {
            if (!m.ok) continue;
            if (hand != "both" && (hand == "right") != (m == der)) continue;
            HapticCapabilities cap;
            if (m.dev.TryGetHapticCapabilities(out cap) && !cap.supportsImpulse) continue;
            m.dev.SendHapticImpulse(0, Mathf.Min(1, intensity), ms / 1000f);
        }
    }
}
