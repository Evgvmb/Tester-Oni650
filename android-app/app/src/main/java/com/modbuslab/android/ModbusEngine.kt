package com.modbuslab.android

import android.content.Context
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbManager
import com.hoho.android.usbserial.driver.UsbSerialDriver
import com.hoho.android.usbserial.driver.UsbSerialPort
import com.hoho.android.usbserial.driver.UsbSerialProber
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

data class ModbusResult(
    val ok: Boolean,
    val error: String = "",
    val registers: IntArray = IntArray(0),
    val txHex: String = "",
    val rxHex: String = ""
)

class ModbusEngine(private val context: Context) {

    private val usbManager: UsbManager =
        context.getSystemService(Context.USB_SERVICE) as UsbManager

    private val ioLock = Any()
    private val tcpTxId = AtomicInteger(1)
    val scanCancelFlag = AtomicBoolean(false)

    @Volatile
    var connected: Boolean = false
        private set

    @Volatile
    var mode: String = "rtu" // "rtu" | "tcp"
        private set

    @Volatile
    var activeLabel: String = ""
        private set

    @Volatile
    var timeoutMs: Int = 500

    private var usbConnection: UsbDeviceConnection? = null
    private var serialPort: UsbSerialPort? = null
    private var tcpSocket: Socket? = null
    private var tcpHost: String = ""
    private var tcpPort: Int = 502

    fun listUsbDevices(): JSONArray {
        val result = JSONArray()
        val drivers = UsbSerialProber.getDefaultProber().findAllDrivers(usbManager)
        for (driver in drivers) {
            val dev = driver.device
            val item = JSONObject()
            item.put("deviceId", dev.deviceId)
            item.put("deviceName", dev.deviceName)
            item.put("vendorId", dev.vendorId)
            item.put("productId", dev.productId)
            item.put("vidPid", String.format("%04X:%04X", dev.vendorId, dev.productId))
            item.put("chip", chipName(driver, dev))
            item.put("product", dev.productName ?: chipName(driver, dev))
            item.put("hasPermission", usbManager.hasPermission(dev))
            result.put(item)
        }
        return result
    }

    fun findUsbDeviceById(deviceId: Int): UsbDevice? {
        val drivers = UsbSerialProber.getDefaultProber().findAllDrivers(usbManager)
        if (deviceId <= 0) {
            return drivers.firstOrNull()?.device
        }
        return drivers.firstOrNull { it.device.deviceId == deviceId }?.device
    }

    fun connectRtu(
        deviceId: Int,
        baudRate: Int,
        dataBits: Int,
        parity: String,
        stopBits: Int,
        timeout: Int
    ): JSONObject {
        synchronized(ioLock) {
            closeInternal()
            timeoutMs = timeout.coerceIn(100, 5000)
            val drivers = UsbSerialProber.getDefaultProber().findAllDrivers(usbManager)
            if (drivers.isEmpty()) {
                return errJson("USB-RS485 адаптер не найден. Подключите адаптер через USB-OTG.")
            }
            val driver = if (deviceId > 0) {
                drivers.firstOrNull { it.device.deviceId == deviceId } ?: drivers.first()
            } else {
                drivers.first()
            }
            val device = driver.device
            if (!usbManager.hasPermission(device)) {
                return JSONObject().apply {
                    put("ok", false)
                    put("needsPermission", true)
                    put("deviceId", device.deviceId)
                    put("error", "Требуется разрешение Android на доступ к USB (${chipName(driver, device)}).")
                }
            }

            val conn = usbManager.openDevice(device)
                ?: return errJson("Не удалось открыть USB-устройство. Переподключите OTG-адаптер.")

            return try {
                val port = driver.ports[0]
                port.open(conn)
                val parityCode = when (parity.uppercase()) {
                    "E" -> UsbSerialPort.PARITY_EVEN
                    "O" -> UsbSerialPort.PARITY_ODD
                    else -> UsbSerialPort.PARITY_NONE
                }
                val stopCode = if (stopBits == 2) UsbSerialPort.STOPBITS_2 else UsbSerialPort.STOPBITS_1
                val db = if (dataBits == 7) 7 else 8
                port.setParameters(baudRate, db, stopCode, parityCode)
                try {
                    port.dtr = true
                    port.rts = true
                } catch (_: Exception) {
                }
                try {
                    port.purgeHwBuffers(true, true)
                } catch (_: Exception) {
                }

                usbConnection = conn
                serialPort = port
                mode = "rtu"
                connected = true
                activeLabel = "USB: ${chipName(driver, device)} ($baudRate ${db}${parity.uppercase()}${stopBits})"

                JSONObject().apply {
                    put("ok", true)
                    put("mode", "rtu")
                    put("label", activeLabel)
                    put("deviceId", device.deviceId)
                }
            } catch (e: Exception) {
                try {
                    conn.close()
                } catch (_: Exception) {
                }
                errJson("Ошибка открытия USB-RS485: ${e.message ?: e.javaClass.simpleName}")
            }
        }
    }

