export const MAIN_GO_CONTENT = `package main

import (
\t"context"
\t_ "embed"
\t"encoding/binary"
\t"encoding/json"
\t"errors"
\t"fmt"
\t"log"
\t"math"
\t"net"
\t"net/http"
\t"os"
\t"path/filepath"
\t"regexp"
\t"sort"
\t"strconv"
\t"strings"
\t"sync"
\t"time"

\t"github.com/goburrow/modbus"
\twebview2 "github.com/jchv/go-webview2"
\t"go.bug.st/serial"
)

//go:embed index.html
var embeddedHTML []byte

// RegisterMap хранит настраиваемые адреса и параметры регистров ЧРП ONI A650.
type RegisterMap struct {
\tCmdFunc        string  \`json:"cmdFunc"\`        // "06" (Write Single Register) или "05" (Write Single Coil)
\tCmdAddr        string  \`json:"cmdAddr"\`        // По умолчанию "0x2000" (в ПЛК 0x42000)
\tCmdStartVal    string  \`json:"cmdStartVal"\`    // По умолчанию "0x0001"
\tCmdStopVal     string  \`json:"cmdStopVal"\`     // По умолчанию "0x0005" (или "0x0006")
\tFreqSetAddr    string  \`json:"freqSetAddr"\`    // По умолчанию "0x2001" (в ПЛК 0x42001)
\tFreqSetScale   float64 \`json:"freqSetScale"\`   // По умолчанию 100 (25.5 Гц -> 2550)
\tFreqReadFunc   string  \`json:"freqReadFunc"\`   // "03" (Holding) или "04" (Input)
\tFreqReadAddr   string  \`json:"freqReadAddr"\`   // По умолчанию "0x3000" (в ПЛК 0x43000)
\tFreqReadScale  float64 \`json:"freqReadScale"\`  // По умолчанию 100 (2550 -> 25.50 Гц)
\tStatusReadFunc string  \`json:"statusReadFunc"\` // "03" (Holding) или "04" (Input)
\tStatusReadAddr string  \`json:"statusReadAddr"\` // По умолчанию "0x2100" (в ПЛК 0x42100)
}

// AppConfig сохраняется в config.json рядом с исполняемым .exe файлом.
type AppConfig struct {
\tPort      string      \`json:"port"\`
\tBaudRate  int         \`json:"baudRate"\`
\tDataBits  int         \`json:"dataBits"\`
\tParity    string      \`json:"parity"\`   // "N", "E", "O"
\tStopBits  int         \`json:"stopBits"\` // 1, 2
\tSlaveID   byte        \`json:"slaveId"\`  // 1..247
\tTimeoutMs int         \`json:"timeoutMs"\`
\tRegisters RegisterMap \`json:"registers"\`
}

func defaultConfig() AppConfig {
\treturn AppConfig{
\t\tPort:      "COM1",
\t\tBaudRate:  9600,
\t\tDataBits:  8,
\t\tParity:    "N",
\t\tStopBits:  1,
\t\tSlaveID:   1,
\t\tTimeoutMs: 500,
\t\tRegisters: RegisterMap{
\t\t\tCmdFunc:        "06",
\t\t\tCmdAddr:        "0x2000",
\t\t\tCmdStartVal:    "0x0001",
\t\t\tCmdStopVal:     "0x0005",
\t\t\tFreqSetAddr:    "0x2001",
\t\t\tFreqSetScale:   100,
\t\t\tFreqReadFunc:   "03",
\t\t\tFreqReadAddr:   "0x3000",
\t\t\tFreqReadScale:  100,
\t\t\tStatusReadFunc: "03",
\t\t\tStatusReadAddr: "0x2100",
\t\t},
\t}
}

// LogEntry описывает одну запись в сниффере Modbus RTU.
type LogEntry struct {
\tID        int64  \`json:"id"\`
\tTimestamp string \`json:"timestamp"\`
\tKind      string \`json:"kind"\` // "TX", "RX", "ERR", "INFO"
\tText      string \`json:"text"\`
}

// LogBroker потокобезопасно хранит историю пакетов и транслирует их в HMI через SSE.
type LogBroker struct {
\tmu          sync.Mutex
\tnextID      int64
\tentries     []LogEntry
\tsubscribers map[chan LogEntry]struct{}
\tclosed      bool
}

func newLogBroker() *LogBroker {
\treturn &LogBroker{
\t\tentries:     make([]LogEntry, 0, 256),
\t\tsubscribers: make(map[chan LogEntry]struct{}),
\t}
}

func (b *LogBroker) Publish(kind, text string) {
\tb.mu.Lock()
\tif b.closed {
\t\tb.mu.Unlock()
\t\treturn
\t}
\tb.nextID++
\tentry := LogEntry{
\t\tID:        b.nextID,
\t\tTimestamp: time.Now().Format("15:04:05.000"),
\t\tKind:      kind,
\t\tText:      text,
\t}
\tb.entries = append(b.entries, entry)
\tif len(b.entries) > 600 {
\t\tb.entries = b.entries[len(b.entries)-500:]
\t}
\tfor ch := range b.subscribers {
\t\tselect {
\t\tcase ch <- entry:
\t\tdefault:
\t\t}
\t}
\tb.mu.Unlock()
}

func (b *LogBroker) Subscribe() (chan LogEntry, []LogEntry) {
\tb.mu.Lock()
\tdefer b.mu.Unlock()
\thistory := make([]LogEntry, len(b.entries))
\tcopy(history, b.entries)
\tch := make(chan LogEntry, 64)
\tif !b.closed {
\t\tb.subscribers[ch] = struct{}{}
\t}
\treturn ch, history
}

func (b *LogBroker) Unsubscribe(ch chan LogEntry) {
\tb.mu.Lock()
\tdelete(b.subscribers, ch)
\tb.mu.Unlock()
}

func (b *LogBroker) Clear() {
\tb.mu.Lock()
\tb.entries = b.entries[:0]
\tb.mu.Unlock()
}

func (b *LogBroker) CloseAll() {
\tb.mu.Lock()
\tb.closed = true
\tfor ch := range b.subscribers {
\t\tclose(ch)
\t\tdelete(b.subscribers, ch)
\t}
\tb.mu.Unlock()
}

// snifferWriter перехватывает сырые TX/RX байты из goburrow/modbus.RTUClientHandler.Logger.
type snifferWriter struct {
\tbroker *LogBroker
}

var reGoByteSlice = regexp.MustCompile(\`0x([0-9a-fA-F]{1,2})\`)

func (w *snifferWriter) Write(p []byte) (int, error) {
\tline := strings.TrimSpace(string(p))
\tif line == "" {
\t\treturn len(p), nil
\t}

\tswitch {
\tcase strings.Contains(line, "modbus: sending"):
\t\tidx := strings.Index(line, "modbus: sending")
\t\tpayload := strings.TrimSpace(line[idx+len("modbus: sending"):])
\t\tif hexStr := normalizeHexPayload(payload); hexStr != "" {
\t\t\tw.broker.Publish("TX", hexStr)
\t\t}
\tcase strings.Contains(line, "modbus: received"):
\t\tidx := strings.Index(line, "modbus: received")
\t\tpayload := strings.TrimSpace(line[idx+len("modbus: received"):])
\t\tif hexStr := normalizeHexPayload(payload); hexStr != "" {
\t\t\tw.broker.Publish("RX", hexStr)
\t\t}
\t}
\treturn len(p), nil
}

// normalizeHexPayload приводит вывод goburrow/modbus ("% x" или "[]byte{0x1, ...}") к формату "01 06 20 00 00 01 43 CA".
func normalizeHexPayload(raw string) string {
\tif raw == "" {
\t\treturn ""
\t}
\tif strings.Contains(raw, "[]byte{") {
\t\tmatches := reGoByteSlice.FindAllStringSubmatch(raw, -1)
\t\tif len(matches) == 0 {
\t\t\treturn ""
\t\t}
\t\tparts := make([]string, 0, len(matches))
\t\tfor _, m := range matches {
\t\t\tv, err := strconv.ParseUint(m[1], 16, 8)
\t\t\tif err == nil {
\t\t\t\tparts = append(parts, fmt.Sprintf("%02X", v))
\t\t\t}
\t\t}
\t\treturn strings.Join(parts, " ")
\t}
\tfields := strings.Fields(raw)
\tparts := make([]string, 0, len(fields))
\tfor _, f := range fields {
\t\tclean := strings.TrimPrefix(strings.TrimPrefix(f, "0x"), "0X")
\t\tif v, err := strconv.ParseUint(clean, 16, 8); err == nil {
\t\t\tparts = append(parts, fmt.Sprintf("%02X", v))
\t\t}
\t}
\treturn strings.Join(parts, " ")
}

// ScanRegItem описывает один найденный регистр при сканировании ЧРП.
type ScanRegItem struct {
\tAddress   uint16  \`json:"address"\`
\tAddrHex   string  \`json:"addrHex"\`
\tFuncCode  int     \`json:"funcCode"\`
\tValue     uint16  \`json:"value"\`
\tValueHex  string  \`json:"valueHex"\`
\tPrevValue *uint16 \`json:"prevValue,omitempty"\`
\tChanged   bool    \`json:"changed"\`
}

// ScanSlaveItem описывает найденное устройство на шине RS-485.
type ScanSlaveItem struct {
\tSlaveID     byte   \`json:"slaveId"\`
\tLatencyMs   int64  \`json:"latencyMs"\`
\tStatus      string \`json:"status"\`
\tSampleValue string \`json:"sampleValue"\`
}

// ScanState хранит текущее состояние фонового сканера Modbus RTU.
type ScanState struct {
\tRunning      bool            \`json:"running"\`
\tMode         string          \`json:"mode"\` // "registers" | "slaves"
\tProgress     int             \`json:"progress"\`
\tTotal        int             \`json:"total"\`
\tCurrentLabel string          \`json:"currentLabel"\`
\tError        string          \`json:"error"\`
\tRegResults   []ScanRegItem   \`json:"regResults"\`
\tSlaveResults []ScanSlaveItem \`json:"slaveResults"\`
}

// App инкапсулирует состояние Modbus RTU, конфигурацию и потокобезопасный доступ к COM-порту.
type App struct {
\tmu          sync.Mutex
\tcfgPath     string
\tcfg         AppConfig
\thandler     *modbus.RTUClientHandler
\tclient      modbus.Client
\tconnected   bool
\tlogs        *LogBroker
\thttpServer  *http.Server
\tscanMu      sync.Mutex
\tscanCancel  context.CancelFunc
\tscanState   ScanState
\tlastRegSnap map[uint16]uint16
}

func newApp() *App {
\tcfgPath := resolveConfigPath()
\ta := &App{
\t\tcfgPath:     cfgPath,
\t\tcfg:         defaultConfig(),
\t\tlogs:        newLogBroker(),
\t\tlastRegSnap: make(map[uint16]uint16),
\t\tscanState: ScanState{
\t\t\tRegResults:   make([]ScanRegItem, 0),
\t\t\tSlaveResults: make([]ScanSlaveItem, 0),
\t\t},
\t}
\ta.loadConfig()
\treturn a
}

func resolveConfigPath() string {
\texe, err := os.Executable()
\tif err != nil {
\t\treturn "config.json"
\t}
\treturn filepath.Join(filepath.Dir(exe), "config.json")
}

func (a *App) loadConfig() {
\tdata, err := os.ReadFile(a.cfgPath)
\tif err != nil {
\t\treturn
\t}
\tcfg := defaultConfig()
\tif err := json.Unmarshal(data, &cfg); err != nil {
\t\treturn
\t}
\tsanitizeConfig(&cfg)
\ta.cfg = cfg
}

func (a *App) saveConfigLocked() error {
\tsanitizeConfig(&a.cfg)
\tdata, err := json.MarshalIndent(a.cfg, "", "  ")
\tif err != nil {
\t\treturn err
\t}
\treturn os.WriteFile(a.cfgPath, data, 0644)
}

func sanitizeConfig(cfg *AppConfig) {
\tif cfg.BaudRate <= 0 {
\t\tcfg.BaudRate = 9600
\t}
\tif cfg.DataBits != 8 {
\t\tcfg.DataBits = 8
\t}
\tif cfg.Parity != "N" && cfg.Parity != "E" && cfg.Parity != "O" {
\t\tcfg.Parity = "N"
\t}
\tif cfg.StopBits != 1 && cfg.StopBits != 2 {
\t\tcfg.StopBits = 1
\t}
\tif cfg.SlaveID < 1 || cfg.SlaveID > 247 {
\t\tcfg.SlaveID = 1
\t}
\tif cfg.TimeoutMs < 50 || cfg.TimeoutMs > 10000 {
\t\tcfg.TimeoutMs = 500
\t}
\tif cfg.Registers.CmdFunc != "05" && cfg.Registers.CmdFunc != "06" {
\t\tcfg.Registers.CmdFunc = "06"
\t}
\tif strings.TrimSpace(cfg.Registers.CmdAddr) == "" {
\t\tcfg.Registers.CmdAddr = "0x2000"
\t}
\tif strings.TrimSpace(cfg.Registers.CmdStartVal) == "" {
\t\tcfg.Registers.CmdStartVal = "0x0001"
\t}
\tif strings.TrimSpace(cfg.Registers.CmdStopVal) == "" {
\t\tcfg.Registers.CmdStopVal = "0x0005"
\t}
\tif strings.TrimSpace(cfg.Registers.FreqSetAddr) == "" {
\t\tcfg.Registers.FreqSetAddr = "0x2001"
\t}
\tif cfg.Registers.FreqReadFunc != "03" && cfg.Registers.FreqReadFunc != "04" {
\t\tcfg.Registers.FreqReadFunc = "03"
\t}
\tif strings.TrimSpace(cfg.Registers.FreqReadAddr) == "" {
\t\tcfg.Registers.FreqReadAddr = "0x3000"
\t}
\tif cfg.Registers.FreqSetScale <= 0 {
\t\tcfg.Registers.FreqSetScale = 100
\t}
\tif cfg.Registers.FreqReadScale <= 0 {
\t\tcfg.Registers.FreqReadScale = 100
\t}
\tif cfg.Registers.StatusReadFunc != "03" && cfg.Registers.StatusReadFunc != "04" {
\t\tcfg.Registers.StatusReadFunc = "03"
\t}
\tif strings.TrimSpace(cfg.Registers.StatusReadAddr) == "" {
\t\tcfg.Registers.StatusReadAddr = "0x2100"
\t}
}

var reWinCOM = regexp.MustCompile(\`(?i)^COM(\\d+)$\`)

func normalizeSerialPort(port string) string {
\tp := strings.TrimSpace(port)
\tconst winPrefix = \`\\\\.\\\`
\tif strings.HasPrefix(p, winPrefix) {
\t\treturn p
\t}
\tif reWinCOM.MatchString(p) {
\t\t// Префикс \\\\.\\ обязателен в Windows для COM10+ и безопасно работает для COM1..COM9.
\t\treturn winPrefix + strings.ToUpper(p)
\t}
\treturn p
}

// parseUint16 поддерживает форматы HEX ("0x2000", "2000h") и DEC ("8192").
func parseUint16(s string) (uint16, error) {
\ttrimmed := strings.TrimSpace(s)
\tif trimmed == "" {
\t\treturn 0, errors.New("пустое значение")
\t}
\tvar val uint64
\tvar err error
\tlower := strings.ToLower(trimmed)
\tswitch {
\tcase strings.HasPrefix(lower, "0x"):
\t\tval, err = strconv.ParseUint(lower[2:], 16, 16)
\tcase strings.HasSuffix(lower, "h"):
\t\tval, err = strconv.ParseUint(lower[:len(lower)-1], 16, 16)
\tdefault:
\t\tval, err = strconv.ParseUint(trimmed, 10, 16)
\t}
\tif err != nil {
\t\treturn 0, fmt.Errorf("некорректное число %q (ожидается 0x0000..0xFFFF или 0..65535)", s)
\t}
\treturn uint16(val), nil
}

func formatModbusError(err error) string {
\tif err == nil {
\t\treturn ""
\t}
\tvar mbErr *modbus.ModbusError
\tif errors.As(err, &mbErr) {
\t\treturn fmt.Sprintf("Исключение Modbus (FC 0x%02X, код 0x%02X): %s",
\t\t\tmbErr.FunctionCode, mbErr.ExceptionCode, exceptionDescription(mbErr.ExceptionCode))
\t}
\tmsg := err.Error()
\tlower := strings.ToLower(msg)
\tswitch {
\tcase strings.Contains(lower, "timeout"):
\t\treturn "Таймаут ответа (Timeout): ЧРП не ответил за отведенное время. Проверьте линии A/B RS-485, Slave ID, скорость и четность."
\tcase strings.Contains(lower, "crc"):
\t\treturn fmt.Sprintf("Ошибка контрольной суммы CRC (%s): помехи на линии RS-485 или несовпадение параметров порта.", msg)
\tcase strings.Contains(lower, "response length"):
\t\treturn fmt.Sprintf("Неполный кадр ответа (%s): возможно, мал таймаут или конфликт на шине RS-485.", msg)
\tdefault:
\t\treturn fmt.Sprintf("Ошибка обмена: %s", msg)
\t}
}

func exceptionDescription(code byte) string {
\tswitch code {
\tcase 1:
\t\treturn "Illegal Function — функция не поддерживается преобразователем"
\tcase 2:
\t\treturn "Illegal Data Address — неверный адрес регистра в карте ЧРП"
\tcase 3:
\t\treturn "Illegal Data Value — недопустимое значение данных"
\tcase 4:
\t\treturn "Server Device Failure — внутренняя ошибка ЧРП"
\tcase 5:
\t\treturn "Acknowledge — команда принята к длительной обработке"
\tcase 6:
\t\treturn "Server Device Busy — ЧРП занят обработкой предыдущей команды"
\tdefault:
\t\treturn fmt.Sprintf("неизвестный код исключения 0x%02X", code)
\t}
}

func (a *App) stopScan() {
\ta.scanMu.Lock()
\tif a.scanCancel != nil {
\t\ta.scanCancel()
\t\ta.scanCancel = nil
\t}
\ta.scanState.Running = false
\ta.scanMu.Unlock()
}

func (a *App) disconnectLocked() {
\tif a.handler != nil {
\t\t_ = a.handler.Close()
\t\ta.handler = nil
\t\ta.client = nil
\t}
\tif a.connected {
\t\ta.connected = false
\t\ta.logs.Publish("INFO", "COM-порт закрыт.")
\t}
}

func (a *App) Shutdown() {
\ta.stopScan()

\ta.mu.Lock()
\ta.disconnectLocked()
\ta.mu.Unlock()

\ta.logs.CloseAll()

\tif a.httpServer != nil {
\t\tctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
\t\tdefer cancel()
\t\t_ = a.httpServer.Shutdown(ctx)
\t}
}

// --- HTTP API Handlers ---

func writeJSON(w http.ResponseWriter, status int, payload any) {
\tw.Header().Set("Content-Type", "application/json; charset=utf-8")
\tw.WriteHeader(status)
\t_ = json.NewEncoder(w).Encode(payload)
}

func (a *App) handlePorts(w http.ResponseWriter, r *http.Request) {
\tports, err := serial.GetPortsList()
\tif err != nil {
\t\twriteJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error(), "ports": []string{}})
\t\treturn
\t}
\tsort.Slice(ports, func(i, j int) bool {
\t\tmi := reWinCOM.FindStringSubmatch(ports[i])
\t\tmj := reWinCOM.FindStringSubmatch(ports[j])
\t\tif len(mi) == 2 && len(mj) == 2 {
\t\t\tni, _ := strconv.Atoi(mi[1])
\t\t\tnj, _ := strconv.Atoi(mj[1])
\t\t\treturn ni < nj
\t\t}
\t\treturn ports[i] < ports[j]
\t})
\twriteJSON(w, http.StatusOK, map[string]any{"ports": ports})
}

func (a *App) handleConfig(w http.ResponseWriter, r *http.Request) {
\tswitch r.Method {
\tcase http.MethodGet:
\t\ta.mu.Lock()
\t\tresp := map[string]any{
\t\t\t"config":    a.cfg,
\t\t\t"connected": a.connected,
\t\t\t"cfgPath":   a.cfgPath,
\t\t}
\t\ta.mu.Unlock()
\t\twriteJSON(w, http.StatusOK, resp)

\tcase http.MethodPost:
\t\tvar incoming AppConfig
\t\tif err := json.NewDecoder(r.Body).Decode(&incoming); err != nil {
\t\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"error": "Некорректный JSON: " + err.Error()})
\t\t\treturn
\t\t}
\t\tif err := validateRegisterMap(incoming.Registers); err != nil {
\t\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
\t\t\treturn
\t\t}

\t\ta.mu.Lock()
\t\ta.cfg = incoming
\t\tsanitizeConfig(&a.cfg)
\t\tif a.handler != nil {
\t\t\ta.handler.SlaveId = a.cfg.SlaveID
\t\t\ta.handler.Timeout = time.Duration(a.cfg.TimeoutMs) * time.Millisecond
\t\t}
\t\terr := a.saveConfigLocked()
\t\tcfgCopy := a.cfg
\t\ta.mu.Unlock()

\t\tif err != nil {
\t\t\twriteJSON(w, http.StatusInternalServerError, map[string]any{"error": "Не удалось сохранить config.json: " + err.Error()})
\t\t\treturn
\t\t}
\t\ta.logs.Publish("INFO", "Конфигурация и карта регистров сохранены в config.json.")
\t\twriteJSON(w, http.StatusOK, map[string]any{"ok": true, "config": cfgCopy})

\tdefault:
\t\tw.WriteHeader(http.StatusMethodNotAllowed)
\t}
}

func validateRegisterMap(reg RegisterMap) error {
\tfields := map[string]string{
\t\t"Адрес команды Пуск/Стоп": reg.CmdAddr,
\t\t"Значение ПУСК":           reg.CmdStartVal,
\t\t"Значение СТОП":           reg.CmdStopVal,
\t\t"Адрес задания частоты":   reg.FreqSetAddr,
\t\t"Адрес текущей частоты":   reg.FreqReadAddr,
\t\t"Адрес статуса ЧРП":       reg.StatusReadAddr,
\t}
\tfor name, raw := range fields {
\t\tif _, err := parseUint16(raw); err != nil {
\t\t\treturn fmt.Errorf("%s: %w", name, err)
\t\t}
\t}
\tif reg.FreqSetScale <= 0 || reg.FreqReadScale <= 0 {
\t\treturn errors.New("множитель/делитель частоты должен быть больше 0")
\t}
\treturn nil
}

func (a *App) handleConnect(w http.ResponseWriter, r *http.Request) {
\tif r.Method != http.MethodPost {
\t\tw.WriteHeader(http.StatusMethodNotAllowed)
\t\treturn
\t}
\tvar incoming AppConfig
\tif err := json.NewDecoder(r.Body).Decode(&incoming); err != nil {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"error": "Ошибка параметров подключения: " + err.Error()})
\t\treturn
\t}
\tif strings.TrimSpace(incoming.Port) == "" {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"error": "Укажите COM-порт (например, COM3)"})
\t\treturn
\t}

\ta.mu.Lock()
\tdefer a.mu.Unlock()

\ta.disconnectLocked()
\ta.cfg = incoming
\tsanitizeConfig(&a.cfg)
\t_ = a.saveConfigLocked()

\tdevPath := normalizeSerialPort(a.cfg.Port)
\th := modbus.NewRTUClientHandler(devPath)
\th.BaudRate = a.cfg.BaudRate
\th.DataBits = a.cfg.DataBits
\th.Parity = a.cfg.Parity
\th.StopBits = a.cfg.StopBits
\th.SlaveId = a.cfg.SlaveID
\th.Timeout = time.Duration(a.cfg.TimeoutMs) * time.Millisecond
\th.Logger = log.New(&snifferWriter{broker: a.logs}, "", 0)

\tif err := h.Connect(); err != nil {
\t\tmsg := fmt.Sprintf("Не удалось открыть порт %s: %v", a.cfg.Port, err)
\t\ta.logs.Publish("ERR", msg)
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"connected": false, "error": msg})
\t\treturn
\t}

\ta.handler = h
\ta.client = modbus.NewClient(h)
\ta.connected = true

\ta.logs.Publish("INFO", fmt.Sprintf("Подключено к %s (%d, %d%s%d, Slave ID=%d, Timeout=%d мс)",
\t\ta.cfg.Port, a.cfg.BaudRate, a.cfg.DataBits, a.cfg.Parity, a.cfg.StopBits, a.cfg.SlaveID, a.cfg.TimeoutMs))

\twriteJSON(w, http.StatusOK, map[string]any{"connected": true, "config": a.cfg})
}

func (a *App) handleDisconnect(w http.ResponseWriter, r *http.Request) {
\tif r.Method != http.MethodPost {
\t\tw.WriteHeader(http.StatusMethodNotAllowed)
\t\treturn
\t}
\ta.stopScan()
\ta.mu.Lock()
\ta.disconnectLocked()
\ta.mu.Unlock()
\twriteJSON(w, http.StatusOK, map[string]any{"connected": false})
}

func (a *App) readFrequencyLocked() (float64, uint16, int64, error) {
\tif !a.connected || a.client == nil {
\t\treturn 0, 0, 0, errors.New("COM-порт не подключен")
\t}
\taddr, err := parseUint16(a.cfg.Registers.FreqReadAddr)
\tif err != nil {
\t\treturn 0, 0, 0, fmt.Errorf("адрес чтения частоты: %w", err)
\t}

\tstart := time.Now()
\tvar raw []byte
\tif a.cfg.Registers.FreqReadFunc == "04" {
\t\traw, err = a.client.ReadInputRegisters(addr, 1)
\t} else {
\t\traw, err = a.client.ReadHoldingRegisters(addr, 1)
\t}
\telapsed := time.Since(start).Milliseconds()
\tif err != nil {
\t\treturn 0, 0, elapsed, err
\t}
\tif len(raw) < 2 {
\t\treturn 0, 0, elapsed, errors.New("получено меньше 2 байт данных от ЧРП")
\t}
\tregVal := binary.BigEndian.Uint16(raw[:2])
\tscale := a.cfg.Registers.FreqReadScale
\tif scale <= 0 {
\t\tscale = 100
\t}
\treturn float64(regVal) / scale, regVal, elapsed, nil
}

func decodeVfdStatus(code uint16) string {
\tswitch code {
\tcase 0x0001:
\t\treturn "Работа вперед (RUN FWD)"
\tcase 0x0002:
\t\treturn "Работа назад (RUN REV)"
\tcase 0x0003:
\t\treturn "Останов (STOP)"
\tcase 0x0004:
\t\treturn "Авария (FAULT)"
\tcase 0x0005:
\t\treturn "Нет питания (POFF)"
\tdefault:
\t\treturn fmt.Sprintf("Код 0x%04X", code)
\t}
}

func (a *App) readStatusLocked() (uint16, int64, error) {
\tif !a.connected || a.client == nil {
\t\treturn 0, 0, errors.New("COM-порт не подключен")
\t}
\taddr, err := parseUint16(a.cfg.Registers.StatusReadAddr)
\tif err != nil {
\t\treturn 0, 0, fmt.Errorf("адрес статуса ЧРП: %w", err)
\t}

\tstart := time.Now()
\tvar raw []byte
\tif a.cfg.Registers.StatusReadFunc == "04" {
\t\traw, err = a.client.ReadInputRegisters(addr, 1)
\t} else {
\t\traw, err = a.client.ReadHoldingRegisters(addr, 1)
\t}
\telapsed := time.Since(start).Milliseconds()
\tif err != nil {
\t\treturn 0, elapsed, err
\t}
\tif len(raw) < 2 {
\t\treturn 0, elapsed, errors.New("получено меньше 2 байт данных от ЧРП")
\t}
\treturn binary.BigEndian.Uint16(raw[:2]), elapsed, nil
}

func (a *App) handleTestConnection(w http.ResponseWriter, r *http.Request) {
\tif r.Method != http.MethodPost {
\t\tw.WriteHeader(http.StatusMethodNotAllowed)
\t\treturn
\t}
\ta.mu.Lock()
\tfreq, rawVal, ms, err := a.readFrequencyLocked()
\tvar statusVal uint16
\tvar statusErr error
\tif err == nil {
\t\tstatusVal, _, statusErr = a.readStatusLocked()
\t}
\ta.mu.Unlock()

\tif err != nil {
\t\tmsg := formatModbusError(err)
\t\ta.logs.Publish("ERR", "Проверка связи: "+msg)
\t\twriteJSON(w, http.StatusOK, map[string]any{
\t\t\t"ok":        false,
\t\t\t"latencyMs": ms,
\t\t\t"error":     msg,
\t\t})
\t\treturn
\t}

\tresp := map[string]any{
\t\t"ok":        true,
\t\t"latencyMs": ms,
\t\t"frequency": freq,
\t\t"rawValue":  rawVal,
\t}
\tif statusErr == nil {
\t\tresp["statusOk"] = true
\t\tresp["statusValue"] = statusVal
\t\tresp["statusText"] = decodeVfdStatus(statusVal)
\t} else {
\t\tresp["statusOk"] = false
\t\tresp["statusError"] = formatModbusError(statusErr)
\t}
\twriteJSON(w, http.StatusOK, resp)
}

func (a *App) handleReadFrequency(w http.ResponseWriter, r *http.Request) {
\ta.mu.Lock()
\tfreq, rawVal, ms, err := a.readFrequencyLocked()
\tvar statusVal uint16
\tvar statusErr error
\tif err == nil {
\t\tstatusVal, _, statusErr = a.readStatusLocked()
\t}
\ta.mu.Unlock()

\tif err != nil {
\t\tmsg := formatModbusError(err)
\t\ta.logs.Publish("ERR", "Чтение частоты: "+msg)
\t\twriteJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg})
\t\treturn
\t}
\tresp := map[string]any{
\t\t"ok":        true,
\t\t"frequency": freq,
\t\t"rawValue":  rawVal,
\t\t"latencyMs": ms,
\t}
\tif statusErr == nil {
\t\tresp["statusOk"] = true
\t\tresp["statusValue"] = statusVal
\t\tresp["statusText"] = decodeVfdStatus(statusVal)
\t} else {
\t\tresp["statusOk"] = false
\t\tresp["statusError"] = formatModbusError(statusErr)
\t}
\twriteJSON(w, http.StatusOK, resp)
}

func (a *App) handleReadStatus(w http.ResponseWriter, r *http.Request) {
\ta.mu.Lock()
\tstatusVal, ms, err := a.readStatusLocked()
\ta.mu.Unlock()

\tif err != nil {
\t\tmsg := formatModbusError(err)
\t\ta.logs.Publish("ERR", "Чтение статуса: "+msg)
\t\twriteJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg})
\t\treturn
\t}
\twriteJSON(w, http.StatusOK, map[string]any{
\t\t"ok":          true,
\t\t"statusValue": statusVal,
\t\t"statusText":  decodeVfdStatus(statusVal),
\t\t"latencyMs":   ms,
\t})
}

func (a *App) handleWriteFrequency(w http.ResponseWriter, r *http.Request) {
\tif r.Method != http.MethodPost {
\t\tw.WriteHeader(http.StatusMethodNotAllowed)
\t\treturn
\t}
\tvar req struct {
\t\tFrequency float64 \`json:"frequency"\`
\t}
\tif err := json.NewDecoder(r.Body).Decode(&req); err != nil {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректное значение частоты"})
\t\treturn
\t}
\tif req.Frequency < 0 {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Частота не может быть отрицательной"})
\t\treturn
\t}

\ta.mu.Lock()
\tdefer a.mu.Unlock()

\tif !a.connected || a.client == nil {
\t\twriteJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "COM-порт не подключен"})
\t\treturn
\t}
\taddr, err := parseUint16(a.cfg.Registers.FreqSetAddr)
\tif err != nil {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
\t\treturn
\t}
\tscaled := math.Round(req.Frequency * a.cfg.Registers.FreqSetScale)
\tif scaled < 0 || scaled > 65535 {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{
\t\t\t"ok":    false,
\t\t\t"error": fmt.Sprintf("Масштабированное значение %.0f выходит за пределы uint16 (0..65535)", scaled),
\t\t})
\t\treturn
\t}
\tregVal := uint16(scaled)

\tstart := time.Now()
\t_, err = a.client.WriteSingleRegister(addr, regVal)
\tms := time.Since(start).Milliseconds()
\tif err != nil {
\t\tmsg := formatModbusError(err)
\t\ta.logs.Publish("ERR", "Запись частоты: "+msg)
\t\twriteJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg})
\t\treturn
\t}
\ta.logs.Publish("INFO", fmt.Sprintf("Задана частота %.2f Гц (регистр 0x%04X = %d / 0x%04X, %d мс)",
\t\treq.Frequency, addr, regVal, regVal, ms))
\twriteJSON(w, http.StatusOK, map[string]any{"ok": true, "rawValue": regVal, "latencyMs": ms})
}

func (a *App) handleCommand(w http.ResponseWriter, r *http.Request) {
\tif r.Method != http.MethodPost {
\t\tw.WriteHeader(http.StatusMethodNotAllowed)
\t\treturn
\t}
\tvar req struct {
\t\tAction string \`json:"action"\` // "start" | "stop"
\t}
\tif err := json.NewDecoder(r.Body).Decode(&req); err != nil {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректный запрос команды"})
\t\treturn
\t}

\ta.mu.Lock()
\tdefer a.mu.Unlock()

\tif !a.connected || a.client == nil {
\t\twriteJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "COM-порт не подключен"})
\t\treturn
\t}

\taddr, err := parseUint16(a.cfg.Registers.CmdAddr)
\tif err != nil {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
\t\treturn
\t}

\tvar valStr, label string
\tswitch req.Action {
\tcase "start":
\t\tvalStr = a.cfg.Registers.CmdStartVal
\t\tlabel = "ПУСК ВПЕРЕД"
\tcase "stop":
\t\tvalStr = a.cfg.Registers.CmdStopVal
\t\tlabel = "СТОП"
\tdefault:
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Неизвестная команда"})
\t\treturn
\t}

\tval, err := parseUint16(valStr)
\tif err != nil {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
\t\treturn
\t}

\tstart := time.Now()
\tif a.cfg.Registers.CmdFunc == "05" {
\t\t// Для FC 0x05 (Write Single Coil) стандарт Modbus допускает 0xFF00 (ON) и 0x0000 (OFF).
\t\tcoilVal := uint16(0x0000)
\t\tif val != 0 {
\t\t\tcoilVal = 0xFF00
\t\t}
\t\t_, err = a.client.WriteSingleCoil(addr, coilVal)
\t} else {
\t\t_, err = a.client.WriteSingleRegister(addr, val)
\t}
\tms := time.Since(start).Milliseconds()

\tif err != nil {
\t\tmsg := formatModbusError(err)
\t\ta.logs.Publish("ERR", fmt.Sprintf("Команда %s: %s", label, msg))
\t\twriteJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg})
\t\treturn
\t}

\ta.logs.Publish("INFO", fmt.Sprintf("Команда %s выполнена (FC 0x%s, адрес 0x%04X, значение 0x%04X, %d мс)",
\t\tlabel, a.cfg.Registers.CmdFunc, addr, val, ms))
\twriteJSON(w, http.StatusOK, map[string]any{"ok": true, "latencyMs": ms})
}

func (a *App) handleRawRequest(w http.ResponseWriter, r *http.Request) {
\tif r.Method != http.MethodPost {
\t\tw.WriteHeader(http.StatusMethodNotAllowed)
\t\treturn
\t}
\tvar req struct {
\t\tFuncCode int    \`json:"funcCode"\` // 3, 4, 6, 16
\t\tAddress  string \`json:"address"\`
\t\tValue    string \`json:"value"\`
\t}
\tif err := json.NewDecoder(r.Body).Decode(&req); err != nil {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректный JSON"})
\t\treturn
\t}

\taddr, err := parseUint16(req.Address)
\tif err != nil {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Адрес: " + err.Error()})
\t\treturn
\t}

\ta.mu.Lock()
\tdefer a.mu.Unlock()

\tif !a.connected || a.client == nil {
\t\twriteJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "COM-порт не подключен"})
\t\treturn
\t}

\tstart := time.Now()
\tvar resultBytes []byte
\tvar summary string

\tswitch req.FuncCode {
\tcase 3, 4:
\t\tqty, perr := parseUint16(req.Value)
\t\tif perr != nil || qty < 1 || qty > 125 {
\t\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Количество регистров должно быть от 1 до 125"})
\t\t\treturn
\t\t}
\t\tif req.FuncCode == 3 {
\t\t\tresultBytes, err = a.client.ReadHoldingRegisters(addr, qty)
\t\t} else {
\t\t\tresultBytes, err = a.client.ReadInputRegisters(addr, qty)
\t\t}
\t\tif err == nil {
\t\t\tregs := make([]string, 0, len(resultBytes)/2)
\t\t\tfor i := 0; i+1 < len(resultBytes); i += 2 {
\t\t\t\tv := binary.BigEndian.Uint16(resultBytes[i : i+2])
\t\t\t\tregs = append(regs, fmt.Sprintf("[0x%04X]=%d (0x%04X)", addr+uint16(i/2), v, v))
\t\t\t}
\t\t\tsummary = strings.Join(regs, ", ")
\t\t}

\tcase 6:
\t\tval, perr := parseUint16(req.Value)
\t\tif perr != nil {
\t\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Значение: " + perr.Error()})
\t\t\treturn
\t\t}
\t\tresultBytes, err = a.client.WriteSingleRegister(addr, val)
\t\tif err == nil {
\t\t\tsummary = fmt.Sprintf("Записано [0x%04X] = %d (0x%04X)", addr, val, val)
\t\t}

\tcase 16:
\t\ttokens := strings.FieldsFunc(req.Value, func(r rune) bool {
\t\t\treturn r == ',' || r == ';' || r == ' ' || r == '\\t'
\t\t})
\t\tif len(tokens) == 0 || len(tokens) > 123 {
\t\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Укажите от 1 до 123 значений через запятую или пробел"})
\t\t\treturn
\t\t}
\t\tpayload := make([]byte, len(tokens)*2)
\t\tfor i, tok := range tokens {
\t\t\tv, perr := parseUint16(tok)
\t\t\tif perr != nil {
\t\t\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": fmt.Sprintf("Элемент #%d: %v", i+1, perr)})
\t\t\t\treturn
\t\t\t}
\t\t\tbinary.BigEndian.PutUint16(payload[i*2:], v)
\t\t}
\t\tresultBytes, err = a.client.WriteMultipleRegisters(addr, uint16(len(tokens)), payload)
\t\tif err == nil {
\t\t\tsummary = fmt.Sprintf("Записано %d рег., начиная с 0x%04X", len(tokens), addr)
\t\t}

\tdefault:
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Поддерживаются функции FC 03, 04, 06, 16"})
\t\treturn
\t}

\tms := time.Since(start).Milliseconds()
\tif err != nil {
\t\tmsg := formatModbusError(err)
\t\ta.logs.Publish("ERR", fmt.Sprintf("Ручной запрос FC %02d: %s", req.FuncCode, msg))
\t\twriteJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg, "latencyMs": ms})
\t\treturn
\t}

\ta.logs.Publish("INFO", fmt.Sprintf("Ручной запрос FC %02d ОК (%d мс): %s", req.FuncCode, ms, summary))
\twriteJSON(w, http.StatusOK, map[string]any{
\t\t"ok":        true,
\t\t"summary":   summary,
\t\t"hex":       fmt.Sprintf("% X", resultBytes),
\t\t"latencyMs": ms,
\t})
}

func (a *App) handleLogsStream(w http.ResponseWriter, r *http.Request) {
\tflusher, ok := w.(http.Flusher)
\tif !ok {
\t\thttp.Error(w, "Streaming unsupported", http.StatusInternalServerError)
\t\treturn
\t}

\tw.Header().Set("Content-Type", "text/event-stream")
\tw.Header().Set("Cache-Control", "no-cache")
\tw.Header().Set("Connection", "keep-alive")

\tch, history := a.logs.Subscribe()
\tdefer a.logs.Unsubscribe(ch)

\tsendEntry := func(e LogEntry) {
\t\tb, _ := json.Marshal(e)
\t\t_, _ = fmt.Fprintf(w, "data: %s\\n\\n", b)
\t\tflusher.Flush()
\t}

\tfor _, e := range history {
\t\tsendEntry(e)
\t}

\tfor {
\t\tselect {
\t\tcase <-r.Context().Done():
\t\t\treturn
\t\tcase entry, open := <-ch:
\t\t\tif !open {
\t\t\t\treturn
\t\t\t}
\t\t\tsendEntry(entry)
\t\t}
\t}
}

func (a *App) handleLogsClear(w http.ResponseWriter, r *http.Request) {
\tif r.Method != http.MethodPost {
\t\tw.WriteHeader(http.StatusMethodNotAllowed)
\t\treturn
\t}
\ta.logs.Clear()
\twriteJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// --- Сканер регистров и Slave ID ---

func (a *App) handleScanStatus(w http.ResponseWriter, r *http.Request) {
\ta.scanMu.Lock()
\tstateCopy := a.scanState
\tstateCopy.RegResults = append([]ScanRegItem(nil), a.scanState.RegResults...)
\tstateCopy.SlaveResults = append([]ScanSlaveItem(nil), a.scanState.SlaveResults...)
\ta.scanMu.Unlock()
\twriteJSON(w, http.StatusOK, stateCopy)
}

func (a *App) handleScanStop(w http.ResponseWriter, r *http.Request) {
\tif r.Method != http.MethodPost {
\t\tw.WriteHeader(http.StatusMethodNotAllowed)
\t\treturn
\t}
\ta.stopScan()
\ta.logs.Publish("INFO", "Сканирование остановлено пользователем.")
\twriteJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *App) handleScanRegisters(w http.ResponseWriter, r *http.Request) {
\tif r.Method != http.MethodPost {
\t\tw.WriteHeader(http.StatusMethodNotAllowed)
\t\treturn
\t}
\tvar req struct {
\t\tFuncCode  int    \`json:"funcCode"\` // 3 или 4
\t\tStartAddr string \`json:"startAddr"\`
\t\tEndAddr   string \`json:"endAddr"\`
\t}
\tif err := json.NewDecoder(r.Body).Decode(&req); err != nil {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректные параметры сканирования"})
\t\treturn
\t}
\tif req.FuncCode != 3 && req.FuncCode != 4 {
\t\treq.FuncCode = 3
\t}
\tstartAddr, err := parseUint16(req.StartAddr)
\tif err != nil {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Начальный адрес: " + err.Error()})
\t\treturn
\t}
\tendAddr, err := parseUint16(req.EndAddr)
\tif err != nil {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Конечный адрес: " + err.Error()})
\t\treturn
\t}
\tif endAddr < startAddr {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Конечный адрес меньше начального"})
\t\treturn
\t}
\ttotal := int(endAddr) - int(startAddr) + 1
\tif total > 2048 {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "За один проход рекомендуется сканировать не более 2048 регистров"})
\t\treturn
\t}

\ta.mu.Lock()
\tisConn := a.connected && a.client != nil
\ta.mu.Unlock()
\tif !isConn {
\t\twriteJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "COM-порт не подключен"})
\t\treturn
\t}

\ta.stopScan()
\tctx, cancel := context.WithCancel(context.Background())

\ta.scanMu.Lock()
\ta.scanCancel = cancel
\ta.scanState = ScanState{
\t\tRunning:      true,
\t\tMode:         "registers",
\t\tProgress:     0,
\t\tTotal:        total,
\t\tCurrentLabel: fmt.Sprintf("0x%04X", startAddr),
\t\tRegResults:   make([]ScanRegItem, 0, 32),
\t\tSlaveResults: a.scanState.SlaveResults,
\t}
\ta.scanMu.Unlock()

\ta.logs.Publish("INFO", fmt.Sprintf("Сканирование регистров FC %02d: 0x%04X..0x%04X (%d адр.)", req.FuncCode, startAddr, endAddr, total))
\tgo a.runRegisterScan(ctx, req.FuncCode, startAddr, endAddr)
\twriteJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *App) readRegBlock(fc int, addr, qty uint16) ([]byte, error) {
\ta.mu.Lock()
\tdefer a.mu.Unlock()
\tif !a.connected || a.client == nil {
\t\treturn nil, errors.New("COM-порт закрыт")
\t}
\tif fc == 4 {
\t\treturn a.client.ReadInputRegisters(addr, qty)
\t}
\treturn a.client.ReadHoldingRegisters(addr, qty)
}

func (a *App) runRegisterScan(ctx context.Context, fc int, startAddr, endAddr uint16) {
\tconst batchSize = 8
\tnewSnap := make(map[uint16]uint16)
\tconsecutiveTimeouts := 0

\trecordItem := func(addr, val uint16) {
\t\tnewSnap[addr] = val
\t\ta.scanMu.Lock()
\t\tvar prevPtr *uint16
\t\tchanged := false
\t\tif prev, had := a.lastRegSnap[addr]; had {
\t\t\tp := prev
\t\t\tprevPtr = &p
\t\t\tchanged = (prev != val)
\t\t}
\t\ta.scanState.RegResults = append(a.scanState.RegResults, ScanRegItem{
\t\t\tAddress:   addr,
\t\t\tAddrHex:   fmt.Sprintf("0x%04X", addr),
\t\t\tFuncCode:  fc,
\t\t\tValue:     val,
\t\t\tValueHex:  fmt.Sprintf("0x%04X", val),
\t\t\tPrevValue: prevPtr,
\t\t\tChanged:   changed,
\t\t})
\t\ta.scanMu.Unlock()
\t}

\tcur := int(startAddr)
\tend := int(endAddr)

\tfor cur <= end {
\t\tif ctx.Err() != nil {
\t\t\tbreak
\t\t}
\t\tqty := batchSize
\t\tif cur+qty-1 > end {
\t\t\tqty = end - cur + 1
\t\t}

\t\ta.scanMu.Lock()
\t\ta.scanState.CurrentLabel = fmt.Sprintf("0x%04X..0x%04X", cur, cur+qty-1)
\t\ta.scanMu.Unlock()

\t\traw, err := a.readRegBlock(fc, uint16(cur), uint16(qty))
\t\tif err == nil {
\t\t\tconsecutiveTimeouts = 0
\t\t\tfor i := 0; i < qty && i*2+1 < len(raw); i++ {
\t\t\t\tv := binary.BigEndian.Uint16(raw[i*2 : i*2+2])
\t\t\t\trecordItem(uint16(cur+i), v)
\t\t\t}
\t\t\tcur += qty
\t\t\ta.scanMu.Lock()
\t\t\ta.scanState.Progress = cur - int(startAddr)
\t\t\ta.scanMu.Unlock()
\t\t\tcontinue
\t\t}

\t\t// Если блок не прочитался из-за «дырки» в карте регистров ЧРП — проверяем по одному.
\t\tvar mbErr *modbus.ModbusError
\t\tisTimeout := strings.Contains(strings.ToLower(err.Error()), "timeout")
\t\tif qty > 1 && errors.As(err, &mbErr) {
\t\t\tfor offset := 0; offset < qty; offset++ {
\t\t\t\tif ctx.Err() != nil {
\t\t\t\t\tbreak
\t\t\t\t}
\t\t\t\taddr := uint16(cur + offset)
\t\t\t\ta.scanMu.Lock()
\t\t\t\ta.scanState.CurrentLabel = fmt.Sprintf("0x%04X", addr)
\t\t\t\ta.scanMu.Unlock()

\t\t\t\tsRaw, sErr := a.readRegBlock(fc, addr, 1)
\t\t\t\tif sErr == nil && len(sRaw) >= 2 {
\t\t\t\t\tconsecutiveTimeouts = 0
\t\t\t\t\trecordItem(addr, binary.BigEndian.Uint16(sRaw[:2]))
\t\t\t\t} else if sErr != nil && strings.Contains(strings.ToLower(sErr.Error()), "timeout") {
\t\t\t\t\tconsecutiveTimeouts++
\t\t\t\t\tif consecutiveTimeouts >= 3 {
\t\t\t\t\t\ta.scanMu.Lock()
\t\t\t\t\t\ta.scanState.Error = "Нет ответа от ЧРП (3 таймаута подряд) — сканирование остановлено."
\t\t\t\t\t\ta.scanMu.Unlock()
\t\t\t\t\t\tgoto done
\t\t\t\t\t}
\t\t\t\t}
\t\t\t\ta.scanMu.Lock()
\t\t\t\ta.scanState.Progress = (cur + offset + 1) - int(startAddr)
\t\t\t\ta.scanMu.Unlock()
\t\t\t}
\t\t\tcur += qty
\t\t\tcontinue
\t\t}

\t\tif isTimeout {
\t\t\tconsecutiveTimeouts++
\t\t\tif consecutiveTimeouts >= 3 {
\t\t\t\ta.scanMu.Lock()
\t\t\t\ta.scanState.Error = "Нет ответа от ЧРП (3 таймаута подряд) — проверьте подключение RS-485 и Slave ID."
\t\t\t\ta.scanMu.Unlock()
\t\t\t\tbreak
\t\t\t}
\t\t}
\t\tcur += qty
\t\ta.scanMu.Lock()
\t\ta.scanState.Progress = cur - int(startAddr)
\t\ta.scanMu.Unlock()
\t}

done:
\ta.scanMu.Lock()
\tfor k, v := range newSnap {
\t\ta.lastRegSnap[k] = v
\t}
\tfound := len(a.scanState.RegResults)
\ta.scanState.Running = false
\ta.scanCancel = nil
\ta.scanMu.Unlock()
\ta.logs.Publish("INFO", fmt.Sprintf("Сканирование регистров завершено: найдено %d.", found))
}

func (a *App) handleScanSlaves(w http.ResponseWriter, r *http.Request) {
\tif r.Method != http.MethodPost {
\t\tw.WriteHeader(http.StatusMethodNotAllowed)
\t\treturn
\t}
\tvar req struct {
\t\tStartID  int    \`json:"startId"\`
\t\tEndID    int    \`json:"endId"\`
\t\tFuncCode int    \`json:"funcCode"\`
\t\tTestAddr string \`json:"testAddr"\`
\t}
\tif err := json.NewDecoder(r.Body).Decode(&req); err != nil {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректные параметры поиска"})
\t\treturn
\t}
\tif req.StartID < 1 {
\t\treq.StartID = 1
\t}
\tif req.EndID > 247 {
\t\treq.EndID = 247
\t}
\tif req.EndID < req.StartID {
\t\twriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Конечный Slave ID меньше начального"})
\t\treturn
\t}
\tif req.FuncCode != 3 && req.FuncCode != 4 {
\t\treq.FuncCode = 3
\t}
\ttestAddr, err := parseUint16(req.TestAddr)
\tif err != nil {
\t\ttestAddr = 0x3000
\t}

\ta.mu.Lock()
\tisConn := a.connected && a.client != nil
\ta.mu.Unlock()
\tif !isConn {
\t\twriteJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "COM-порт не подключен"})
\t\treturn
\t}

\ta.stopScan()
\tctx, cancel := context.WithCancel(context.Background())

\ta.scanMu.Lock()
\ta.scanCancel = cancel
\ta.scanState = ScanState{
\t\tRunning:      true,
\t\tMode:         "slaves",
\t\tProgress:     0,
\t\tTotal:        req.EndID - req.StartID + 1,
\t\tCurrentLabel: fmt.Sprintf("ID %d", req.StartID),
\t\tRegResults:   a.scanState.RegResults,
\t\tSlaveResults: make([]ScanSlaveItem, 0, 8),
\t}
\ta.scanMu.Unlock()

\ta.logs.Publish("INFO", fmt.Sprintf("Поиск устройств Modbus RTU: Slave ID %d..%d (адрес 0x%04X)", req.StartID, req.EndID, testAddr))
\tgo a.runSlaveScan(ctx, req.StartID, req.EndID, req.FuncCode, testAddr)
\twriteJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *App) runSlaveScan(ctx context.Context, startID, endID, fc int, testAddr uint16) {
\tfor id := startID; id <= endID; id++ {
\t\tif ctx.Err() != nil {
\t\t\tbreak
\t\t}
\t\ta.scanMu.Lock()
\t\ta.scanState.CurrentLabel = fmt.Sprintf("ID %d", id)
\t\ta.scanMu.Unlock()

\t\ta.mu.Lock()
\t\tif !a.connected || a.handler == nil || a.client == nil {
\t\t\ta.mu.Unlock()
\t\t\tbreak
\t\t}
\t\torigID := a.handler.SlaveId
\t\torigTimeout := a.handler.Timeout
\t\ta.handler.SlaveId = byte(id)
\t\tif origTimeout > 180*time.Millisecond {
\t\t\ta.handler.Timeout = 180 * time.Millisecond
\t\t}

\t\tstart := time.Now()
\t\tvar raw []byte
\t\tvar err error
\t\tif fc == 4 {
\t\t\traw, err = a.client.ReadInputRegisters(testAddr, 1)
\t\t} else {
\t\t\traw, err = a.client.ReadHoldingRegisters(testAddr, 1)
\t\t}
\t\tms := time.Since(start).Milliseconds()

\t\ta.handler.SlaveId = origID
\t\ta.handler.Timeout = origTimeout
\t\ta.mu.Unlock()

\t\tvar mbErr *modbus.ModbusError
\t\tif err == nil && len(raw) >= 2 {
\t\t\tv := binary.BigEndian.Uint16(raw[:2])
\t\t\ta.scanMu.Lock()
\t\t\ta.scanState.SlaveResults = append(a.scanState.SlaveResults, ScanSlaveItem{
\t\t\t\tSlaveID:     byte(id),
\t\t\t\tLatencyMs:   ms,
\t\t\t\tStatus:      "Ответил (OK)",
\t\t\t\tSampleValue: fmt.Sprintf("%d (0x%04X)", v, v),
\t\t\t})
\t\t\ta.scanMu.Unlock()
\t\t} else if errors.As(err, &mbErr) {
\t\t\t// Ответ с кодом исключения также подтверждает наличие живого Modbus-устройства на данном ID.
\t\t\ta.scanMu.Lock()
\t\t\ta.scanState.SlaveResults = append(a.scanState.SlaveResults, ScanSlaveItem{
\t\t\t\tSlaveID:     byte(id),
\t\t\t\tLatencyMs:   ms,
\t\t\t\tStatus:      fmt.Sprintf("Устройство отвечает (Exception 0x%02X)", mbErr.ExceptionCode),
\t\t\t\tSampleValue: "—",
\t\t\t})
\t\t\ta.scanMu.Unlock()
\t\t}

\t\ta.scanMu.Lock()
\t\ta.scanState.Progress = id - startID + 1
\t\ta.scanMu.Unlock()
\t}

\ta.scanMu.Lock()
\tfound := len(a.scanState.SlaveResults)
\ta.scanState.Running = false
\ta.scanCancel = nil
\ta.scanMu.Unlock()
\ta.logs.Publish("INFO", fmt.Sprintf("Поиск Slave ID завершен: найдено устройств — %d.", found))
}

func main() {
\tapp := newApp()
\tdefer app.Shutdown()

\tmux := http.NewServeMux()
\tmux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
\t\tw.Header().Set("Content-Type", "text/html; charset=utf-8")
\t\tw.Header().Set("Cache-Control", "no-store")
\t\t_, _ = w.Write(embeddedHTML)
\t})
\tmux.HandleFunc("/api/ports", app.handlePorts)
\tmux.HandleFunc("/api/config", app.handleConfig)
\tmux.HandleFunc("/api/connect", app.handleConnect)
\tmux.HandleFunc("/api/disconnect", app.handleDisconnect)
\tmux.HandleFunc("/api/test", app.handleTestConnection)
\tmux.HandleFunc("/api/freq/read", app.handleReadFrequency)
\tmux.HandleFunc("/api/freq/write", app.handleWriteFrequency)
\tmux.HandleFunc("/api/status/read", app.handleReadStatus)
\tmux.HandleFunc("/api/command", app.handleCommand)
\tmux.HandleFunc("/api/raw", app.handleRawRequest)
\tmux.HandleFunc("/api/logs/stream", app.handleLogsStream)
\tmux.HandleFunc("/api/logs/clear", app.handleLogsClear)
\tmux.HandleFunc("/api/scan/registers", app.handleScanRegisters)
\tmux.HandleFunc("/api/scan/slaves", app.handleScanSlaves)
\tmux.HandleFunc("/api/scan/status", app.handleScanStatus)
\tmux.HandleFunc("/api/scan/stop", app.handleScanStop)

\t// Локальный сервер только на loopback 127.0.0.1 со случайным свободным портом
\tln, err := net.Listen("tcp", "127.0.0.1:0")
\tif err != nil {
\t\tlog.Fatalf("Не удалось запустить локальный HTTP-сервер: %v", err)
\t}

\tapp.httpServer = &http.Server{
\t\tHandler:           mux,
\t\tReadHeaderTimeout: 5 * time.Second,
\t}

\tgo func() {
\t\t_ = app.httpServer.Serve(ln)
\t}()

\turl := fmt.Sprintf("http://%s/", ln.Addr().String())
\tapp.logs.Publish("INFO", "Приложение готово. Выберите COM-порт и нажмите «Подключиться».")

\t// IconId: 2 соответствует RT_GROUP_ICON, создаваемому akavel/rsrc для однослойной app.ico.
\tw := webview2.NewWithOptions(webview2.WebViewOptions{
\t\tDebug:     false,
\t\tAutoFocus: true,
\t\tWindowOptions: webview2.WindowOptions{
\t\t\tTitle:  "ONI A650 Modbus Tester",
\t\t\tWidth:  1024,
\t\t\tHeight: 720,
\t\t\tIconId: 2,
\t\t\tCenter: true,
\t\t},
\t})
\tif w == nil {
\t\tlog.Fatal("Не удалось инициализировать WebView2 Runtime. Установите Microsoft Edge WebView2 Runtime.")
\t}

\tw.Navigate(url)
\tw.Run()

\t// Корректное завершение при закрытии окна: освобождение WebView2, COM-порта и сервера.
\tw.Destroy()
\tapp.Shutdown()
\tos.Exit(0)
}
`;
