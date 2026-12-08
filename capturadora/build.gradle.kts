plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.gaby.capturadora"
    compileSdk = 34
    ndkVersion = "27.2.12479018"

    defaultConfig {
        applicationId = "com.gaby.capturadora"
        minSdk = 29
        targetSdk = 34
        versionCode = 4
        versionName = "1.3"

        ndk {
            // 4K60 necesita un celular de 64 bits; armeabi-v7a queda para equipos viejos (1080p).
            abiFilters += listOf("arm64-v8a", "armeabi-v7a")
        }
        externalNativeBuild {
            cmake {
                arguments += listOf("-DANDROID_STL=c++_static", "-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON")
            }
        }
    }

    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.22.1"
        }
    }

    // Dos versiones del mismo codigo:
    //  - phone: celulares y tablets Android.
    //  - quest: Meta Quest (Horizon OS). Ventana flotante 16:9, textos para el visor y se
    //    instala junto a la de celular sin reemplazarla.
    flavorDimensions += "device"
    productFlavors {
        create("phone") {
            dimension = "device"
            buildConfigField("boolean", "QUEST", "false")
            manifestPlaceholders["appLabel"] = "Capturadora 4K"
        }
        create("quest") {
            dimension = "device"
            applicationIdSuffix = ".quest"
            versionNameSuffix = "-quest"
            buildConfigField("boolean", "QUEST", "true")
            manifestPlaceholders["appLabel"] = "Capturadora 4K Quest"
        }
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }

    // Pruebas con Robolectric: gradle :capturadora:testPhoneDebugUnitTest :capturadora:testQuestDebugUnitTest
    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            all {
                it.systemProperty(
                    "robolectric.dependency.repo.url",
                    "https://maven-central.storage-download.googleapis.com/maven2",
                )
            }
        }
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.13")
}