    fun connectTcp(host: String, port: Int, timeout: Int): JSONObject {
        synchronized(ioLock) {
            closeInternal()
            val cleanHost = host.trim()
            if (cleanHost.isEmpty()) {
                return errJson("Укажите IP-адрес или хост Modbus TCP.")
            }
            val safePort = port.coerceIn(1, 65535)
            timeoutMs = timeout.coerceIn(150, 5000)

            return try {
                val sock = Socket()
                sock.tcpNoDelay = true
                sock.connect(InetSocketAddress(cleanHost, safePort), timeoutMs)
                sock.soTimeout = timeoutMs

                tcpSocket = sock
                tcpHost = cleanHost
                tcpPort = safePort
                mode = "tcp"
                connected = true
                activeLabel = "TCP: $cleanHost:$safePort"

                JSONObject().apply {
                    put("ok", true)
                    put("mode", "tcp")
                    put("label", activeLabel)
                }
            } catch (e: Exception) {
                errJson("Ошибка TCP $cleanHost:$safePort — ${e.message ?: "нет ответа"}")
            }
        }
    }

    fun disconnect(): JSONObject {
        synchronized(ioLock) {
            closeInternal()
            return JSONObject().apply {
                put("ok", true)
                put("connected", false)
            }
        }
    }

    private fun closeInternal() {
        connected = false
        activeLabel = ""
        try {
            serialPort?.close()
        } catch (_: Exception) {
        }
        serialPort = null
        try {
            usbConnection?.close()
        } catch (_: Exception) {
        }
        usbConnection = null
        try {
            tcpSocket?.close()
        } catch (_: Exception) {
        }
        tcpSocket = null
    }

    fun readRegisters(slaveId: Int, funcCode: Int, startAddr: Int, quantity: Int): ModbusResult {
        val qty = quantity.coerceIn(1, 125)
        val fc = if (funcCode == 4) 0x04 else 0x03
        val pdu = byteArrayOf(
            fc.toByte(),
            ((startAddr shr 8) and 0xFF).toByte(),
            (startAddr and 0xFF).toByte(),
            ((qty shr 8) and 0xFF).toByte(),
            (qty and 0xFF).toByte()
        )
        val expectedBytes = 2 + qty * 2
        return transact(slaveId, pdu, expectedPduLen = expectedBytes) { respPdu ->
            val byteCount = respPdu[1].toInt() and 0xFF
            if (respPdu.size < 2 + byteCount || byteCount < qty * 2) {
                throw IOException("Неполный ответ: получено ${respPdu.size} байт")
            }
            val regs = IntArray(qty)
            for (i in 0 until qty) {
                val hi = respPdu[2 + i * 2].toInt() and 0xFF
                val lo = respPdu[3 + i * 2].toInt() and 0xFF
                regs[i] = (hi shl 8) or lo
            }
            regs
        }
    }

    fun writeSingleRegister(slaveId: Int, addr: Int, value: Int): ModbusResult {
        val pdu = byteArrayOf(
            0x06,
            ((addr shr 8) and 0xFF).toByte(),
            (addr and 0xFF).toByte(),
            ((value shr 8) and 0xFF).toByte(),
            (value and 0xFF).toByte()
        )
        return transact(slaveId, pdu, expectedPduLen = 5) { intArrayOf(value and 0xFFFF) }
    }

