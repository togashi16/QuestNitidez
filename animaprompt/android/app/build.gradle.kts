plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.chaquo.python")
}

// Carpeta animaprompt/ (el programa de PC): de ahí salen el código Python y la interfaz web,
// así que la app del teléfono es el mismo programa.
val animaDir: File = rootProject.projectDir.parentFile
val genDir: File = layout.buildDirectory.dir("generated/anima").get().asFile
val genPython = File(genDir, "python")
val genAssets = File(genDir, "assets")
val genReqs = File(genDir, "requirements-android.txt")

val syncAnimaPython by tasks.registering(Sync::class) {
    from(File(animaDir, "app")) {
        into("app")
        exclude("**/__pycache__/**", "**/*.pyc")
    }
    into(genPython)
}

val syncAnimaAssets by tasks.registering(Sync::class) {
    from(File(animaDir, "web")) { into("web") }
    from(File(animaDir, "workflows")) { into("workflows") }
    into(genAssets)
}

// Lista de paquetes con la ruta absoluta del sustituto de jiter (pip la resuelve junto al resto).
// Chaquopy la lee al configurar, así que se escribe aquí mismo.
genReqs.parentFile.mkdirs()
genReqs.writeText(
    file("requirements-android.txt").readText() + "\njiter @ " +
        "file://" + File(rootProject.projectDir, "shims/jiter").absolutePath + "\n"
)

tasks.named("preBuild") { dependsOn(syncAnimaPython, syncAnimaAssets) }
tasks.configureEach {
    if (name.contains("Python", ignoreCase = false) && name != "syncAnimaPython") {
        dependsOn(syncAnimaPython)
    }
}

// Firma: con las variables ANIMA_KEYSTORE* (secreto del repositorio) todas las versiones llevan
// la misma firma y se pueden actualizar sin desinstalar. Sin ellas se usa la firma de depuración.
val keystorePath: String? = System.getenv("ANIMA_KEYSTORE")?.takeIf { it.isNotBlank() && File(it).exists() }

android {
    namespace = "com.animaprompt.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.animaprompt.app"
        minSdk = 29
        targetSdk = 34
        versionCode = (System.getenv("ANIMA_VERSION_CODE") ?: "1").toInt()
        versionName = "1.0." + (System.getenv("ANIMA_VERSION_CODE") ?: "0")
    }

    // Un APK por tipo de procesador (Chaquopy lo pide así en vez de «splits»):
    // arm64 para los celulares y x86_64 para el emulador.
    flavorDimensions += "abi"
    productFlavors {
        create("arm64") {
            dimension = "abi"
            ndk { abiFilters += "arm64-v8a" }
        }
        create("x86_64") {
            dimension = "abi"
            ndk { abiFilters += "x86_64" }
        }
    }

    signingConfigs {
        create("anima") {
            if (keystorePath != null) {
                storeFile = File(keystorePath)
                storePassword = System.getenv("ANIMA_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANIMA_KEY_ALIAS") ?: "animaprompt"
                keyPassword = System.getenv("ANIMA_KEY_PASSWORD") ?: System.getenv("ANIMA_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (keystorePath != null) signingConfigs.getByName("anima")
            else signingConfigs.getByName("debug")
        }
    }

    sourceSets["main"].assets.srcDir(genAssets)
    // ffmpeg compilado para Android (ffmpeg/build_ffmpeg.sh) va como libffmpeg.so para que el
    // sistema lo instale en la carpeta de bibliotecas, desde donde se puede ejecutar.
    sourceSets["main"].jniLibs.srcDir(File(rootProject.projectDir, "ffmpeg/out/jniLibs"))

    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }
}

chaquopy {
    defaultConfig {
        version = "3.12"
        System.getenv("ANIMA_BUILD_PYTHON")?.takeIf { it.isNotBlank() }?.let { buildPython(it) }
        pip {
            install("-r", genReqs.absolutePath)
        }
    }
    sourceSets {
        getByName("main") {
            srcDir(genPython)
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-ktx:1.9.3")
}
