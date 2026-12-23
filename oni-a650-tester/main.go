package main

import (
	"context"
	_ "embed"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/goburrow/modbus"
	webview2 "github.com/jchv/go-webview2"
	"go.bug.st/serial"
)

//go:embed index.html
var embeddedHTML []byte

// RegisterMap хранит настраиваемые адреса и параметры регистров ЧРП ONI A650.
type RegisterMap struct {
	CmdFunc        string  `json:"cmdFunc"`        // "06" (Write Single Register) или "05" (Write Single Coil)
	CmdAddr        string  `json:"cmdAddr"`        // По умолчанию "0x2000" (в ПЛК 0x42000)
	CmdStartVal    string  `json:"cmdStartVal"`    // По умолчанию "0x0001"
	CmdStopVal     string  `json:"cmdStopVal"`     // По умолчанию "0x0005" (или "0x0006")
	FreqSetAddr    string  `json:"freqSetAddr"`    // По умолчанию "0x2001" (в ПЛК 0x42001)
	FreqSetScale   float64 `json:"freqSetScale"`   // По умолчанию 100 (25.5 Гц -> 2550)
	FreqReadFunc   string  `json:"freqReadFunc"`   // "03" (Holding) или "04" (Input)
	FreqReadAddr   string  `json:"freqReadAddr"`   // По умолчанию "0x3000" (в ПЛК 0x43000)
	FreqReadScale  float64 `json:"freqReadScale"`  // По умолчанию 100 (2550 -> 25.50 Гц)
	StatusReadFunc string  `json:"statusReadFunc"` // "03" (Holding) или "04" (Input)
	StatusReadAddr string  `json:"statusReadAddr"` // По умолчанию "0x2100" (в ПЛК 0x42100)
}

// AppConfig сохраняется в config.json рядом с исполняемым .exe файлом.
type AppConfig struct {
	Port      string      `json:"port"`
	BaudRate  int         `json:"baudRate"`
	DataBits  int         `json:"dataBits"`
	Parity    string      `json:"parity"`   // "N", "E", "O"
	StopBits  int         `json:"stopBits"` // 1, 2
	SlaveID   byte        `json:"slaveId"`  // 1..247
	TimeoutMs int         `json:"timeoutMs"`
	Registers RegisterMap `json:"registers"`
}

func defaultConfig() AppConfig {
	return AppConfig{
		Port:      "COM1",
		BaudRate:  9600,
		DataBits:  8,
		Parity:    "N",
		StopBits:  1,
		SlaveID:   1,
		TimeoutMs: 500,
		Registers: RegisterMap{
			CmdFunc:        "06",
			CmdAddr:        "0x2000",
			CmdStartVal:    "0x0001",
			CmdStopVal:     "0x0005",
			FreqSetAddr:    "0x2001",
			FreqSetScale:   100,
			FreqReadFunc:   "03",
			FreqReadAddr:   "0x3000",
			FreqReadScale:  100,
			StatusReadFunc: "03",
			StatusReadAddr: "0x2100",
		},
	}
}

// LogEntry описывает одну запись в сниффере Modbus RTU.
type LogEntry struct {
	ID        int64  `json:"id"`
	Timestamp string `json:"timestamp"`
	Kind      string `json:"kind"` // "TX", "RX", "ERR", "INFO"
	Text      string `json:"text"`
}

// LogBroker потокобезопасно хранит историю пакетов и транслирует их в HMI через SSE.
type LogBroker struct {
	mu          sync.Mutex
	nextID      int64
	entries     []LogEntry
	subscribers map[chan LogEntry]struct{}
	closed      bool
}

func newLogBroker() *LogBroker {
	return &LogBroker{
		entries:     make([]LogEntry, 0, 256),
		subscribers: make(map[chan LogEntry]struct{}),
	}
}

func (b *LogBroker) Publish(kind, text string) {
	b.mu.Lock()
	if b.closed {
		b.mu.Unlock()
		return
	}
	b.nextID++
	entry := LogEntry{
		ID:        b.nextID,
		Timestamp: time.Now().Format("15:04:05.000"),
		Kind:      kind,
		Text:      text,
	}
	b.entries = append(b.entries, entry)
	if len(b.entries) > 600 {
		b.entries = b.entries[len(b.entries)-500:]
	}
	for ch := range b.subscribers {
		select {
		case ch <- entry:
		default:
		}
	}
	b.mu.Unlock()
}

func (b *LogBroker) Subscribe() (chan LogEntry, []LogEntry) {
	b.mu.Lock()
	defer b.mu.Unlock()
	history := make([]LogEntry, len(b.entries))
	copy(history, b.entries)
	ch := make(chan LogEntry, 64)
	if !b.closed {
		b.subscribers[ch] = struct{}{}
	}
	return ch, history
}

func (b *LogBroker) Unsubscribe(ch chan LogEntry) {
	b.mu.Lock()
	delete(b.subscribers, ch)
	b.mu.Unlock()
}

func (b *LogBroker) Clear() {
	b.mu.Lock()
	b.entries = b.entries[:0]
	b.mu.Unlock()
}

func (b *LogBroker) CloseAll() {
	b.mu.Lock()
	b.closed = true
	for ch := range b.subscribers {
		close(ch)
		delete(b.subscribers, ch)
	}
	b.mu.Unlock()
}

// snifferWriter перехватывает сырые TX/RX байты из goburrow/modbus.RTUClientHandler.Logger.
type snifferWriter struct {
	broker *LogBroker
}

var reGoByteSlice = regexp.MustCompile(`0x([0-9a-fA-F]{1,2})`)