    fun writeSingleCoil(slaveId: Int, addr: Int, on: Boolean): ModbusResult {
        val raw = if (on) 0xFF00 else 0x0000
        val pdu = byteArrayOf(
            0x05,
            ((addr shr 8) and 0xFF).toByte(),
            (addr and 0xFF).toByte(),
            ((raw shr 8) and 0xFF).toByte(),
            (raw and 0xFF).toByte()
        )
        return transact(slaveId, pdu, expectedPduLen = 5) { intArrayOf(if (on) 1 else 0) }
    }

    fun writeMultipleRegisters(slaveId: Int, startAddr: Int, values: IntArray): ModbusResult {
        val qty = values.size.coerceIn(1, 120)
        val byteCount = qty * 2
        val pdu = ByteArray(6 + byteCount)
        pdu[0] = 0x10
        pdu[1] = ((startAddr shr 8) and 0xFF).toByte()
        pdu[2] = (startAddr and 0xFF).toByte()
        pdu[3] = ((qty shr 8) and 0xFF).toByte()
        pdu[4] = (qty and 0xFF).toByte()
        pdu[5] = byteCount.toByte()
        for (i in 0 until qty) {
            pdu[6 + i * 2] = ((values[i] shr 8) and 0xFF).toByte()
            pdu[7 + i * 2] = (values[i] and 0xFF).toByte()
        }
        return transact(slaveId, pdu, expectedPduLen = 5) { values }
    }

    private fun transact(
        slaveId: Int,
        pdu: ByteArray,
        expectedPduLen: Int,
        parser: (ByteArray) -> IntArray
    ): ModbusResult {
        synchronized(ioLock) {
            if (!connected) {
                return ModbusResult(ok = false, error = "Нет активного подключения (USB-RS485 или Modbus TCP).")
            }
            return if (mode == "tcp") {
                transactTcp(slaveId, pdu, parser)
            } else {
                transactRtu(slaveId, pdu, expectedPduLen, parser)
            }
        }
    }

