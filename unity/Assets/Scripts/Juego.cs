// Ola Turbo VR en Unity: el mismo juego que la version web (main.js), con la escena exportada,
// los shaders portados y la logica en C#. Toda la logica trabaja en el espacio de three.js (como
// en la web) y solo se convierte al colocar los objetos de Unity.
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using UnityEngine.XR;

public class Boya
{
    public int type;
    public float bx, bz, ph, ox, oz, vx, vz;
    public Transform t;
    public Obstaculo col;
}

public class Juego : MonoBehaviour
{
    // ---------- estado (main.js) ----------
    string mode = "vrmenu", prevMode;
    bool paused;
    float raceTime, countdown, recenterAt = -1, resultsAt = -1;
    int lastCount = 4;
    const float TILT = 0.35f;
    static readonly Vector3 EYE = new Vector3(0, 1.66f, 0.2f);

    Escena esc;
    Circuito track;
    Terreno terrain;
    readonly List<Obstaculo> colliders = new List<Obstaculo>();
    readonly List<Boya> boyas = new List<Boya>();
    readonly List<Moto> crafts = new List<Moto>();
    Moto player;
    List<Moto> rivals;
    Hud hud;
    PantallaTablero dash;
    Reloj reloj;
    Gotas spray;
    Estelas wakes;
    CieloAgua ca;
    Entorno env;
    Sonido audioS;
    readonly Entrada input = new Entrada();
    Transform eye, offset, camT;
    Camera cam;
    Mano barDer, barIzq, vrDer, vrIzq;
    readonly List<Material> luces = new List<Material>();
    float hudT, rumbleT, now;
    readonly U.Rng R = new U.Rng(99);
    float offYaw;
    Vector3 offPos; // espacio de three.js
    Light sol;

    struct Rival { public string name, number, color; public int stripe, vest, suit; public float skill; }
    static readonly Rival[] RIVALS =
    {
        new Rival { name = "Marina", number = "12", stripe = 0xffc400, suit = 0x23252b, vest = 0xffc400, color = "#ffd400", skill = 0.99f },
        new Rival { name = "Kai", number = "23", stripe = 0xe8322b, suit = 0x2a2a2a, vest = 0xe8322b, color = "#ff5a48", skill = 0.98f },
        new Rival { name = "Tiago", number = "31", stripe = 0x22c06a, suit = 0x1f2a24, vest = 0x22c06a, color = "#4be37a", skill = 0.97f },
        new Rival { name = "Leia", number = "44", stripe = 0xff6fb0, suit = 0x2b1d2a, vest = 0xff6fb0, color = "#ff8cc3", skill = 0.96f },
        new Rival { name = "Bruno", number = "58", stripe = 0xff8a2a, suit = 0x2c241d, vest = 0xff8a2a, color = "#ffa04a", skill = 0.945f },
    };
    static readonly float[] LANES = { -6, 5, -2, 7, -8 };
    static readonly int[] ORDER = { 4, 0, 1, 2, 3, 5 };

