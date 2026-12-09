plugins {
    id("com.android.application")
}

android {
    namespace = "com.olaturbo.vr"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.olaturbo.vr"
        minSdk = 29
        targetSdk = 32
        versionCode = 1
        versionName = "1.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // el juego WebXR (carpeta jetski-vr/) va dentro del APK tal cual, sin copiarlo
    sourceSets {
        getByName("main") {
            assets.srcDirs("../jetski-vr")
        }
    }
}
