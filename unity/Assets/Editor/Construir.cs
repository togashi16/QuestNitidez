// Compilacion por linea de ordenes (GitHub Actions / GameCI):
//   unity -batchmode -projectPath unity -executeMethod Construir.Apk -quit
// Deja el proyecto listo para Meta Quest (Android, IL2CPP ARM64, Vulkan, OpenXR) y genera
// Builds/Android/OlaTurboVR.apk. Todo se configura aqui para no depender de ajustes guardados a mano.
using System;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEditor.XR.Management;
using UnityEditor.XR.Management.Metadata;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;
using UnityEngine.XR.Management;
using UnityEngine.XR.OpenXR;
using UnityEditor.XR.OpenXR.Features;

public static class Construir
{
    const string Escena = "Assets/Escenas/OlaTurbo.unity";

    [MenuItem("Ola Turbo/Configurar proyecto")]
    public static void Configurar()
    {
        EditorUserBuildSettings.SwitchActiveBuildTarget(BuildTargetGroup.Android, BuildTarget.Android);
        Jugador();
        Calidad();
        XR();
        CrearEscena();
        AssetDatabase.SaveAssets();
    }

    [MenuItem("Ola Turbo/Compilar APK")]
    public static void Apk()
    {
        try
        {
            Configurar();
            // GameCI pasa la ruta de salida con -customBuildPath
            string salida = Argumento("-customBuildPath");
            if (string.IsNullOrEmpty(salida)) salida = Environment.GetEnvironmentVariable("OLATURBO_APK");
            if (string.IsNullOrEmpty(salida)) salida = "Builds/Android/OlaTurboVR.apk";
            if (Directory.Exists(salida) || !salida.EndsWith(".apk")) salida = Path.Combine(salida, "OlaTurboVR.apk");
            Debug.Log("APK de salida: " + salida);
            Directory.CreateDirectory(Path.GetDirectoryName(salida));
            EditorUserBuildSettings.buildAppBundle = false;
            var op = new BuildPlayerOptions
            {
                scenes = new[] { Escena },
                locationPathName = salida,
                target = BuildTarget.Android,
                targetGroup = BuildTargetGroup.Android,
                options = BuildOptions.None,
            };
            BuildReport r = BuildPipeline.BuildPlayer(op);
            Debug.Log("Resultado de la compilacion: " + r.summary.result + " (" + r.summary.totalSize / 1048576 + " MB, " + r.summary.totalErrors + " errores)");
            foreach (var paso in r.steps)
                foreach (var m in paso.messages)
                    if (m.type == LogType.Error || m.type == LogType.Exception) Debug.LogError("[compilacion] " + m.content);
            if (r.summary.result != BuildResult.Succeeded)
            {
                if (Application.isBatchMode) EditorApplication.Exit(1);
                return;
            }
            if (Application.isBatchMode) EditorApplication.Exit(0);
        }
        catch (Exception e)
        {
            Debug.LogError("Error al compilar: " + e);
            if (Application.isBatchMode) EditorApplication.Exit(1);
        }
    }

    static string Argumento(string nombre)
    {
        var a = Environment.GetCommandLineArgs();
        for (int i = 0; i < a.Length - 1; i++) if (a[i] == nombre) return a[i + 1];
        return null;
    }