    void Start()
    {
        Application.targetFrameRate = 90;
        QualitySettings.vSyncCount = 0;
        OrigenSeguimiento();
        Globales();

        esc = new Escena();
        Fuente.Cargar(J.L(esc.J, "fonts"));
        track = new Circuito(J.V(esc.J, "track"));
        terrain = new Terreno(J.V(esc.J, "terrain"), esc.B);

        // lienzos dinamicos antes de crear los materiales que los usan
        hud = new Hud(track);
        dash = new PantallaTablero();
        reloj = new Reloj();
        esc.dinamicas["hud"] = hud.main.tex;
        esc.dinamicas["mensaje"] = hud.msg.tex;
        esc.dinamicas["pizarra"] = hud.board.tex;
        esc.dinamicas["tablero"] = dash.l.tex;
        esc.dinamicas["reloj"] = reloj.l.tex;

        // texturas globales de la luz horneada y la tabla DFG
        var tx = J.V(esc.J, "tex");
        Shader.SetGlobalTexture("_OT_DFG", esc.Tex(J.I(tx, "dfg")));
        Shader.SetGlobalTexture("_OT_LM", esc.Tex(J.I(tx, "light")));
        var rect = J.Fs(J.V(esc.J, "hf"), "rect");
        Shader.SetGlobalVector("_OT_LMRect", new Vector4(rect[0], rect[1], rect[2], rect[3]));

        env = new Entorno();
        ca = new CieloAgua();
        ca.CrearCielo(esc);
        esc.CrearNodos();
        esc.CrearMundo();
        ca.CrearAgua(esc);
        CrearBoyas();

        // motos
        for (int i = 0; i < 6; i++)
        {
            var root = esc.Raiz("moto" + i);
            Moto c;
            if (i == 0)
            {
                c = new Moto("Tú", true, "#ffffff", 1) { lane = 0, lanePhase = 0, corner = 0.85f };
                player = c;
            }
            else
            {
                var r = RIVALS[i - 1];
                c = new Moto(r.name, false, r.color, r.skill) { lane = LANES[i - 1], lanePhase = (i - 1) * 1.7f, corner = 0.82f + r.skill * 0.08f };
            }
            c.root = root;
            c.bars = Escena.Buscar(root, "manillar");
            crafts.Add(c);
        }
        rivals = crafts.Skip(1).ToList();
        Escena.Capa(player.root, Escena.CAPA_JUGADOR);
        // colores medios para los reflejos trazados en el agua
        ca.ColoresMoto(0, Vector4.Lerp(U.Hex(0x111316), U.Hex(0x078fa8), 0.3f), U.Hex(0x2a54b8));
        for (int i = 0; i < RIVALS.Length; i++)
            ca.ColoresMoto(i + 1, Vector4.Lerp(U.Hex(0x111316), U.Hex(RIVALS[i].stripe), 0.3f), Vector4.Lerp(U.Hex(RIVALS[i].vest), U.Hex(RIVALS[i].suit), 0.4f));

        // HUD sobre el tablero y paneles de mensajes
        hud.mainT = Escena.Buscar(player.root, "hud");
        hud.msgT = Escena.Buscar(player.root, "mensaje");
        hud.boardT = Escena.Buscar(player.root, "pizarra");

        // camara: moto -> ojo -> desplazamiento (recentrado) -> cabeza (seguida por las gafas)
        eye = new GameObject("ojo").transform;
        eye.SetParent(player.root, false);
        eye.localPosition = U.P(EYE);
        offset = new GameObject("desplazamiento").transform;
        offset.SetParent(eye, false);
        cam = Camera.main;
        if (cam == null) cam = new GameObject("Camara").AddComponent<Camera>();
        camT = cam.transform;
        camT.SetParent(offset, false);
        camT.localPosition = Vector3.zero;
        camT.localRotation = Quaternion.identity;
        cam.nearClipPlane = 0.05f;
        cam.farClipPlane = 9000f;
        cam.clearFlags = CameraClearFlags.SolidColor;
        cam.backgroundColor = new Color(0.55f, 0.72f, 0.82f);
        cam.cullingMask = ~(1 << Entorno.CAPA_PREFILTRO);
        cam.allowHDR = false;
        cam.allowMSAA = true;

        // guantes: sobre los punos del manillar y en los mandos
        var hands = J.V(esc.J, "hands");
        barDer = Mano_(hands, "barraDer", Escena.Buscar(player.root, "punoDer"));
        barIzq = Mano_(hands, "barraIzq", Escena.Buscar(player.root, "punoIzq"));
        vrDer = Mano_(hands, "vrDer", offset);
        vrIzq = Mano_(hands, "vrIzq", offset);
        foreach (var m in new[] { barDer, barIzq, vrDer, vrIzq }) if (m != null) Escena.Capa(m.root, Escena.CAPA_JUGADOR);
        Application.onBeforeRender += AntesDeDibujar;

        // efectos
        var gm = new Material(Shader.Find("OlaTurbo/Gotas"));
        gm.SetTexture("_Sky", ca.sky);
        gm.SetTexture("_Foam", esc.Tex(J.I(tx, "foam")));
        gm.SetVector("_SunColor", new Vector4(1.0f, 0.93f, 0.82f, 0) * 1.15f);
        spray = new Gotas(3600, R, gm);
        var wm = new Material(Shader.Find("OlaTurbo/Estelas"));
        wm.SetTexture("_Foam", esc.Tex(J.I(tx, "foam")));
        wakes = new Estelas(crafts.Count, wm);

        // sol: solo para las sombras dinamicas (la luz la calculan los shaders como en la web)
        sol = RenderSettings.sun;
        if (sol == null) sol = FindFirstObjectByType<Light>();
        if (sol == null) { sol = new GameObject("Sol").AddComponent<Light>(); sol.type = LightType.Directional; }
        sol.shadows = LightShadows.Soft;
        sol.shadowStrength = 1f;
        sol.shadowBias = 0.02f;
        sol.shadowNormalBias = 0.25f;
        sol.color = Color.white;
        sol.intensity = 1f;
        sol.transform.rotation = Quaternion.LookRotation(-U.P(SunDir()));

        // sonido
        var so = new GameObject("sonido");
        so.transform.SetParent(camT, false);
        audioS = so.AddComponent<Sonido>();
        audioS.Iniciar(rivals.Count);

        // como al entrar en VR en la web
        PlaceGrid();
        mode = "vrmenu";
        recenterAt = 0.6f;
        dash.Draw(0, 0, 0.5f, 1, 6, 1, 3);
        reloj.Draw(1, 6, 0);
        hud.ShowBoard("OLA TURBO VR", new List<LineaPizarra>
        {
            new LineaPizarra("Gatillo derecho: acelerar", true),
            new LineaPizarra("Gatillo izquierdo: frenar / atrás"),
            new LineaPizarra("Joystick: girar · o agarra los dos grips"),
            new LineaPizarra("   y gira como un manillar de verdad", true),
            new LineaPizarra("Botón A / clic joystick izq.: TURBO"),
            new LineaPizarra("B: centrar vista · Y: volver al circuito"),
            new LineaPizarra("X: menú"),
        }, "Gatillo derecho: CARRERA (3 vueltas)\nBotón A: PASEO LIBRE");
        Visuales();
        env.full = true;
    }

