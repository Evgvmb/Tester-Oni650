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

// RegisterMap хранит настраиваемые адреса и параметры регистров ЧРП.
type RegisterMap struct {
	CmdFunc        string  `json:"cmdFunc"`        // "06" (Write Single Register) или "05" (Write Single Coil)
	CmdAddr        string  `json:"cmdAddr"`        // По умолчанию "0x2000"
	CmdStartVal    string  `json:"cmdStartVal"`    // По умолчанию "0x0001" (Пуск вперед)
	CmdRevVal      string  `json:"cmdRevVal"`      // По умолчанию "0x0002" (Реверс)
	CmdStopVal     string  `json:"cmdStopVal"`     // По умолчанию "0x0005" (Стоп с торможением)
	CmdCoastVal    string  `json:"cmdCoastVal"`    // По умолчанию "0x0006" (Останов выбегом)
	CmdResetVal    string  `json:"cmdResetVal"`    // По умолчанию "0x0007" (Сброс аварии)
	FreqSetAddr    string  `json:"freqSetAddr"`    // По умолчанию "0x2001"
	FreqSetScale   float64 `json:"freqSetScale"`   // По умолчанию 100 (25.5 Гц -> 2550)
	FreqReadFunc   string  `json:"freqReadFunc"`   // "03" (Holding) или "04" (Input)
	FreqReadAddr   string  `json:"freqReadAddr"`   // По умолчанию "0x3000"
	FreqReadScale  float64 `json:"freqReadScale"`  // По умолчанию 100 (2550 -> 25.50 Гц)
	StatusReadFunc string  `json:"statusReadFunc"` // "03" (Holding) или "04" (Input)
	StatusReadAddr string  `json:"statusReadAddr"` // По умолчанию "0x2100"
	FaultReadFunc  string  `json:"faultReadFunc"`  // "03" (Holding) или "04" (Input)
	FaultReadAddr  string  `json:"faultReadAddr"`  // По умолчанию "0x2101"
	CurrReadAddr   string  `json:"currReadAddr"`   // По умолчанию "0x3004" (Выходной ток)
	CurrReadScale  float64 `json:"currReadScale"`  // По умолчанию 10 (125 -> 12.5 А)
	VoltReadAddr   string  `json:"voltReadAddr"`   // По умолчанию "0x3003" (Выходное напряжение)
	VoltReadScale  float64 `json:"voltReadScale"`  // По умолчанию 1 (380 -> 380 В)
	DcBusReadAddr  string  `json:"dcBusReadAddr"`  // По умолчанию "0x3002" (Шина DC)
	DcBusReadScale float64 `json:"dcBusReadScale"` // По умолчанию 10 (5380 -> 538.0 В)
	RpmReadAddr    string  `json:"rpmReadAddr"`    // По умолчанию "0x3005" (Обороты об/мин)
	RpmReadScale   float64 `json:"rpmReadScale"`   // По умолчанию 1
}

// SensorChannel описывает один измерительный канал Modbus-датчика.
type SensorChannel struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	FuncCode    string  `json:"funcCode"` // "03" | "04"
	Addr        string  `json:"addr"`     // "0x0000"
	DataType    string  `json:"dataType"` // "UINT16" | "INT16" | "UINT32_ABCD" | "UINT32_CDAB" | "INT32_ABCD" | "INT32_CDAB" | "FLOAT32_ABCD" | "FLOAT32_CDAB"
	Scale       float64 `json:"scale"`    // делитель (1, 10, 100...)
	Multiplier  float64 `json:"multiplier,omitempty"`
	RawUnit     string  `json:"rawUnit,omitempty"`
	Unit        string  `json:"unit"` // "кПа", "бар", "°C", "кг/мин", "кг/м³"...
	Enabled     bool    `json:"enabled"`
	Beacon      bool    `json:"beacon,omitempty"`
	ModbusLabel string  `json:"modbusLabel,omitempty"`
}

// SensorConfig хранит настройки экрана проверки Modbus-датчиков (сохраняется в config.json).
type SensorConfig struct {
	Preset        string          `json:"preset"`                  // "pressure_lft2800" | "coriolis" | "temp_hum_xy" | "oven_mv110" | "sdm_meter" | "custom"
	CoriolisModel string          `json:"coriolisModel,omitempty"` // "sure_smf" | "krohne_optimass" | "emerson_micromotion" | "eh_promass" | "emis_mass260" | "custom_coriolis"
	SlaveID       byte            `json:"slaveId"`                 // отдельный Slave ID датчика (1..247)
	GaugeMax      float64         `json:"gaugeMax"`                // верхняя граница шкалы прибора
	IdRegAddr     string          `json:"idRegAddr"`               // адрес регистра смены Slave ID датчика
	Channels      []SensorChannel `json:"channels"`
}

func defaultSensorConfig() SensorConfig {
	return SensorConfig{
		Preset:        "pressure_lft2800",
		CoriolisModel: "sure_smf",
		SlaveID:       1,
		GaugeMax:      100,
		IdRegAddr:     "0x0005",
		Channels: []SensorChannel{
			{ID: "ch1", Name: "Давление (INT16)", FuncCode: "03", Addr: "0x0000", DataType: "INT16", Scale: 100, Multiplier: 1, Unit: "кПа", Enabled: true},
			{ID: "ch2", Name: "Температура (INT16)", FuncCode: "03", Addr: "0x0001", DataType: "INT16", Scale: 10, Multiplier: 1, Unit: "°C", Enabled: true},
			{ID: "ch3", Name: "Давление (Float32)", FuncCode: "03", Addr: "0x000A", DataType: "FLOAT32_ABCD", Scale: 1, Multiplier: 1, Unit: "кПа", Enabled: true},
			{ID: "ch4", Name: "Температура (Float32)", FuncCode: "03", Addr: "0x000C", DataType: "FLOAT32_ABCD", Scale: 1, Multiplier: 1, Unit: "°C", Enabled: true},
		},
	}
}

// AppConfig сохраняется в config.json рядом с исполняемым .exe файлом.
type AppConfig struct {
	Profile     string       `json:"profile"`     // "oni_a650", "oni_a400", "delta_vfd", "vesper_e2", "custom"
	Port        string       `json:"port"`
	BaudRate    int          `json:"baudRate"`
	DataBits    int          `json:"dataBits"`
	Parity      string       `json:"parity"`      // "N", "E", "O"
	StopBits    int          `json:"stopBits"`    // 1, 2
	SlaveID     byte         `json:"slaveId"`     // 1..247
	TimeoutMs   int          `json:"timeoutMs"`
	StopOnClose bool         `json:"stopOnClose"` // Отправлять команду СТОП при закрытии окна
	MaxFreqHz   float64      `json:"maxFreqHz"`   // Верхний предел колёсика/ползунка (по умолчанию 50 Гц)
	Registers   RegisterMap  `json:"registers"`
	Sensor      SensorConfig `json:"sensor"`
}

