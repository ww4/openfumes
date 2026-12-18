// The OpenFumes app for Android: a Trusted Web Activity that opens the web app full screen in the phone's browser.
// It holds no code of its own, so a change to the web app reaches it without a new release. README.md beside this.

plugins {
    id("com.android.application")
}

// The address the app opens. It must serve /.well-known/assetlinks.json naming this app's signing certificate,
// or the browser shows its address bar.
val appHost = "app.openfumes.org"

android {
    namespace = "org.openfumes.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "org.openfumes.app"
        minSdk = 24
        targetSdk = 36
        // Raise versionCode for every release. Zapstore refuses one that is not higher than the last.
        versionCode = 2
        versionName = "0.1.1-beta"
        manifestPlaceholders["appHost"] = appHost
        // The site this app belongs to; the site's assetlinks.json says the same of the app.
        resValue(
            "string", "asset_statements",
            """[{\"relation\": [\"delegate_permission/common.handle_all_urls\"], \"target\": {\"namespace\": \"web\", \"site\": \"https://$appHost\"}}]""",
        )
    }

    buildTypes {
        release {
            // Left unsigned. Whoever holds the signing key signs it; the key never comes near this repository.
            isMinifyEnabled = false
        }
    }

    buildFeatures {
        resValues = true
    }

    // Google's dependency report is encrypted for Google Play only, and this app is not published there.
    dependenciesInfo {
        includeInApk = false
        includeInBundle = false
    }
}

dependencies {
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0")
}