    Mano Mano_(object hands, string k, Transform padre)
    {
        if (!J.Tiene(hands, k)) return null;
        var m = new Mano(esc, J.V(hands, k));
        m.root.SetParent(padre, false);
        m.SetGrip(1, 1);
        return m;
    }

    static Vector3 SunDir() { return new Vector3(-0.42f, 0.62f, -0.66f).normalized; }

    void Globales()
    {
        Shader.SetGlobalFloat("_OT_Salida", 1);
        Shader.SetGlobalFloat("_OT_Exposure", 1.05f);
        var fogLin = U.Hex(0xc4dcea);
        Shader.SetGlobalVector("_OT_FogColor", fogLin);
        Shader.SetGlobalVector("_OT_FogSrgb", U.HexSrgb(0xc4dcea));
        Shader.SetGlobalFloat("_OT_FogDensity", 0.00046f);
        Shader.SetGlobalVector("_OT_SunDir", SunDir());
        Shader.SetGlobalVector("_OT_SunColor", U.Hex(0xfff0d8) * 2.5f);
        Shader.SetGlobalVector("_OT_HemiSky", U.Hex(0xcfe8ff) * 1.25f);
        Shader.SetGlobalVector("_OT_HemiGround", U.Hex(0x5f7f4a) * 1.25f);
        Olas.Sincronizar();
    }