func defaultConfig() AppConfig {
	return AppConfig{
		Profile:     "oni_a650",
		Port:        "COM1",
		BaudRate:    9600,
		DataBits:    8,
		Parity:      "N",
		StopBits:    1,
		SlaveID:     1,
		TimeoutMs:   500,
		StopOnClose: true,
		MaxFreqHz:   50,
		Registers: RegisterMap{
			CmdFunc:        "06",
			CmdAddr:        "0x2000",
			CmdStartVal:    "0x0001",
			CmdRevVal:      "0x0002",
			CmdStopVal:     "0x0005",
			CmdCoastVal:    "0x0006",
			CmdResetVal:    "0x0007",
			FreqSetAddr:    "0x2001",
			FreqSetScale:   100,
			FreqReadFunc:   "03",
			FreqReadAddr:   "0x3000",
			FreqReadScale:  100,
			StatusReadFunc: "03",
			StatusReadAddr: "0x2100",
			FaultReadFunc:  "03",
			FaultReadAddr:  "0x2101",
			CurrReadAddr:   "0x3004",
			CurrReadScale:  10,
			VoltReadAddr:   "0x3003",
			VoltReadScale:  1,
			DcBusReadAddr:  "0x3002",
			DcBusReadScale: 10,
			RpmReadAddr:    "0x3005",
			RpmReadScale:   1,
		},
		Sensor: defaultSensorConfig(),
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
		b.entries = b.entries[len(b.entries)-600:]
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
	ch := make(chan LogEntry, 64)
	if !b.closed {
		b.subscribers[ch] = struct{}{}
	}
	snapshot := make([]LogEntry, len(b.entries))
	copy(snapshot, b.entries)
	return ch, snapshot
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

var reHexByte = regexp.MustCompile(`(?i)[0-9a-f]{2}`)

func (w *snifferWriter) Write(p []byte) (int, error) {
	line := strings.TrimSpace(string(p))
	if line == "" {
		return len(p), nil
	}
	lower := strings.ToLower(line)
	switch {
	case strings.Contains(lower, "sending"):
		if idx := strings.Index(lower, "sending"); idx >= 0 {
			hexStr := normalizeHexPayload(line[idx+len("sending"):])
			if hexStr != "" {
				w.broker.Publish("TX", hexStr)
			}
		}
	case strings.Contains(lower, "received"):
		if idx := strings.Index(lower, "received"); idx >= 0 {
			hexStr := normalizeHexPayload(line[idx+len("received"):])
			if hexStr != "" {
				w.broker.Publish("RX", hexStr)
			}
		}
	}
	return len(p), nil
}

func normalizeHexPayload(raw string) string {
	trimmed := strings.TrimSpace(raw)
	trimmed = strings.TrimPrefix(trimmed, ":")
	trimmed = strings.TrimSpace(trimmed)

	// goburrow/modbus печатает байты через % x (например "01 03 30 00 00 01 8b 0a")
	if strings.Contains(trimmed, " ") {
		parts := strings.Fields(trimmed)
		out := make([]string, 0, len(parts))
		for _, tok := range parts {
			tok = strings.Trim(tok, "[](),")
			if len(tok) == 2 && reHexByte.MatchString(tok) {
				out = append(out, strings.ToUpper(tok))
			}
		}
		if len(out) > 0 {
			return strings.Join(out, " ")
		}
	}

	// Резервный разбор сплошной HEX-строки (например "0103300000018b0a")
	matches := reHexByte.FindAllString(trimmed, -1)
	if len(matches) == 0 {
		return ""
	}
	for i := range matches {
		matches[i] = strings.ToUpper(matches[i])
	}
	return strings.Join(matches, " ")
}

// ScanRegItem описывает один найденный регистр при сканировании диапазона.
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

// ScanState хранит текущее состояние и результаты фонового сканирования.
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

// ParamItem описывает один параметр ЧРП в модуле чтения/бэкапа параметров.
type ParamItem struct {
	Address  uint16 `json:"address"`
	AddrHex  string `json:"addrHex"`
	Code     string `json:"code"`
	Value    uint16 `json:"value"`
	ValueHex string `json:"valueHex"`
	Status   string `json:"status"` // "ok" | "written" | "error"
	Error    string `json:"error,omitempty"`
}

// ParamState хранит прогресс и результаты массового чтения/записи параметров ЧРП.
type ParamState struct {
	Running      bool        `json:"running"`
	Mode         string      `json:"mode"` // "read" | "write"
	Progress     int         `json:"progress"`
	Total        int         `json:"total"`
	CurrentLabel string      `json:"currentLabel"`
	Error        string      `json:"error"`
	SuccessCount int         `json:"successCount"`
	FailCount    int         `json:"failCount"`
	Items        []ParamItem `json:"items"`
}

// TelemetrySnapshot содержит сводку телеметрии ЧРП за один цикл опроса.
type TelemetrySnapshot struct {
	Ok          bool     `json:"ok"`
	Error       string   `json:"error,omitempty"`
	LatencyMs   int64    `json:"latencyMs"`
	Frequency   float64  `json:"frequency"`
	RawFreq     uint16   `json:"rawValue"`
	StatusOk    bool     `json:"statusOk"`
	StatusValue uint16   `json:"statusValue"`
	StatusText  string   `json:"statusText"`
	StatusTone  string   `json:"statusTone"` // "run" | "stop" | "fault" | "neutral"
	FaultOk     bool     `json:"faultOk"`
	FaultValue  uint16   `json:"faultValue"`
	FaultText   string   `json:"faultText"`
	CurrentA    *float64 `json:"currentA,omitempty"`
	CurrentRaw  *uint16  `json:"currentRaw,omitempty"`
	VoltageV    *float64 `json:"voltageV,omitempty"`
	VoltageRaw  *uint16  `json:"voltageRaw,omitempty"`
	DcBusV      *float64 `json:"dcBusV,omitempty"`
	DcBusRaw    *uint16  `json:"dcBusRaw,omitempty"`
	Rpm         *float64 `json:"rpm,omitempty"`
	RpmRaw      *uint16  `json:"rpmRaw,omitempty"`
}

// SensorScanItem описывает найденный на линии RS-485 датчик.
type SensorScanItem struct {
	SlaveID     byte   `json:"slaveId"`
	FuncCode    string `json:"funcCode"`
	LatencyMs   int64  `json:"latencyMs"`
	Status      string `json:"status"`
	SampleValue string `json:"sampleValue"`
}

// SensorScanState хранит прогресс быстрого поиска датчиков.
type SensorScanState struct {
	Running      bool             `json:"running"`
	Progress     int              `json:"progress"`
	Total        int              `json:"total"`
	CurrentLabel string           `json:"currentLabel"`
	Error        string           `json:"error"`
	Results      []SensorScanItem `json:"results"`
}

// App инкапсулирует состояние Modbus RTU, конфигурацию и потокобезопасный доступ к COM-порту.
type App struct {
	mu               sync.Mutex
	cfgPath          string
	cfg              AppConfig
	handler          *modbus.RTUClientHandler
	client           modbus.Client
	connected        bool
	logs             *LogBroker
	httpServer       *http.Server
	scanMu           sync.Mutex
	scanCancel       context.CancelFunc
	scanState        ScanState
	lastRegSnap      map[uint16]uint16
	paramMu          sync.Mutex
	paramCancel      context.CancelFunc
	paramState       ParamState
	sensorScanMu     sync.Mutex
	sensorScanCancel context.CancelFunc
	sensorScanState  SensorScanState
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
		paramState: ParamState{
			Items: make([]ParamItem, 0),
		},
		sensorScanState: SensorScanState{
			Results: make([]SensorScanItem, 0),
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
	if strings.TrimSpace(cfg.Profile) == "" {
		cfg.Profile = "oni_a650"
	}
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
	if cfg.MaxFreqHz < 5 || cfg.MaxFreqHz > 400 {
		cfg.MaxFreqHz = 50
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
	if strings.TrimSpace(cfg.Registers.CmdRevVal) == "" {
		cfg.Registers.CmdRevVal = "0x0002"
	}
	if strings.TrimSpace(cfg.Registers.CmdStopVal) == "" {
		cfg.Registers.CmdStopVal = "0x0005"
	}
	if strings.TrimSpace(cfg.Registers.CmdCoastVal) == "" {
		cfg.Registers.CmdCoastVal = "0x0006"
	}
	if strings.TrimSpace(cfg.Registers.CmdResetVal) == "" {
		cfg.Registers.CmdResetVal = "0x0007"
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
	if cfg.Registers.FaultReadFunc != "03" && cfg.Registers.FaultReadFunc != "04" {
		cfg.Registers.FaultReadFunc = "03"
	}
	if strings.TrimSpace(cfg.Registers.FaultReadAddr) == "" {
		cfg.Registers.FaultReadAddr = "0x2101"
	}
	if strings.TrimSpace(cfg.Registers.CurrReadAddr) == "" {
		cfg.Registers.CurrReadAddr = "0x3004"
	}
	if cfg.Registers.CurrReadScale <= 0 {
		cfg.Registers.CurrReadScale = 10
	}
	if strings.TrimSpace(cfg.Registers.VoltReadAddr) == "" {
		cfg.Registers.VoltReadAddr = "0x3003"
	}
	if cfg.Registers.VoltReadScale <= 0 {
		cfg.Registers.VoltReadScale = 1
	}
	if strings.TrimSpace(cfg.Registers.DcBusReadAddr) == "" {
		cfg.Registers.DcBusReadAddr = "0x3002"
	}
	if cfg.Registers.DcBusReadScale <= 0 {
		cfg.Registers.DcBusReadScale = 10
	}
	if strings.TrimSpace(cfg.Registers.RpmReadAddr) == "" {
		cfg.Registers.RpmReadAddr = "0x3005"
	}
	if cfg.Registers.RpmReadScale <= 0 {
		cfg.Registers.RpmReadScale = 1
	}
	if strings.TrimSpace(cfg.Sensor.Preset) == "" || cfg.Sensor.Preset == "pressure_rs485" {
		cfg.Sensor = defaultSensorConfig()
	}
	if strings.TrimSpace(cfg.Sensor.CoriolisModel) == "" {
		cfg.Sensor.CoriolisModel = "sure_smf"
	}
	if cfg.Sensor.SlaveID < 1 || cfg.Sensor.SlaveID > 247 {
		cfg.Sensor.SlaveID = 1
	}
	if cfg.Sensor.GaugeMax <= 0 {
		cfg.Sensor.GaugeMax = 100
	}
	if strings.TrimSpace(cfg.Sensor.IdRegAddr) == "" {
		cfg.Sensor.IdRegAddr = "0x0005"
	}
	if len(cfg.Sensor.Channels) == 0 {
		cfg.Sensor.Channels = defaultSensorConfig().Channels
	}
	for i := range cfg.Sensor.Channels {
		if cfg.Sensor.Channels[i].FuncCode != "04" {
			cfg.Sensor.Channels[i].FuncCode = "03"
		}
		if cfg.Sensor.Channels[i].Scale <= 0 {
			cfg.Sensor.Channels[i].Scale = 1
		}
		if cfg.Sensor.Channels[i].Multiplier <= 0 {
			cfg.Sensor.Channels[i].Multiplier = 1
		}
		if strings.TrimSpace(cfg.Sensor.Channels[i].Addr) == "" {
			cfg.Sensor.Channels[i].Addr = fmt.Sprintf("0x%04X", i)
		}
		if strings.TrimSpace(cfg.Sensor.Channels[i].DataType) == "" {
			cfg.Sensor.Channels[i].DataType = "UINT16"
		}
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

func (a *App) stopParamJob() {
	a.paramMu.Lock()
	if a.paramCancel != nil {
		a.paramCancel()
		a.paramCancel = nil
	}
	a.paramState.Running = false
	a.paramMu.Unlock()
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

func (a *App) sendStopLocked() {
	if !a.connected || a.client == nil {
		return
	}
	addr, err := parseUint16(a.cfg.Registers.CmdAddr)
	if err != nil {
		return
	}
	val, err := parseUint16(a.cfg.Registers.CmdStopVal)
	if err != nil {
		return
	}
	if a.cfg.Registers.CmdFunc == "05" {
		coilVal := uint16(0x0000)
		if val != 0 {
			coilVal = 0xFF00
		}
		_, _ = a.client.WriteSingleCoil(addr, coilVal)
	} else {
		_, _ = a.client.WriteSingleRegister(addr, val)
	}
	a.logs.Publish("INFO", fmt.Sprintf("Авто-СТОП отправлен при закрытии (адрес 0x%04X, значение 0x%04X).", addr, val))
}

func (a *App) stopSensorScan() {
	a.sensorScanMu.Lock()
	if a.sensorScanCancel != nil {
		a.sensorScanCancel()
		a.sensorScanCancel = nil
	}
	a.sensorScanState.Running = false
	a.sensorScanMu.Unlock()
}

func (a *App) Shutdown() {
	a.stopScan()
	a.stopParamJob()
	a.stopSensorScan()

	a.mu.Lock()
	if a.cfg.StopOnClose && a.connected && a.client != nil {
		a.sendStopLocked()
	}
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
		"Значение РЕВЕРС":         reg.CmdRevVal,
		"Значение СТОП":           reg.CmdStopVal,
		"Значение ВЫБЕГ":          reg.CmdCoastVal,
		"Значение СБРОС АВАРИИ":   reg.CmdResetVal,
		"Адрес задания частоты":   reg.FreqSetAddr,
		"Адрес текущей частоты":   reg.FreqReadAddr,
		"Адрес статуса ЧРП":       reg.StatusReadAddr,
		"Адрес кода аварии":       reg.FaultReadAddr,
		"Адрес выходного тока":    reg.CurrReadAddr,
		"Адрес выходного напр.":   reg.VoltReadAddr,
		"Адрес шины DC":           reg.DcBusReadAddr,
		"Адрес оборотов":          reg.RpmReadAddr,
	}
	for name, raw := range fields {
		if strings.TrimSpace(raw) == "" {
			continue
		}
		if _, err := parseUint16(raw); err != nil {
			return fmt.Errorf("%s: %w", name, err)
		}
	}
	if reg.FreqSetScale <= 0 || reg.FreqReadScale <= 0 || reg.CurrReadScale <= 0 || reg.VoltReadScale <= 0 || reg.DcBusReadScale <= 0 || reg.RpmReadScale <= 0 {
		return errors.New("все множители и делители шкал должны быть больше 0")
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
	a.stopParamJob()
	a.stopSensorScan()
	a.mu.Lock()
	a.disconnectLocked()
	a.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"connected": false})
}

func (a *App) readSingleRegLocked(fc string, addr uint16) (uint16, int64, error) {
	if !a.connected || a.client == nil {
		return 0, 0, errors.New("COM-порт не подключен")
	}
	start := time.Now()
	var raw []byte
	var err error
	if fc == "04" {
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

func (a *App) readMultiRegsLocked(fc string, addr, qty uint16) ([]uint16, int64, error) {
	if !a.connected || a.client == nil {
		return nil, 0, errors.New("COM-порт не подключен")
	}
	start := time.Now()
	var raw []byte
	var err error
	if fc == "04" {
		raw, err = a.client.ReadInputRegisters(addr, qty)
	} else {
		raw, err = a.client.ReadHoldingRegisters(addr, qty)
	}
	elapsed := time.Since(start).Milliseconds()
	if err != nil {
		return nil, elapsed, err
	}
	if len(raw) < int(qty)*2 {
		return nil, elapsed, errors.New("получено меньше данных от ЧРП, чем ожидалось")
	}
	vals := make([]uint16, qty)
	for i := uint16(0); i < qty; i++ {
		vals[i] = binary.BigEndian.Uint16(raw[i*2 : i*2+2])
	}
	return vals, elapsed, nil
}

func decodeVfdStatus(code uint16) (string, string) {
	switch code {
	case 0x0000:
		return "Останов (STOP)", "stop"
	case 0x0001:
		return "Работа вперед (RUN FWD)", "run"
	case 0x0002:
		return "Работа назад (RUN REV)", "run"
	case 0x0003:
		return "Останов (STOP)", "stop"
	case 0x0004:
		return "Авария (FAULT)", "fault"
	case 0x0005:
		return "Нет питания (POFF)", "fault"
	default:
		return fmt.Sprintf("Код 0x%04X", code), "neutral"
	}
}

func decodeVfdFault(code uint16) string {
	switch code {
	case 0:
		return "Нет аварий (OK)"
	case 1:
		return "OUt1 — Защита IGBT фазы U"
	case 2:
		return "OUt2 — Защита IGBT фазы V"
	case 3:
		return "OUt3 — Защита IGBT фазы W"
	case 4:
		return "OC1 — Перегрузка по току при разгоне"
	case 5:
		return "OC2 — Перегрузка по току при торможении"
	case 6:
		return "OC3 — Перегрузка по току при пост. скорости"
	case 7:
		return "OV1 — Перенапряжение шины DC при разгоне"
	case 8:
		return "OV2 — Перенапряжение шины DC при торможении"
	case 9:
		return "OV3 — Перенапряжение шины DC при пост. скорости"
	case 10:
		return "UV — Пониженное напряжение шины DC"
	case 11:
		return "OL1 — Перегрузка двигателя"
	case 12:
		return "OL2 — Перегрузка преобразователя (ЧРП)"
	case 13:
		return "SPI — Обрыв входной фазы"
	case 14:
		return "SPO — Обрыв выходной фазы"
	case 15:
		return "OH1 — Перегрев выпрямителя"
	case 16:
		return "OH2 — Перегрев IGBT-модуля"
	case 17:
		return "EF — Внешняя авария"
	case 18:
		return "CE — Ошибка связи Modbus RS-485"
	case 19:
		return "ItE — Ошибка датчика тока"
	case 20:
		return "tE — Ошибка автонастройки двигателя"
	case 21:
		return "EEP — Ошибка памяти EEPROM"
	case 22:
		return "PIDE — Обрыв обратной связи ПИД"
	case 23:
		return "bCE — Ошибка тормозного блока"
	case 24:
		return "END — Истекло время наработки"
	case 25:
		return "OL3 — Перегрузка по току (электронная)"
	default:
		return fmt.Sprintf("Авария ЧРП — код %d (0x%04X)", code, code)
	}
}

func ptrFloat64(v float64) *float64 { return &v }
func ptrUint16(v uint16) *uint16    { return &v }

// readTelemetryLocked считывает частоту, телеметрию (ток, напряжение, DC, обороты), статус и код аварии.
// Для максимальной скорости при компактной карте (как у ONI A650: 0x3000..0x3005) выполняется блочное чтение,
// а при ошибке блока — автоматический резервный опрос по одному регистру.
func (a *App) readTelemetryLocked(includeExtra bool) TelemetrySnapshot {
	snap := TelemetrySnapshot{}
	if !a.connected || a.client == nil {
		snap.Error = "COM-порт не подключен"
		return snap
	}

	reg := a.cfg.Registers
	freqAddr, err := parseUint16(reg.FreqReadAddr)
	if err != nil {
		snap.Error = fmt.Sprintf("адрес чтения частоты: %v", err)
		return snap
	}

	// Собираем адреса мониторинга (частота + телеметрия)
	currAddr, currOk := parseUint16(reg.CurrReadAddr)
	voltAddr, voltOk := parseUint16(reg.VoltReadAddr)
	dcAddr, dcOk := parseUint16(reg.DcBusReadAddr)
	rpmAddr, rpmOk := parseUint16(reg.RpmReadAddr)

	var totalMs int64
	monitorVals := make(map[uint16]uint16)

	blockReadDone := false
	if includeExtra {
		minA, maxA := freqAddr, freqAddr
		candidates := make([]uint16, 0, 5)
		candidates = append(candidates, freqAddr)
		if currOk == nil {
			candidates = append(candidates, currAddr)
		}
		if voltOk == nil {
			candidates = append(candidates, voltAddr)
		}
		if dcOk == nil {
			candidates = append(candidates, dcAddr)
		}
		if rpmOk == nil {
			candidates = append(candidates, rpmAddr)
		}
		for _, c := range candidates {
			if c < minA {
				minA = c
			}
			if c > maxA {
				maxA = c
			}
		}
		span := int(maxA) - int(minA) + 1
		if span >= 2 && span <= 12 {
			vals, ms, bErr := a.readMultiRegsLocked(reg.FreqReadFunc, minA, uint16(span))
			totalMs += ms
			if bErr == nil {
				for i, v := range vals {
					monitorVals[minA+uint16(i)] = v
				}
				blockReadDone = true
			}
		}
	}

	if !blockReadDone {
		v, ms, fErr := a.readSingleRegLocked(reg.FreqReadFunc, freqAddr)
		totalMs += ms
		if fErr != nil {
			snap.Error = formatModbusError(fErr)
			snap.LatencyMs = totalMs
			return snap
		}
		monitorVals[freqAddr] = v

		if includeExtra {
			if currOk == nil {
				if cv, cms, cerr := a.readSingleRegLocked(reg.FreqReadFunc, currAddr); cerr == nil {
					monitorVals[currAddr] = cv
					totalMs += cms
				}
			}
			if voltOk == nil {
				if vv, vms, verr := a.readSingleRegLocked(reg.FreqReadFunc, voltAddr); verr == nil {
					monitorVals[voltAddr] = vv
					totalMs += vms
				}
			}
			if dcOk == nil {
				if dv, dms, derr := a.readSingleRegLocked(reg.FreqReadFunc, dcAddr); derr == nil {
					monitorVals[dcAddr] = dv
					totalMs += dms
				}
			}
			if rpmOk == nil {
				if rv, rms, rerr := a.readSingleRegLocked(reg.FreqReadFunc, rpmAddr); rerr == nil {
					monitorVals[rpmAddr] = rv
					totalMs += rms
				}
			}
		}
	}

	rawFreq := monitorVals[freqAddr]
	freqScale := reg.FreqReadScale
	if freqScale <= 0 {
		freqScale = 100
	}
	snap.Ok = true
	snap.RawFreq = rawFreq
	snap.Frequency = float64(rawFreq) / freqScale

	if currOk == nil {
		if raw, ok := monitorVals[currAddr]; ok {
			sc := reg.CurrReadScale
			if sc <= 0 {
				sc = 10
			}
			snap.CurrentRaw = ptrUint16(raw)
			snap.CurrentA = ptrFloat64(float64(raw) / sc)
		}
	}
	if voltOk == nil {
		if raw, ok := monitorVals[voltAddr]; ok {
			sc := reg.VoltReadScale
			if sc <= 0 {
				sc = 1
			}
			snap.VoltageRaw = ptrUint16(raw)
			snap.VoltageV = ptrFloat64(float64(raw) / sc)
		}
	}
	if dcOk == nil {
		if raw, ok := monitorVals[dcAddr]; ok {
			sc := reg.DcBusReadScale
			if sc <= 0 {
				sc = 10
			}
			snap.DcBusRaw = ptrUint16(raw)
			snap.DcBusV = ptrFloat64(float64(raw) / sc)
		}
	}
	if rpmOk == nil {
		if raw, ok := monitorVals[rpmAddr]; ok {
			sc := reg.RpmReadScale
			if sc <= 0 {
				sc = 1
			}
			snap.RpmRaw = ptrUint16(raw)
			snap.Rpm = ptrFloat64(float64(raw) / sc)
		}
	}

	// Читаем статус и код аварии (если стоят рядом, как 0x2100 и 0x2101 — одним блоком из 2 регистров)
	statusAddr, sAddrErr := parseUint16(reg.StatusReadAddr)
	faultAddr, fAddrErr := parseUint16(reg.FaultReadAddr)

	statusFaultBundled := false
	if sAddrErr == nil && fAddrErr == nil && reg.StatusReadFunc == reg.FaultReadFunc {
		if faultAddr == statusAddr+1 {
			if vals, ms, err := a.readMultiRegsLocked(reg.StatusReadFunc, statusAddr, 2); err == nil {
				totalMs += ms
				sText, sTone := decodeVfdStatus(vals[0])
				snap.StatusOk = true
				snap.StatusValue = vals[0]
				snap.StatusText = sText
				snap.StatusTone = sTone
				snap.FaultOk = true
				snap.FaultValue = vals[1]
				snap.FaultText = decodeVfdFault(vals[1])
				statusFaultBundled = true
			}
		} else if statusAddr == faultAddr+1 {
			if vals, ms, err := a.readMultiRegsLocked(reg.StatusReadFunc, faultAddr, 2); err == nil {
				totalMs += ms
				snap.FaultOk = true
				snap.FaultValue = vals[0]
				snap.FaultText = decodeVfdFault(vals[0])
				sText, sTone := decodeVfdStatus(vals[1])
				snap.StatusOk = true
				snap.StatusValue = vals[1]
				snap.StatusText = sText
				snap.StatusTone = sTone
				statusFaultBundled = true
			}
		}
	}

	if !statusFaultBundled {
		if sAddrErr == nil {
			if sv, ms, err := a.readSingleRegLocked(reg.StatusReadFunc, statusAddr); err == nil {
				totalMs += ms
				sText, sTone := decodeVfdStatus(sv)
				snap.StatusOk = true
				snap.StatusValue = sv
				snap.StatusText = sText
				snap.StatusTone = sTone
			}
		}
		if fAddrErr == nil {
			if fv, ms, err := a.readSingleRegLocked(reg.FaultReadFunc, faultAddr); err == nil {
				totalMs += ms
				snap.FaultOk = true
				snap.FaultValue = fv
				snap.FaultText = decodeVfdFault(fv)
			}
		}
	}

	snap.LatencyMs = totalMs
	return snap
}

func (a *App) handleTestConnection(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	a.mu.Lock()
	snap := a.readTelemetryLocked(true)
	a.mu.Unlock()

	if !snap.Ok {
		a.logs.Publish("ERR", "Проверка связи: "+snap.Error)
	}
	writeJSON(w, http.StatusOK, snap)
}

func (a *App) handleReadFrequency(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	snap := a.readTelemetryLocked(true)
	a.mu.Unlock()

	if !snap.Ok {
		a.logs.Publish("ERR", "Чтение телеметрии: "+snap.Error)
	}
	writeJSON(w, http.StatusOK, snap)
}

func (a *App) handleReadStatus(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	reg := a.cfg.Registers
	statusAddr, sErr := parseUint16(reg.StatusReadAddr)
	faultAddr, fErr := parseUint16(reg.FaultReadAddr)
	var sv, fv uint16
	var ms int64
	var err error
	faultOk := false
	if sErr != nil {
		err = fmt.Errorf("адрес статуса ЧРП: %w", sErr)
	} else {
		sv, ms, err = a.readSingleRegLocked(reg.StatusReadFunc, statusAddr)
		if err == nil && fErr == nil {
			if fvRead, fms, readErr := a.readSingleRegLocked(reg.FaultReadFunc, faultAddr); readErr == nil {
				fv = fvRead
				ms += fms
				faultOk = true
			}
		}
	}
	a.mu.Unlock()

	if err != nil {
		msg := formatModbusError(err)
		a.logs.Publish("ERR", "Чтение статуса: "+msg)
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg})
		return
	}
	sText, sTone := decodeVfdStatus(sv)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":          true,
		"statusValue": sv,
		"statusText":  sText,
		"statusTone":  sTone,
		"faultOk":     faultOk,
		"faultValue":  fv,
		"faultText":   decodeVfdFault(fv),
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
		Action string `json:"action"` // "start" | "reverse" | "stop" | "coast" | "reset"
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
	case "reverse":
		valStr = a.cfg.Registers.CmdRevVal
		label = "РЕВЕРС (НАЗАД)"
	case "stop":
		valStr = a.cfg.Registers.CmdStopVal
		label = "СТОП"
	case "coast":
		valStr = a.cfg.Registers.CmdCoastVal
		label = "ОСТАНОВ ВЫБЕГОМ"
	case "reset":
		valStr = a.cfg.Registers.CmdResetVal
		label = "СБРОС АВАРИИ"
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
	switch req.FuncCode {
	case 3, 4:
		qtyVal, qErr := parseUint16(req.Value)
		if qErr != nil || qtyVal < 1 || qtyVal > 125 {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Количество регистров должно быть от 1 до 125"})
			return
		}
		var raw []byte
		if req.FuncCode == 3 {
			raw, err = a.client.ReadHoldingRegisters(addr, qtyVal)
		} else {
			raw, err = a.client.ReadInputRegisters(addr, qtyVal)
		}
		ms := time.Since(start).Milliseconds()
		if err != nil {
			msg := formatModbusError(err)
			a.logs.Publish("ERR", fmt.Sprintf("Ручной запрос FC %02d: %s", req.FuncCode, msg))
			writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg, "latencyMs": ms})
			return
		}
		values := make([]uint16, 0, len(raw)/2)
		summaryParts := make([]string, 0, len(raw)/2)
		for i := 0; i+1 < len(raw); i += 2 {
			v := binary.BigEndian.Uint16(raw[i : i+2])
			values = append(values, v)
			summaryParts = append(summaryParts, fmt.Sprintf("[0x%04X]=%d (0x%04X)", addr+uint16(i/2), v, v))
		}
		summary := strings.Join(summaryParts, ", ")
		a.logs.Publish("INFO", fmt.Sprintf("Ручной запрос FC %02d ОК (%d мс): %s", req.FuncCode, ms, summary))
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "values": values, "summary": summary, "latencyMs": ms})

	case 6:
		v, vErr := parseUint16(req.Value)
		if vErr != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Значение: " + vErr.Error()})
			return
		}
		_, err = a.client.WriteSingleRegister(addr, v)
		ms := time.Since(start).Milliseconds()
		if err != nil {
			msg := formatModbusError(err)
			a.logs.Publish("ERR", "Ручной запрос FC 06: "+msg)
			writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg, "latencyMs": ms})
			return
		}
		summary := fmt.Sprintf("Записано [0x%04X] = %d (0x%04X)", addr, v, v)
		a.logs.Publish("INFO", fmt.Sprintf("Ручной запрос FC 06 ОК (%d мс): %s", ms, summary))
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "summary": summary, "latencyMs": ms})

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
			v, vErr := parseUint16(tok)
			if vErr != nil {
				writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": fmt.Sprintf("Элемент #%d: %v", i+1, vErr)})
				return
			}
			binary.BigEndian.PutUint16(payload[i*2:i*2+2], v)
		}
		_, err = a.client.WriteMultipleRegisters(addr, uint16(len(tokens)), payload)
		ms := time.Since(start).Milliseconds()
		if err != nil {
			msg := formatModbusError(err)
			a.logs.Publish("ERR", "Ручной запрос FC 16: "+msg)
			writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg, "latencyMs": ms})
			return
		}
		summary := fmt.Sprintf("Записано %d рег. начиная с 0x%04X", len(tokens), addr)
		a.logs.Publish("INFO", fmt.Sprintf("Ручной запрос FC 16 ОК (%d мс): %s", ms, summary))
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "summary": summary, "latencyMs": ms})

	default:
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Поддерживаются функции FC 03, 04, 06 и 16"})
	}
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

	for _, entry := range history {
		b, _ := json.Marshal(entry)
		_, _ = fmt.Fprintf(w, "data: %s\n\n", b)
	}
	flusher.Flush()

	ctx := r.Context()
	for {
		select {
		case <-ctx.Done():
			return
		case entry, open := <-ch:
			if !open {
				return
			}
			b, _ := json.Marshal(entry)
			_, _ = fmt.Fprintf(w, "data: %s\n\n", b)
			flusher.Flush()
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

// --- Сканер регистров и поиск Slave ID ---

func (a *App) handleScanStatus(w http.ResponseWriter, r *http.Request) {
	a.scanMu.Lock()
	state := a.scanState
	a.scanMu.Unlock()
	writeJSON(w, http.StatusOK, state)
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
		FuncCode  int    `json:"funcCode"`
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
	if total > 512 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Максимум 512 регистров за один проход сканера"})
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
		RegResults:   make([]ScanRegItem, 0, total),
		SlaveResults: a.scanState.SlaveResults,
	}
	a.scanMu.Unlock()

	a.logs.Publish("INFO", fmt.Sprintf("Запуск сканера регистров FC %02d: 0x%04X..0x%04X (%d шт.)", req.FuncCode, startAddr, endAddr, total))
	go a.runRegisterScan(ctx, req.FuncCode, startAddr, endAddr)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *App) readRegBlock(fc int, addr, qty uint16) ([]byte, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.connected || a.client == nil {
		return nil, errors.New("COM-порт не подключен")
	}
	if fc == 4 {
		return a.client.ReadInputRegisters(addr, qty)
	}
	return a.client.ReadHoldingRegisters(addr, qty)
}

func (a *App) runRegisterScan(ctx context.Context, fc int, startAddr, endAddr uint16) {
	const chunkSize uint16 = 8
	total := int(endAddr) - int(startAddr) + 1
	newSnap := make(map[uint16]uint16, total)
	processed := 0
	var scanErr string

	for cur := int(startAddr); cur <= int(endAddr); {
		if ctx.Err() != nil {
			break
		}
		remain := int(endAddr) - cur + 1
		qty := chunkSize
		if remain < int(qty) {
			qty = uint16(remain)
		}
		addr := uint16(cur)

		a.scanMu.Lock()
		a.scanState.CurrentLabel = fmt.Sprintf("0x%04X..0x%04X", addr, addr+qty-1)
		a.scanMu.Unlock()

		raw, err := a.readRegBlock(fc, addr, qty)
		if err == nil && len(raw) >= int(qty)*2 {
			items := make([]ScanRegItem, 0, qty)
			a.scanMu.Lock()
			for i := uint16(0); i < qty; i++ {
				regAddr := addr + i
				v := binary.BigEndian.Uint16(raw[i*2 : i*2+2])
				newSnap[regAddr] = v
				item := ScanRegItem{
					Address:  regAddr,
					AddrHex:  fmt.Sprintf("0x%04X", regAddr),
					FuncCode: fc,
					Value:    v,
					ValueHex: fmt.Sprintf("0x%04X", v),
				}
				if prev, ok := a.lastRegSnap[regAddr]; ok {
					p := prev
					item.PrevValue = &p
					item.Changed = prev != v
				}
				items = append(items, item)
			}
			a.scanState.RegResults = append(a.scanState.RegResults, items...)
			processed += int(qty)
			a.scanState.Progress = processed
			a.scanMu.Unlock()
			cur += int(qty)
			continue
		}

		var mbErr *modbus.ModbusError
		if errors.As(err, &mbErr) {
			for i := uint16(0); i < qty; i++ {
				if ctx.Err() != nil {
					break
				}
				regAddr := addr + i
				a.scanMu.Lock()
				a.scanState.CurrentLabel = fmt.Sprintf("0x%04X", regAddr)
				a.scanMu.Unlock()

				single, sErr := a.readRegBlock(fc, regAddr, 1)
				if sErr == nil && len(single) >= 2 {
					v := binary.BigEndian.Uint16(single[:2])
					newSnap[regAddr] = v
					a.scanMu.Lock()
					item := ScanRegItem{
						Address:  regAddr,
						AddrHex:  fmt.Sprintf("0x%04X", regAddr),
						FuncCode: fc,
						Value:    v,
						ValueHex: fmt.Sprintf("0x%04X", v),
					}
					if prev, ok := a.lastRegSnap[regAddr]; ok {
						p := prev
						item.PrevValue = &p
						item.Changed = prev != v
					}
					a.scanState.RegResults = append(a.scanState.RegResults, item)
					a.scanMu.Unlock()
				}
				processed++
				a.scanMu.Lock()
				a.scanState.Progress = processed
				a.scanMu.Unlock()
			}
			cur += int(qty)
			continue
		}

		scanErr = formatModbusError(err)
		break
	}

	a.scanMu.Lock()
	for k, v := range newSnap {
		a.lastRegSnap[k] = v
	}
	found := len(a.scanState.RegResults)
	a.scanState.Running = false
	a.scanState.Error = scanErr
	a.scanCancel = nil
	a.scanMu.Unlock()

	if scanErr != "" {
		a.logs.Publish("ERR", "Сканер регистров прерван: "+scanErr)
	} else {
		a.logs.Publish("INFO", fmt.Sprintf("Сканирование регистров завершено: найдено %d активных регистров.", found))
	}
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

// --- Массовое чтение / запись параметров ЧРП и бэкап ---

func formatParamCode(addr uint16) string {
	group := addr >> 8
	sub := addr & 0x00FF
	if group <= 0x1F && sub <= 99 {
		return fmt.Sprintf("P%02d.%02d", group, sub)
	}
	return fmt.Sprintf("0x%04X", addr)
}

func (a *App) handleParamsStatus(w http.ResponseWriter, r *http.Request) {
	a.paramMu.Lock()
	state := a.paramState
	a.paramMu.Unlock()
	writeJSON(w, http.StatusOK, state)
}

func (a *App) handleParamsStop(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	a.stopParamJob()
	a.logs.Publish("INFO", "Операция с параметрами ЧРП остановлена пользователем.")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *App) handleParamsRead(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		StartAddr string `json:"startAddr"`
		EndAddr   string `json:"endAddr"`
		FuncCode  int    `json:"funcCode"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректные параметры чтения группы"})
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
	if total > 256 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Максимум 256 параметров за один проход"})
		return
	}

	a.mu.Lock()
	isConn := a.connected && a.client != nil
	a.mu.Unlock()
	if !isConn {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "COM-порт не подключен"})
		return
	}

	a.stopParamJob()
	ctx, cancel := context.WithCancel(context.Background())

	a.paramMu.Lock()
	a.paramCancel = cancel
	a.paramState = ParamState{
		Running:      true,
		Mode:         "read",
		Progress:     0,
		Total:        total,
		CurrentLabel: fmt.Sprintf("0x%04X", startAddr),
		Items:        make([]ParamItem, 0, total),
	}
	a.paramMu.Unlock()

	a.logs.Publish("INFO", fmt.Sprintf("Чтение группы параметров ЧРП: 0x%04X..0x%04X (%d шт.)", startAddr, endAddr, total))
	go a.runParamsRead(ctx, req.FuncCode, startAddr, endAddr)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *App) runParamsRead(ctx context.Context, fc int, startAddr, endAddr uint16) {
	var jobErr string
	processed := 0
	okCount := 0
	failCount := 0

	for cur := int(startAddr); cur <= int(endAddr); cur++ {
		if ctx.Err() != nil {
			break
		}
		regAddr := uint16(cur)
		a.paramMu.Lock()
		a.paramState.CurrentLabel = fmt.Sprintf("%s (0x%04X)", formatParamCode(regAddr), regAddr)
		a.paramMu.Unlock()

		raw, err := a.readRegBlock(fc, regAddr, 1)
		if err == nil && len(raw) >= 2 {
			v := binary.BigEndian.Uint16(raw[:2])
			okCount++
			a.paramMu.Lock()
			a.paramState.Items = append(a.paramState.Items, ParamItem{
				Address:  regAddr,
				AddrHex:  fmt.Sprintf("0x%04X", regAddr),
				Code:     formatParamCode(regAddr),
				Value:    v,
				ValueHex: fmt.Sprintf("0x%04X", v),
				Status:   "ok",
			})
			a.paramMu.Unlock()
		} else {
			var mbErr *modbus.ModbusError
			if errors.As(err, &mbErr) {
				// Недоступный адрес в группе просто пропускаем
				failCount++
			} else {
				jobErr = formatModbusError(err)
				break
			}
		}

		processed++
		a.paramMu.Lock()
		a.paramState.Progress = processed
		a.paramState.SuccessCount = okCount
		a.paramState.FailCount = failCount
		a.paramMu.Unlock()
	}

	a.paramMu.Lock()
	a.paramState.Running = false
	a.paramState.Error = jobErr
	a.paramCancel = nil
	a.paramMu.Unlock()

	if jobErr != "" {
		a.logs.Publish("ERR", "Чтение параметров прервано: "+jobErr)
	} else {
		a.logs.Publish("INFO", fmt.Sprintf("Чтение параметров завершено: считано %d, пропущено %d.", okCount, failCount))
	}
}

func (a *App) handleParamWriteSingle(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		Address string `json:"address"`
		Value   string `json:"value"`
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
	val, err := parseUint16(req.Value)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Значение: " + err.Error()})
		return
	}

	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.connected || a.client == nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "COM-порт не подключен"})
		return
	}

	start := time.Now()
	_, err = a.client.WriteSingleRegister(addr, val)
	ms := time.Since(start).Milliseconds()
	if err != nil {
		msg := formatModbusError(err)
		a.logs.Publish("ERR", fmt.Sprintf("Запись параметра 0x%04X: %s", addr, msg))
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg})
		return
	}

	a.logs.Publish("INFO", fmt.Sprintf("Параметр %s (0x%04X) записан: %d (0x%04X), %d мс",
		formatParamCode(addr), addr, val, val, ms))
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "address": addr, "value": val, "latencyMs": ms})
}

func (a *App) handleParamsBatchWrite(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		Items []struct {
			Address uint16 `json:"address"`
			Value   uint16 `json:"value"`
		} `json:"items"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.Items) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Передайте список параметров для записи"})
		return
	}
	if len(req.Items) > 256 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Максимум 256 параметров за один пакет"})
		return
	}

	a.mu.Lock()
	isConn := a.connected && a.client != nil
	a.mu.Unlock()
	if !isConn {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "COM-порт не подключен"})
		return
	}

	a.stopParamJob()
	ctx, cancel := context.WithCancel(context.Background())

	a.paramMu.Lock()
	a.paramCancel = cancel
	a.paramState = ParamState{
		Running:      true,
		Mode:         "write",
		Progress:     0,
		Total:        len(req.Items),
		CurrentLabel: fmt.Sprintf("0x%04X", req.Items[0].Address),
		Items:        make([]ParamItem, 0, len(req.Items)),
	}
	a.paramMu.Unlock()

	a.logs.Publish("INFO", fmt.Sprintf("Пакетная запись параметров ЧРП: %d шт.", len(req.Items)))

	go func() {
		okCount := 0
		failCount := 0
		var fatalErr string
		for idx, item := range req.Items {
			if ctx.Err() != nil {
				break
			}
			a.paramMu.Lock()
			a.paramState.CurrentLabel = fmt.Sprintf("%s (0x%04X) = %d", formatParamCode(item.Address), item.Address, item.Value)
			a.paramMu.Unlock()

			a.mu.Lock()
			if !a.connected || a.client == nil {
				a.mu.Unlock()
				fatalErr = "COM-порт отключен"
				break
			}
			_, err := a.client.WriteSingleRegister(item.Address, item.Value)
			a.mu.Unlock()

			resItem := ParamItem{
				Address:  item.Address,
				AddrHex:  fmt.Sprintf("0x%04X", item.Address),
				Code:     formatParamCode(item.Address),
				Value:    item.Value,
				ValueHex: fmt.Sprintf("0x%04X", item.Value),
				Status:   "written",
			}
			if err != nil {
				resItem.Status = "error"
				resItem.Error = formatModbusError(err)
				failCount++
				var mbErr *modbus.ModbusError
				if !errors.As(err, &mbErr) {
					a.paramMu.Lock()
					a.paramState.Items = append(a.paramState.Items, resItem)
					a.paramMu.Unlock()
					fatalErr = resItem.Error
					break
				}
			} else {
				okCount++
			}

			a.paramMu.Lock()
			a.paramState.Items = append(a.paramState.Items, resItem)
			a.paramState.Progress = idx + 1
			a.paramState.SuccessCount = okCount
			a.paramState.FailCount = failCount
			a.paramMu.Unlock()
		}

		a.paramMu.Lock()
		a.paramState.Running = false
		a.paramState.Error = fatalErr
		a.paramCancel = nil
		a.paramMu.Unlock()

		if fatalErr != "" {
			a.logs.Publish("ERR", "Пакетная запись прервана: "+fatalErr)
		} else {
			a.logs.Publish("INFO", fmt.Sprintf("Пакетная запись завершена: успешно %d, ошибок %d.", okCount, failCount))
		}
	}()

	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// --- Модуль проверки Modbus-датчиков (Давление, Температура, Влажность, ОВЕН и др.) ---