func (w *snifferWriter) Write(p []byte) (int, error) {
	line := strings.TrimSpace(string(p))
	if line == "" {
		return len(p), nil
	}

	switch {
	case strings.Contains(line, "modbus: sending"):
		idx := strings.Index(line, "modbus: sending")
		payload := strings.TrimSpace(line[idx+len("modbus: sending"):])
		if hexStr := normalizeHexPayload(payload); hexStr != "" {
			w.broker.Publish("TX", hexStr)
		}
	case strings.Contains(line, "modbus: received"):
		idx := strings.Index(line, "modbus: received")
		payload := strings.TrimSpace(line[idx+len("modbus: received"):])
		if hexStr := normalizeHexPayload(payload); hexStr != "" {
			w.broker.Publish("RX", hexStr)
		}
	}
	return len(p), nil
}

// normalizeHexPayload приводит вывод goburrow/modbus ("% x" или "[]byte{0x1, ...}") к формату "01 06 20 00 00 01 43 CA".
func normalizeHexPayload(raw string) string {
	if raw == "" {
		return ""
	}
	if strings.Contains(raw, "[]byte{") {
		matches := reGoByteSlice.FindAllStringSubmatch(raw, -1)
		if len(matches) == 0 {
			return ""
		}
		parts := make([]string, 0, len(matches))
		for _, m := range matches {
			v, err := strconv.ParseUint(m[1], 16, 8)
			if err == nil {
				parts = append(parts, fmt.Sprintf("%02X", v))
			}
		}
		return strings.Join(parts, " ")
	}
	fields := strings.Fields(raw)
	parts := make([]string, 0, len(fields))
	for _, f := range fields {
		clean := strings.TrimPrefix(strings.TrimPrefix(f, "0x"), "0X")
		if v, err := strconv.ParseUint(clean, 16, 8); err == nil {
			parts = append(parts, fmt.Sprintf("%02X", v))
		}
	}
	return strings.Join(parts, " ")
}

// ScanRegItem описывает один найденный регистр при сканировании ЧРП.
type ScanRegItem struct {
	Address   uint16  `json:"address"`
	AddrHex   string  `json:"addrHex"`
	FuncCode  int     `json:"funcCode"`
	Value     uint16  `json:"value"`
	ValueHex  string  `json:"valueHex"`
	PrevValue *uint16 `json:"prevValue,omitempty"`
	Changed   bool    `json:"changed"`
}

// ScanSlaveItem описывает найденное устройство на шине RS-485.
type ScanSlaveItem struct {
	SlaveID     byte   `json:"slaveId"`
	LatencyMs   int64  `json:"latencyMs"`
	Status      string `json:"status"`
	SampleValue string `json:"sampleValue"`
}

// ScanState хранит текущее состояние фонового сканера Modbus RTU.
type ScanState struct {
	Running      bool            `json:"running"`
	Mode         string          `json:"mode"` // "registers" | "slaves"
	Progress     int             `json:"progress"`
	Total        int             `json:"total"`
	CurrentLabel string          `json:"currentLabel"`
	Error        string          `json:"error"`
	RegResults   []ScanRegItem   `json:"regResults"`
	SlaveResults []ScanSlaveItem `json:"slaveResults"`
}

// App инкапсулирует состояние Modbus RTU, конфигурацию и потокобезопасный доступ к COM-порту.
type App struct {
	mu          sync.Mutex
	cfgPath     string
	cfg         AppConfig
	handler     *modbus.RTUClientHandler
	client      modbus.Client
	connected   bool
	logs        *LogBroker
	httpServer  *http.Server
	scanMu      sync.Mutex
	scanCancel  context.CancelFunc
	scanState   ScanState
	lastRegSnap map[uint16]uint16
}

func newApp() *App {
	cfgPath := resolveConfigPath()
	a := &App{
		cfgPath:     cfgPath,
		cfg:         defaultConfig(),
		logs:        newLogBroker(),
		lastRegSnap: make(map[uint16]uint16),
		scanState: ScanState{
			RegResults:   make([]ScanRegItem, 0),
			SlaveResults: make([]ScanSlaveItem, 0),
		},
	}
	a.loadConfig()
	return a
}

func resolveConfigPath() string {
	exe, err := os.Executable()
	if err != nil {
		return "config.json"
	}
	return filepath.Join(filepath.Dir(exe), "config.json")
}

func (a *App) loadConfig() {
	data, err := os.ReadFile(a.cfgPath)
	if err != nil {
		return
	}
	cfg := defaultConfig()
	if err := json.Unmarshal(data, &cfg); err != nil {
		return
	}
	sanitizeConfig(&cfg)
	a.cfg = cfg
}