    void OrigenSeguimiento()
    {
        var subs = new List<XRInputSubsystem>();
        SubsystemManager.GetSubsystems(subs);
        foreach (var s in subs) s.TrySetTrackingOriginMode(TrackingOriginModeFlags.Device);
    }

    void CrearBoyas()
    {
        var b = J.V(esc.J, "buoys");
        if (b == null) return;
        var mat = esc.Mat(J.I(b, "mat"), false, 0);
        var my = esc.Malla(J.I(b, "geoY"));
        var mr = esc.Malla(J.I(b, "geoR"));
        var raiz = new GameObject("Boyas").transform;
        foreach (var o in J.L(b, "list"))
        {
            var by = new Boya { type = J.I(o, "type"), bx = J.F(o, "bx"), bz = J.F(o, "bz"), ph = J.F(o, "ph") };
            by.t = esc.Objeto("boya", by.type == 0 ? my : mr, mat, raiz).transform;
            boyas.Add(by);
        }
        foreach (var c in J.L(esc.J, "colliders"))
        {
            var ob = new Obstaculo { x = J.F(c, "x"), z = J.F(c, "z"), r = J.F(c, "r") };
            int bi = J.I(c, "buoy", -1);
            if (bi >= 0 && bi < boyas.Count) { ob.boya = boyas[bi]; boyas[bi].col = ob; }
            colliders.Add(ob);
        }
        // semaforo de salida
        int lm = J.I(b, "lightMat");
        foreach (var l in J.L(b, "lights"))
        {
            var p = J.Fs(l, "p"); var q = J.Fs(l, "q"); var s = J.Fs(l, "s");
            var m = new Material(esc.Mat(lm, false, 0));
            var go = esc.Objeto("luz", esc.Malla(J.I(l, "geo")), m, raiz);
            go.transform.localPosition = U.P(p[0], p[1], p[2]);
            go.transform.localRotation = U.Q(q[0], q[1], q[2], q[3]);
            go.transform.localScale = new Vector3(s[0], s[1], s[2]);
            luces.Add(m);
        }
        UpdateBuoys(0, 0);
    }

    void SetLights(int n, bool go)
    {
        for (int k = 0; k < luces.Count; k++) luces[k].SetVector("_Color", U.Hex(go ? 0x22ff55 : k < n ? 0xff2020 : 0x330000));
    }

    void UpdateBuoys(float dt, float t)
    {
        foreach (var b in boyas)
        {
            b.vx += (-b.ox * 6 - b.vx * 2.5f) * dt;
            b.vz += (-b.oz * 6 - b.vz * 2.5f) * dt;
            b.ox += b.vx * dt;
            b.oz += b.vz * dt;
            float x = b.bx + b.ox, z = b.bz + b.oz;
            if (b.col != null) { b.col.x = x; b.col.z = z; }
            float y = Olas.Altura(x, z, t);
            b.t.localPosition = U.P(x, y - 0.35f, z);
            b.t.localRotation = U.Q(U.EulerXYZ(Mathf.Sin(t * 1.3f + b.ph) * 0.12f + b.vz * 0.05f, 0, Mathf.Cos(t * 1.1f + b.ph) * 0.12f - b.vx * 0.05f));
            b.t.localScale = Vector3.one * 1.25f;
        }
    }

    // ---------- carrera ----------
    void GridSlot(int k, out float x, out float z, out float yaw)
    {
        float[,] rows = { { 16, -8 }, { 16, 0 }, { 16, 8 }, { 29, -8 }, { 29, 0 }, { 29, 8 } };
        float back = rows[k, 0], lat = rows[k, 1];
        int i = ((track.N - Mathf.RoundToInt(back / track.seg)) % track.N + track.N) % track.N;
        x = track.px[i] + track.LeftX(i) * lat;
        z = track.pz[i] + track.LeftZ(i) * lat;
        yaw = Mathf.Atan2(-track.tx[i], -track.tz[i]);
    }

