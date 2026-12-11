package com.vrvision.homeos

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Base64
import android.view.Gravity
import android.view.KeyEvent
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : AppCompatActivity() {

    private lateinit var rootLayout: FrameLayout
    private lateinit var webView: WebView
    private lateinit var browserOverlay: LinearLayout
    private lateinit var browserWebView: WebView
    private lateinit var mirrorImageView: ImageView
    private var mirrorBitmap: Bitmap? = null
    private var isBrowserOpen = false
    private val uiHandler = Handler(Looper.getMainLooper())
    private var cachedAppsJson: String? = null

    private val mirrorRunnable = object : Runnable {
        override fun run() {
            if (!isBrowserOpen) return
            updateBrowserMirror()
            uiHandler.postDelayed(this, 40) // ~25fps mirror for smooth low-overhead VR
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        hideSystemUI()

        rootLayout = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#05070d"))
        }

        webView = WebView(this)
        rootLayout.addView(
            webView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )

        setupBrowserOverlay()
        setContentView(rootLayout)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            useWideViewPort = true
            loadWithOverviewMode = true
        }

        webView.addJavascriptInterface(HomeBridge(), "HomeBridge")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (isBrowserOpen) {
                    if (browserWebView.canGoBack()) {
                        browserWebView.goBack()
                    } else {
                        closeVrBrowser()
                    }
                } else {
                    webView.evaluateJavascript("window.onRemoteKey && window.onRemoteKey('BACK');", null)
                }
            }
        })

        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupBrowserOverlay() {
        browserOverlay = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.BLACK)
            visibility = View.GONE
        }

        // Top VR control bar
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(Color.parseColor("#0f172a"))
            gravity = Gravity.CENTER_VERTICAL
            setPadding(16, 6, 16, 6)
        }

        fun makeBarBtn(label: String, onClick: () -> Unit): Button {
            return Button(this).apply {
                text = label
                textSize = 11f
                setTextColor(Color.WHITE)
                setBackgroundColor(Color.parseColor("#1e293b"))
                setPadding(18, 4, 18, 4)
                setOnClickListener { onClick() }
                val lp = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { setMargins(0, 0, 10, 0) }
                layoutParams = lp
            }
        }

        topBar.addView(makeBarBtn("🏠 VRホーム") { closeVrBrowser() })
        topBar.addView(makeBarBtn("◀ 戻る") {
            if (browserWebView.canGoBack()) browserWebView.goBack() else closeVrBrowser()
        })
        topBar.addView(makeBarBtn("🔄") { browserWebView.reload() })
        topBar.addView(makeBarBtn("DMM.co.jp") { browserWebView.loadUrl("https://www.dmm.co.jp/") })
        topBar.addView(makeBarBtn("DMM.com") { browserWebView.loadUrl("https://www.dmm.com/") })
        topBar.addView(makeBarBtn("URL入力") { showUrlDialog() })

        browserOverlay.addView(
            topBar,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        )

        // Split 2-Eye Container
        val splitRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(Color.BLACK)
        }

        browserWebView = WebView(this).apply {
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                useWideViewPort = true
                loadWithOverviewMode = true
                builtInZoomControls = true
                displayZoomControls = false
            }
            CookieManager.getInstance().setAcceptCookie(true)
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
            webViewClient = WebViewClient()
            webChromeClient = WebChromeClient()
        }

        mirrorImageView = ImageView(this).apply {
            scaleType = ImageView.ScaleType.FIT_XY
            setBackgroundColor(Color.BLACK)
        }

        val leftLp = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
            setMargins(0, 0, 2, 0)
        }
        val rightLp = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
            setMargins(2, 0, 0, 0)
        }

        splitRow.addView(browserWebView, leftLp)
        splitRow.addView(mirrorImageView, rightLp)

        browserOverlay.addView(
            splitRow,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        )

        rootLayout.addView(
            browserOverlay,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )
    }

    private fun showUrlDialog() {
        val input = EditText(this).apply {
            setText(browserWebView.url ?: "https://www.dmm.co.jp/")
            setTextColor(Color.WHITE)
            setSingleLine(true)
        }
        AlertDialog.Builder(this)
            .setTitle("URLを入力")
            .setView(input)
            .setPositiveButton("開く") { _, _ ->
                var u = input.text.toString().trim()
                if (u.isNotEmpty() && !u.startsWith("http")) u = "https://$u"
                if (u.isNotEmpty()) browserWebView.loadUrl(u)
            }
            .setNegativeButton("キャンセル", null)
            .show()
    }

    private fun openVrBrowser(url: String) {
        runOnUiThread {
            isBrowserOpen = true
            browserOverlay.visibility = View.VISIBLE
            browserWebView.loadUrl(url)
            uiHandler.removeCallbacks(mirrorRunnable)
            uiHandler.postDelayed(mirrorRunnable, 120)
        }
    }

    private fun closeVrBrowser() {
        runOnUiThread {
            isBrowserOpen = false
            uiHandler.removeCallbacks(mirrorRunnable)
            browserOverlay.visibility = View.GONE
            browserWebView.onPause()
        }
    }

    private fun updateBrowserMirror() {
        val w = browserWebView.width
        val h = browserWebView.height
        if (w <= 0 || h <= 0) return

        val bmp = mirrorBitmap?.takeIf { it.width == w && it.height == h }
            ?: Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).also { mirrorBitmap = it }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val loc = IntArray(2)
            browserWebView.getLocationInWindow(loc)
            val rect = Rect(loc[0], loc[1], loc[0] + w, loc[1] + h)
            try {
                PixelCopy.request(window, rect, bmp, { result ->
                    if (result == PixelCopy.SUCCESS && isBrowserOpen) {
                        mirrorImageView.setImageBitmap(bmp)
                    }
                }, uiHandler)
            } catch (_: Exception) {}
        } else {
            try {
                val c = Canvas(bmp)
                browserWebView.draw(c)
                mirrorImageView.setImageBitmap(bmp)
            } catch (_: Exception) {}
        }
    }

    override fun onResume() {
        super.onResume()
        hideSystemUI()
        cachedAppsJson = null
        if (isBrowserOpen) {
            browserWebView.onResume()
            uiHandler.post(mirrorRunnable)
        }
    }

    override fun onPause() {
        super.onPause()
        uiHandler.removeCallbacks(mirrorRunnable)
        if (isBrowserOpen) browserWebView.onPause()
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (isBrowserOpen) {
            when (keyCode) {
                KeyEvent.KEYCODE_DPAD_UP -> {
                    browserWebView.scrollBy(0, -180)
                    return true
                }
                KeyEvent.KEYCODE_DPAD_DOWN -> {
                    browserWebView.scrollBy(0, 180)
                    return true
                }
                KeyEvent.KEYCODE_BUTTON_B,
                KeyEvent.KEYCODE_BUTTON_START -> {
                    closeVrBrowser()
                    return true
                }
            }
            return super.onKeyDown(keyCode, event)
        }

        val action = when (keyCode) {
            KeyEvent.KEYCODE_DPAD_LEFT -> "LEFT"
            KeyEvent.KEYCODE_DPAD_RIGHT -> "RIGHT"
            KeyEvent.KEYCODE_DPAD_UP -> "UP"
            KeyEvent.KEYCODE_DPAD_DOWN -> "DOWN"
            KeyEvent.KEYCODE_DPAD_CENTER,
            KeyEvent.KEYCODE_ENTER,
            KeyEvent.KEYCODE_NUMPAD_ENTER,
            KeyEvent.KEYCODE_BUTTON_A,
            KeyEvent.KEYCODE_BUTTON_SELECT -> "OK"
            KeyEvent.KEYCODE_BUTTON_B,
            KeyEvent.KEYCODE_BUTTON_START,
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
            KeyEvent.KEYCODE_HEADSETHOOK -> "RECENTER"
            KeyEvent.KEYCODE_BUTTON_L1,
            KeyEvent.KEYCODE_PAGE_UP -> "PAGE_PREV"
            KeyEvent.KEYCODE_BUTTON_R1,
            KeyEvent.KEYCODE_PAGE_DOWN -> "PAGE_NEXT"
            KeyEvent.KEYCODE_BUTTON_Y -> "TOGGLE_VR"
            KeyEvent.KEYCODE_BUTTON_X -> "TOGGLE_PIN"
            else -> null
        }

        if (action != null) {
            webView.evaluateJavascript("window.onRemoteKey && window.onRemoteKey('$action');", null)
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    private fun hideSystemUI() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).let { controller ->
            controller.hide(WindowInsetsCompat.Type.systemBars())
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
    }

    private fun drawableToBase64(drawable: Drawable): String {
        val size = 96
        val bmp = if (drawable is BitmapDrawable && drawable.bitmap != null) {
            Bitmap.createScaledBitmap(drawable.bitmap, size, size, true)
        } else {
            val b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(b)
            drawable.setBounds(0, 0, size, size)
            drawable.draw(canvas)
            b
        }
        val out = ByteArrayOutputStream()
        bmp.compress(Bitmap.CompressFormat.PNG, 85, out)
        val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        return "data:image/png;base64,$b64"
    }

    inner class HomeBridge {
        @JavascriptInterface
        fun openVrBrowser(url: String) {
            this@MainActivity.openVrBrowser(url)
        }

        @JavascriptInterface
        fun getInstalledApps(): String {
            cachedAppsJson?.let { return it }

            val pm = packageManager
            val mainIntent = Intent(Intent.ACTION_MAIN, null).apply {
                addCategory(Intent.CATEGORY_LAUNCHER)
            }
            val resolveInfos = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.queryIntentActivities(mainIntent, PackageManager.ResolveInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.queryIntentActivities(mainIntent, 0)
            }

            val arr = JSONArray()
            val seen = HashSet<String>()

            val sorted = resolveInfos.sortedBy {
                it.loadLabel(pm).toString().lowercase(Locale.getDefault())
            }

            for (ri in sorted) {
                val pkg = ri.activityInfo?.packageName ?: continue
                if (pkg == packageName || seen.contains(pkg)) continue
                seen.add(pkg)

                val label = ri.loadLabel(pm).toString()
                val iconData = try {
                    drawableToBase64(ri.loadIcon(pm))
                } catch (_: Exception) {
                    ""
                }

                val obj = JSONObject().apply {
                    put("name", label)
                    put("packageName", pkg)
                    put("icon", iconData)
                }
                arr.put(obj)
            }

            val result = arr.toString()
            cachedAppsJson = result
            return result
        }

        @JavascriptInterface
        fun launchApp(packageName: String): Boolean {
            return try {
                val launchIntent = this@MainActivity.packageManager.getLaunchIntentForPackage(packageName)
                if (launchIntent != null) {
                    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    startActivity(launchIntent)
                    true
                } else {
                    runOnUiThread {
                        Toast.makeText(this@MainActivity, "起動できません: $packageName", Toast.LENGTH_SHORT).show()
                    }
                    false
                }
            } catch (e: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun openHomeSettings() {
            try {
                startActivity(Intent(Settings.ACTION_HOME_SETTINGS).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                })
            } catch (_: Exception) {
                startActivity(Intent(Settings.ACTION_SETTINGS).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                })
            }
        }

        @JavascriptInterface
        fun openSystemSettings() {
            startActivity(Intent(Settings.ACTION_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            })
        }

        @JavascriptInterface
        fun getDeviceStatus(): String {
            val batteryIntent = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            val level = batteryIntent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
            val scale = batteryIntent?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
            val pct = if (level >= 0 && scale > 0) (level * 100) / scale else -1
            val status = batteryIntent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
            val charging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
                status == BatteryManager.BATTERY_STATUS_FULL

            val timeStr = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())

            return JSONObject().apply {
                put("battery", pct)
                put("charging", charging)
                put("time", timeStr)
            }.toString()
        }
    }
}
