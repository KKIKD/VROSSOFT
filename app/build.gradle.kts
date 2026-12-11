plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.vrvision.homeos"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.vrvision.homeos"
        minSdk = 24
        targetSdk = 34
        versionCode = 10
        versionName = "1.4.0"
    }

    flavorDimensions += "device"
    productFlavors {
        create("mobile") {
            dimension = "device"
            applicationId = "com.vrvision.homeos"
            resValue("string", "app_name", "VR Home OS")
        }
        create("pico4") {
            dimension = "device"
            applicationId = "com.vrvision.homeos.pico4"
            resValue("string", "app_name", "VR Home OS (PICO 4)")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    signingConfigs {
        getByName("debug") {
            storeFile = file("vrhome-signing.jks")
            storePassword = "vrhome123"
            keyAlias = "vrhome"
            keyPassword = "vrhome123"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.11.0")
}