    void PlaceGrid()
    {
        for (int k = 0; k < crafts.Count; k++)
        {
            var c = crafts[k];
            float x, z, yaw;
            GridSlot(ORDER[k], out x, out z, out yaw);
            c.Place(x, z, yaw);
            c.ResetRace();
            c.turbo = 0.5f;
            c.Track(track, 0, false, null);
            wakes.Reset(k, x, z);
        }
        env.full = true;
    }

    void StartRace(bool free)
    {
        PlaceGrid();
        hud.HideBoard();
        hud.HideMessage();
        raceTime = 0;
        resultsAt = -1;
        if (free)
        {
            mode = "free";
            hud.Message("PASEO LIBRE", "Explora la bahía", 2.5f, "#7ff0ff");
        }
        else
        {
            mode = "countdown";
            countdown = 3.6f;
            lastCount = 4;
            SetLights(0, false);
        }
        recenterAt = now + 0.15f;
    }

    List<Moto> Standings()
    {
        var l = new List<Moto>(crafts);
        l.Sort((a, b) =>
        {
            if (a.finished && b.finished) return a.finishTime.CompareTo(b.finishTime);
            if (a.finished) return -1;
            if (b.finished) return 1;
            return b.progress.CompareTo(a.progress);
        });
        return l;
    }

    void OnEvent(Moto c, string type)
    {
        if (!c.isPlayer) return;
        if (type == "lap" && c.lap >= 2 && c.lap <= Moto.LAPS)
        {
            string lt = "Vuelta " + Hud.Tiempo(c.lapTimes[c.lapTimes.Count - 1]);
            if (c.lap == Moto.LAPS) hud.Message("¡ÚLTIMA VUELTA!", lt, 2.5f, "#ffe36b");
            else hud.Message("VUELTA " + c.lap + "/" + Moto.LAPS, lt, 2.2f);
            audioS.Beep(880, 0.15f);
        }
        else if (type == "miss")
        {
            hud.Message("¡BOYA FALLADA!", "+2 segundos", 1.8f, "#ff7a5a");
            audioS.Beep(220, 0.3f);
            input.Vibrar("both", 0.6f, 120);
        }
        else if (type == "gate")
        {
            audioS.Beep(1320, 0.06f, 0.1f);
            input.Vibrar("both", 0.2f, 30);
        }
        else if (type == "finish")
        {
            int pos = crafts.Count(o => o.finished);
            mode = "finished";
            hud.Message(pos == 1 ? "¡GANASTE!" : pos + "º PUESTO", Hud.Tiempo(c.finishTime), 4, pos == 1 ? "#ffe36b" : "#ffffff");
            audioS.Beep(pos == 1 ? 1046 : 660, 0.5f);
            resultsAt = now + 2.5f;
        }
    }

    void ShowResults()
    {
        if (mode != "finished") return;
        var st = Standings();
        var lines = new List<LineaPizarra>();
        for (int i = 0; i < st.Count; i++)
        {
            var c = st[i];
            string right = c.finished ? Hud.Tiempo(c.finishTime) + (c.penalty > 0 ? "  (+" + c.penalty + "s)" : "") : "en carrera";
            lines.Add(new LineaPizarra((i + 1) + ". " + c.name, c.isPlayer, right));
        }
        float best = player.lapTimes.Count > 0 ? player.lapTimes.Min() : 0;
        lines.Add(new LineaPizarra("Mejor vuelta: " + Hud.Tiempo(best)));
        hud.ShowBoard("RESULTADOS", lines, "Gatillo derecho: otra carrera\nBotón A: paseo libre");
    }

    void ResetCraftToTrack(Moto c)
    {
        int i = c.lastSafe >= 0 ? c.lastSafe : Mathf.Max(0, c.idx);
        c.Place(track.px[i], track.pz[i], Mathf.Atan2(-track.tx[i], -track.tz[i]));
        c.idx = i;
        c.stuck = 0;
        if (c == player) env.full = true;
    }