    private fun transactRtu(
        slaveId: Int,
        pdu: ByteArray,
        expectedPduLen: Int,
        parser: (ByteArray) -> IntArray
    ): ModbusResult {
        val port = serialPort ?: return ModbusResult(ok = false, error = "USB-порт закрыт.")
        val frame = buildRtuFrame(slaveId, pdu)
        val txHex = bytesToHex(frame)

        try {
            // Очищаем остатки буфера приёма перед новым запросом
            val drain = ByteArray(128)
            try {
                port.purgeHwBuffers(true, false)
            } catch (_: Exception) {
            }
            while (true) {
                val n = try {
                    port.read(drain, 10)
                } catch (_: Exception) {
                    0
                }
                if (n <= 0) break
            }

            port.write(frame, timeoutMs)

            val expectedTotal = 1 + expectedPduLen + 2
            val out = ByteArrayOutputStream()
            val tmp = ByteArray(256)
            val deadline = System.currentTimeMillis() + timeoutMs
            val reqFunc = pdu[0].toInt() and 0xFF

            while (System.currentTimeMillis() < deadline) {
                val remain = (deadline - System.currentTimeMillis()).toInt().coerceAtLeast(15)
                val step = remain.coerceAtMost(80)
                val n = port.read(tmp, step)
                if (n > 0) {
                    out.write(tmp, 0, n)
                    val cur = out.toByteArray()
                    // Проверка на Modbus Exception (5 байт)
                    if (cur.size >= 5 && (cur[1].toInt() and 0xFF) == (reqFunc or 0x80)) {
                        break
                    }
                    // Для 03/04 точная длина определяется по 3-му байту (byteCount)
                    if ((reqFunc == 0x03 || reqFunc == 0x04) && cur.size >= 3) {
                        val bc = cur[2].toInt() and 0xFF
                        if (cur.size >= 3 + bc + 2) break
                    } else if (cur.size >= expectedTotal) {
                        break
                    }
                }
            }

            val rx = out.toByteArray()
            val rxHex = bytesToHex(rx)
            if (rx.isEmpty()) {
                return ModbusResult(
                    ok = false,
                    error = "Таймаут ответа от Slave ID $slaveId (${timeoutMs} мс). Проверьте питание, A/B RS-485 и скорость.",
                    txHex = txHex,
                    rxHex = ""
                )
            }
            if (rx.size < 5) {
                return ModbusResult(
                    ok = false,
                    error = "Слишком короткий кадр ответа (${rx.size} байт): $rxHex",
                    txHex = txHex,
                    rxHex = rxHex
                )
            }

            val rxSlave = rx[0].toInt() and 0xFF
            if (rxSlave != (slaveId and 0xFF)) {
                return ModbusResult(
                    ok = false,
                    error = "Несовпадение Slave ID: ожидался $slaveId, получен $rxSlave",
                    txHex = txHex,
                    rxHex = rxHex
                )
            }

            val crcCalc = crc16Modbus(rx, 0, rx.size - 2)
            val crcRx = (rx[rx.size - 2].toInt() and 0xFF) or ((rx[rx.size - 1].toInt() and 0xFF) shl 8)
            if (crcCalc != crcRx) {
                return ModbusResult(
                    ok = false,
                    error = String.format("Ошибка CRC-16 (ожидался %04X, получен %04X). Проверьте полярность A/B и скорость.", crcCalc, crcRx),
                    txHex = txHex,
                    rxHex = rxHex
                )
            }

            val rxFunc = rx[1].toInt() and 0xFF
            if ((rxFunc and 0x80) != 0) {
                val exCode = rx[2].toInt() and 0xFF
                return ModbusResult(
                    ok = false,
                    error = formatModbusException(exCode),
                    txHex = txHex,
                    rxHex = rxHex
                )
            }
            if (rxFunc != reqFunc) {
                return ModbusResult(
                    ok = false,
                    error = String.format("Неожиданный код функции: 0x%02X вместо 0x%02X", rxFunc, reqFunc),
                    txHex = txHex,
                    rxHex = rxHex
                )
            }

            val respPdu = rx.copyOfRange(1, rx.size - 2)
            val regs = parser(respPdu)
            return ModbusResult(ok = true, registers = regs, txHex = txHex, rxHex = rxHex)
        } catch (e: Exception) {
            return ModbusResult(
                ok = false,
                error = "Ошибка RS-485: ${e.message ?: e.javaClass.simpleName}",
                txHex = txHex
            )
        }
    }

    private fun transactTcp(
        slaveId: Int,
        pdu: ByteArray,
        parser: (ByteArray) -> IntArray
    ): ModbusResult {
        val txId = tcpTxId.getAndIncrement() and 0xFFFF
        val length = 1 + pdu.size
        val frame = ByteArray(7 + pdu.size)
        frame[0] = ((txId shr 8) and 0xFF).toByte()
        frame[1] = (txId and 0xFF).toByte()
        frame[2] = 0x00
        frame[3] = 0x00
        frame[4] = ((length shr 8) and 0xFF).toByte()
        frame[5] = (length and 0xFF).toByte()
        frame[6] = (slaveId and 0xFF).toByte()
        System.arraycopy(pdu, 0, frame, 7, pdu.size)
        val txHex = bytesToHex(frame)

        try {
            var sock = tcpSocket
            if (sock == null || sock.isClosed || !sock.isConnected) {
                sock = Socket()
                sock.tcpNoDelay = true
                sock.connect(InetSocketAddress(tcpHost, tcpPort), timeoutMs)
                sock.soTimeout = timeoutMs
                tcpSocket = sock
            } else {
                sock.soTimeout = timeoutMs
            }

            val out = sock.getOutputStream()
            val inp = sock.getInputStream()
            out.write(frame)
            out.flush()

            val mbap = readExact(inp, 7)
            val respLen = ((mbap[4].toInt() and 0xFF) shl 8) or (mbap[5].toInt() and 0xFF)
            if (respLen < 2 || respLen > 260) {
                return ModbusResult(ok = false, error = "Некорректная длина Modbus TCP: $respLen", txHex = txHex)
            }
            val respPdu = readExact(inp, respLen - 1)
            val rxFull = ByteArray(7 + respPdu.size)
            System.arraycopy(mbap, 0, rxFull, 0, 7)
            System.arraycopy(respPdu, 0, rxFull, 7, respPdu.size)
            val rxHex = bytesToHex(rxFull)

            val rxFunc = respPdu[0].toInt() and 0xFF
            if ((rxFunc and 0x80) != 0) {
                val exCode = if (respPdu.size > 1) respPdu[1].toInt() and 0xFF else 0
                return ModbusResult(
                    ok = false,
                    error = formatModbusException(exCode),
                    txHex = txHex,
                    rxHex = rxHex
                )
            }
            val regs = parser(respPdu)
            return ModbusResult(ok = true, registers = regs, txHex = txHex, rxHex = rxHex)
        } catch (e: Exception) {
            try {
                tcpSocket?.close()
            } catch (_: Exception) {
            }
            tcpSocket = null
            return ModbusResult(
                ok = false,
                error = "Ошибка Modbus TCP: ${e.message ?: "разрыв соединения"}",
                txHex = txHex
            )
        }
    }