func sensorDataTypeRegs(dt string) uint16 {
	switch dt {
	case "UINT32_ABCD", "UINT32_CDAB", "INT32_ABCD", "INT32_CDAB", "FLOAT32_ABCD", "FLOAT32_CDAB":
		return 2
	default:
		return 1
	}
}

func decodeSensorChannel(dt string, regs []uint16, scale, multiplier float64) (float64, string, string) {
	if scale <= 0 {
		scale = 1
	}
	if multiplier <= 0 {
		multiplier = 1
	}
	if len(regs) == 0 {
		return 0, "—", "—"
	}
	if len(regs) == 1 || sensorDataTypeRegs(dt) == 1 {
		r0 := regs[0]
		hexStr := fmt.Sprintf("0x%04X", r0)
		if dt == "INT16" {
			iv := int16(r0)
			return (float64(iv) * multiplier) / scale, hexStr, fmt.Sprintf("%d", iv)
		}
		return (float64(r0) * multiplier) / scale, hexStr, fmt.Sprintf("%d", r0)
	}

	r0, r1 := regs[0], regs[1]
	hexStr := fmt.Sprintf("0x%04X 0x%04X", r0, r1)
	abcd := (uint32(r0) << 16) | uint32(r1)
	cdab := (uint32(r1) << 16) | uint32(r0)

	switch dt {
	case "UINT32_ABCD":
		return (float64(abcd) * multiplier) / scale, hexStr, fmt.Sprintf("%d", abcd)
	case "UINT32_CDAB":
		return (float64(cdab) * multiplier) / scale, hexStr, fmt.Sprintf("%d", cdab)
	case "INT32_ABCD":
		iv := int32(abcd)
		return (float64(iv) * multiplier) / scale, hexStr, fmt.Sprintf("%d", iv)
	case "INT32_CDAB":
		iv := int32(cdab)
		return (float64(iv) * multiplier) / scale, hexStr, fmt.Sprintf("%d", iv)
	case "FLOAT32_ABCD":
		f := float64(math.Float32frombits(abcd))
		if math.IsNaN(f) || math.IsInf(f, 0) {
			return 0, hexStr, "NaN"
		}
		return (f * multiplier) / scale, hexStr, fmt.Sprintf("%.4f", f)
	case "FLOAT32_CDAB":
		f := float64(math.Float32frombits(cdab))
		if math.IsNaN(f) || math.IsInf(f, 0) {
			return 0, hexStr, "NaN"
		}
		return (f * multiplier) / scale, hexStr, fmt.Sprintf("%.4f", f)
	default:
		return (float64(r0) * multiplier) / scale, hexStr, fmt.Sprintf("%d", r0)
	}
}

