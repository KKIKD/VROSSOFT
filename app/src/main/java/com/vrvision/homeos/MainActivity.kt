package com.vrvision.homeos

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ContentValues
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.provider.Settings
import android.util.Base64
import android.view.Gravity
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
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
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    private lateinit var rootLayout: FrameLayout
    private lateinit var webView: WebView
    private lateinit var browserOverlay: LinearLayout
    private lateinit var browserWebView: WebView
    private lateinit var mirrorImageView: ImageView
    private lateinit var playerWebView: WebView
    private lateinit var videoServer: LocalVideoServer

    private var mirrorBitmap: Bitmap? = null
    private var isBrowserOpen = false
    private var isPlayerOpen = false
    private val uiHandler = Handler(Looper.getMainLooper())
    private var cachedAppsJson: String? = null

    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var nativePickMode = false

    private var pendingPickedUrl: String? = null
    private var pendingPickedName: String? = null
    private var currentVideoUri: Uri? = null
    private var currentVideoName: String = "video.mp4"
    private var videoVersion: Long = 0

    private val filePickerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val uri: Uri? = if (result.resultCode == Activity.RESULT_OK) result.data?.data else null

        if (nativePickMode) {
            nativePickMode = false
            if (uri != null) {
                try {
                    contentResolver.takePersistableUriPermission(
                        uri,
                        Intent.FLAG_GRANT_READ_URI_PERMISSION
                    )
                } catch (_: Exception) {}

                val name = queryDisplayName(uri) ?: "video.mp4"
                currentVideoUri = uri
                currentVideoName = name
                videoVersion++
                pendingPickedUrl = "https://appassets.androidplatform.net/local-video?v=$videoVersion"
                pendingPickedName = name
                dispatchPendingPickedVideo()
            }
            return@registerForActivityResult
        }

        val uris: Array<Uri>? = if (uri != null) {
            arrayOf(uri)
        } else if (result.resultCode == Activity.RESULT_OK) {
            WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        } else {
            null
        }
        filePathCallback?.onReceiveValue(uris)
        filePathCallback = null
    }

    private val mirrorRunnable = object : Runnable {
        override fun run() {
            if (!isBrowserOpen) return
            updateBrowserMirror()
            uiHandler.postDelayed(this, 40)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        hideSystemUI()

        videoServer = LocalVideoServer()
        videoServer.start()

        rootLayout = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#05070d"))
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        // 1. VR Home OS WebView
        webView = WebView(this).apply {
            isFocusable = true
            isFocusableInTouchMode = true
            requestFocus()
        }
        rootLayout.addView(
            webView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )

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

        // 2. Built-in 2-Eye VR Browser Overlay (DMM etc.)
        setupBrowserOverlay()

        // 3. Built-in VR Video Player WebView
        setupPlayerWebView(assetLoader)

        setContentView(rootLayout)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    isPlayerOpen -> closeVrPlayer()
                    isBrowserOpen -> {
                        if (browserWebView.canGoBack()) browserWebView.goBack() else closeVrBrowser()
                    }
                    else -> webView.evaluateJavascript("window.onRemoteKey && window.onRemoteKey('BACK');", null)
                }
            }
        })

        val isPico4 = BuildConfig.FLAVOR == "pico4"
        val homeUrl = if (isPico4) {
            "https://appassets.androidplatform.net/assets/www/index.html?pico=1"
        } else {
            "https://appassets.androidplatform.net/assets/www/index.html"
        }
        webView.loadUrl(homeUrl)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupPlayerWebView(assetLoader: WebViewAssetLoader) {
        playerWebView = WebView(this).apply {
            visibility = View.GONE
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = true
                allowContentAccess = true
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                useWideViewPort = true
                loadWithOverviewMode = true
            }
            addJavascriptInterface(PlayerBridge(), "AndroidBridge")
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    val path = request.url?.path ?: ""
                    if (path == "/local-video") {
                        return handleLocalVideoRequest(request)
                    }
                    return assetLoader.shouldInterceptRequest(request.url)
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView,
                    filePathCallback: ValueCallback<Array<Uri>>,
                    fileChooserParams: FileChooserParams
                ): Boolean {
                    this@MainActivity.filePathCallback?.onReceiveValue(null)
                    this@MainActivity.filePathCallback = filePathCallback
                    nativePickMode = false
                    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                    return try {
                        filePickerLauncher.launch(Intent.createChooser(intent, "ファイルを選択"))
                        true
                    } catch (_: Exception) {
                        this@MainActivity.filePathCallback = null
                        false
                    }
                }
            }
        }
        rootLayout.addView(
            playerWebView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )
    }

    private fun openVrPlayer(autoPick: Boolean) {
        runOnUiThread {
            if (isBrowserOpen) closeVrBrowser()
            isPlayerOpen = true
            playerWebView.visibility = View.VISIBLE
            playerWebView.isFocusable = true
            playerWebView.isFocusableInTouchMode = true
            playerWebView.requestFocus()
            playerWebView.onResume()
            val isPico4 = BuildConfig.FLAVOR == "pico4"
            val base = "https://appassets.androidplatform.net/assets/www/player/index.html"
            val params = mutableListOf<String>()
            if (autoPick) params.add("autopick=1")
            if (isPico4) params.add("pico=1")
            val url = if (params.isEmpty()) base else "$base?${params.joinToString("&")}"
            playerWebView.loadUrl(url)
        }
    }

    private fun closeVrPlayer() {
        runOnUiThread {
            isPlayerOpen = false
            playerWebView.loadUrl("about:blank")
            playerWebView.onPause()
            playerWebView.visibility = View.GONE
            webView.requestFocus()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupBrowserOverlay() {
        browserOverlay = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.BLACK)
            visibility = View.GONE
        }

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
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { setMargins(0, 0, 10, 0) }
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
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val u = request?.url?.toString() ?: return false
                    return !(u.startsWith("http://") || u.startsWith("https://"))
                }
            }
            webChromeClient = WebChromeClient()
        }

        mirrorImageView = ImageView(this).apply {
            scaleType = ImageView.ScaleType.FIT_XY
            setBackgroundColor(Color.BLACK)
        }

        val isPico4 = BuildConfig.FLAVOR == "pico4"
        if (isPico4) {
            mirrorImageView.visibility = View.GONE
        }

        splitRow.addView(
            browserWebView,
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                setMargins(0, 0, if (isPico4) 0 else 2, 0)
            }
        )
        splitRow.addView(
            mirrorImageView,
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                setMargins(2, 0, 0, 0)
            }
        )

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
            if (isPlayerOpen) closeVrPlayer()
            isBrowserOpen = true
            browserOverlay.visibility = View.VISIBLE
            browserWebView.onResume()
            browserWebView.loadUrl(url)
            if (BuildConfig.FLAVOR != "pico4") {
                uiHandler.removeCallbacks(mirrorRunnable)
                uiHandler.postDelayed(mirrorRunnable, 120)
            }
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
                        mirrorImageView.invalidate()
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

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            hideSystemUI()
        }
    }

    private fun dispatchPendingPickedVideo() {
        val url = pendingPickedUrl ?: return
        val name = pendingPickedName ?: return
        pendingPickedUrl = null
        pendingPickedName = null
        val jsonUrl = JSONObject.quote(url)
        val jsonName = JSONObject.quote(name)
        uiHandler.postDelayed({
            if (isPlayerOpen) {
                playerWebView.onResume()
                playerWebView.evaluateJavascript(
                    "window.onNativeVideoPicked && window.onNativeVideoPicked($jsonUrl, $jsonName);",
                    null
                )
            }
        }, 120)
    }

    private fun handleLocalVideoRequest(request: WebResourceRequest): WebResourceResponse? {
        val uri = currentVideoUri ?: return null
        val mime = guessVideoMime(currentVideoName)
        val rangeHeader = request.requestHeaders?.entries
            ?.firstOrNull { it.key.equals("Range", ignoreCase = true) }
            ?.value

        return try {
            val afd = contentResolver.openAssetFileDescriptor(uri, "r")
            if (afd == null) {
                val stream = contentResolver.openInputStream(uri) ?: return null
                val headers = mapOf(
                    "Access-Control-Allow-Origin" to "*",
                    "Accept-Ranges" to "bytes"
                )
                return WebResourceResponse(mime, null, 200, "OK", headers, stream)
            }

            val totalSize = afd.length.let { len ->
                if (len > 0) len else afd.parcelFileDescriptor.statSize
            }

            if (totalSize <= 0) {
                val fis = FileInputStream(afd.fileDescriptor)
                val headers = mapOf("Access-Control-Allow-Origin" to "*")
                return WebResourceResponse(mime, null, 200, "OK", headers, object : java.io.InputStream() {
                    override fun read(): Int = fis.read()
                    override fun read(b: ByteArray, off: Int, len: Int): Int = fis.read(b, off, len)
                    override fun close() {
                        try { fis.close() } catch (_: Exception) {}
                        try { afd.close() } catch (_: Exception) {}
                    }
                })
            }

            var start = 0L
            var end = totalSize - 1
            var isPartial = false

            if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
                isPartial = true
                val spec = rangeHeader.removePrefix("bytes=").split(",")[0].trim().split("-")
                val startStr = spec.getOrNull(0)?.trim() ?: ""
                val endStr = spec.getOrNull(1)?.trim() ?: ""
                if (startStr.isEmpty() && endStr.isNotEmpty()) {
                    val suffix = endStr.toLongOrNull() ?: 0L
                    start = maxOf(0L, totalSize - suffix)
                    end = totalSize - 1
                } else {
                    start = startStr.toLongOrNull() ?: 0L
                    val reqEnd = endStr.toLongOrNull()
                    if (reqEnd != null && reqEnd < totalSize) {
                        end = reqEnd
                    }
                }
            }

            if (start > end || start >= totalSize) {
                afd.close()
                return WebResourceResponse(
                    mime,
                    null,
                    416,
                    "Range Not Satisfiable",
                    mapOf("Content-Range" to "bytes */$totalSize"),
                    null
                )
            }

            val contentLength = end - start + 1
            val fis = FileInputStream(afd.fileDescriptor)
            val targetPos = maxOf(0L, afd.startOffset) + start
            try {
                fis.channel.position(targetPos)
            } catch (_: Exception) {
                var toSkip = targetPos
                while (toSkip > 0) {
                    val skipped = fis.skip(toSkip)
                    if (skipped <= 0) break
                    toSkip -= skipped
                }
            }

            val boundedStream = object : java.io.InputStream() {
                private var remaining = contentLength
                override fun read(): Int {
                    if (remaining <= 0) return -1
                    val r = fis.read()
                    if (r >= 0) remaining--
                    return r
                }
                override fun read(b: ByteArray, off: Int, len: Int): Int {
                    if (remaining <= 0) return -1
                    val toRead = minOf(len.toLong(), remaining).toInt()
                    val r = fis.read(b, off, toRead)
                    if (r > 0) remaining -= r
                    return r
                }
                override fun close() {
                    try { fis.close() } catch (_: Exception) {}
                    try { afd.close() } catch (_: Exception) {}
                }
            }

            val headers = mutableMapOf(
                "Access-Control-Allow-Origin" to "*",
                "Accept-Ranges" to "bytes",
                "Content-Length" to contentLength.toString()
            )
            if (isPartial) {
                headers["Content-Range"] = "bytes $start-$end/$totalSize"
            }
            val status = if (isPartial) 206 else 200
            val reason = if (isPartial) "Partial Content" else "OK"
            WebResourceResponse(mime, null, status, reason, headers, boundedStream)
        } catch (_: Exception) {
            null
        }
    }

    private fun guessVideoMime(name: String): String {
        val lower = name.lowercase()
        return when {
            lower.endsWith(".mp4") || lower.endsWith(".m4v") -> "video/mp4"
            lower.endsWith(".webm") -> "video/webm"
            lower.endsWith(".mkv") -> "video/x-matroska"
            lower.endsWith(".mov") -> "video/quicktime"
            lower.endsWith(".avi") -> "video/x-msvideo"
            else -> "video/mp4"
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
        if (isPlayerOpen) {
            playerWebView.onResume()
            dispatchPendingPickedVideo()
        }
    }

    override fun onPause() {
        super.onPause()
        uiHandler.removeCallbacks(mirrorRunnable)
        if (isBrowserOpen) browserWebView.onPause()
        if (isPlayerOpen) playerWebView.onPause()
    }

    override fun onDestroy() {
        super.onDestroy()
        videoServer.stop()
    }

    private var lastStickNavTime = 0L

    override fun dispatchGenericMotionEvent(event: MotionEvent?): Boolean {
        if (event != null &&
            (event.source and InputDevice.SOURCE_JOYSTICK == InputDevice.SOURCE_JOYSTICK ||
                event.source and InputDevice.SOURCE_GAMEPAD == InputDevice.SOURCE_GAMEPAD) &&
            event.action == MotionEvent.ACTION_MOVE
        ) {
            val now = System.currentTimeMillis()
            if (now - lastStickNavTime >= 210) {
                val ax = event.getAxisValue(MotionEvent.AXIS_X)
                val ay = event.getAxisValue(MotionEvent.AXIS_Y)
                val zx = event.getAxisValue(MotionEvent.AXIS_Z)
                val zy = event.getAxisValue(MotionEvent.AXIS_RZ)
                val hx = event.getAxisValue(MotionEvent.AXIS_HAT_X)
                val hy = event.getAxisValue(MotionEvent.AXIS_HAT_Y)

                val x = listOf(ax, zx, hx).maxByOrNull { kotlin.math.abs(it) } ?: 0f
                val y = listOf(ay, zy, hy).maxByOrNull { kotlin.math.abs(it) } ?: 0f

                if (isBrowserOpen) {
                    if (y < -0.5f) {
                        browserWebView.scrollBy(0, -160)
                        lastStickNavTime = now
                        return true
                    } else if (y > 0.5f) {
                        browserWebView.scrollBy(0, 160)
                        lastStickNavTime = now
                        return true
                    }
                } else if (isPlayerOpen) {
                    val act = when {
                        x < -0.6f -> "RW"
                        x > 0.6f -> "FW"
                        y < -0.6f || y > 0.6f -> "TOGGLE_HUD"
                        else -> null
                    }
                    if (act != null) {
                        lastStickNavTime = now
                        playerWebView.evaluateJavascript("window.onPlayerRemoteKey && window.onPlayerRemoteKey('$act');", null)
                        return true
                    }
                } else {
                    val dir = when {
                        x < -0.55f -> "LEFT"
                        x > 0.55f -> "RIGHT"
                        y < -0.55f -> "UP"
                        y > 0.55f -> "DOWN"
                        else -> null
                    }
                    if (dir != null) {
                        lastStickNavTime = now
                        webView.evaluateJavascript("window.onRemoteKey && window.onRemoteKey('$dir');", null)
                        return true
                    }
                }
            }
        }
        return super.dispatchGenericMotionEvent(event)
    }

    override fun dispatchKeyEvent(event: KeyEvent?): Boolean {
        if (event != null && event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
            val keyCode = event.keyCode

            if (isPlayerOpen) {
                val pAction = when (keyCode) {
                    KeyEvent.KEYCODE_BUTTON_A,
                    KeyEvent.KEYCODE_DPAD_CENTER,
                    KeyEvent.KEYCODE_ENTER,
                    KeyEvent.KEYCODE_NUMPAD_ENTER,
                    KeyEvent.KEYCODE_SPACE,
                    KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> "PLAY_PAUSE"
                    KeyEvent.KEYCODE_DPAD_LEFT,
                    KeyEvent.KEYCODE_BUTTON_L1 -> "RW"
                    KeyEvent.KEYCODE_DPAD_RIGHT,
                    KeyEvent.KEYCODE_BUTTON_R1 -> "FW"
                    KeyEvent.KEYCODE_DPAD_UP,
                    KeyEvent.KEYCODE_DPAD_DOWN -> "TOGGLE_HUD"
                    KeyEvent.KEYCODE_BUTTON_X -> "AB"
                    KeyEvent.KEYCODE_BUTTON_Y -> "TOGGLE_VR"
                    KeyEvent.KEYCODE_BUTTON_THUMBL,
                    KeyEvent.KEYCODE_BUTTON_THUMBR -> "RECENTER"
                    KeyEvent.KEYCODE_BUTTON_B,
                    KeyEvent.KEYCODE_BACK -> {
                        closeVrPlayer()
                        return true
                    }
                    else -> null
                }
                if (pAction != null) {
                    playerWebView.evaluateJavascript("window.onPlayerRemoteKey && window.onPlayerRemoteKey('$pAction');", null)
                    return true
                }
            } else if (isBrowserOpen) {
                when (keyCode) {
                    KeyEvent.KEYCODE_DPAD_UP -> {
                        browserWebView.scrollBy(0, -180)
                        return true
                    }
                    KeyEvent.KEYCODE_DPAD_DOWN -> {
                        browserWebView.scrollBy(0, 180)
                        return true
                    }
                    KeyEvent.KEYCODE_BUTTON_B -> {
                        if (browserWebView.canGoBack()) browserWebView.goBack() else closeVrBrowser()
                        return true
                    }
                    KeyEvent.KEYCODE_BUTTON_START,
                    KeyEvent.KEYCODE_MENU -> {
                        closeVrBrowser()
                        return true
                    }
                }
            } else {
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
                    KeyEvent.KEYCODE_BUTTON_THUMBL,
                    KeyEvent.KEYCODE_BUTTON_THUMBR,
                    KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
                    KeyEvent.KEYCODE_HEADSETHOOK -> "RECENTER"
                    KeyEvent.KEYCODE_BUTTON_L1,
                    KeyEvent.KEYCODE_PAGE_UP -> "PAGE_PREV"
                    KeyEvent.KEYCODE_BUTTON_R1,
                    KeyEvent.KEYCODE_PAGE_DOWN -> "PAGE_NEXT"
                    KeyEvent.KEYCODE_BUTTON_Y -> "TOGGLE_VR"
                    KeyEvent.KEYCODE_BUTTON_X -> "TOGGLE_PIN"
                    KeyEvent.KEYCODE_MENU,
                    KeyEvent.KEYCODE_BUTTON_START -> "SETTINGS"
                    else -> null
                }
                if (action != null) {
                    webView.evaluateJavascript("window.onRemoteKey && window.onRemoteKey('$action');", null)
                    return true
                }
            }
        }
        return super.dispatchKeyEvent(event)
    }

    private fun queryDisplayName(uri: Uri): String? {
        return try {
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { cursor ->
                    if (cursor.moveToFirst()) cursor.getString(0) else null
                }
        } catch (_: Exception) {
            null
        }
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

    inner class PlayerBridge {
        private var currentStream: OutputStream? = null
        private var currentFileName: String = ""

        @JavascriptInterface
        fun returnToHome() {
            closeVrPlayer()
        }

        @JavascriptInterface
        fun pickVideoNative() {
            runOnUiThread {
                nativePickMode = true
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                }
                try {
                    filePickerLauncher.launch(Intent.createChooser(intent, "再生する動画ファイルを選択"))
                } catch (_: Exception) {
                    nativePickMode = false
                }
            }
        }

        @JavascriptInterface
        fun startFile(fileName: String, mimeType: String): Boolean {
            return try {
                currentFileName = fileName
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, fileName)
                        put(MediaStore.Downloads.MIME_TYPE, mimeType)
                        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/VRVision")
                    }
                    val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        ?: return false
                    currentStream = contentResolver.openOutputStream(uri)
                } else {
                    val dir = File(
                        Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                        "VRVision"
                    )
                    if (!dir.exists()) dir.mkdirs()
                    currentStream = FileOutputStream(File(dir, fileName))
                }
                currentStream != null
            } catch (_: Exception) {
                currentStream = null
                false
            }
        }

        @JavascriptInterface
        fun appendChunk(base64Chunk: String): Boolean {
            return try {
                val bytes = Base64.decode(base64Chunk, Base64.DEFAULT)
                currentStream?.write(bytes)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun finishFile() {
            try {
                currentStream?.flush()
                currentStream?.close()
            } catch (_: Exception) {
            } finally {
                currentStream = null
            }
            runOnUiThread {
                Toast.makeText(
                    this@MainActivity,
                    "ダウンロード/VRVision に保存しました: $currentFileName",
                    Toast.LENGTH_LONG
                ).show()
            }
        }
    }

    inner class HomeBridge {
        @JavascriptInterface
        fun openVrPlayer(autoPick: Boolean) {
            this@MainActivity.openVrPlayer(autoPick)
        }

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
            } catch (_: Exception) {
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

    inner class LocalVideoServer {
        private var serverSocket: ServerSocket? = null
        private val executor = Executors.newCachedThreadPool()

        @Volatile
        private var currentUri: Uri? = null

        @Volatile
        private var currentName: String = "video.mp4"

        @Volatile
        private var version: Long = 0

        fun start() {
            serverSocket = ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"))
            val server = serverSocket ?: return
            executor.execute {
                while (!server.isClosed) {
                    try {
                        val client = server.accept()
                        executor.execute { handleClient(client) }
                    } catch (_: Exception) {
                        break
                    }
                }
            }
        }

        fun stop() {
            try {
                serverSocket?.close()
            } catch (_: Exception) {}
            executor.shutdownNow()
        }

        fun setCurrentUri(uri: Uri, name: String) {
            currentUri = uri
            currentName = name
            version++
        }

        fun getStreamUrl(): String {
            val port = serverSocket?.localPort ?: 0
            return "http://127.0.0.1:$port/video?v=$version"
        }

        private fun guessMime(name: String): String {
            val lower = name.lowercase()
            return when {
                lower.endsWith(".mp4") || lower.endsWith(".m4v") -> "video/mp4"
                lower.endsWith(".webm") -> "video/webm"
                lower.endsWith(".mkv") -> "video/x-matroska"
                lower.endsWith(".mov") -> "video/quicktime"
                lower.endsWith(".avi") -> "video/x-msvideo"
                else -> "video/mp4"
            }
        }

        private fun handleClient(socket: Socket) {
            try {
                socket.use { s ->
                    val reader = BufferedReader(InputStreamReader(s.getInputStream()))
                    val requestLine = reader.readLine() ?: return
                    val parts = requestLine.split(" ")
                    val method = parts.getOrNull(0) ?: "GET"

                    var rangeHeader: String? = null
                    while (true) {
                        val line = reader.readLine() ?: break
                        if (line.isEmpty()) break
                        if (line.startsWith("Range:", ignoreCase = true)) {
                            rangeHeader = line.substringAfter(":").trim()
                        }
                    }

                    val out = s.getOutputStream()
                    if (method == "OPTIONS") {
                        val resp = "HTTP/1.1 204 No Content\r\n" +
                            "Access-Control-Allow-Origin: *\r\n" +
                            "Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n" +
                            "Access-Control-Allow-Headers: Range\r\n" +
                            "Access-Control-Max-Age: 86400\r\n\r\n"
                        out.write(resp.toByteArray())
                        out.flush()
                        return
                    }

                    val uri = currentUri
                    if (uri == null) {
                        out.write("HTTP/1.1 404 Not Found\r\nAccess-Control-Allow-Origin: *\r\n\r\n".toByteArray())
                        return
                    }

                    val mime = guessMime(currentName)
                    val afd = try {
                        contentResolver.openAssetFileDescriptor(uri, "r")
                    } catch (_: Exception) {
                        null
                    }

                    if (afd == null) {
                        val input = contentResolver.openInputStream(uri) ?: run {
                            out.write("HTTP/1.1 404 Not Found\r\nAccess-Control-Allow-Origin: *\r\n\r\n".toByteArray())
                            return
                        }
                        input.use { stream ->
                            val headers = "HTTP/1.1 200 OK\r\n" +
                                "Access-Control-Allow-Origin: *\r\n" +
                                "Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n" +
                                "Content-Type: $mime\r\n" +
                                "Connection: close\r\n\r\n"
                            out.write(headers.toByteArray())
                            if (method != "HEAD") {
                                val buffer = ByteArray(65536)
                                while (true) {
                                    val read = stream.read(buffer)
                                    if (read <= 0) break
                                    out.write(buffer, 0, read)
                                }
                            }
                            out.flush()
                        }
                        return
                    }

                    afd.use { descriptor ->
                        val totalSize = descriptor.length.let { len ->
                            if (len > 0) len else descriptor.parcelFileDescriptor.statSize
                        }

                        if (totalSize <= 0) {
                            val fis = FileInputStream(descriptor.fileDescriptor)
                            val headers = "HTTP/1.1 200 OK\r\n" +
                                "Access-Control-Allow-Origin: *\r\n" +
                                "Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n" +
                                "Content-Type: $mime\r\n" +
                                "Connection: close\r\n\r\n"
                            out.write(headers.toByteArray())
                            if (method != "HEAD") {
                                val buffer = ByteArray(65536)
                                while (true) {
                                    val read = fis.read(buffer)
                                    if (read <= 0) break
                                    out.write(buffer, 0, read)
                                }
                            }
                            out.flush()
                            return
                        }

                        var start = 0L
                        var end = totalSize - 1
                        var isPartial = false

                        if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
                            isPartial = true
                            val spec = rangeHeader.removePrefix("bytes=").split(",")[0].trim().split("-")
                            val startStr = spec.getOrNull(0)?.trim() ?: ""
                            val endStr = spec.getOrNull(1)?.trim() ?: ""
                            if (startStr.isEmpty() && endStr.isNotEmpty()) {
                                val suffix = endStr.toLongOrNull() ?: 0L
                                start = maxOf(0L, totalSize - suffix)
                                end = totalSize - 1
                            } else {
                                start = startStr.toLongOrNull() ?: 0L
                                val reqEnd = endStr.toLongOrNull()
                                if (reqEnd != null && reqEnd < totalSize) {
                                    end = reqEnd
                                }
                            }
                        }

                        if (start > end || start >= totalSize) {
                            out.write(
                                ("HTTP/1.1 416 Range Not Satisfiable\r\n" +
                                    "Access-Control-Allow-Origin: *\r\n" +
                                    "Content-Range: bytes */$totalSize\r\n\r\n").toByteArray()
                            )
                            return
                        }

                        val contentLength = end - start + 1
                        val status = if (isPartial) "206 Partial Content" else "200 OK"
                        val headers = StringBuilder()
                            .append("HTTP/1.1 $status\r\n")
                            .append("Access-Control-Allow-Origin: *\r\n")
                            .append("Access-Control-Allow-Headers: Range\r\n")
                            .append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n")
                            .append("Accept-Ranges: bytes\r\n")
                            .append("Content-Type: $mime\r\n")
                            .append("Content-Length: $contentLength\r\n")
                        if (isPartial) {
                            headers.append("Content-Range: bytes $start-$end/$totalSize\r\n")
                        }
                        headers.append("Connection: close\r\n\r\n")
                        out.write(headers.toString().toByteArray())

                        if (method == "HEAD") {
                            out.flush()
                            return
                        }

                        val fis = FileInputStream(descriptor.fileDescriptor)
                        val targetPos = maxOf(0L, descriptor.startOffset) + start
                        try {
                            fis.channel.position(targetPos)
                        } catch (_: Exception) {
                            var toSkip = targetPos
                            while (toSkip > 0) {
                                val skipped = fis.skip(toSkip)
                                if (skipped <= 0) break
                                toSkip -= skipped
                            }
                        }

                        val buffer = ByteArray(65536)
                        var remaining = contentLength
                        while (remaining > 0) {
                            val toRead = minOf(buffer.size.toLong(), remaining).toInt()
                            val read = fis.read(buffer, 0, toRead)
                            if (read <= 0) break
                            out.write(buffer, 0, read)
                            remaining -= read
                        }
                        out.flush()
                    }
                }
            } catch (_: Throwable) {}
        }
    }
}
