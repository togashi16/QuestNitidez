// Ajustes de importacion de las texturas exportadas del juego web.
// El nombre del archivo dice como usarla: tex_<id>_<s|l><r|c|m>  (s = color sRGB, l = datos lineales;
// r = repetir, c = recortar, m = espejo). Las fuentes de los lienzos son mascaras de alfa sin mipmaps.
using System.IO;
using UnityEditor;
using UnityEngine;

public class ImportarTexturas : AssetPostprocessor
{
    void OnPreprocessTexture()
    {
        string ruta = assetPath.Replace('\\', '/');
        if (!ruta.Contains("/Resources/OlaTurbo/")) return;
        var imp = (TextureImporter)assetImporter;
        string nombre = Path.GetFileNameWithoutExtension(ruta);
        imp.textureType = TextureImporterType.Default;
        imp.isReadable = false;
        imp.maxTextureSize = 4096;
        imp.npotScale = TextureImporterNPOTScale.None;
        if (ruta.Contains("/Fuentes/"))
        {
            imp.sRGBTexture = false;
            imp.alphaSource = TextureImporterAlphaSource.FromInput;
            imp.alphaIsTransparency = false;
            imp.mipmapEnabled = false;
            imp.wrapMode = TextureWrapMode.Clamp;
            imp.filterMode = FilterMode.Bilinear;
            imp.textureCompression = TextureImporterCompression.Uncompressed;
            var a = imp.GetPlatformTextureSettings("Android");
            a.overridden = true;
            a.maxTextureSize = 4096;
            a.format = TextureImporterFormat.Alpha8;
            imp.SetPlatformTextureSettings(a);
            return;
        }
        string[] partes = nombre.Split('_');
        if (partes.Length < 3 || partes[0] != "tex" || partes[2].Length < 2) return;
        char espacio = partes[2][0], envolver = partes[2][1];
        imp.sRGBTexture = espacio == 's';
        imp.alphaSource = TextureImporterAlphaSource.FromInput;
        imp.alphaIsTransparency = false;
        imp.mipmapEnabled = true;
        imp.mipmapFilter = TextureImporterMipFilter.BoxFilter;
        imp.wrapMode = envolver == 'r' ? TextureWrapMode.Repeat : envolver == 'm' ? TextureWrapMode.Mirror : TextureWrapMode.Clamp;
        imp.filterMode = FilterMode.Trilinear;
        imp.anisoLevel = 8;
        imp.textureCompression = TextureImporterCompression.CompressedHQ;
        var p = imp.GetPlatformTextureSettings("Android");
        p.overridden = true;
        p.maxTextureSize = 4096;
        p.format = TextureImporterFormat.ASTC_4x4;
        p.compressionQuality = 100;
        imp.SetPlatformTextureSettings(p);
    }
}