func (a *App) handleSensorRead(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		SlaveID  byte            `json:"slaveId"`
		Channels []SensorChannel `json:"channels"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректные параметры опроса датчика"})
		return
	}
	if req.SlaveID < 1 || req.SlaveID > 247 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Slave ID датчика должен быть от 1 до 247"})
		return
	}

	type chResult struct {
		ID        string  `json:"id"`
		Name      string  `json:"name"`
		Ok        bool    `json:"ok"`
		Value     float64 `json:"value"`
		RawHex    string  `json:"rawHex"`
		RawDec    string  `json:"rawDec"`
		Unit      string  `json:"unit"`
		LatencyMs int64   `json:"latencyMs"`
		Error     string  `json:"error,omitempty"`
	}

	a.mu.Lock()
	if !a.connected || a.handler == nil || a.client == nil {
		a.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "COM-порт не подключен"})
		return
	}
	origID := a.handler.SlaveId
	a.handler.SlaveId = req.SlaveID

	results := make([]chResult, 0, len(req.Channels))
	var totalMs int64
	okCount := 0
	var firstErr string

	for _, ch := range req.Channels {
		if !ch.Enabled {
			continue
		}
		addr, err := parseUint16(ch.Addr)
		if err != nil {
			results = append(results, chResult{ID: ch.ID, Name: ch.Name, Ok: false, Unit: ch.Unit, Error: "Адрес: " + err.Error()})
			if firstErr == "" {
				firstErr = "Адрес канала " + ch.Name + ": " + err.Error()
			}
			continue
		}
		qty := sensorDataTypeRegs(ch.DataType)
		vals, ms, rErr := a.readMultiRegsLocked(ch.FuncCode, addr, qty)
		totalMs += ms
		if rErr != nil {
			msg := formatModbusError(rErr)
			results = append(results, chResult{ID: ch.ID, Name: ch.Name, Ok: false, Unit: ch.Unit, LatencyMs: ms, Error: msg})
			if firstErr == "" {
				firstErr = msg
			}
			continue
		}
		val, rawHex, rawDec := decodeSensorChannel(ch.DataType, vals, ch.Scale, ch.Multiplier)
		okCount++
		results = append(results, chResult{
			ID:        ch.ID,
			Name:      ch.Name,
			Ok:        true,
			Value:     val,
			RawHex:    rawHex,
			RawDec:    rawDec,
			Unit:      ch.Unit,
			LatencyMs: ms,
		})
	}

	a.handler.SlaveId = origID
	a.mu.Unlock()

	if okCount == 0 && firstErr != "" {
		a.logs.Publish("ERR", fmt.Sprintf("Опрос датчика ID=%d: %s", req.SlaveID, firstErr))
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        okCount > 0,
		"slaveId":   req.SlaveID,
		"latencyMs": totalMs,
		"okCount":   okCount,
		"results":   results,
		"error":     firstErr,
	})
}

func (a *App) handleSensorDecode(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		SlaveID  byte   `json:"slaveId"`
		FuncCode string `json:"funcCode"`
		Addr     string `json:"addr"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректный JSON"})
		return
	}
	addr, err := parseUint16(req.Addr)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Адрес: " + err.Error()})
		return
	}
	if req.SlaveID < 1 || req.SlaveID > 247 {
		req.SlaveID = 1
	}

	a.mu.Lock()
	if !a.connected || a.handler == nil || a.client == nil {
		a.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "COM-порт не подключен"})
		return
	}
	origID := a.handler.SlaveId
	a.handler.SlaveId = req.SlaveID
	vals, ms, rErr := a.readMultiRegsLocked(req.FuncCode, addr, 2)
	singleOnly := false
	if rErr != nil {
		// Если датчик не поддерживает чтение 2 регистров сразу — пробуем 1 регистр
		var mbErr *modbus.ModbusError
		if errors.As(rErr, &mbErr) {
			if v1, ms1, err1 := a.readSingleRegLocked(req.FuncCode, addr); err1 == nil {
				vals = []uint16{v1, 0}
				ms += ms1
				rErr = nil
				singleOnly = true
			}
		}
	}
	a.handler.SlaveId = origID
	a.mu.Unlock()

	if rErr != nil {
		msg := formatModbusError(rErr)
		a.logs.Publish("ERR", fmt.Sprintf("Декодер датчика ID=%d (0x%04X): %s", req.SlaveID, addr, msg))
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg, "latencyMs": ms})
		return
	}

	r0, r1 := vals[0], vals[1]
	abcd := (uint32(r0) << 16) | uint32(r1)
	cdab := (uint32(r1) << 16) | uint32(r0)
	fAbcd := float64(math.Float32frombits(abcd))
	fCdab := float64(math.Float32frombits(cdab))
	fmtFloat := func(f float64) string {
		if math.IsNaN(f) || math.IsInf(f, 0) {
			return "NaN"
		}
		return fmt.Sprintf("%.4f", f)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":          true,
		"singleOnly":  singleOnly,
		"latencyMs":   ms,
		"rawHex":      fmt.Sprintf("0x%04X 0x%04X", r0, r1),
		"uint16_0":    r0,
		"int16_0":     int16(r0),
		"uint16_1":    r1,
		"int16_1":     int16(r1),
		"uint32_abcd": abcd,
		"uint32_cdab": cdab,
		"int32_abcd":  int32(abcd),
		"int32_cdab":  int32(cdab),
		"float_abcd":  fmtFloat(fAbcd),
		"float_cdab":  fmtFloat(fCdab),
	})
}