func (a *App) saveConfigLocked() error {
	sanitizeConfig(&a.cfg)
	data, err := json.MarshalIndent(a.cfg, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(a.cfgPath, data, 0644)
}

func sanitizeConfig(cfg *AppConfig) {
	if cfg.BaudRate <= 0 {
		cfg.BaudRate = 9600
	}
	if cfg.DataBits != 8 {
		cfg.DataBits = 8
	}
	if cfg.Parity != "N" && cfg.Parity != "E" && cfg.Parity != "O" {
		cfg.Parity = "N"
	}
	if cfg.StopBits != 1 && cfg.StopBits != 2 {
		cfg.StopBits = 1
	}
	if cfg.SlaveID < 1 || cfg.SlaveID > 247 {
		cfg.SlaveID = 1
	}
	if cfg.TimeoutMs < 50 || cfg.TimeoutMs > 10000 {
		cfg.TimeoutMs = 500
	}
	if cfg.Registers.CmdFunc != "05" && cfg.Registers.CmdFunc != "06" {
		cfg.Registers.CmdFunc = "06"
	}
	if strings.TrimSpace(cfg.Registers.CmdAddr) == "" {
		cfg.Registers.CmdAddr = "0x2000"
	}
	if strings.TrimSpace(cfg.Registers.CmdStartVal) == "" {
		cfg.Registers.CmdStartVal = "0x0001"
	}
	if strings.TrimSpace(cfg.Registers.CmdStopVal) == "" {
		cfg.Registers.CmdStopVal = "0x0005"
	}
	if strings.TrimSpace(cfg.Registers.FreqSetAddr) == "" {
		cfg.Registers.FreqSetAddr = "0x2001"
	}
	if cfg.Registers.FreqReadFunc != "03" && cfg.Registers.FreqReadFunc != "04" {
		cfg.Registers.FreqReadFunc = "03"
	}
	if strings.TrimSpace(cfg.Registers.FreqReadAddr) == "" {
		cfg.Registers.FreqReadAddr = "0x3000"
	}
	if cfg.Registers.FreqSetScale <= 0 {
		cfg.Registers.FreqSetScale = 100
	}
	if cfg.Registers.FreqReadScale <= 0 {
		cfg.Registers.FreqReadScale = 100
	}
	if cfg.Registers.StatusReadFunc != "03" && cfg.Registers.StatusReadFunc != "04" {
		cfg.Registers.StatusReadFunc = "03"
	}
	if strings.TrimSpace(cfg.Registers.StatusReadAddr) == "" {
		cfg.Registers.StatusReadAddr = "0x2100"
	}
}

var reWinCOM = regexp.MustCompile(`(?i)^COM(\d+)$`)

func normalizeSerialPort(port string) string {
	p := strings.TrimSpace(port)
	const winPrefix = `\\.\`
	if strings.HasPrefix(p, winPrefix) {
		return p
	}
	if reWinCOM.MatchString(p) {
		// Префикс \\.\ обязателен в Windows для COM10+ и безопасно работает для COM1..COM9.
		return winPrefix + strings.ToUpper(p)
	}
	return p
}

// parseUint16 поддерживает форматы HEX ("0x2000", "2000h") и DEC ("8192").
func parseUint16(s string) (uint16, error) {
	trimmed := strings.TrimSpace(s)
	if trimmed == "" {
		return 0, errors.New("пустое значение")
	}
	var val uint64
	var err error
	lower := strings.ToLower(trimmed)
	switch {
	case strings.HasPrefix(lower, "0x"):
		val, err = strconv.ParseUint(lower[2:], 16, 16)
	case strings.HasSuffix(lower, "h"):
		val, err = strconv.ParseUint(lower[:len(lower)-1], 16, 16)
	default:
		val, err = strconv.ParseUint(trimmed, 10, 16)
	}
	if err != nil {
		return 0, fmt.Errorf("некорректное число %q (ожидается 0x0000..0xFFFF или 0..65535)", s)
	}
	return uint16(val), nil
}

func formatModbusError(err error) string {
	if err == nil {
		return ""
	}
	var mbErr *modbus.ModbusError
	if errors.As(err, &mbErr) {
		return fmt.Sprintf("Исключение Modbus (FC 0x%02X, код 0x%02X): %s",
			mbErr.FunctionCode, mbErr.ExceptionCode, exceptionDescription(mbErr.ExceptionCode))
	}
	msg := err.Error()
	lower := strings.ToLower(msg)
	switch {
	case strings.Contains(lower, "timeout"):
		return "Таймаут ответа (Timeout): ЧРП не ответил за отведенное время. Проверьте линии A/B RS-485, Slave ID, скорость и четность."
	case strings.Contains(lower, "crc"):
		return fmt.Sprintf("Ошибка контрольной суммы CRC (%s): помехи на линии RS-485 или несовпадение параметров порта.", msg)
	case strings.Contains(lower, "response length"):
		return fmt.Sprintf("Неполный кадр ответа (%s): возможно, мал таймаут или конфликт на шине RS-485.", msg)
	default:
		return fmt.Sprintf("Ошибка обмена: %s", msg)
	}
}

func exceptionDescription(code byte) string {
	switch code {
	case 1:
		return "Illegal Function — функция не поддерживается преобразователем"
	case 2:
		return "Illegal Data Address — неверный адрес регистра в карте ЧРП"
	case 3:
		return "Illegal Data Value — недопустимое значение данных"
	case 4:
		return "Server Device Failure — внутренняя ошибка ЧРП"
	case 5:
		return "Acknowledge — команда принята к длительной обработке"
	case 6:
		return "Server Device Busy — ЧРП занят обработкой предыдущей команды"
	default:
		return fmt.Sprintf("неизвестный код исключения 0x%02X", code)
	}
}

func (a *App) stopScan() {
	a.scanMu.Lock()
	if a.scanCancel != nil {
		a.scanCancel()
		a.scanCancel = nil
	}
	a.scanState.Running = false
	a.scanMu.Unlock()
}

func (a *App) disconnectLocked() {
	if a.handler != nil {
		_ = a.handler.Close()
		a.handler = nil
		a.client = nil
	}
	if a.connected {
		a.connected = false
		a.logs.Publish("INFO", "COM-порт закрыт.")
	}
}

func (a *App) Shutdown() {
	a.stopScan()

	a.mu.Lock()
	a.disconnectLocked()
	a.mu.Unlock()

	a.logs.CloseAll()

	if a.httpServer != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
		defer cancel()
		_ = a.httpServer.Shutdown(ctx)
	}
}

// --- HTTP API Handlers ---

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func (a *App) handlePorts(w http.ResponseWriter, r *http.Request) {
	ports, err := serial.GetPortsList()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error(), "ports": []string{}})
		return
	}
	sort.Slice(ports, func(i, j int) bool {
		mi := reWinCOM.FindStringSubmatch(ports[i])
		mj := reWinCOM.FindStringSubmatch(ports[j])
		if len(mi) == 2 && len(mj) == 2 {
			ni, _ := strconv.Atoi(mi[1])
			nj, _ := strconv.Atoi(mj[1])
			return ni < nj
		}
		return ports[i] < ports[j]
	})
	writeJSON(w, http.StatusOK, map[string]any{"ports": ports})
}

func (a *App) handleConfig(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		a.mu.Lock()
		resp := map[string]any{
			"config":    a.cfg,
			"connected": a.connected,
			"cfgPath":   a.cfgPath,
		}
		a.mu.Unlock()
		writeJSON(w, http.StatusOK, resp)

	case http.MethodPost:
		var incoming AppConfig
		if err := json.NewDecoder(r.Body).Decode(&incoming); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "Некорректный JSON: " + err.Error()})
			return
		}
		if err := validateRegisterMap(incoming.Registers); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
			return
		}

		a.mu.Lock()
		a.cfg = incoming
		sanitizeConfig(&a.cfg)
		if a.handler != nil {
			a.handler.SlaveId = a.cfg.SlaveID
			a.handler.Timeout = time.Duration(a.cfg.TimeoutMs) * time.Millisecond
		}
		err := a.saveConfigLocked()
		cfgCopy := a.cfg
		a.mu.Unlock()

		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "Не удалось сохранить config.json: " + err.Error()})
			return
		}
		a.logs.Publish("INFO", "Конфигурация и карта регистров сохранены в config.json.")
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "config": cfgCopy})

	default:
		w.WriteHeader(http.StatusMethodNotAllowed)
	}
}

func validateRegisterMap(reg RegisterMap) error {
	fields := map[string]string{
		"Адрес команды Пуск/Стоп": reg.CmdAddr,
		"Значение ПУСК":           reg.CmdStartVal,
		"Значение СТОП":           reg.CmdStopVal,
		"Адрес задания частоты":   reg.FreqSetAddr,
		"Адрес текущей частоты":   reg.FreqReadAddr,
		"Адрес статуса ЧРП":       reg.StatusReadAddr,
	}
	for name, raw := range fields {
		if _, err := parseUint16(raw); err != nil {
			return fmt.Errorf("%s: %w", name, err)
		}
	}
	if reg.FreqSetScale <= 0 || reg.FreqReadScale <= 0 {
		return errors.New("множитель/делитель частоты должен быть больше 0")
	}
	return nil
}

func (a *App) handleConnect(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var incoming AppConfig
	if err := json.NewDecoder(r.Body).Decode(&incoming); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "Ошибка параметров подключения: " + err.Error()})
		return
	}
	if strings.TrimSpace(incoming.Port) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "Укажите COM-порт (например, COM3)"})
		return
	}

	a.mu.Lock()
	defer a.mu.Unlock()

	a.disconnectLocked()
	a.cfg = incoming
	sanitizeConfig(&a.cfg)
	_ = a.saveConfigLocked()

	devPath := normalizeSerialPort(a.cfg.Port)
	h := modbus.NewRTUClientHandler(devPath)
	h.BaudRate = a.cfg.BaudRate
	h.DataBits = a.cfg.DataBits
	h.Parity = a.cfg.Parity
	h.StopBits = a.cfg.StopBits
	h.SlaveId = a.cfg.SlaveID
	h.Timeout = time.Duration(a.cfg.TimeoutMs) * time.Millisecond
	h.Logger = log.New(&snifferWriter{broker: a.logs}, "", 0)

	if err := h.Connect(); err != nil {
		msg := fmt.Sprintf("Не удалось открыть порт %s: %v", a.cfg.Port, err)
		a.logs.Publish("ERR", msg)
		writeJSON(w, http.StatusBadRequest, map[string]any{"connected": false, "error": msg})
		return
	}

	a.handler = h
	a.client = modbus.NewClient(h)
	a.connected = true

	a.logs.Publish("INFO", fmt.Sprintf("Подключено к %s (%d, %d%s%d, Slave ID=%d, Timeout=%d мс)",
		a.cfg.Port, a.cfg.BaudRate, a.cfg.DataBits, a.cfg.Parity, a.cfg.StopBits, a.cfg.SlaveID, a.cfg.TimeoutMs))

	writeJSON(w, http.StatusOK, map[string]any{"connected": true, "config": a.cfg})
}

func (a *App) handleDisconnect(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	a.stopScan()
	a.mu.Lock()
	a.disconnectLocked()
	a.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"connected": false})
}

func (a *App) readFrequencyLocked() (float64, uint16, int64, error) {
	if !a.connected || a.client == nil {
		return 0, 0, 0, errors.New("COM-порт не подключен")
	}
	addr, err := parseUint16(a.cfg.Registers.FreqReadAddr)
	if err != nil {
		return 0, 0, 0, fmt.Errorf("адрес чтения частоты: %w", err)
	}

	start := time.Now()
	var raw []byte
	if a.cfg.Registers.FreqReadFunc == "04" {
		raw, err = a.client.ReadInputRegisters(addr, 1)
	} else {
		raw, err = a.client.ReadHoldingRegisters(addr, 1)
	}
	elapsed := time.Since(start).Milliseconds()
	if err != nil {
		return 0, 0, elapsed, err
	}
	if len(raw) < 2 {
		return 0, 0, elapsed, errors.New("получено меньше 2 байт данных от ЧРП")
	}
	regVal := binary.BigEndian.Uint16(raw[:2])
	scale := a.cfg.Registers.FreqReadScale
	if scale <= 0 {
		scale = 100
	}
	return float64(regVal) / scale, regVal, elapsed, nil
}

func decodeVfdStatus(code uint16) string {
	switch code {
	case 0x0001:
		return "Работа вперед (RUN FWD)"
	case 0x0002:
		return "Работа назад (RUN REV)"
	case 0x0003:
		return "Останов (STOP)"
	case 0x0004:
		return "Авария (FAULT)"
	case 0x0005:
		return "Нет питания (POFF)"
	default:
		return fmt.Sprintf("Код 0x%04X", code)
	}
}

func (a *App) readStatusLocked() (uint16, int64, error) {
	if !a.connected || a.client == nil {
		return 0, 0, errors.New("COM-порт не подключен")
	}
	addr, err := parseUint16(a.cfg.Registers.StatusReadAddr)
	if err != nil {
		return 0, 0, fmt.Errorf("адрес статуса ЧРП: %w", err)
	}

	start := time.Now()
	var raw []byte
	if a.cfg.Registers.StatusReadFunc == "04" {
		raw, err = a.client.ReadInputRegisters(addr, 1)
	} else {
		raw, err = a.client.ReadHoldingRegisters(addr, 1)
	}
	elapsed := time.Since(start).Milliseconds()
	if err != nil {
		return 0, elapsed, err
	}
	if len(raw) < 2 {
		return 0, elapsed, errors.New("получено меньше 2 байт данных от ЧРП")
	}
	return binary.BigEndian.Uint16(raw[:2]), elapsed, nil
}

func (a *App) handleTestConnection(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	a.mu.Lock()
	freq, rawVal, ms, err := a.readFrequencyLocked()
	var statusVal uint16
	var statusErr error
	if err == nil {
		statusVal, _, statusErr = a.readStatusLocked()
	}
	a.mu.Unlock()

	if err != nil {
		msg := formatModbusError(err)
		a.logs.Publish("ERR", "Проверка связи: "+msg)
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":        false,
			"latencyMs": ms,
			"error":     msg,
		})
		return
	}

	resp := map[string]any{
		"ok":        true,
		"latencyMs": ms,
		"frequency": freq,
		"rawValue":  rawVal,
	}
	if statusErr == nil {
		resp["statusOk"] = true
		resp["statusValue"] = statusVal
		resp["statusText"] = decodeVfdStatus(statusVal)
	} else {
		resp["statusOk"] = false
		resp["statusError"] = formatModbusError(statusErr)
	}
	writeJSON(w, http.StatusOK, resp)
}

func (a *App) handleReadFrequency(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	freq, rawVal, ms, err := a.readFrequencyLocked()
	var statusVal uint16
	var statusErr error
	if err == nil {
		statusVal, _, statusErr = a.readStatusLocked()
	}
	a.mu.Unlock()

	if err != nil {
		msg := formatModbusError(err)
		a.logs.Publish("ERR", "Чтение частоты: "+msg)
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg})
		return
	}
	resp := map[string]any{
		"ok":        true,
		"frequency": freq,
		"rawValue":  rawVal,
		"latencyMs": ms,
	}
	if statusErr == nil {
		resp["statusOk"] = true
		resp["statusValue"] = statusVal
		resp["statusText"] = decodeVfdStatus(statusVal)
	} else {
		resp["statusOk"] = false
		resp["statusError"] = formatModbusError(statusErr)
	}
	writeJSON(w, http.StatusOK, resp)
}

func (a *App) handleReadStatus(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	statusVal, ms, err := a.readStatusLocked()
	a.mu.Unlock()

	if err != nil {
		msg := formatModbusError(err)
		a.logs.Publish("ERR", "Чтение статуса: "+msg)
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":          true,
		"statusValue": statusVal,
		"statusText":  decodeVfdStatus(statusVal),
		"latencyMs":   ms,
	})
}

func (a *App) handleWriteFrequency(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		Frequency float64 `json:"frequency"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректное значение частоты"})
		return
	}
	if req.Frequency < 0 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Частота не может быть отрицательной"})
		return
	}

	a.mu.Lock()
	defer a.mu.Unlock()

	if !a.connected || a.client == nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "COM-порт не подключен"})
		return
	}
	addr, err := parseUint16(a.cfg.Registers.FreqSetAddr)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	scaled := math.Round(req.Frequency * a.cfg.Registers.FreqSetScale)
	if scaled < 0 || scaled > 65535 {
		writeJSON(w, http.StatusBadRequest, map[string]any{
			"ok":    false,
			"error": fmt.Sprintf("Масштабированное значение %.0f выходит за пределы uint16 (0..65535)", scaled),
		})
		return
	}
	regVal := uint16(scaled)

	start := time.Now()
	_, err = a.client.WriteSingleRegister(addr, regVal)
	ms := time.Since(start).Milliseconds()
	if err != nil {
		msg := formatModbusError(err)
		a.logs.Publish("ERR", "Запись частоты: "+msg)
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg})
		return
	}
	a.logs.Publish("INFO", fmt.Sprintf("Задана частота %.2f Гц (регистр 0x%04X = %d / 0x%04X, %d мс)",
		req.Frequency, addr, regVal, regVal, ms))
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "rawValue": regVal, "latencyMs": ms})
}

