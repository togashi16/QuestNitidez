// Manos enguantadas articuladas (hands.js): cada hueso guarda su giro con la mano abierta (q0) y
// cerrada (q1); setGrip mezcla entre ambos (el indice va con el gatillo, el resto con el agarre).
using UnityEngine;

public class Mano
{
    public Transform root;
    Transform[] bones;
    Quaternion[] q0, q1;
    bool[] indice;
    public Transform reloj; // malla de la esfera del reloj (solo mano izquierda)

    public Mano(Escena e, object h)
    {
        root = e.nodos[J.I(h, "root")];
        var b = J.Is(h, "bones");
        var names = J.L(h, "names");
        var l0 = J.L(h, "q0");
        var l1 = J.L(h, "q1");
        bones = new Transform[b.Length];
        q0 = new Quaternion[b.Length];
        q1 = new Quaternion[b.Length];
        indice = new bool[b.Length];
        for (int i = 0; i < b.Length; i++)
        {
            bones[i] = b[i] >= 0 ? e.nodos[b[i]] : null;
            var a = (System.Collections.Generic.List<object>)l0[i];
            var c = (System.Collections.Generic.List<object>)l1[i];
            q0[i] = U.Q(J.Num(a[0]), J.Num(a[1]), J.Num(a[2]), J.Num(a[3]));
            q1[i] = U.Q(J.Num(c[0]), J.Num(c[1]), J.Num(c[2]), J.Num(c[3]));
            indice[i] = ((string)names[i]).StartsWith("index-finger");
        }
    }

    public void SetGrip(float k, float kIndex)
    {
        for (int i = 0; i < bones.Length; i++)
            if (bones[i] != null) bones[i].localRotation = Quaternion.SlerpUnclamped(q0[i], q1[i], indice[i] ? kIndex : k);
    }
}
