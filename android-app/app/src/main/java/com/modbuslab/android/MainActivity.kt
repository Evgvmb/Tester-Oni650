package com.modbuslab.android

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

class MainActivity : AppCompatActivity() {

    companion object {
        private const val ACTION_USB_PERMISSION = "com.modbuslab.android.USB_PERMISSION"
        private const val PREFS_NAME = "modbus_vfd_lab_prefs"
        private const val KEY_CONFIG = "app_config_json"
    }

    private lateinit var webView: WebView
    private lateinit var engine: ModbusEngine
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Volatile
    private var stopOnCloseConfig: JSONObject? = null

    private val usbReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                ACTION_USB_PERMISSION -> {
                    val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
                    val device: UsbDevice? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
                    } else {
                        @Suppress("DEPRECATION")
                        intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
                    }
                    val payload = JSONObject().apply {
                        put("granted", granted)
                        put("deviceId", device?.deviceId ?: 0)
                        put("devices", engine.listUsbDevices())
                    }
                    emitEvent("usb_permission", payload)
                }
                UsbManager.ACTION_USB_DEVICE_ATTACHED -> {
                    val payload = JSONObject().apply {
                        put("attached", true)
                        put("devices", engine.listUsbDevices())
                    }
                    emitEvent("usb_changed", payload)
                }
                UsbManager.ACTION_USB_DEVICE_DETACHED -> {
                    if (engine.connected && engine.mode == "rtu") {
                        engine.disconnect()
                    }
                    val payload = JSONObject().apply {
                        put("attached", false)
                        put("devices", engine.listUsbDevices())
                    }
                    emitEvent("usb_changed", payload)
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        engine = ModbusEngine(this)

        webView = WebView(this)
        webView.setBackgroundColor(0xFF050C1A.toInt())
        setContentView(webView)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            databaseEnabled = true
            cacheMode = WebSettings.LOAD_NO_CACHE
            builtInZoomControls = false
            displayZoomControls = false
            useWideViewPort = true
            loadWithOverviewMode = true
            textZoom = 100
        }

        webView.webViewClient = WebViewClient()
        webView.webChromeClient = WebChromeClient()
        webView.addJavascriptInterface(NativeBridge(), "AndroidBridge")

        registerUsbReceiver()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript("window.__onAndroidBack && window.__onAndroidBack()") { res ->
                    if (res != "true") {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        })

        webView.loadUrl("file:///android_asset/index.html")
    }

    private fun registerUsbReceiver() {
        val filter = IntentFilter().apply {
            addAction(ACTION_USB_PERMISSION)
            addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
            addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
        }
        ContextCompat.registerReceiver(
            this,
            usbReceiver,
            filter,
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
    }

    private fun requestUsbPermission(deviceId: Int): JSONObject {
        val device = engine.findUsbDeviceById(deviceId)
            ?: return JSONObject().apply {
                put("ok", false)
                put("error", "USB-устройство не найдено")
            }
        val usbManager = getSystemService(Context.USB_SERVICE) as UsbManager
        if (usbManager.hasPermission(device)) {
            return JSONObject().apply {
                put("ok", true)
                put("alreadyGranted", true)
                put("deviceId", device.deviceId)
            }
        }
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        val permIntent = Intent(ACTION_USB_PERMISSION).setPackage(packageName)
        val pending = PendingIntent.getBroadcast(this, 0, permIntent, flags)
        usbManager.requestPermission(device, pending)
        return JSONObject().apply {
            put("ok", true)
            put("requested", true)
            put("deviceId", device.deviceId)
        }
    }

    private fun shareExportFile(fileName: String, content: String, mimeType: String): JSONObject {
        return try {
            val dir = File(cacheDir, "exports").apply { mkdirs() }
            val safeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            val file = File(dir, safeName)
            file.writeText(content, Charsets.UTF_8)
            val uri = FileProvider.getUriForFile(this, "${packageName}.fileprovider", file)
            runOnUiThread {
                val share = Intent(Intent.ACTION_SEND).apply {
                    type = mimeType
                    putExtra(Intent.EXTRA_STREAM, uri)
                    putExtra(Intent.EXTRA_SUBJECT, safeName)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                startActivity(Intent.createChooser(share, "Сохранить / отправить $safeName"))
            }
            JSONObject().apply {
                put("ok", true)
                put("path", file.absolutePath)
            }
        } catch (e: Exception) {
            JSONObject().apply {
                put("ok", false)
                put("error", e.message ?: "Ошибка экспорта файла")
            }
        }
    }

    private fun emitEvent(eventName: String, payload: JSONObject) {
        val js = "window.__onNativeEvent && window.__onNativeEvent(${JSONObject.quote(eventName)}, ${payload});"
        runOnUiThread {
            if (::webView.isInitialized) {
                webView.evaluateJavascript(js, null)
            }
        }
    }

    private fun respond(reqId: String, payload: JSONObject) {
        val js = "window.__onNativeResponse && window.__onNativeResponse(${JSONObject.quote(reqId)}, ${payload});"
        runOnUiThread {
            if (::webView.isInitialized) {
                webView.evaluateJavascript(js, null)
            }
        }
    }

    inner class NativeBridge {

        @JavascriptInterface
        fun isAndroid(): Boolean = true

        @JavascriptInterface
        fun callAsync(reqId: String, action: String, payloadJson: String) {
            scope.launch {
                val res = try {
                    val p = if (payloadJson.isBlank()) JSONObject() else JSONObject(payloadJson)
                    handleAction(action, p)
                } catch (e: Exception) {
                    JSONObject().apply {
                        put("ok", false)
                        put("error", e.message ?: e.javaClass.simpleName)
                    }
                }
                respond(reqId, res)
            }
        }
    }

    private fun handleAction(action: String, p: JSONObject): JSONObject {
        return when (action) {
            "list_usb" -> JSONObject().apply {
                put("ok", true)
                put("devices", engine.listUsbDevices())
                put("connected", engine.connected)
                put("mode", engine.mode)
                put("label", engine.activeLabel)
            }

            "request_usb_permission" -> requestUsbPermission(p.optInt("deviceId", 0))

            "connect_rtu" -> engine.connectRtu(
                deviceId = p.optInt("deviceId", 0),
                baudRate = p.optInt("baudRate", 9600),
                dataBits = p.optInt("dataBits", 8),
                parity = p.optString("parity", "N"),
                stopBits = p.optInt("stopBits", 1),
                timeout = p.optInt("timeoutMs", 500)
            )

            "connect_tcp" -> engine.connectTcp(
                host = p.optString("host", ""),
                port = p.optInt("port", 502),
                timeout = p.optInt("timeoutMs", 700)
            )

            "disconnect" -> engine.disconnect()

            "read_regs" -> {
                val r = engine.readRegisters(
                    slaveId = p.optInt("slaveId", 1),
                    funcCode = p.optInt("funcCode", 3),
                    startAddr = p.optInt("addr", 0),
                    quantity = p.optInt("qty", 1)
                )
                resultToJson(r)
            }

            "write_reg" -> {
                val r = engine.writeSingleRegister(
                    slaveId = p.optInt("slaveId", 1),
                    addr = p.optInt("addr", 0),
                    value = p.optInt("value", 0)
                )
                resultToJson(r)
            }

            "write_coil" -> {
                val r = engine.writeSingleCoil(
                    slaveId = p.optInt("slaveId", 1),
                    addr = p.optInt("addr", 0),
                    on = p.optBoolean("on", false)
                )
                resultToJson(r)
            }

            "write_multi_regs" -> {
                val arr = p.optJSONArray("values") ?: JSONArray()
                val vals = IntArray(arr.length()) { idx -> arr.optInt(idx, 0) }
                val r = engine.writeMultipleRegisters(
                    slaveId = p.optInt("slaveId", 1),
                    startAddr = p.optInt("addr", 0),
                    values = vals
                )
                resultToJson(r)
            }

            "scan_bus" -> runBusScan(p)

            "scan_stop" -> {
                engine.scanCancelFlag.set(true)
                JSONObject().apply { put("ok", true) }
            }

            "keep_screen_on" -> {
                val on = p.optBoolean("enabled", true)
                runOnUiThread {
                    if (on) {
                        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    } else {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                }
                JSONObject().apply { put("ok", true) }
            }

            "set_stop_on_close" -> {
                stopOnCloseConfig = if (p.optBoolean("enabled", false)) p else null
                JSONObject().apply { put("ok", true) }
            }

            "save_config" -> {
                val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                prefs.edit().putString(KEY_CONFIG, p.optString("config", "{}")).apply()
                JSONObject().apply { put("ok", true) }
            }

            "load_config" -> {
                val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                JSONObject().apply {
                    put("ok", true)
                    put("config", prefs.getString(KEY_CONFIG, "") ?: "")
                }
            }

            "export_file" -> shareExportFile(
                fileName = p.optString("fileName", "backup.json"),
                content = p.optString("content", ""),
                mimeType = p.optString("mimeType", "application/json")
            )

            else -> JSONObject().apply {
                put("ok", false)
                put("error", "Неизвестная команда: $action")
            }
        }
    }

    private fun runBusScan(p: JSONObject): JSONObject {
        if (!engine.connected) {
            return JSONObject().apply {
                put("ok", false)
                put("error", "Сначала подключитесь к USB-RS485 или Modbus TCP.")
            }
        }
        val fromId = p.optInt("fromId", 1).coerceIn(1, 247)
        val toId = p.optInt("toId", 32).coerceIn(fromId, 247)
        val probeAddr = p.optInt("probeAddr", 0)
        val probeFc = p.optInt("probeFc", 3)
        val prevTimeout = engine.timeoutMs
        val scanTimeout = p.optInt("scanTimeoutMs", 180).coerceIn(80, 1000)

        engine.scanCancelFlag.set(false)
        engine.timeoutMs = scanTimeout

        val hits = JSONArray()
        val total = (toId - fromId + 1).coerceAtLeast(1)

        try {
            for (id in fromId..toId) {
                if (engine.scanCancelFlag.get()) break

                var found = false
                var kind = "Modbus-устройство"
                var sampleReg = ""

                // Проба 1: статус ЧРП (0x2100) или указанный регистр
                val r1 = engine.readRegisters(id, probeFc, probeAddr, 1)
                if (r1.ok || r1.error.contains("Исключение Modbus")) {
                    found = true
                    sampleReg = if (r1.ok && r1.registers.isNotEmpty()) {
                        String.format("0x%04X = %d", probeAddr, r1.registers[0])
                    } else {
                        "Ответил исключением (живой узел)"
                    }
                    // Проверим признак ЧРП (0x3000)
                    val vfdCheck = engine.readRegisters(id, 3, 0x3000, 1)
                    kind = if (vfdCheck.ok) "ЧРП / Привод (0x3000 OK)" else "Датчик / Модуль Modbus"
                } else if (probeAddr != 0x2100) {
                    val r2 = engine.readRegisters(id, 3, 0x2100, 1)
                    if (r2.ok || r2.error.contains("Исключение Modbus")) {
                        found = true
                        kind = "ЧРП ONI / Delta (0x2100 OK)"
                        sampleReg = if (r2.ok && r2.registers.isNotEmpty()) {
                            String.format("0x2100 = 0x%04X", r2.registers[0])
                        } else {
                            "Ответил на 0x2100"
                        }
                    }
                }

                if (found) {
                    val hit = JSONObject().apply {
                        put("slaveId", id)
                        put("kind", kind)
                        put("info", sampleReg)
                    }
                    hits.put(hit)
                }

                emitEvent(
                    "scan_progress",
                    JSONObject().apply {
                        put("currentId", id)
                        put("done", id - fromId + 1)
                        put("total", total)
                        put("hitsCount", hits.length())
                        put("hits", hits)
                    }
                )
            }
        } finally {
            engine.timeoutMs = prevTimeout
        }

        return JSONObject().apply {
            put("ok", true)
            put("cancelled", engine.scanCancelFlag.get())
            put("hits", hits)
        }
    }

    private fun resultToJson(r: ModbusResult): JSONObject {
        val arr = JSONArray()
        for (v in r.registers) arr.put(v)
        return JSONObject().apply {
            put("ok", r.ok)
            put("error", r.error)
            put("registers", arr)
            put("txHex", r.txHex)
            put("rxHex", r.rxHex)
        }
    }

    override fun onDestroy() {
        try {
            unregisterReceiver(usbReceiver)
        } catch (_: Exception) {
        }
        val stopCfg = stopOnCloseConfig
        if (engine.connected) {
            val cleanupThread = Thread {
                if (stopCfg != null) {
                    try {
                        val slaveId = stopCfg.optInt("slaveId", 1)
                        val cmdAddr = stopCfg.optInt("cmdAddr", 0x2000)
                        val stopVal = stopCfg.optInt("stopVal", 0x0005)
                        val cmdFunc = stopCfg.optString("cmdFunc", "06")
                        if (cmdFunc == "05") {
                            engine.writeSingleCoil(slaveId, cmdAddr, false)
                        } else {
                            engine.writeSingleRegister(slaveId, cmdAddr, stopVal)
                        }
                    } catch (_: Exception) {
                    }
                }
                engine.disconnect()
            }
            cleanupThread.start()
            try {
                cleanupThread.join(900)
            } catch (_: InterruptedException) {
            }
        }
        scope.cancel()
        super.onDestroy()
    }
}