func (a *App) handleCommand(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		Action string `json:"action"` // "start" | "stop"
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректный запрос команды"})
		return
	}

	a.mu.Lock()
	defer a.mu.Unlock()

	if !a.connected || a.client == nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "COM-порт не подключен"})
		return
	}

	addr, err := parseUint16(a.cfg.Registers.CmdAddr)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}

	var valStr, label string
	switch req.Action {
	case "start":
		valStr = a.cfg.Registers.CmdStartVal
		label = "ПУСК ВПЕРЕД"
	case "stop":
		valStr = a.cfg.Registers.CmdStopVal
		label = "СТОП"
	default:
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Неизвестная команда"})
		return
	}

	val, err := parseUint16(valStr)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}

	start := time.Now()
	if a.cfg.Registers.CmdFunc == "05" {
		// Для FC 0x05 (Write Single Coil) стандарт Modbus допускает 0xFF00 (ON) и 0x0000 (OFF).
		coilVal := uint16(0x0000)
		if val != 0 {
			coilVal = 0xFF00
		}
		_, err = a.client.WriteSingleCoil(addr, coilVal)
	} else {
		_, err = a.client.WriteSingleRegister(addr, val)
	}
	ms := time.Since(start).Milliseconds()

	if err != nil {
		msg := formatModbusError(err)
		a.logs.Publish("ERR", fmt.Sprintf("Команда %s: %s", label, msg))
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg})
		return
	}

	a.logs.Publish("INFO", fmt.Sprintf("Команда %s выполнена (FC 0x%s, адрес 0x%04X, значение 0x%04X, %d мс)",
		label, a.cfg.Registers.CmdFunc, addr, val, ms))
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "latencyMs": ms})
}