func (a *App) handleSensorSetID(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		CurrentSlaveID byte   `json:"currentSlaveId"`
		RegAddr        string `json:"regAddr"`
		NewSlaveID     byte   `json:"newSlaveId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректный JSON"})
		return
	}
	if req.CurrentSlaveID > 247 || req.NewSlaveID < 1 || req.NewSlaveID > 247 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Slave ID должен быть в диапазоне 1..247 (или 0 для широковещательного сброса)"})
		return
	}
	addr, err := parseUint16(req.RegAddr)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Адрес регистра ID: " + err.Error()})
		return
	}

	a.mu.Lock()
	if !a.connected || a.handler == nil || a.client == nil {
		a.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "COM-порт не подключен"})
		return
	}
	origID := a.handler.SlaveId
	a.handler.SlaveId = req.CurrentSlaveID
	start := time.Now()
	_, wErr := a.client.WriteSingleRegister(addr, uint16(req.NewSlaveID))
	ms := time.Since(start).Milliseconds()
	a.handler.SlaveId = origID
	a.mu.Unlock()

	// При широковещательном пакете (Slave ID = 0, например сброс LFT2800: 00 06 00 05 00 01) устройство по стандарту не отвечает
	if req.CurrentSlaveID == 0 {
		a.logs.Publish("INFO", fmt.Sprintf("Отправлена широковещательная команда (ID=0, рег. 0x%04X <- %d): ответ не требуется.", addr, req.NewSlaveID))
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "broadcast": true, "newSlaveId": req.NewSlaveID, "latencyMs": ms})
		return
	}

	if wErr != nil {
		msg := formatModbusError(wErr)
		a.logs.Publish("ERR", fmt.Sprintf("Смена Slave ID датчика %d -> %d: %s", req.CurrentSlaveID, req.NewSlaveID, msg))
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg})
		return
	}

	a.logs.Publish("INFO", fmt.Sprintf("Датчику ID=%d записан новый Slave ID=%d (регистр 0x%04X, %d мс).",
		req.CurrentSlaveID, req.NewSlaveID, addr, ms))
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "newSlaveId": req.NewSlaveID, "latencyMs": ms})
}

func (a *App) handleSensorScanStatus(w http.ResponseWriter, r *http.Request) {
	a.sensorScanMu.Lock()
	st := a.sensorScanState
	a.sensorScanMu.Unlock()
	writeJSON(w, http.StatusOK, st)
}

func (a *App) handleSensorScanStop(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	a.stopSensorScan()
	a.logs.Publish("INFO", "Поиск датчиков остановлен пользователем.")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *App) handleSensorScan(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		StartID  int    `json:"startId"`
		EndID    int    `json:"endId"`
		TestAddr string `json:"testAddr"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректные параметры поиска датчиков"})
		return
	}
	if req.StartID < 1 {
		req.StartID = 1
	}
	if req.EndID > 247 {
		req.EndID = 247
	}
	if req.EndID < req.StartID {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Конечный ID меньше начального"})
		return
	}
	testAddr, err := parseUint16(req.TestAddr)
	if err != nil {
		testAddr = 0x0000
	}

	a.mu.Lock()
	isConn := a.connected && a.client != nil
	a.mu.Unlock()
	if !isConn {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "COM-порт не подключен"})
		return
	}

	a.stopSensorScan()
	ctx, cancel := context.WithCancel(context.Background())

	a.sensorScanMu.Lock()
	a.sensorScanCancel = cancel
	a.sensorScanState = SensorScanState{
		Running:      true,
		Progress:     0,
		Total:        req.EndID - req.StartID + 1,
		CurrentLabel: fmt.Sprintf("ID %d", req.StartID),
		Results:      make([]SensorScanItem, 0, 8),
	}
	a.sensorScanMu.Unlock()

	a.logs.Publish("INFO", fmt.Sprintf("Быстрый поиск датчиков Modbus: ID %d..%d (адрес 0x%04X, FC 03/04)", req.StartID, req.EndID, testAddr))

	go func() {
		for id := req.StartID; id <= req.EndID; id++ {
			if ctx.Err() != nil {
				break
			}
			a.sensorScanMu.Lock()
			a.sensorScanState.CurrentLabel = fmt.Sprintf("ID %d", id)
			a.sensorScanMu.Unlock()

			a.mu.Lock()
			if !a.connected || a.handler == nil || a.client == nil {
				a.mu.Unlock()
				break
			}
			origID := a.handler.SlaveId
			origTimeout := a.handler.Timeout
			a.handler.SlaveId = byte(id)
			if origTimeout > 160*time.Millisecond {
				a.handler.Timeout = 160 * time.Millisecond
			}

			// Проба 1: FC 03
			start := time.Now()
			raw, rErr := a.client.ReadHoldingRegisters(testAddr, 1)
			ms := time.Since(start).Milliseconds()
			hitFC := "03"
			var mbErr *modbus.ModbusError
			hit := (rErr == nil && len(raw) >= 2) || errors.As(rErr, &mbErr)

			// Если FC 03 промолчал, пробуем FC 04 (для датчиков с Input Registers, напр. XY-MD02 / SDM)
			if !hit && ctx.Err() == nil {
				start2 := time.Now()
				raw2, rErr2 := a.client.ReadInputRegisters(testAddr, 1)
				ms2 := time.Since(start2).Milliseconds()
				var mbErr2 *modbus.ModbusError
				if (rErr2 == nil && len(raw2) >= 2) || errors.As(rErr2, &mbErr2) {
					raw, rErr, ms, mbErr = raw2, rErr2, ms2, mbErr2
					hitFC = "04"
					hit = true
				}
			}

			a.handler.SlaveId = origID
			a.handler.Timeout = origTimeout
			a.mu.Unlock()

			if hit {
				item := SensorScanItem{
					SlaveID:   byte(id),
					FuncCode:  "FC " + hitFC,
					LatencyMs: ms,
				}
				if rErr == nil && len(raw) >= 2 {
					v := binary.BigEndian.Uint16(raw[:2])
					item.Status = "Датчик ответил (OK)"
					item.SampleValue = fmt.Sprintf("%d (0x%04X)", v, v)
				} else if mbErr != nil {
					item.Status = fmt.Sprintf("Устройство на шине (Exc 0x%02X)", mbErr.ExceptionCode)
					item.SampleValue = "—"
				}
				a.sensorScanMu.Lock()
				a.sensorScanState.Results = append(a.sensorScanState.Results, item)
				a.sensorScanMu.Unlock()
			}

			a.sensorScanMu.Lock()
			a.sensorScanState.Progress = id - req.StartID + 1
			a.sensorScanMu.Unlock()
		}

		a.sensorScanMu.Lock()
		found := len(a.sensorScanState.Results)
		a.sensorScanState.Running = false
		a.sensorScanCancel = nil
		a.sensorScanMu.Unlock()
		a.logs.Publish("INFO", fmt.Sprintf("Поиск датчиков завершен: найдено %d.", found))
	}()

	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func main() {
	app := newApp()

	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(embeddedHTML)
	})
	mux.HandleFunc("/api/ports", app.handlePorts)
	mux.HandleFunc("/api/config", app.handleConfig)
	mux.HandleFunc("/api/connect", app.handleConnect)
	mux.HandleFunc("/api/disconnect", app.handleDisconnect)
	mux.HandleFunc("/api/test", app.handleTestConnection)
	mux.HandleFunc("/api/frequency", app.handleReadFrequency)
	mux.HandleFunc("/api/telemetry", app.handleReadFrequency)
	mux.HandleFunc("/api/status", app.handleReadStatus)
	mux.HandleFunc("/api/frequency/set", app.handleWriteFrequency)
	mux.HandleFunc("/api/command", app.handleCommand)
	mux.HandleFunc("/api/raw", app.handleRawRequest)
	mux.HandleFunc("/api/logs/stream", app.handleLogsStream)
	mux.HandleFunc("/api/logs/clear", app.handleLogsClear)
	mux.HandleFunc("/api/scan/registers", app.handleScanRegisters)
	mux.HandleFunc("/api/scan/slaves", app.handleScanSlaves)
	mux.HandleFunc("/api/scan/status", app.handleScanStatus)
	mux.HandleFunc("/api/scan/stop", app.handleScanStop)
	mux.HandleFunc("/api/params/read", app.handleParamsRead)
	mux.HandleFunc("/api/params/status", app.handleParamsStatus)
	mux.HandleFunc("/api/params/stop", app.handleParamsStop)
	mux.HandleFunc("/api/params/write", app.handleParamWriteSingle)
	mux.HandleFunc("/api/params/batch-write", app.handleParamsBatchWrite)
	mux.HandleFunc("/api/sensor/read", app.handleSensorRead)
	mux.HandleFunc("/api/sensor/decode", app.handleSensorDecode)
	mux.HandleFunc("/api/sensor/set-id", app.handleSensorSetID)
	mux.HandleFunc("/api/sensor/scan", app.handleSensorScan)
	mux.HandleFunc("/api/sensor/scan/status", app.handleSensorScanStatus)
	mux.HandleFunc("/api/sensor/scan/stop", app.handleSensorScanStop)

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

	w := webview2.NewWithOptions(webview2.WebViewOptions{
		Debug:     false,
		AutoFocus: true,
		WindowOptions: webview2.WindowOptions{
			Title:  "Modbus VFD & Sensor Lab",
			Width:  1180,
			Height: 780,
			IconId: 2,
			Center: true,
		},
	})
	if w == nil {
		log.Fatal("Не удалось инициализировать WebView2 Runtime. Установите Microsoft Edge WebView2 Runtime.")
	}

	w.Navigate(url)
	w.Run()

	w.Destroy()
	app.Shutdown()
	os.Exit(0)
}