    static void Jugador()
    {
        var android = NamedBuildTarget.Android;
        PlayerSettings.companyName = "QuestNitidez";
        PlayerSettings.productName = "Ola Turbo VR";
        PlayerSettings.SetApplicationIdentifier(android, "com.questnitidez.olaturbo.unity");
        PlayerSettings.bundleVersion = "1.0";
        PlayerSettings.Android.bundleVersionCode = 1;
        PlayerSettings.SetScriptingBackend(android, ScriptingImplementation.IL2CPP);
        PlayerSettings.SetManagedStrippingLevel(android, ManagedStrippingLevel.Minimal);
        PlayerSettings.Android.targetArchitectures = AndroidArchitecture.ARM64;
        PlayerSettings.Android.minSdkVersion = (AndroidSdkVersions)32;
        PlayerSettings.Android.targetSdkVersion = AndroidSdkVersions.AndroidApiLevelAuto;
        PlayerSettings.Android.applicationEntry = AndroidApplicationEntry.Activity;
        PlayerSettings.colorSpace = ColorSpace.Linear;
        PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.Android, false);
        PlayerSettings.SetGraphicsAPIs(BuildTarget.Android, new[] { GraphicsDeviceType.Vulkan });
        PlayerSettings.defaultInterfaceOrientation = UIOrientation.LandscapeLeft;
        PlayerSettings.Android.startInFullscreen = true;
        PlayerSettings.Android.renderOutsideSafeArea = true;
        PlayerSettings.MTRendering = true;
        PlayerSettings.stripEngineCode = false;
        // entrada: el juego usa UnityEngine.XR.InputDevices; se dejan activos los dos sistemas
        // para que las validaciones de OpenXR (que piden el Input System) no fallen
        var ajustes = AssetDatabase.LoadAllAssetsAtPath("ProjectSettings/ProjectSettings.asset");
        if (ajustes != null && ajustes.Length > 0)
        {
            var so = new SerializedObject(ajustes[0]);
            var p = so.FindProperty("activeInputHandler");
            if (p != null && p.intValue != 2) { p.intValue = 2; so.ApplyModifiedPropertiesWithoutUndo(); }
        }
    }

    static void Calidad()
    {
        // un solo nivel de calidad para Android (sombras solo alrededor del jugador, como en la web)
        string[] nombres = QualitySettings.names;
        for (int i = 0; i < nombres.Length; i++)
        {
            QualitySettings.SetQualityLevel(i, false);
            QualitySettings.shadows = ShadowQuality.All;
            QualitySettings.shadowResolution = ShadowResolution.Medium;
            QualitySettings.shadowProjection = ShadowProjection.StableFit;
            QualitySettings.shadowDistance = 9f;
            QualitySettings.shadowCascades = 1;
            QualitySettings.antiAliasing = 4;
            QualitySettings.pixelLightCount = 1;
            QualitySettings.anisotropicFiltering = AnisotropicFiltering.Enable;
            QualitySettings.globalTextureMipmapLimit = 0;
            QualitySettings.vSyncCount = 0;
            QualitySettings.lodBias = 1f;
            QualitySettings.skinWeights = SkinWeights.FourBones;
            QualitySettings.softParticles = false;
            QualitySettings.realtimeReflectionProbes = false;
            QualitySettings.billboardsFaceCameraPosition = false;
        }
        int nivel = Mathf.Max(0, nombres.Length - 1);
        QualitySettings.SetQualityLevel(nivel, false);
        // el nivel por defecto de Android
        var qs = AssetDatabase.LoadAllAssetsAtPath("ProjectSettings/QualitySettings.asset");
        if (qs != null && qs.Length > 0)
        {
            var so = new SerializedObject(qs[0]);
            var def = so.FindProperty("m_PerPlatformDefaultQuality");
            if (def != null)
                for (int i = 0; i < def.arraySize; i++)
                {
                    var e = def.GetArrayElementAtIndex(i);
                    var k = e.FindPropertyRelative("first");
                    var v = e.FindPropertyRelative("second");
                    if (k != null && v != null && k.stringValue == "Android") v.intValue = nivel;
                }
            so.ApplyModifiedPropertiesWithoutUndo();
        }
    }

    static void XR()
    {
        const string carpeta = "Assets/XR";
        if (!AssetDatabase.IsValidFolder(carpeta)) AssetDatabase.CreateFolder("Assets", "XR");
        XRGeneralSettingsPerBuildTarget porDestino;
        EditorBuildSettings.TryGetConfigObject(XRGeneralSettings.k_SettingsKey, out porDestino);
        if (porDestino == null)
        {
            string ruta = carpeta + "/XRGeneralSettingsPerBuildTarget.asset";
            porDestino = AssetDatabase.LoadAssetAtPath<XRGeneralSettingsPerBuildTarget>(ruta);
            if (porDestino == null)
            {
                porDestino = ScriptableObject.CreateInstance<XRGeneralSettingsPerBuildTarget>();
                AssetDatabase.CreateAsset(porDestino, ruta);
            }
            EditorBuildSettings.AddConfigObject(XRGeneralSettings.k_SettingsKey, porDestino, true);
        }
        string rutaAsset = AssetDatabase.GetAssetPath(porDestino);
        var general = porDestino.SettingsForBuildTarget(BuildTargetGroup.Android);
        if (general == null)
        {
            general = ScriptableObject.CreateInstance<XRGeneralSettings>();
            general.name = "Android Settings";
            porDestino.SetSettingsForBuildTarget(BuildTargetGroup.Android, general);
            AssetDatabase.AddObjectToAsset(general, rutaAsset);
        }
        if (general.Manager == null)
        {
            var mgr = ScriptableObject.CreateInstance<XRManagerSettings>();
            mgr.name = "Android Providers";
            general.Manager = mgr;
            AssetDatabase.AddObjectToAsset(mgr, rutaAsset);
        }
        EditorUtility.SetDirty(general);
        EditorUtility.SetDirty(porDestino);
        AssetDatabase.SaveAssets();
        bool ok = XRPackageMetadataStore.AssignLoader(general.Manager, "UnityEngine.XR.OpenXR.OpenXRLoader", BuildTargetGroup.Android);
        Debug.Log("Cargador OpenXR asignado: " + ok + " (" + general.Manager.activeLoaders.Count + " activos)");
        EditorUtility.SetDirty(general.Manager);
        AssetDatabase.SaveAssets();

        // caracteristicas de OpenXR para Quest
        FeatureHelpers.RefreshFeatures(BuildTargetGroup.Android);
        var oxr = OpenXRSettings.GetSettingsForBuildTargetGroup(BuildTargetGroup.Android);
        if (oxr == null) throw new Exception("No hay ajustes de OpenXR para Android");
        oxr.renderMode = OpenXRSettings.RenderMode.SinglePassInstanced;
        string[] activar =
        {
            "MetaQuestFeature", "OculusTouchControllerProfile", "MetaQuestTouchPlusControllerProfile", "MetaQuestTouchProControllerProfile",
        };
        foreach (var f in oxr.GetFeatures())
        {
            string n = f.GetType().Name;
            if (activar.Contains(n)) { f.enabled = true; EditorUtility.SetDirty(f); Debug.Log("OpenXR: activada " + n); }
        }
        EditorUtility.SetDirty(oxr);
        AssetDatabase.SaveAssets();
    }

    static void CrearEscena()
    {
        if (!AssetDatabase.IsValidFolder("Assets/Escenas")) AssetDatabase.CreateFolder("Assets", "Escenas");
        var escena = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        // sol con sombras suaves (el juego lo orienta y ajusta al arrancar)
        var sol = new GameObject("Sol");
        var luz = sol.AddComponent<Light>();
        luz.type = LightType.Directional;
        luz.shadows = LightShadows.Soft;
        luz.intensity = 1f;
        sol.transform.rotation = Quaternion.Euler(40f, 150f, 0f);
        RenderSettings.sun = luz;
        RenderSettings.ambientMode = AmbientMode.Flat;
        RenderSettings.ambientLight = Color.black;
        RenderSettings.skybox = null;
        RenderSettings.fog = false;
        var cam = new GameObject("Camara");
        cam.tag = "MainCamera";
        var c = cam.AddComponent<Camera>();
        c.clearFlags = CameraClearFlags.SolidColor;
        c.backgroundColor = new Color(0.77f, 0.86f, 0.92f);
        c.nearClipPlane = 0.05f;
        c.farClipPlane = 9000f;
        cam.AddComponent<AudioListener>();
        var juego = new GameObject("Juego");
        juego.AddComponent<Juego>();
        EditorSceneManager.SaveScene(escena, Escena);
        EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(Escena, true) };
    }
}