func (a *App) handleRawRequest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		FuncCode int    `json:"funcCode"` // 3, 4, 6, 16
		Address  string `json:"address"`
		Value    string `json:"value"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректный JSON"})
		return
	}

	addr, err := parseUint16(req.Address)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Адрес: " + err.Error()})
		return
	}

	a.mu.Lock()
	defer a.mu.Unlock()

	if !a.connected || a.client == nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "COM-порт не подключен"})
		return
	}

	start := time.Now()
	var resultBytes []byte
	var summary string

	switch req.FuncCode {
	case 3, 4:
		qty, perr := parseUint16(req.Value)
		if perr != nil || qty < 1 || qty > 125 {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Количество регистров должно быть от 1 до 125"})
			return
		}
		if req.FuncCode == 3 {
			resultBytes, err = a.client.ReadHoldingRegisters(addr, qty)
		} else {
			resultBytes, err = a.client.ReadInputRegisters(addr, qty)
		}
		if err == nil {
			regs := make([]string, 0, len(resultBytes)/2)
			for i := 0; i+1 < len(resultBytes); i += 2 {
				v := binary.BigEndian.Uint16(resultBytes[i : i+2])
				regs = append(regs, fmt.Sprintf("[0x%04X]=%d (0x%04X)", addr+uint16(i/2), v, v))
			}
			summary = strings.Join(regs, ", ")
		}

	case 6:
		val, perr := parseUint16(req.Value)
		if perr != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Значение: " + perr.Error()})
			return
		}
		resultBytes, err = a.client.WriteSingleRegister(addr, val)
		if err == nil {
			summary = fmt.Sprintf("Записано [0x%04X] = %d (0x%04X)", addr, val, val)
		}

	case 16:
		tokens := strings.FieldsFunc(req.Value, func(r rune) bool {
			return r == ',' || r == ';' || r == ' ' || r == '\t'
		})
		if len(tokens) == 0 || len(tokens) > 123 {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Укажите от 1 до 123 значений через запятую или пробел"})
			return
		}
		payload := make([]byte, len(tokens)*2)
		for i, tok := range tokens {
			v, perr := parseUint16(tok)
			if perr != nil {
				writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": fmt.Sprintf("Элемент #%d: %v", i+1, perr)})
				return
			}
			binary.BigEndian.PutUint16(payload[i*2:], v)
		}
		resultBytes, err = a.client.WriteMultipleRegisters(addr, uint16(len(tokens)), payload)
		if err == nil {
			summary = fmt.Sprintf("Записано %d рег., начиная с 0x%04X", len(tokens), addr)
		}

	default:
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Поддерживаются функции FC 03, 04, 06, 16"})
		return
	}

	ms := time.Since(start).Milliseconds()
	if err != nil {
		msg := formatModbusError(err)
		a.logs.Publish("ERR", fmt.Sprintf("Ручной запрос FC %02d: %s", req.FuncCode, msg))
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg, "latencyMs": ms})
		return
	}

	a.logs.Publish("INFO", fmt.Sprintf("Ручной запрос FC %02d ОК (%d мс): %s", req.FuncCode, ms, summary))
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"summary":   summary,
		"hex":       fmt.Sprintf("% X", resultBytes),
		"latencyMs": ms,
	})
}

func (a *App) handleLogsStream(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "Streaming unsupported", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")

	ch, history := a.logs.Subscribe()
	defer a.logs.Unsubscribe(ch)

	sendEntry := func(e LogEntry) {
		b, _ := json.Marshal(e)
		_, _ = fmt.Fprintf(w, "data: %s\n\n", b)
		flusher.Flush()
	}

	for _, e := range history {
		sendEntry(e)
	}

	for {
		select {
		case <-r.Context().Done():
			return
		case entry, open := <-ch:
			if !open {
				return
			}
			sendEntry(entry)
		}
	}
}

func (a *App) handleLogsClear(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	a.logs.Clear()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// --- Сканер регистров и Slave ID ---

func (a *App) handleScanStatus(w http.ResponseWriter, r *http.Request) {
	a.scanMu.Lock()
	stateCopy := a.scanState
	stateCopy.RegResults = append([]ScanRegItem(nil), a.scanState.RegResults...)
	stateCopy.SlaveResults = append([]ScanSlaveItem(nil), a.scanState.SlaveResults...)
	a.scanMu.Unlock()
	writeJSON(w, http.StatusOK, stateCopy)
}

func (a *App) handleScanStop(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	a.stopScan()
	a.logs.Publish("INFO", "Сканирование остановлено пользователем.")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *App) handleScanRegisters(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		FuncCode  int    `json:"funcCode"` // 3 или 4
		StartAddr string `json:"startAddr"`
		EndAddr   string `json:"endAddr"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректные параметры сканирования"})
		return
	}
	if req.FuncCode != 3 && req.FuncCode != 4 {
		req.FuncCode = 3
	}
	startAddr, err := parseUint16(req.StartAddr)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Начальный адрес: " + err.Error()})
		return
	}
	endAddr, err := parseUint16(req.EndAddr)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Конечный адрес: " + err.Error()})
		return
	}
	if endAddr < startAddr {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Конечный адрес меньше начального"})
		return
	}
	total := int(endAddr) - int(startAddr) + 1
	if total > 2048 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "За один проход рекомендуется сканировать не более 2048 регистров"})
		return
	}

	a.mu.Lock()
	isConn := a.connected && a.client != nil
	a.mu.Unlock()
	if !isConn {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "COM-порт не подключен"})
		return
	}

	a.stopScan()
	ctx, cancel := context.WithCancel(context.Background())

	a.scanMu.Lock()
	a.scanCancel = cancel
	a.scanState = ScanState{
		Running:      true,
		Mode:         "registers",
		Progress:     0,
		Total:        total,
		CurrentLabel: fmt.Sprintf("0x%04X", startAddr),
		RegResults:   make([]ScanRegItem, 0, 32),
		SlaveResults: a.scanState.SlaveResults,
	}
	a.scanMu.Unlock()

	a.logs.Publish("INFO", fmt.Sprintf("Сканирование регистров FC %02d: 0x%04X..0x%04X (%d адр.)", req.FuncCode, startAddr, endAddr, total))
	go a.runRegisterScan(ctx, req.FuncCode, startAddr, endAddr)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *App) readRegBlock(fc int, addr, qty uint16) ([]byte, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.connected || a.client == nil {
		return nil, errors.New("COM-порт закрыт")
	}
	if fc == 4 {
		return a.client.ReadInputRegisters(addr, qty)
	}
	return a.client.ReadHoldingRegisters(addr, qty)
}