    // ---------- VR ----------
    void Recenter()
    {
        Vector3 p = U.P(camT.localPosition);
        Quaternion q = U.Q(camT.localRotation);
        float yaw = Mathf.Atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
        offYaw = -yaw;
        float c = Mathf.Cos(-yaw), s = Mathf.Sin(-yaw);
        offPos = -new Vector3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
        offset.localRotation = U.RotYXZ(0, offYaw, 0);
        offset.localPosition = U.P(offPos);
    }

    // posicion de un mando en el espacio del ojo (three.js)
    Vector3 EnOjo(Vector3 unityLocal)
    {
        Vector3 p = U.P(unityLocal);
        float c = Mathf.Cos(offYaw), s = Mathf.Sin(offYaw);
        return new Vector3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c) + offPos;
    }

    void MoverMandos()
    {
        input.Poses();
        if (vrDer != null)
        {
            vrDer.root.gameObject.SetActive(input.ConDerecho && !handlebar);
            vrDer.root.localPosition = input.PosDer; vrDer.root.localRotation = input.RotDer;
        }
        if (vrIzq != null)
        {
            vrIzq.root.gameObject.SetActive(input.ConIzquierdo && !handlebar);
            vrIzq.root.localPosition = input.PosIzq; vrIzq.root.localRotation = input.RotIzq;
        }
    }

    void AntesDeDibujar() { if (vrDer != null || vrIzq != null) MoverMandos(); }

    bool handlebar;
    bool enFoco = true;
    void OnApplicationFocus(bool f) { enFoco = f; }
    void OnApplicationPause(bool p) { enFoco = !p; }

    // ---------- bucle ----------
    void Update()
    {
        float dt = Mathf.Clamp(Time.unscaledDeltaTime, 0, 0.05f);
        now += Time.unscaledDeltaTime;
        var inp = input.Leer();

        if (recenterAt > 0 && now > recenterAt) { Recenter(); recenterAt = -1; }
        if (inp.actions.Contains("recenter")) Recenter();
        if (resultsAt > 0 && now > resultsAt) { resultsAt = -1; ShowResults(); }

        if (mode == "vrmenu" || mode == "finished")
        {
            if (mode == "vrmenu" && prevMode != null && inp.actions.Contains("menu"))
            {
                mode = prevMode;
                prevMode = null;
                hud.HideBoard();
            }
            else if (inp.actions.Contains("trigger")) { prevMode = null; StartRace(false); }
            else if (inp.actions.Contains("free")) { prevMode = null; StartRace(true); }
        }
        else
        {
            if (inp.actions.Contains("menu"))
            {
                prevMode = mode;
                mode = "vrmenu";
                hud.ShowBoard("PAUSA", new List<LineaPizarra>
                {
                    new LineaPizarra("Botón X: continuar", true), new LineaPizarra("Gatillo derecho: nueva carrera"),
                    new LineaPizarra("Botón A: paseo libre"), new LineaPizarra("B: centrar la vista"),
                }, "Pulsa el botón Meta para salir");
            }
            if (inp.actions.Contains("reset") && (mode == "race" || mode == "free" || mode == "finished")) ResetCraftToTrack(player);
        }

        bool running = enFoco && !paused;
        if (running)
        {
            Olas.time += dt;
            Olas.Sincronizar();
            Shader.SetGlobalFloat("_OT_Time", Olas.time);

            bool drivable = mode == "race" || mode == "free" || mode == "finished" || mode == "countdown";
            handlebar = false;
            if (inp.squeezeL > 0.5f && inp.squeezeR > 0.5f && input.ConIzquierdo && input.ConDerecho)
            {
                Vector3 L = EnOjo(input.PosIzq), Rr = EnOjo(input.PosDer);
                Vector3 v = Rr - L;
                float ang = Mathf.Atan2(v.z, v.x);
                float st = Mathf.Abs(ang) < 0.05f ? 0 : ang / 0.55f;
                if (!inp.stickUsed) inp.steer = U.Clamp(st, -1, 1);
                handlebar = true;
            }
            if (barDer != null) barDer.root.gameObject.SetActive(handlebar);
            if (barIzq != null) barIzq.root.gameObject.SetActive(handlebar);
            MoverMandos();
            if (vrIzq != null) vrIzq.SetGrip(0.25f + 0.75f * inp.squeezeL, 0.15f + 0.85f * inp.trigL);
            if (vrDer != null) vrDer.SetGrip(0.25f + 0.75f * inp.squeezeR, 0.15f + 0.85f * inp.trigR);
            if (barDer != null) barDer.SetGrip(1, 0.82f + 0.18f * inp.trigR);

            if (mode == "finished")
            {
                Moto.Pilotar(player, track, dt, Olas.time, 0);
                player.thrustMul = 0.62f;
                player.turboReq = false;
            }
            else if (drivable)
            {
                player.throttle = inp.throttle;
                player.brake = inp.brake;
                player.steer = inp.steer;
                player.turboReq = inp.turbo;
                player.thrustMul = 1;
            }
            else
            {
                player.throttle = player.brake = player.steer = 0;
                player.turboReq = false;
            }

            float lead = player.progress;
            foreach (var c in rivals)
            {
                if (mode == "race" || mode == "finished" || mode == "free")
                {
                    Moto.Pilotar(c, track, dt, Olas.time, lead - c.progress);
                    if (mode == "free") c.thrustMul = c.skill * 0.85f;
                    if (c.stuck > 3 || Mathf.Abs(track.Lateral(Mathf.Max(0, c.idx), c.x, c.z)) > 80) ResetCraftToTrack(c);
                }
                else
                {
                    c.throttle = mode == "countdown" && countdown < 1.2f ? 0.3f : 0;
                    c.steer = 0; c.brake = 0; c.turboReq = false;
                }
            }

            if (mode == "countdown")
            {
                countdown -= dt;
                int n = Mathf.CeilToInt(countdown);
                if (n < lastCount && n >= 1 && n <= 3)
                {
                    lastCount = n;
                    hud.Message(n.ToString(), "", 0.9f, "#ffffff");
                    SetLights(4 - n, false);
                    audioS.Beep(520, 0.2f);
                    input.Vibrar("both", 0.3f, 60);
                }
                if (countdown <= 0)
                {
                    mode = "race";
                    raceTime = 0;
                    hud.Message("¡YA!", "", 1.2f, "#6dff9a");
                    SetLights(3, true);
                    audioS.Beep(1046, 0.45f);
                    input.Vibrar("both", 0.8f, 150);
                }
            }

            // fisicas
            int steps = Mathf.Max(1, Mathf.CeilToInt(dt / (1f / 75f)));
            float h = dt / steps;
            bool hold = mode == "countdown" || mode == "menu" || mode == "vrmenu";
            for (int s = 0; s < steps; s++)
            {
                foreach (var c in crafts)
                {
                    float hx = c.x, hz = c.z, hyaw = c.yaw;
                    c.Step(h, Olas.time, terrain, colliders);
                    if (hold) { c.x = hx; c.z = hz; c.yaw = hyaw; c.vx = c.vz = 0; c.yawRate = 0; }
                }
                Moto.Colisiones(crafts);
            }
            if (mode == "race" || mode == "finished") raceTime += dt;
            bool racing = mode == "race" || mode == "finished";
            foreach (var c in crafts)
            {
                c.Track(track, raceTime, racing, OnEvent);
                if (racing && !c.finished) c.AddTurbo(dt * 0.045f);
                if (mode == "free") c.AddTurbo(dt * 0.12f);
            }
            if (player.wrongWay > 1.2f && mode == "race") hud.Message("¡SENTIDO CONTRARIO!", "Da la vuelta", 0.5f, "#ff7a5a");

            // eventos -> efectos
            Vector3 camPos = U.P(camT.position);
            foreach (var c in crafts)
            {
                foreach (var ev in c.events)
                {
                    float d = U.Hypot(c.x - camPos.x, c.z - camPos.z);
                    if (ev.type == "land" && ev.impact > 1.2f)
                    {
                        if (d < 200) spray.Salpicar(c, ev.impact);
                        if (c.isPlayer)
                        {
                            audioS.Splash(ev.impact);
                            input.Vibrar("both", Mathf.Min(1, 0.25f + ev.impact * 0.12f), 90);
                        }
                    }
                    else if (ev.type == "bump" && c.isPlayer)
                    {
                        input.Vibrar("both", Mathf.Min(1, 0.4f + ev.impact), 80);
                        audioS.Splash(ev.impact * 0.5f);
                    }
                }
                c.events.Clear();
                float dd = U.Hypot(c.x - camPos.x, c.z - camPos.z);
                spray.EmitirMoto(c, dt, c.isPlayer ? 30 : dd);
            }
            spray.Update(dt);
            wakes.Update(crafts, Olas.time);
            UpdateBuoys(dt, Olas.time);

            rumbleT -= dt;
            if (rumbleT <= 0 && player.inWater && player.speed > 4)
            {
                rumbleT = 0.12f;
                input.Vibrar("right", 0.04f + player.throttle * 0.06f + player.speed * 0.002f, 100);
            }
        }

        Visuales();

        // paneles a distancia comoda en VR
        hud.boardT.localPosition = U.P(0, 1.95f, -2.3f);
        hud.msgT.localPosition = U.P(0, 2.15f, -2.6f);

        // agua y cielo siguen a la camara; los rayos del agua conocen cada moto
        Vector3 cw = U.P(camT.position);
        ca.Seguir(cw.x, cw.z);
        ca.Motos(crafts);
        if (ca.cupula != null) ca.cupula.position = camT.position;
        Shader.SetGlobalVector("_OT_CamPos", cw);

        // HUD a 12 Hz
        hudT -= dt;
        if (hudT <= 0)
        {
            hudT = 1f / 12f;
            var st = Standings();
            int pos = st.IndexOf(player) + 1;
            var dots = new List<PuntoMapa>();
            foreach (var c in crafts) dots.Add(new PuntoMapa { x = c.x, z = c.z, color = c.color, player = c.isPlayer });
            hud.Draw(player.speed * 2.237f, player.turbo, player.turboOn, player.lap, Moto.LAPS, pos, crafts.Count,
                mode == "race" || mode == "finished" ? (player.finished ? player.finishTime : raceTime) : 0,
                mode == "free" ? "free" : "race", dots);
            dash.Draw(player.speed * 2.237f, U.Clamp(0.12f + Mathf.Abs(player.speed) / 34 * 0.7f + player.throttle * 0.18f, 0, 1),
                player.turbo, pos, crafts.Count, Mathf.Min(player.lap, Moto.LAPS), Moto.LAPS);
            reloj.Draw(pos, crafts.Count, mode == "race" ? raceTime : 0);
        }
        hud.Update(dt);

        audioS.Update_(player, rivals, camT.position, mode != "menu" && running);
    }

    void Visuales()
    {
        foreach (var c in crafts)
        {
            c.root.position = U.P(c.x, c.y, c.z);
            float k = c.isPlayer ? TILT : 1;
            c.root.rotation = U.RotYXZ(c.pitch * k, c.yaw, c.roll * k);
            if (c.bars != null) c.bars.localRotation = U.Q(U.EulerXYZ(0, -c.steerVis * 0.42f, 0));
        }
    }

    void LateUpdate()
    {
        // reflejos: una cara del cubo de entorno cada cuatro fotogramas (captura completa al saltar)
        env.Actualizar(U.P(player.x, player.y + 0.95f, player.z));
    }

    void OnDestroy() { Application.onBeforeRender -= AntesDeDibujar; }
}