    private fun readExact(input: InputStream, count: Int): ByteArray {
        val buf = ByteArray(count)
        var offset = 0
        while (offset < count) {
            val n = input.read(buf, offset, count - offset)
            if (n < 0) throw EOFException("Соединение закрыто удалённым узлом")
            offset += n
        }
        return buf
    }

    private fun buildRtuFrame(slaveId: Int, pdu: ByteArray): ByteArray {
        val out = ByteArray(1 + pdu.size + 2)
        out[0] = (slaveId and 0xFF).toByte()
        System.arraycopy(pdu, 0, out, 1, pdu.size)
        val crc = crc16Modbus(out, 0, 1 + pdu.size)
        out[1 + pdu.size] = (crc and 0xFF).toByte()
        out[2 + pdu.size] = ((crc shr 8) and 0xFF).toByte()
        return out
    }

    private fun crc16Modbus(data: ByteArray, offset: Int, length: Int): Int {
        var crc = 0xFFFF
        for (i in offset until offset + length) {
            crc = crc xor (data[i].toInt() and 0xFF)
            for (bit in 0 until 8) {
                crc = if ((crc and 0x0001) != 0) {
                    (crc ushr 1) xor 0xA001
                } else {
                    crc ushr 1
                }
            }
        }
        return crc and 0xFFFF
    }

    private fun formatModbusException(code: Int): String = when (code) {
        0x01 -> "Исключение Modbus 0x01 — Неподдерживаемая функция"
        0x02 -> "Исключение Modbus 0x02 — Неверный адрес регистра"
        0x03 -> "Исключение Modbus 0x03 — Недопустимое значение данных"
        0x04 -> "Исключение Modbus 0x04 — Ошибка ведомого устройства"
        0x05 -> "Исключение Modbus 0x05 — Подтверждение (выполняется)"
        0x06 -> "Исключение Modbus 0x06 — Устройство занято"
        else -> String.format("Исключение Modbus 0x%02X", code)
    }

    private fun chipName(driver: UsbSerialDriver, dev: UsbDevice): String {
        val cls = driver.javaClass.simpleName
        return when {
            cls.contains("Ch34", ignoreCase = true) || dev.vendorId == 0x1A86 -> "CH340/CH341"
            cls.contains("Ftdi", ignoreCase = true) || dev.vendorId == 0x0403 -> "FTDI FT232"
            cls.contains("Cp21", ignoreCase = true) || dev.vendorId == 0x10C4 -> "CP210x"
            cls.contains("Prolific", ignoreCase = true) || dev.vendorId == 0x067B -> "PL2303"
            cls.contains("Cdc", ignoreCase = true) -> "USB CDC-ACM"
            else -> cls.replace("SerialDriver", "")
        }
    }

    private fun bytesToHex(bytes: ByteArray): String =
        bytes.joinToString(" ") { String.format("%02X", it.toInt() and 0xFF) }

    private fun errJson(msg: String): JSONObject = JSONObject().apply {
        put("ok", false)
        put("error", msg)
    }
}