func (a *App) runRegisterScan(ctx context.Context, fc int, startAddr, endAddr uint16) {
	const batchSize = 8
	newSnap := make(map[uint16]uint16)
	consecutiveTimeouts := 0

	recordItem := func(addr, val uint16) {
		newSnap[addr] = val
		a.scanMu.Lock()
		var prevPtr *uint16
		changed := false
		if prev, had := a.lastRegSnap[addr]; had {
			p := prev
			prevPtr = &p
			changed = (prev != val)
		}
		a.scanState.RegResults = append(a.scanState.RegResults, ScanRegItem{
			Address:   addr,
			AddrHex:   fmt.Sprintf("0x%04X", addr),
			FuncCode:  fc,
			Value:     val,
			ValueHex:  fmt.Sprintf("0x%04X", val),
			PrevValue: prevPtr,
			Changed:   changed,
		})
		a.scanMu.Unlock()
	}

	cur := int(startAddr)
	end := int(endAddr)

	for cur <= end {
		if ctx.Err() != nil {
			break
		}
		qty := batchSize
		if cur+qty-1 > end {
			qty = end - cur + 1
		}

		a.scanMu.Lock()
		a.scanState.CurrentLabel = fmt.Sprintf("0x%04X..0x%04X", cur, cur+qty-1)
		a.scanMu.Unlock()

		raw, err := a.readRegBlock(fc, uint16(cur), uint16(qty))
		if err == nil {
			consecutiveTimeouts = 0
			for i := 0; i < qty && i*2+1 < len(raw); i++ {
				v := binary.BigEndian.Uint16(raw[i*2 : i*2+2])
				recordItem(uint16(cur+i), v)
			}
			cur += qty
			a.scanMu.Lock()
			a.scanState.Progress = cur - int(startAddr)
			a.scanMu.Unlock()
			continue
		}

		// Если блок не прочитался из-за «дырки» в карте регистров ЧРП — проверяем по одному.
		var mbErr *modbus.ModbusError
		isTimeout := strings.Contains(strings.ToLower(err.Error()), "timeout")
		if qty > 1 && errors.As(err, &mbErr) {
			for offset := 0; offset < qty; offset++ {
				if ctx.Err() != nil {
					break
				}
				addr := uint16(cur + offset)
				a.scanMu.Lock()
				a.scanState.CurrentLabel = fmt.Sprintf("0x%04X", addr)
				a.scanMu.Unlock()

				sRaw, sErr := a.readRegBlock(fc, addr, 1)
				if sErr == nil && len(sRaw) >= 2 {
					consecutiveTimeouts = 0
					recordItem(addr, binary.BigEndian.Uint16(sRaw[:2]))
				} else if sErr != nil && strings.Contains(strings.ToLower(sErr.Error()), "timeout") {
					consecutiveTimeouts++
					if consecutiveTimeouts >= 3 {
						a.scanMu.Lock()
						a.scanState.Error = "Нет ответа от ЧРП (3 таймаута подряд) — сканирование остановлено."
						a.scanMu.Unlock()
						goto done
					}
				}
				a.scanMu.Lock()
				a.scanState.Progress = (cur + offset + 1) - int(startAddr)
				a.scanMu.Unlock()
			}
			cur += qty
			continue
		}

		if isTimeout {
			consecutiveTimeouts++
			if consecutiveTimeouts >= 3 {
				a.scanMu.Lock()
				a.scanState.Error = "Нет ответа от ЧРП (3 таймаута подряд) — проверьте подключение RS-485 и Slave ID."
				a.scanMu.Unlock()
				break
			}
		}
		cur += qty
		a.scanMu.Lock()
		a.scanState.Progress = cur - int(startAddr)
		a.scanMu.Unlock()
	}

done:
	a.scanMu.Lock()
	for k, v := range newSnap {
		a.lastRegSnap[k] = v
	}
	found := len(a.scanState.RegResults)
	a.scanState.Running = false
	a.scanCancel = nil
	a.scanMu.Unlock()
	a.logs.Publish("INFO", fmt.Sprintf("Сканирование регистров завершено: найдено %d.", found))
}

func (a *App) handleScanSlaves(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		StartID  int    `json:"startId"`
		EndID    int    `json:"endId"`
		FuncCode int    `json:"funcCode"`
		TestAddr string `json:"testAddr"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректные параметры поиска"})
		return
	}
	if req.StartID < 1 {
		req.StartID = 1
	}
	if req.EndID > 247 {
		req.EndID = 247
	}
	if req.EndID < req.StartID {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Конечный Slave ID меньше начального"})
		return
	}
	if req.FuncCode != 3 && req.FuncCode != 4 {
		req.FuncCode = 3
	}
	testAddr, err := parseUint16(req.TestAddr)
	if err != nil {
		testAddr = 0x3000
	}

	a.mu.Lock()
	isConn := a.connected && a.client != nil
	a.mu.Unlock()
	if !isConn {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "COM-порт не подключен"})
		return
	}

	a.stopScan()
	ctx, cancel := context.WithCancel(context.Background())

	a.scanMu.Lock()
	a.scanCancel = cancel
	a.scanState = ScanState{
		Running:      true,
		Mode:         "slaves",
		Progress:     0,
		Total:        req.EndID - req.StartID + 1,
		CurrentLabel: fmt.Sprintf("ID %d", req.StartID),
		RegResults:   a.scanState.RegResults,
		SlaveResults: make([]ScanSlaveItem, 0, 8),
	}
	a.scanMu.Unlock()

	a.logs.Publish("INFO", fmt.Sprintf("Поиск устройств Modbus RTU: Slave ID %d..%d (адрес 0x%04X)", req.StartID, req.EndID, testAddr))
	go a.runSlaveScan(ctx, req.StartID, req.EndID, req.FuncCode, testAddr)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *App) runSlaveScan(ctx context.Context, startID, endID, fc int, testAddr uint16) {
	for id := startID; id <= endID; id++ {
		if ctx.Err() != nil {
			break
		}
		a.scanMu.Lock()
		a.scanState.CurrentLabel = fmt.Sprintf("ID %d", id)
		a.scanMu.Unlock()

		a.mu.Lock()
		if !a.connected || a.handler == nil || a.client == nil {
			a.mu.Unlock()
			break
		}
		origID := a.handler.SlaveId
		origTimeout := a.handler.Timeout
		a.handler.SlaveId = byte(id)
		if origTimeout > 180*time.Millisecond {
			a.handler.Timeout = 180 * time.Millisecond
		}

		start := time.Now()
		var raw []byte
		var err error
		if fc == 4 {
			raw, err = a.client.ReadInputRegisters(testAddr, 1)
		} else {
			raw, err = a.client.ReadHoldingRegisters(testAddr, 1)
		}
		ms := time.Since(start).Milliseconds()

		a.handler.SlaveId = origID
		a.handler.Timeout = origTimeout
		a.mu.Unlock()

		var mbErr *modbus.ModbusError
		if err == nil && len(raw) >= 2 {
			v := binary.BigEndian.Uint16(raw[:2])
			a.scanMu.Lock()
			a.scanState.SlaveResults = append(a.scanState.SlaveResults, ScanSlaveItem{
				SlaveID:     byte(id),
				LatencyMs:   ms,
				Status:      "Ответил (OK)",
				SampleValue: fmt.Sprintf("%d (0x%04X)", v, v),
			})
			a.scanMu.Unlock()
		} else if errors.As(err, &mbErr) {
			// Ответ с кодом исключения также подтверждает наличие живого Modbus-устройства на данном ID.
			a.scanMu.Lock()
			a.scanState.SlaveResults = append(a.scanState.SlaveResults, ScanSlaveItem{
				SlaveID:     byte(id),
				LatencyMs:   ms,
				Status:      fmt.Sprintf("Устройство отвечает (Exception 0x%02X)", mbErr.ExceptionCode),
				SampleValue: "—",
			})
			a.scanMu.Unlock()
		}

		a.scanMu.Lock()
		a.scanState.Progress = id - startID + 1
		a.scanMu.Unlock()
	}

	a.scanMu.Lock()
	found := len(a.scanState.SlaveResults)
	a.scanState.Running = false
	a.scanCancel = nil
	a.scanMu.Unlock()
	a.logs.Publish("INFO", fmt.Sprintf("Поиск Slave ID завершен: найдено устройств — %d.", found))
}

func main() {
	app := newApp()
	defer app.Shutdown()

	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(embeddedHTML)
	})
	mux.HandleFunc("/api/ports", app.handlePorts)
	mux.HandleFunc("/api/config", app.handleConfig)
	mux.HandleFunc("/api/connect", app.handleConnect)
	mux.HandleFunc("/api/disconnect", app.handleDisconnect)
	mux.HandleFunc("/api/test", app.handleTestConnection)
	mux.HandleFunc("/api/freq/read", app.handleReadFrequency)
	mux.HandleFunc("/api/freq/write", app.handleWriteFrequency)
	mux.HandleFunc("/api/status/read", app.handleReadStatus)
	mux.HandleFunc("/api/command", app.handleCommand)
	mux.HandleFunc("/api/raw", app.handleRawRequest)
	mux.HandleFunc("/api/logs/stream", app.handleLogsStream)
	mux.HandleFunc("/api/logs/clear", app.handleLogsClear)
	mux.HandleFunc("/api/scan/registers", app.handleScanRegisters)
	mux.HandleFunc("/api/scan/slaves", app.handleScanSlaves)
	mux.HandleFunc("/api/scan/status", app.handleScanStatus)
	mux.HandleFunc("/api/scan/stop", app.handleScanStop)

	// Локальный сервер только на loopback 127.0.0.1 со случайным свободным портом
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Fatalf("Не удалось запустить локальный HTTP-сервер: %v", err)
	}

	app.httpServer = &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}

	go func() {
		_ = app.httpServer.Serve(ln)
	}()

	url := fmt.Sprintf("http://%s/", ln.Addr().String())
	app.logs.Publish("INFO", "Приложение готово. Выберите COM-порт и нажмите «Подключиться».")

	// IconId: 2 соответствует RT_GROUP_ICON, создаваемому akavel/rsrc для однослойной app.ico.
	w := webview2.NewWithOptions(webview2.WebViewOptions{
		Debug:     false,
		AutoFocus: true,
		WindowOptions: webview2.WindowOptions{
			Title:  "ONI A650 Modbus Tester",
			Width:  1024,
			Height: 720,
			IconId: 2,
			Center: true,
		},
	})
	if w == nil {
		log.Fatal("Не удалось инициализировать WebView2 Runtime. Установите Microsoft Edge WebView2 Runtime.")
	}

	w.Navigate(url)
	w.Run()

	// Корректное завершение при закрытии окна: освобождение WebView2, COM-порта и сервера.
	w.Destroy()
	app.Shutdown()
	os.Exit(0)
}
