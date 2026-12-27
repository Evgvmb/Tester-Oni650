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

// IoAiChannelConfig хранит настройки и калибровку одного аналогового входа AI (сохраняется в config.json).
type IoAiChannelConfig struct {
	Preset        string   `json:"preset"`
	InMinMa       float64  `json:"inMinMa"`
	InMaxMa       float64  `json:"inMaxMa"`
	OutMin        float64  `json:"outMin"`
	OutMax        float64  `json:"outMax"`
	Unit          string   `json:"unit"`
	Decimals      int      `json:"decimals"`
	Offset        float64  `json:"offset"`
	CheckBreak    bool     `json:"checkBreak"`
	SupplyV       float64  `json:"supplyV"`
	ShuntOhm      float64  `json:"shuntOhm"`
	PtScaleMin    float64  `json:"ptScaleMin"`
	PtScaleMax    float64  `json:"ptScaleMax"`
	UseTwoPoint   bool     `json:"useTwoPoint"`
	CalT1         *float64 `json:"calT1"`
	CalI1         *float64 `json:"calI1"`
	CalT2         *float64 `json:"calT2"`
	CalI2         *float64 `json:"calI2"`
	Locked        bool     `json:"locked"`
	SmoothSamples int      `json:"smoothSamples"`
}

// IoModuleConfig хранит настройки панели модулей I/O, подписи и калибровки AI (сохраняется в config.json).
type IoModuleConfig struct {
	Preset       string                       `json:"preset"`
	SlaveID      int                          `json:"slaveId"`
	DoCount      int                          `json:"doCount"`
	DiCount      int                          `json:"diCount"`
	AiCount      int                          `json:"aiCount"`
	DoStart      string                       `json:"doStart"`
	DiStart      string                       `json:"diStart"`
	AiStart      string                       `json:"aiStart"`
	AiFunc       string                       `json:"aiFunc"`
	AiFormat     string                       `json:"aiFormat"`
	AiScale      string                       `json:"aiScale"`
	AutoPoll     bool                         `json:"autoPoll"`
	PollInterval int                          `json:"pollInterval"`
	Labels       map[string]string            `json:"labels,omitempty"`
	AiChannels   map[string]IoAiChannelConfig `json:"aiChannels,omitempty"`
}

// AppConfig сохраняется в config.json рядом с исполняемым .exe файлом.
type AppConfig struct {
	Profile        string          `json:"profile"`        // "oni_a650", "oni_a400", "delta_vfd", "vesper_e2", "custom"
	ConnectionMode string          `json:"connectionMode"` // "rtu" | "tcp"
	Port           string          `json:"port"`
	BaudRate       int             `json:"baudRate"`
	DataBits       int             `json:"dataBits"`
	Parity         string          `json:"parity"`   // "N", "E", "O"
	StopBits       int             `json:"stopBits"` // 1, 2
	TcpHost        string          `json:"tcpHost"`  // IP-адрес Modbus TCP (например "192.168.1.10")
	TcpPort        int             `json:"tcpPort"`  // Порт Modbus TCP (по умолчанию 502)
	SlaveID        byte            `json:"slaveId"`  // 1..247 (для TCP допускается 0..255)
	TimeoutMs      int             `json:"timeoutMs"`
	StopOnClose    bool            `json:"stopOnClose"` // Отправлять команду СТОП при закрытии окна
	MaxFreqHz      float64         `json:"maxFreqHz"`   // Верхний предел колёсика/ползунка (по умолчанию 50 Гц)
	Registers      RegisterMap     `json:"registers"`
	Sensor         SensorConfig    `json:"sensor"`
	IoModule       *IoModuleConfig `json:"ioModule,omitempty"`
}

func defaultConfig() AppConfig {
	return AppConfig{
		Profile:        "oni_a650",
		ConnectionMode: "rtu",
		Port:           "COM1",
		BaudRate:       9600,
		DataBits:       8,
		Parity:         "N",
		StopBits:       1,
		TcpHost:        "192.168.1.10",
		TcpPort:        502,
		SlaveID:        1,
		TimeoutMs:      500,
		StopOnClose:    true,
		MaxFreqHz:      50,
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

// snifferWriter перехватывает сырые TX/RX байты из goburrow/modbus Logger (RTU и TCP).
type snifferWriter struct {
	broker *LogBroker
	prefix string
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
				w.broker.Publish("TX", w.prefix+hexStr)
			}
		}
	case strings.Contains(lower, "received"):
		if idx := strings.Index(lower, "received"); idx >= 0 {
			hexStr := normalizeHexPayload(line[idx+len("received"):])
			if hexStr != "" {
				w.broker.Publish("RX", w.prefix+hexStr)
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
	SlaveID             byte   `json:"slaveId"`
	BaudRate            int    `json:"baudRate,omitempty"`
	LatencyMs           int64  `json:"latencyMs"`
	Status              string `json:"status"`
	SampleValue         string `json:"sampleValue"`
	RecognizedKind      string `json:"recognizedKind,omitempty"`
	RecognizedProfileID string `json:"recognizedProfileId,omitempty"`
	RecognizedName      string `json:"recognizedName,omitempty"`
	Confidence          int    `json:"confidence,omitempty"`
	IdSource            string `json:"idSource,omitempty"`
	DeviceVendor        string `json:"deviceVendor,omitempty"`
	DeviceProduct       string `json:"deviceProduct,omitempty"`
	DeviceRevision      string `json:"deviceRevision,omitempty"`
}

// ScanTcpItem описывает устройство, найденное по IP-адресу в сети Modbus TCP.
type ScanTcpItem struct {
	IP                  string `json:"ip"`
	Port                int    `json:"port"`
	UnitID              byte   `json:"unitId"`
	LatencyMs           int64  `json:"latencyMs"`
	Status              string `json:"status"`
	SampleValue         string `json:"sampleValue"`
	IsGateway           bool   `json:"isGateway,omitempty"`
	RecognizedKind      string `json:"recognizedKind,omitempty"` // "vfd" | "sensor" | "gateway" | ""
	RecognizedProfileID string `json:"recognizedProfileId,omitempty"`
	RecognizedName      string `json:"recognizedName,omitempty"`
	IdSource            string `json:"idSource,omitempty"`
	DeviceVendor        string `json:"deviceVendor,omitempty"`
	DeviceProduct       string `json:"deviceProduct,omitempty"`
	DeviceRevision      string `json:"deviceRevision,omitempty"`
}

// ScanState хранит текущее состояние и результаты фонового сканирования.
type ScanState struct {
	Running      bool            `json:"running"`
	Mode         string          `json:"mode"` // "registers" | "slaves" | "tcp"
	Progress     int             `json:"progress"`
	Total        int             `json:"total"`
	CurrentLabel string          `json:"currentLabel"`
	Error        string          `json:"error"`
	RegResults   []ScanRegItem   `json:"regResults"`
	SlaveResults []ScanSlaveItem `json:"slaveResults"`
	TcpResults   []ScanTcpItem   `json:"tcpResults"`
}

// ParamItem описывает один параметр ЧРП или регистр устройства в модуле чтения/бэкапа.
type ParamItem struct {
	FuncCode int    `json:"funcCode"` // 1=Coil(DO), 2=DI, 3=Holding, 4=Input
	Address  uint16 `json:"address"`
	AddrHex  string `json:"addrHex"`
	Code     string `json:"code"`
	Label    string `json:"label,omitempty"`
	Source   string `json:"source,omitempty"` // "passport" | "fc_type" | "heuristic" | "raw"
	Hint     string `json:"hint,omitempty"`
	Writable bool   `json:"writable"`
	Value    uint16 `json:"value"`
	ValueHex string `json:"valueHex"`
	Status   string `json:"status"` // "ok" | "written" | "error"
	Error    string `json:"error,omitempty"`
}

// ParamState хранит прогресс и результаты массового чтения/записи параметров ЧРП или регистров устройства.
type ParamState struct {
	Running           bool        `json:"running"`
	Mode              string      `json:"mode"`       // "read" | "write"
	TargetKind        string      `json:"targetKind"` // "vfd" | "sensor"
	SlaveID           byte        `json:"slaveId"`
	DetectedKind      string      `json:"detectedKind,omitempty"`
	DetectedProfileID string      `json:"detectedProfileId,omitempty"`
	DetectedName      string      `json:"detectedName,omitempty"`
	DetectedSource    string      `json:"detectedSource,omitempty"`
	DetectedScore     int         `json:"detectedScore,omitempty"`
	Progress          int         `json:"progress"`
	Total             int         `json:"total"`
	CurrentLabel      string      `json:"currentLabel"`
	Error             string      `json:"error"`
	SuccessCount      int         `json:"successCount"`
	FailCount         int         `json:"failCount"`
	Items             []ParamItem `json:"items"`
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

// FingerprintProbe описывает одну контрольную точку (регистр) для автоопределения модели.
type FingerprintProbe struct {
	FuncCode    string `json:"funcCode"` // "03" | "04"
	Addr        string `json:"addr"`
	Qty         uint16 `json:"qty"`
	MatchMode   string `json:"matchMode"` // "ok" | "exact" | "range"
	ExpectedVal uint16 `json:"expectedVal,omitempty"`
	MinVal      uint16 `json:"minVal,omitempty"`
	MaxVal      uint16 `json:"maxVal,omitempty"`
}

// CustomSensorProfile описывает пользовательский датчик, сохранённый в локальной базе ПК (devices_db.json).
type CustomSensorProfile struct {
	ID             string             `json:"id"`
	Brand          string             `json:"brand"`
	Model          string             `json:"model"`
	Category       string             `json:"category"` // "pressure" | "level" | "temp" | "humidity" | "flow" | "power" | "io_module" | "gas_chem" | "weight_vib" | "other"
	CustomCategory string             `json:"customCategory,omitempty"`
	Note           string             `json:"note"`
	DefaultBaud    int                `json:"defaultBaud"`
	DefaultParity  string             `json:"defaultParity"`
	DefaultSlaveID byte               `json:"defaultSlaveId"`
	GaugeMax       float64            `json:"gaugeMax"`
	IdRegAddr      string             `json:"idRegAddr"`
	Channels       []SensorChannel    `json:"channels"`
	Fingerprint    []FingerprintProbe `json:"fingerprint,omitempty"`
	CreatedAt      string             `json:"createdAt"`
	UpdatedAt      string             `json:"updatedAt"`
}

// CustomVfdProfile описывает пользовательский ЧРП, сохранённый в локальной базе ПК (devices_db.json).
type CustomVfdProfile struct {
	ID             string             `json:"id"`
	Brand          string             `json:"brand"`
	Model          string             `json:"model"`
	Note           string             `json:"note"`
	DefaultBaud    int                `json:"defaultBaud"`
	DefaultParity  string             `json:"defaultParity"`
	DefaultSlaveID byte               `json:"defaultSlaveId"`
	MaxFreqHz      float64            `json:"maxFreqHz"`
	Registers      RegisterMap        `json:"registers"`
	Fingerprint    []FingerprintProbe `json:"fingerprint,omitempty"`
	CreatedAt      string             `json:"createdAt"`
	UpdatedAt      string             `json:"updatedAt"`
}

// DeviceDatabase — постоянная база пользовательских датчиков и ЧРП на диске ПК.
type DeviceDatabase struct {
	Version int                   `json:"version"`
	Sensors []CustomSensorProfile `json:"sensors"`
	VFDs    []CustomVfdProfile    `json:"vfds"`
}

// SensorScanItem описывает найденное на линии RS-485 устройство (датчик или ЧРП).
type SensorScanItem struct {
	SlaveID             byte   `json:"slaveId"`
	BaudRate            int    `json:"baudRate,omitempty"`
	FuncCode            string `json:"funcCode"`
	LatencyMs           int64  `json:"latencyMs"`
	Status              string `json:"status"`
	SampleValue         string `json:"sampleValue"`
	RecognizedKind      string `json:"recognizedKind,omitempty"`      // "sensor" | "vfd"
	RecognizedProfileID string `json:"recognizedProfileId,omitempty"` // ID профиля (встроенного или usr_...)
	RecognizedName      string `json:"recognizedName,omitempty"`
	Confidence          int    `json:"confidence,omitempty"` // 0..100
	IdSource            string `json:"idSource,omitempty"`   // "FC43" | "FC17" | "База"
	DeviceVendor        string `json:"deviceVendor,omitempty"`
	DeviceProduct       string `json:"deviceProduct,omitempty"`
	DeviceRevision      string `json:"deviceRevision,omitempty"`
}

// SensorScanState хранит прогресс быстрого поиска датчиков / ЧРП.
type SensorScanState struct {
	Running      bool             `json:"running"`
	TargetKind   string           `json:"targetKind,omitempty"`
	Progress     int              `json:"progress"`
	Total        int              `json:"total"`
	CurrentLabel string           `json:"currentLabel"`
	Error        string           `json:"error"`
	VfdCount     int              `json:"vfdCount"`
	SensorCount  int              `json:"sensorCount"`
	UnknownCount int              `json:"unknownCount"`
	Results      []SensorScanItem `json:"results"`
}

// App инкапсулирует состояние Modbus (RTU и TCP), конфигурацию и потокобезопасный доступ к транспорту.
type App struct {
	mu               sync.Mutex
	cfgPath          string
	cfg              AppConfig
	dbMu             sync.Mutex
	dbPath           string
	db               DeviceDatabase
	handler          *modbus.RTUClientHandler
	tcpHandler       *modbus.TCPClientHandler
	simMode          bool
	simBus           *VirtualBus
	simCapMu         sync.Mutex
	simCapCancel     context.CancelFunc
	simCapState      SimCaptureState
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
	dbPath := resolveDeviceDBPath()
	logs := newLogBroker()
	a := &App{
		cfgPath: cfgPath,
		cfg:     defaultConfig(),
		dbPath:  dbPath,
		db: DeviceDatabase{
			Version: 1,
			Sensors: make([]CustomSensorProfile, 0),
			VFDs:    make([]CustomVfdProfile, 0),
		},
		simBus:      newVirtualBus(logs),
		logs:        logs,
		lastRegSnap: make(map[uint16]uint16),
		scanState: ScanState{
			RegResults:   make([]ScanRegItem, 0),
			SlaveResults: make([]ScanSlaveItem, 0),
			TcpResults:   make([]ScanTcpItem, 0),
		},
		paramState: ParamState{
			Items: make([]ParamItem, 0),
		},
		sensorScanState: SensorScanState{
			Results: make([]SensorScanItem, 0),
		},
	}
	a.loadConfig()
	a.loadDeviceDB()
	return a
}

func resolveConfigPath() string {
	exe, err := os.Executable()
	if err != nil {
		return "config.json"
	}
	return filepath.Join(filepath.Dir(exe), "config.json")
}

func resolveDeviceDBPath() string {
	exe, err := os.Executable()
	if err != nil {
		return "devices_db.json"
	}
	return filepath.Join(filepath.Dir(exe), "devices_db.json")
}

func (a *App) loadDeviceDB() {
	data, err := os.ReadFile(a.dbPath)
	if err != nil {
		return
	}
	var loaded DeviceDatabase
	if err := json.Unmarshal(data, &loaded); err != nil {
		return
	}
	if loaded.Version <= 0 {
		loaded.Version = 1
	}
	if loaded.Sensors == nil {
		loaded.Sensors = make([]CustomSensorProfile, 0)
	}
	if loaded.VFDs == nil {
		loaded.VFDs = make([]CustomVfdProfile, 0)
	}
	a.dbMu.Lock()
	a.db = loaded
	a.dbMu.Unlock()
}

func (a *App) saveDeviceDBLocked() error {
	a.db.Version = 1
	if a.db.Sensors == nil {
		a.db.Sensors = make([]CustomSensorProfile, 0)
	}
	if a.db.VFDs == nil {
		a.db.VFDs = make([]CustomVfdProfile, 0)
	}
	data, err := json.MarshalIndent(a.db, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(a.dbPath, data, 0644)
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
	if cfg.ConnectionMode != "tcp" && cfg.ConnectionMode != "sim" {
		cfg.ConnectionMode = "rtu"
	}
	if strings.TrimSpace(cfg.TcpHost) == "" {
		cfg.TcpHost = "192.168.1.10"
	}
	if cfg.TcpPort < 1 || cfg.TcpPort > 65535 {
		cfg.TcpPort = 502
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
	if cfg.ConnectionMode == "rtu" {
		if cfg.SlaveID < 1 || cfg.SlaveID > 247 {
			cfg.SlaveID = 1
		}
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

func (a *App) hasTransportLocked() bool {
	return a.connected && a.client != nil && (a.handler != nil || a.tcpHandler != nil || a.simMode)
}

func (a *App) isTCPLocked() bool {
	return a.tcpHandler != nil
}

func (a *App) getSlaveIDLocked() byte {
	if a.simMode && a.simBus != nil {
		a.simBus.mu.Lock()
		id := a.simBus.activeSlaveID
		a.simBus.mu.Unlock()
		return id
	}
	if a.tcpHandler != nil {
		return a.tcpHandler.SlaveId
	}
	if a.handler != nil {
		return a.handler.SlaveId
	}
	return a.cfg.SlaveID
}

func (a *App) setSlaveIDLocked(id byte) {
	if a.simMode && a.simBus != nil {
		a.simBus.mu.Lock()
		a.simBus.activeSlaveID = id
		a.simBus.mu.Unlock()
	}
	if a.tcpHandler != nil {
		a.tcpHandler.SlaveId = id
	}
	if a.handler != nil {
		a.handler.SlaveId = id
	}
}

func (a *App) getTimeoutLocked() time.Duration {
	if a.simMode && a.simBus != nil {
		a.simBus.mu.Lock()
		d := a.simBus.timeout
		a.simBus.mu.Unlock()
		return d
	}
	if a.tcpHandler != nil {
		return a.tcpHandler.Timeout
	}
	if a.handler != nil {
		return a.handler.Timeout
	}
	return time.Duration(a.cfg.TimeoutMs) * time.Millisecond
}

func (a *App) setTimeoutLocked(d time.Duration) {
	if a.simMode && a.simBus != nil {
		a.simBus.mu.Lock()
		a.simBus.timeout = d
		a.simBus.mu.Unlock()
	}
	if a.tcpHandler != nil {
		a.tcpHandler.Timeout = d
	}
	if a.handler != nil {
		a.handler.Timeout = d
	}
}

func (a *App) disconnectLocked() {
	wasTCP := a.tcpHandler != nil
	wasSim := a.simMode
	if a.handler != nil {
		_ = a.handler.Close()
		a.handler = nil
	}
	if a.tcpHandler != nil {
		_ = a.tcpHandler.Close()
		a.tcpHandler = nil
	}
	a.simMode = false
	a.client = nil
	if a.connected {
		a.connected = false
		if wasSim {
			a.logs.Publish("INFO", "Симуляция (виртуальная шина) отключена.")
		} else if wasTCP {
			a.logs.Publish("INFO", "Соединение Modbus TCP закрыто.")
		} else {
			a.logs.Publish("INFO", "COM-порт закрыт.")
		}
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
	a.stopSimCapture()

	a.mu.Lock()
	if a.cfg.StopOnClose && a.connected && a.client != nil {
		a.sendStopLocked()
	}
	a.disconnectLocked()
	a.mu.Unlock()
	if a.simBus != nil {
		a.simBus.Shutdown()
	}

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
		prevCfg := a.cfg
		if incoming.IoModule == nil {
			incoming.IoModule = prevCfg.IoModule
		}
		a.cfg = incoming
		sanitizeConfig(&a.cfg)
		if a.connected && a.cfg.ConnectionMode == "rtu" && a.handler != nil {
			serialChanged := prevCfg.Port != a.cfg.Port ||
				prevCfg.BaudRate != a.cfg.BaudRate ||
				prevCfg.DataBits != a.cfg.DataBits ||
				prevCfg.Parity != a.cfg.Parity ||
				prevCfg.StopBits != a.cfg.StopBits
			if serialChanged {
				_ = a.reconnectBaudLocked(a.cfg.BaudRate)
			}
		}
		if a.handler != nil || a.tcpHandler != nil || a.simMode {
			a.setSlaveIDLocked(a.cfg.SlaveID)
			a.setTimeoutLocked(time.Duration(a.cfg.TimeoutMs) * time.Millisecond)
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

func (a *App) handleIoConfig(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		a.mu.Lock()
		ioCfg := a.cfg.IoModule
		cfgPath := a.cfgPath
		a.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":       true,
			"ioModule": ioCfg,
			"cfgPath":  cfgPath,
		})

	case http.MethodPost:
		var incoming IoModuleConfig
		if err := json.NewDecoder(r.Body).Decode(&incoming); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "Некорректный JSON настроек I/O: " + err.Error()})
			return
		}
		a.mu.Lock()
		a.cfg.IoModule = &incoming
		err := a.saveConfigLocked()
		cfgPath := a.cfgPath
		a.mu.Unlock()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "Не удалось сохранить настройки I/O в config.json: " + err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":       true,
			"ioModule": &incoming,
			"cfgPath":  cfgPath,
		})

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
	mode := incoming.ConnectionMode
	if mode != "tcp" && mode != "sim" {
		mode = "rtu"
	}
	incoming.ConnectionMode = mode

	if mode == "tcp" {
		if strings.TrimSpace(incoming.TcpHost) == "" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "Укажите IP-адрес устройства Modbus TCP (например, 192.168.1.10)"})
			return
		}
		if incoming.TcpPort < 1 || incoming.TcpPort > 65535 {
			incoming.TcpPort = 502
		}
	} else if mode == "rtu" {
		if strings.TrimSpace(incoming.Port) == "" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "Укажите COM-порт (например, COM3)"})
			return
		}
	}

	a.stopScan()
	a.stopParamJob()
	a.stopSensorScan()
	a.stopSimCapture()

	a.mu.Lock()
	defer a.mu.Unlock()

	if a.cfg.StopOnClose && a.hasTransportLocked() && a.cfg.ConnectionMode != mode {
		a.sendStopLocked()
	}
	a.disconnectLocked()
	a.cfg = incoming
	sanitizeConfig(&a.cfg)
	_ = a.saveConfigLocked()

	if a.cfg.ConnectionMode == "sim" {
		a.simBus.mu.Lock()
		a.simBus.ensureNotEmptyLocked()
		a.simBus.activeSlaveID = a.cfg.SlaveID
		a.simBus.activeBaud = a.cfg.BaudRate
		a.simBus.timeout = time.Duration(a.cfg.TimeoutMs) * time.Millisecond
		devs := a.simBus.summariesLocked()
		a.simBus.mu.Unlock()

		a.simMode = true
		a.client = newSimModbusClient(a.simBus)
		a.connected = true
		a.logs.Publish("INFO", fmt.Sprintf("Подключено к виртуальной шине (Симуляция: %d устр., активный ID=%d).", len(devs), a.cfg.SlaveID))
		writeJSON(w, http.StatusOK, map[string]any{"connected": true, "config": a.cfg, "simDevices": devs})
		return
	}

	if a.cfg.ConnectionMode == "tcp" {
		targetAddr := net.JoinHostPort(strings.TrimSpace(a.cfg.TcpHost), strconv.Itoa(a.cfg.TcpPort))
		th := modbus.NewTCPClientHandler(targetAddr)
		th.SlaveId = a.cfg.SlaveID
		th.Timeout = time.Duration(a.cfg.TimeoutMs) * time.Millisecond
		th.Logger = log.New(&snifferWriter{broker: a.logs, prefix: "[TCP] "}, "", 0)

		if err := th.Connect(); err != nil {
			msg := fmt.Sprintf("Не удалось подключиться по Modbus TCP к %s: %v", targetAddr, err)
			a.logs.Publish("ERR", msg)
			writeJSON(w, http.StatusBadRequest, map[string]any{"connected": false, "error": msg})
			return
		}

		a.tcpHandler = th
		a.client = modbus.NewClient(th)
		a.connected = true

		a.logs.Publish("INFO", fmt.Sprintf("Подключено по Modbus TCP к %s (Unit ID=%d, Timeout=%d мс)",
			targetAddr, a.cfg.SlaveID, a.cfg.TimeoutMs))
		writeJSON(w, http.StatusOK, map[string]any{"connected": true, "config": a.cfg})
		return
	}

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

func decodeVfdStatus(profile string, code uint16) (string, string) {
	switch profile {
	case "vesper_e2":
		if code == 0 {
			return "Останов (STOP)", "stop"
		}
		if code&0x0008 != 0 {
			return fmt.Sprintf("Авария Веспер (0x%04X)", code), "fault"
		}
		if code&0x0001 != 0 {
			if code&0x0002 != 0 {
				return "Работа назад (RUN REV)", "run"
			}
			return "Работа вперед (RUN FWD)", "run"
		}
		return fmt.Sprintf("Статус 0x%04X", code), "neutral"

	case "delta_vfd":
		runBits := code & 0x0003
		if runBits == 0 {
			return "Останов (STOP)", "stop"
		}
		if code&0x0010 != 0 {
			return "Работа назад (RUN REV)", "run"
		}
		return "Работа вперед (RUN FWD)", "run"

	default:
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
}

func decodeVfdFault(profile string, code uint16) string {
	if code == 0 {
		return "Нет аварий (OK)"
	}
	if profile == "delta_vfd" || profile == "vesper_e2" {
		return fmt.Sprintf("Авария ЧРП — код %d (0x%04X)", code, code)
	}
	switch code {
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
	// ONI A650/A400 надёжнее всего работает в режиме Single WORD (по 1 регистру, как в ПЛК LS Electric)
	allowBlockRead := a.cfg.Profile != "oni_a650" && a.cfg.Profile != "oni_a400"
	if includeExtra && allowBlockRead {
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

	// Читаем статус и код аварии одиночными запросами (Single WORD, qty=1):
	// реальный ONI A650 возвращает Illegal Data Value (0x03) на чтение 0x2100 с qty=2.
	statusAddr, sAddrErr := parseUint16(reg.StatusReadAddr)
	faultAddr, fAddrErr := parseUint16(reg.FaultReadAddr)

	if sAddrErr == nil {
		if sv, ms, err := a.readSingleRegLocked(reg.StatusReadFunc, statusAddr); err == nil {
			totalMs += ms
			sText, sTone := decodeVfdStatus(a.cfg.Profile, sv)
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
			snap.FaultText = decodeVfdFault(a.cfg.Profile, fv)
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
	profile := a.cfg.Profile
	a.mu.Unlock()

	if err != nil {
		msg := formatModbusError(err)
		a.logs.Publish("ERR", "Чтение статуса: "+msg)
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg})
		return
	}
	sText, sTone := decodeVfdStatus(profile, sv)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":          true,
		"statusValue": sv,
		"statusText":  sText,
		"statusTone":  sTone,
		"faultOk":     faultOk,
		"faultValue":  fv,
		"faultText":   decodeVfdFault(profile, fv),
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
	case 1, 2:
		qtyVal, qErr := parseUint16(req.Value)
		if qErr != nil || qtyVal < 1 || qtyVal > 2000 {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Количество бит должно быть от 1 до 2000"})
			return
		}
		var raw []byte
		if req.FuncCode == 1 {
			raw, err = a.client.ReadCoils(addr, qtyVal)
		} else {
			raw, err = a.client.ReadDiscreteInputs(addr, qtyVal)
		}
		ms := time.Since(start).Milliseconds()
		if err != nil {
			msg := formatModbusError(err)
			a.logs.Publish("ERR", fmt.Sprintf("Ручной запрос FC %02d: %s", req.FuncCode, msg))
			writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg, "latencyMs": ms})
			return
		}
		bits := make([]bool, qtyVal)
		values := make([]uint16, qtyVal)
		summaryParts := make([]string, 0, qtyVal)
		for i := uint16(0); i < qtyVal; i++ {
			bIdx := int(i / 8)
			on := bIdx < len(raw) && ((raw[bIdx] >> (i % 8)) & 1) != 0
			bits[i] = on
			if on {
				values[i] = 1
				summaryParts = append(summaryParts, fmt.Sprintf("[0x%04X]=1(ON)", addr+i))
			} else {
				values[i] = 0
				summaryParts = append(summaryParts, fmt.Sprintf("[0x%04X]=0(OFF)", addr+i))
			}
		}
		summary := strings.Join(summaryParts, ", ")
		a.logs.Publish("INFO", fmt.Sprintf("Ручной запрос FC %02d ОК (%d мс): %s", req.FuncCode, ms, summary))
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "bits": bits, "values": values, "summary": summary, "latencyMs": ms})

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

	case 5:
		v, vErr := parseUint16(req.Value)
		if vErr != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Значение катушки (0 или 1 / 0xFF00): " + vErr.Error()})
			return
		}
		coilVal := uint16(0x0000)
		stateLabel := "ВЫКЛ (0x0000)"
		if v != 0 {
			coilVal = 0xFF00
			stateLabel = "ВКЛ (0xFF00)"
		}
		_, err = a.client.WriteSingleCoil(addr, coilVal)
		ms := time.Since(start).Milliseconds()
		if err != nil {
			msg := formatModbusError(err)
			a.logs.Publish("ERR", "Ручной запрос FC 05: "+msg)
			writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg, "latencyMs": ms})
			return
		}
		summary := fmt.Sprintf("Катушка [0x%04X] = %s", addr, stateLabel)
		a.logs.Publish("INFO", fmt.Sprintf("Ручной запрос FC 05 ОК (%d мс): %s", ms, summary))
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "summary": summary, "latencyMs": ms})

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
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Поддерживаются функции FC 01, 02, 03, 04, 05, 06 и 16"})
	}
}

func (a *App) handleIoPoll(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		SlaveID  byte   `json:"slaveId"`
		DiStart  string `json:"diStart"`
		DiCount  int    `json:"diCount"`
		DoStart  string `json:"doStart"`
		DoCount  int    `json:"doCount"`
		AiFunc   string `json:"aiFunc"`   // "04" | "03"
		AiStart  string `json:"aiStart"`
		AiCount  int    `json:"aiCount"`
		AiFormat string `json:"aiFormat"` // "UINT16" | "INT16" | "FLOAT32_ABCD" | "FLOAT32_CDAB"
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректный JSON"})
		return
	}
	if req.DiCount < 0 {
		req.DiCount = 0
	}
	if req.DiCount > 32 {
		req.DiCount = 32
	}
	if req.DoCount < 0 {
		req.DoCount = 0
	}
	if req.DoCount > 32 {
		req.DoCount = 32
	}
	if req.AiCount < 0 {
		req.AiCount = 0
	}
	if req.AiCount > 16 {
		req.AiCount = 16
	}
	diStart, err := parseUint16(req.DiStart)
	if err != nil {
		diStart = 0
	}
	doStart, err := parseUint16(req.DoStart)
	if err != nil {
		doStart = 0
	}
	aiStart, err := parseUint16(req.AiStart)
	if err != nil {
		aiStart = 0
	}

	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.connected || a.client == nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "Нет подключения (COM / TCP / Симулятор)"})
		return
	}

	origID := a.getSlaveIDLocked()
	if req.SlaveID >= 1 && req.SlaveID <= 247 {
		a.setSlaveIDLocked(req.SlaveID)
	}
	defer a.setSlaveIDLocked(origID)

	start := time.Now()
	diBits := make([]bool, req.DiCount)
	doBits := make([]bool, req.DoCount)
	aiRaw := make([]uint16, 0, req.AiCount)
	aiValues := make([]float64, 0, req.AiCount)
	errs := make([]string, 0)
	diOk, doOk, aiOk := false, false, false

	if req.DiCount > 0 {
		raw, rErr := a.client.ReadDiscreteInputs(diStart, uint16(req.DiCount))
		if rErr != nil {
			errs = append(errs, "DI (FC02): "+formatModbusError(rErr))
		} else {
			diOk = true
			for i := 0; i < req.DiCount; i++ {
				bIdx := i / 8
				diBits[i] = bIdx < len(raw) && ((raw[bIdx]>>(uint(i)%8))&1) != 0
			}
		}
	}

	if req.DoCount > 0 {
		raw, rErr := a.client.ReadCoils(doStart, uint16(req.DoCount))
		if rErr != nil {
			errs = append(errs, "DO (FC01): "+formatModbusError(rErr))
		} else {
			doOk = true
			for i := 0; i < req.DoCount; i++ {
				bIdx := i / 8
				doBits[i] = bIdx < len(raw) && ((raw[bIdx]>>(uint(i)%8))&1) != 0
			}
		}
	}

	if req.AiCount > 0 {
		isFloat := req.AiFormat == "FLOAT32_ABCD" || req.AiFormat == "FLOAT32_CDAB"
		regQty := uint16(req.AiCount)
		if isFloat {
			regQty = uint16(req.AiCount * 2)
		}
		var raw []byte
		var rErr error
		if req.AiFunc == "03" {
			raw, rErr = a.client.ReadHoldingRegisters(aiStart, regQty)
		} else {
			raw, rErr = a.client.ReadInputRegisters(aiStart, regQty)
		}
		if rErr != nil {
			errs = append(errs, "AI (FC"+req.AiFunc+"): "+formatModbusError(rErr))
		} else {
			aiOk = true
			words := make([]uint16, len(raw)/2)
			for i := 0; i+1 < len(raw); i += 2 {
				words[i/2] = binary.BigEndian.Uint16(raw[i : i+2])
			}
			for ch := 0; ch < req.AiCount; ch++ {
				if isFloat {
					if ch*2+1 < len(words) {
						r0, r1 := words[ch*2], words[ch*2+1]
						var u32 uint32
						if req.AiFormat == "FLOAT32_CDAB" {
							u32 = (uint32(r1) << 16) | uint32(r0)
						} else {
							u32 = (uint32(r0) << 16) | uint32(r1)
						}
						f := float64(math.Float32frombits(u32))
						if math.IsNaN(f) || math.IsInf(f, 0) {
							f = 0
						}
						aiRaw = append(aiRaw, r0)
						aiValues = append(aiValues, f)
					} else {
						aiRaw = append(aiRaw, 0)
						aiValues = append(aiValues, 0)
					}
				} else {
					if ch < len(words) {
						wVal := words[ch]
						aiRaw = append(aiRaw, wVal)
						if req.AiFormat == "INT16" {
							aiValues = append(aiValues, float64(int16(wVal)))
						} else {
							aiValues = append(aiValues, float64(wVal))
						}
					} else {
						aiRaw = append(aiRaw, 0)
						aiValues = append(aiValues, 0)
					}
				}
			}
		}
	}

	ms := time.Since(start).Milliseconds()
	anyOk := diOk || doOk || aiOk
	errText := strings.Join(errs, " · ")
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        anyOk,
		"di":        diBits,
		"do":        doBits,
		"aiRaw":     aiRaw,
		"aiValues":  aiValues,
		"diOk":      diOk,
		"doOk":      doOk,
		"aiOk":      aiOk,
		"simMode":   a.simMode,
		"latencyMs": ms,
		"error":     errText,
	})
}

func (a *App) handleIoWriteCoil(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		SlaveID byte   `json:"slaveId"`
		Addr    uint16 `json:"addr"`
		State   bool   `json:"state"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректный JSON"})
		return
	}

	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.connected || a.client == nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "Нет подключения"})
		return
	}
	origID := a.getSlaveIDLocked()
	if req.SlaveID >= 1 && req.SlaveID <= 247 {
		a.setSlaveIDLocked(req.SlaveID)
	}
	defer a.setSlaveIDLocked(origID)

	coilVal := uint16(0x0000)
	label := "ВЫКЛ"
	if req.State {
		coilVal = 0xFF00
		label = "ВКЛ"
	}
	start := time.Now()
	_, err := a.client.WriteSingleCoil(req.Addr, coilVal)
	ms := time.Since(start).Milliseconds()
	if err != nil {
		msg := formatModbusError(err)
		a.logs.Publish("ERR", fmt.Sprintf("I/O DO [ID %d, 0x%04X] %s: %s", req.SlaveID, req.Addr, label, msg))
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg, "latencyMs": ms})
		return
	}
	a.logs.Publish("INFO", fmt.Sprintf("I/O DO [ID %d, 0x%04X] → %s (0x%04X, %d мс)", req.SlaveID, req.Addr, label, coilVal, ms))
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "addr": req.Addr, "state": req.State, "latencyMs": ms})
}

func (a *App) handleIoWriteAllCoils(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		SlaveID   byte   `json:"slaveId"`
		StartAddr uint16 `json:"startAddr"`
		States    []bool `json:"states"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректный JSON"})
		return
	}
	if len(req.States) == 0 || len(req.States) > 64 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Укажите от 1 до 64 выходов DO"})
		return
	}

	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.connected || a.client == nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "Нет подключения"})
		return
	}
	origID := a.getSlaveIDLocked()
	if req.SlaveID >= 1 && req.SlaveID <= 247 {
		a.setSlaveIDLocked(req.SlaveID)
	}
	defer a.setSlaveIDLocked(origID)

	start := time.Now()
	byteCnt := (len(req.States) + 7) / 8
	packed := make([]byte, byteCnt)
	for i, on := range req.States {
		if on {
			packed[i/8] |= 1 << (uint(i) % 8)
		}
	}
	_, err := a.client.WriteMultipleCoils(req.StartAddr, uint16(len(req.States)), packed)
	usedFallback := false
	if err != nil {
		// Если модуль не поддерживает FC 15, записываем по одному каналу через FC 05
		usedFallback = true
		var firstErr error
		for i, on := range req.States {
			val := uint16(0x0000)
			if on {
				val = 0xFF00
			}
			if _, e := a.client.WriteSingleCoil(req.StartAddr+uint16(i), val); e != nil && firstErr == nil {
				firstErr = e
			}
		}
		err = firstErr
	}
	ms := time.Since(start).Milliseconds()
	if err != nil {
		msg := formatModbusError(err)
		a.logs.Publish("ERR", fmt.Sprintf("I/O групповая запись DO [ID %d]: %s", req.SlaveID, msg))
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg, "latencyMs": ms})
		return
	}
	fcLabel := "FC 15"
	if usedFallback {
		fcLabel = "FC 05×N"
	}
	a.logs.Publish("INFO", fmt.Sprintf("I/O групповая запись %d DO [ID %d, с 0x%04X] ОК (%s, %d мс)", len(req.States), req.SlaveID, req.StartAddr, fcLabel, ms))
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "states": req.States, "latencyMs": ms})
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
		SlaveID   byte   `json:"slaveId"`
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
	effSlaveID := req.SlaveID
	if effSlaveID < 1 || effSlaveID > 247 {
		effSlaveID = a.cfg.SlaveID
	}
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
		CurrentLabel: fmt.Sprintf("ID %d · 0x%04X", effSlaveID, startAddr),
		RegResults:   make([]ScanRegItem, 0, total),
		SlaveResults: a.scanState.SlaveResults,
		TcpResults:   a.scanState.TcpResults,
	}
	a.scanMu.Unlock()

	a.logs.Publish("INFO", fmt.Sprintf("Запуск сканера регистров ID %d · FC %02d: 0x%04X..0x%04X (%d шт.)", effSlaveID, req.FuncCode, startAddr, endAddr, total))
	go a.runRegisterScan(ctx, effSlaveID, req.FuncCode, startAddr, endAddr)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *App) readRegBlock(fc int, addr, qty uint16) ([]byte, error) {
	return a.readRegBlockWithSlaveID(0, fc, addr, qty)
}

func (a *App) readRegBlockWithSlaveID(slaveID byte, fc int, addr, qty uint16) ([]byte, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.hasTransportLocked() {
		return nil, errors.New("Нет активного подключения (RS-485 или Modbus TCP)")
	}
	origID := a.getSlaveIDLocked()
	if slaveID >= 1 && slaveID <= 247 {
		a.setSlaveIDLocked(slaveID)
	} else if a.isTCPLocked() && (slaveID == 0 || slaveID == 255) {
		a.setSlaveIDLocked(slaveID)
	}
	defer func() {
		a.setSlaveIDLocked(origID)
	}()
	if fc == 4 {
		return a.client.ReadInputRegisters(addr, qty)
	}
	return a.client.ReadHoldingRegisters(addr, qty)
}

func (a *App) readModbusPointWithSlaveID(slaveID byte, fc int, addr uint16) (uint16, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.hasTransportLocked() {
		return 0, errors.New("Нет активного подключения (RS-485 или Modbus TCP)")
	}
	origID := a.getSlaveIDLocked()
	if slaveID >= 1 && slaveID <= 247 {
		a.setSlaveIDLocked(slaveID)
	} else if a.isTCPLocked() && (slaveID == 0 || slaveID == 255) {
		a.setSlaveIDLocked(slaveID)
	}
	defer func() {
		a.setSlaveIDLocked(origID)
	}()

	switch fc {
	case 1:
		raw, err := a.client.ReadCoils(addr, 1)
		if err != nil {
			return 0, err
		}
		if len(raw) == 0 {
			return 0, errors.New("пустой ответ FC01")
		}
		if (raw[0] & 0x01) != 0 {
			return 1, nil
		}
		return 0, nil
	case 2:
		raw, err := a.client.ReadDiscreteInputs(addr, 1)
		if err != nil {
			return 0, err
		}
		if len(raw) == 0 {
			return 0, errors.New("пустой ответ FC02")
		}
		if (raw[0] & 0x01) != 0 {
			return 1, nil
		}
		return 0, nil
	case 4:
		raw, err := a.client.ReadInputRegisters(addr, 1)
		if err != nil {
			return 0, err
		}
		if len(raw) < 2 {
			return 0, errors.New("пустой ответ FC04")
		}
		return binary.BigEndian.Uint16(raw[:2]), nil
	default:
		raw, err := a.client.ReadHoldingRegisters(addr, 1)
		if err != nil {
			return 0, err
		}
		if len(raw) < 2 {
			return 0, errors.New("пустой ответ FC03")
		}
		return binary.BigEndian.Uint16(raw[:2]), nil
	}
}

func (a *App) runRegisterScan(ctx context.Context, slaveID byte, fc int, startAddr, endAddr uint16) {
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
		a.scanState.CurrentLabel = fmt.Sprintf("ID %d · 0x%04X..0x%04X", slaveID, addr, addr+qty-1)
		a.scanMu.Unlock()

		raw, err := a.readRegBlockWithSlaveID(slaveID, fc, addr, qty)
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
				a.scanState.CurrentLabel = fmt.Sprintf("ID %d · 0x%04X", slaveID, regAddr)
				a.scanMu.Unlock()

				single, sErr := a.readRegBlockWithSlaveID(slaveID, fc, regAddr, 1)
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
		TcpResults:   a.scanState.TcpResults,
	}
	a.scanMu.Unlock()

	a.logs.Publish("INFO", fmt.Sprintf("Поиск устройств Modbus: Unit/Slave ID %d..%d (адрес 0x%04X)", req.StartID, req.EndID, testAddr))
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
		if !a.hasTransportLocked() {
			a.mu.Unlock()
			break
		}
		origID := a.getSlaveIDLocked()
		origTimeout := a.getTimeoutLocked()
		isTCP := a.isTCPLocked()
		a.setSlaveIDLocked(byte(id))
		probeTimeout := 180 * time.Millisecond
		if isTCP {
			probeTimeout = 250 * time.Millisecond
		}
		if origTimeout > probeTimeout {
			a.setTimeoutLocked(probeTimeout)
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

		var mbErr *modbus.ModbusError
		hitOk := err == nil && len(raw) >= 2
		hitExc := !hitOk && errors.As(err, &mbErr)

		var rec recognitionResult
		if hitOk || hitExc {
			curBaud := a.cfg.BaudRate
			a.scanMu.Lock()
			a.scanState.CurrentLabel = fmt.Sprintf("Распознавание ID %d...", id)
			a.scanMu.Unlock()
			a.setSlaveIDLocked(origID)
			a.setTimeoutLocked(origTimeout)
			rec = a.identifySlaveLocked(byte(id), curBaud, "any")
		} else {
			a.setSlaveIDLocked(origID)
			a.setTimeoutLocked(origTimeout)
		}
		a.mu.Unlock()

		if hitOk {
			v := binary.BigEndian.Uint16(raw[:2])
			a.scanMu.Lock()
			a.scanState.SlaveResults = append(a.scanState.SlaveResults, ScanSlaveItem{
				SlaveID:             byte(id),
				LatencyMs:           ms,
				Status:              "Ответил (OK)",
				SampleValue:         fmt.Sprintf("%d (0x%04X)", v, v),
				RecognizedKind:      rec.Kind,
				RecognizedProfileID: rec.ProfileID,
				RecognizedName:      rec.Name,
				Confidence:          rec.Score,
				IdSource:            rec.Source,
				DeviceVendor:        rec.Vendor,
				DeviceProduct:       rec.Product,
				DeviceRevision:      rec.Revision,
			})
			a.scanMu.Unlock()
		} else if hitExc {
			a.scanMu.Lock()
			a.scanState.SlaveResults = append(a.scanState.SlaveResults, ScanSlaveItem{
				SlaveID:             byte(id),
				LatencyMs:           ms,
				Status:              fmt.Sprintf("Устройство отвечает (Exception 0x%02X)", mbErr.ExceptionCode),
				SampleValue:         "—",
				RecognizedKind:      rec.Kind,
				RecognizedProfileID: rec.ProfileID,
				RecognizedName:      rec.Name,
				Confidence:          rec.Score,
				IdSource:            rec.Source,
				DeviceVendor:        rec.Vendor,
				DeviceProduct:       rec.Product,
				DeviceRevision:      rec.Revision,
			})
			a.scanMu.Unlock()
		}

		a.scanMu.Lock()
		a.scanState.Progress = id - startID + 1
		a.scanMu.Unlock()

		// Небольшая пауза на TCP-шлюзе защищает последовательную шину RS-485 за шлюзом от коллизий
		if isTCP && ctx.Err() == nil {
			time.Sleep(15 * time.Millisecond)
		}
	}

	a.scanMu.Lock()
	found := len(a.scanState.SlaveResults)
	a.scanState.Running = false
	a.scanCancel = nil
	a.scanMu.Unlock()
	a.logs.Publish("INFO", fmt.Sprintf("Поиск Slave/Unit ID завершен: найдено устройств — %d.", found))
}

// --- Сетевые интерфейсы ПК и сканер подсети Modbus TCP (IP:port) ---

type NetInterfaceInfo struct {
	Name    string `json:"name"`
	IP      string `json:"ip"`
	CIDR    string `json:"cidr"`
	StartIP string `json:"startIp"`
	EndIP   string `json:"endIp"`
}

func parseIPv4Uint32(raw string) (uint32, error) {
	ip := net.ParseIP(strings.TrimSpace(raw))
	if ip == nil {
		return 0, fmt.Errorf("некорректный IPv4-адрес: %q", raw)
	}
	v4 := ip.To4()
	if v4 == nil {
		return 0, fmt.Errorf("требуется IPv4-адрес: %q", raw)
	}
	return binary.BigEndian.Uint32(v4), nil
}

func uint32ToIPv4(v uint32) string {
	var b [4]byte
	binary.BigEndian.PutUint32(b[:], v)
	return net.IPv4(b[0], b[1], b[2], b[3]).String()
}

func (a *App) handleNetInterfaces(w http.ResponseWriter, r *http.Request) {
	ifaces, err := net.Interfaces()
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"interfaces": []NetInterfaceInfo{}, "error": err.Error()})
		return
	}
	list := make([]NetInterfaceInfo, 0, 4)
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			ipNet, ok := addr.(*net.IPNet)
			if !ok || ipNet.IP == nil {
				continue
			}
			v4 := ipNet.IP.To4()
			if v4 == nil || v4.IsLoopback() || v4.IsLinkLocalUnicast() {
				continue
			}
			prefix := fmt.Sprintf("%d.%d.%d", v4[0], v4[1], v4[2])
			list = append(list, NetInterfaceInfo{
				Name:    iface.Name,
				IP:      v4.String(),
				CIDR:    ipNet.String(),
				StartIP: prefix + ".1",
				EndIP:   prefix + ".254",
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"interfaces": list})
}

func (a *App) handleScanTcp(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		StartIP   string `json:"startIp"`
		EndIP     string `json:"endIp"`
		Port      int    `json:"port"`
		UnitID    byte   `json:"unitId"`
		TestAddr  string `json:"testAddr"`
		TimeoutMs int    `json:"timeoutMs"`
		Recognize *bool  `json:"recognize"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректные параметры TCP-сканера"})
		return
	}
	startNum, err := parseIPv4Uint32(req.StartIP)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Начальный IP: " + err.Error()})
		return
	}
	endNum, err := parseIPv4Uint32(req.EndIP)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Конечный IP: " + err.Error()})
		return
	}
	if endNum < startNum {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Конечный IP меньше начального"})
		return
	}
	total := int(endNum-startNum) + 1
	if total > 512 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "За один проход допускается до 512 IP-адресов (например /24 подсеть)"})
		return
	}
	if req.Port < 1 || req.Port > 65535 {
		req.Port = 502
	}
	if req.TimeoutMs < 80 || req.TimeoutMs > 3000 {
		req.TimeoutMs = 220
	}
	testAddr, err := parseUint16(req.TestAddr)
	if err != nil {
		testAddr = 0x0000
	}
	recognize := true
	if req.Recognize != nil {
		recognize = *req.Recognize
	}

	a.stopScan()
	ctx, cancel := context.WithCancel(context.Background())

	a.scanMu.Lock()
	a.scanCancel = cancel
	a.scanState = ScanState{
		Running:      true,
		Mode:         "tcp",
		Progress:     0,
		Total:        total,
		CurrentLabel: fmt.Sprintf("%s:%d", uint32ToIPv4(startNum), req.Port),
		RegResults:   a.scanState.RegResults,
		SlaveResults: a.scanState.SlaveResults,
		TcpResults:   make([]ScanTcpItem, 0, 8),
	}
	a.scanMu.Unlock()

	a.logs.Publish("INFO", fmt.Sprintf("Запуск сканера Modbus TCP: %s..%s:%d (Unit ID %d, таймаут %d мс)",
		uint32ToIPv4(startNum), uint32ToIPv4(endNum), req.Port, req.UnitID, req.TimeoutMs))
	go a.runTcpScan(ctx, startNum, endNum, req.Port, req.UnitID, testAddr, time.Duration(req.TimeoutMs)*time.Millisecond, recognize)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *App) runTcpScan(ctx context.Context, startNum, endNum uint32, port int, unitID byte, testAddr uint16, timeout time.Duration, recognize bool) {
	const workerCount = 24
	jobs := make(chan uint32, workerCount*2)

	var wg sync.WaitGroup
	for w := 0; w < workerCount; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for ipNum := range jobs {
				if ctx.Err() != nil {
					return
				}
				ipStr := uint32ToIPv4(ipNum)
				a.scanMu.Lock()
				a.scanState.CurrentLabel = fmt.Sprintf("%s:%d", ipStr, port)
				a.scanMu.Unlock()

				item := a.probeTcpHost(ctx, ipStr, port, unitID, testAddr, timeout, recognize)

				a.scanMu.Lock()
				a.scanState.Progress++
				if item != nil {
					a.scanState.TcpResults = append(a.scanState.TcpResults, *item)
					sort.Slice(a.scanState.TcpResults, func(i, j int) bool {
						ai, _ := parseIPv4Uint32(a.scanState.TcpResults[i].IP)
						aj, _ := parseIPv4Uint32(a.scanState.TcpResults[j].IP)
						return ai < aj
					})
				}
				a.scanMu.Unlock()
			}
		}()
	}

	for ipNum := startNum; ipNum <= endNum; ipNum++ {
		if ctx.Err() != nil {
			break
		}
		jobs <- ipNum
		if ipNum == ^uint32(0) {
			break
		}
	}
	close(jobs)
	wg.Wait()

	a.scanMu.Lock()
	found := len(a.scanState.TcpResults)
	a.scanState.Running = false
	a.scanCancel = nil
	a.scanMu.Unlock()
	a.logs.Publish("INFO", fmt.Sprintf("Сканирование Modbus TCP завершено: найдено узлов — %d.", found))
}

func (a *App) probeTcpHost(ctx context.Context, ipStr string, port int, primaryUID byte, testAddr uint16, dialTimeout time.Duration, recognize bool) *ScanTcpItem {
	hostPort := net.JoinHostPort(ipStr, strconv.Itoa(port))

	// Шаг 1: быстрая проверка TCP-порта (1 сокет, закрываем сразу)
	startDial := time.Now()
	dialer := net.Dialer{Timeout: dialTimeout}
	conn, err := dialer.DialContext(ctx, "tcp", hostPort)
	if err != nil {
		return nil
	}
	dialMs := time.Since(startDial).Milliseconds()
	_ = conn.Close()

	if ctx.Err() != nil {
		return nil
	}

	// Шаг 2: одиночный Modbus TCP клиент на этот IP (без параллельных сокетов к одному прибору)
	h := modbus.NewTCPClientHandler(hostPort)
	mbTimeout := dialTimeout
	if mbTimeout < 260*time.Millisecond {
		mbTimeout = 260 * time.Millisecond
	}
	h.Timeout = mbTimeout
	if err := h.Connect(); err != nil {
		return &ScanTcpItem{
			IP:             ipStr,
			Port:           port,
			UnitID:         primaryUID,
			LatencyMs:      dialMs,
			Status:         "Порт открыт (устройство занято — лимит TCP-сессий)",
			SampleValue:    "—",
			IsGateway:      true,
			RecognizedKind: "gateway",
		}
	}
	client := modbus.NewClient(h)

	// Пробуем основной Unit ID, а при тишине — запасные 255 и 0 (частые для Ethernet-контроллеров)
	candidates := []byte{primaryUID}
	for _, fb := range []byte{1, 255, 0} {
		dup := false
		for _, c := range candidates {
			if c == fb {
				dup = true
				break
			}
		}
		if !dup {
			candidates = append(candidates, fb)
		}
	}

	var hitUID byte
	var hitRaw []byte
	var hitErr error
	var hitMbErr *modbus.ModbusError
	var hitMs int64
	modbusAnswered := false

	for _, uid := range candidates {
		if ctx.Err() != nil {
			_ = h.Close()
			return nil
		}
		h.SlaveId = uid
		t0 := time.Now()
		raw, rErr := client.ReadHoldingRegisters(testAddr, 1)
		ms := time.Since(t0).Milliseconds()
		var mbErr *modbus.ModbusError
		if (rErr == nil && len(raw) >= 2) || errors.As(rErr, &mbErr) {
			hitUID, hitRaw, hitErr, hitMbErr, hitMs = uid, raw, rErr, mbErr, ms
			modbusAnswered = true
			break
		}
		if ctx.Err() != nil {
			_ = h.Close()
			return nil
		}
		t1 := time.Now()
		raw2, rErr2 := client.ReadInputRegisters(testAddr, 1)
		ms2 := time.Since(t1).Milliseconds()
		var mbErr2 *modbus.ModbusError
		if (rErr2 == nil && len(raw2) >= 2) || errors.As(rErr2, &mbErr2) {
			hitUID, hitRaw, hitErr, hitMbErr, hitMs = uid, raw2, rErr2, mbErr2, ms2
			modbusAnswered = true
			break
		}
	}

	if !modbusAnswered {
		_ = h.Close()
		return &ScanTcpItem{
			IP:             ipStr,
			Port:           port,
			UnitID:         primaryUID,
			LatencyMs:      dialMs,
			Status:         "Порт открыт (вероятно TCP-шлюз — просканируйте Unit ID)",
			SampleValue:    "—",
			IsGateway:      true,
			RecognizedKind: "gateway",
		}
	}

	item := &ScanTcpItem{
		IP:        ipStr,
		Port:      port,
		UnitID:    hitUID,
		LatencyMs: hitMs,
	}
	if hitErr == nil && len(hitRaw) >= 2 {
		v := binary.BigEndian.Uint16(hitRaw[:2])
		item.Status = fmt.Sprintf("Modbus TCP OK (ID %d)", hitUID)
		item.SampleValue = fmt.Sprintf("%d (0x%04X)", v, v)
	} else if hitMbErr != nil {
		item.Status = fmt.Sprintf("Ответил ID %d (Exc 0x%02X)", hitUID, hitMbErr.ExceptionCode)
		item.SampleValue = "—"
	}

	// Шаг 3: быстрая проверка сигнатур по текущему TCP-соединению (ЧРП ONI / датчик LFT2800 / база)
	if recognize && ctx.Err() == nil {
		h.SlaveId = hitUID
		readProbe := func(fc string, addr, qty uint16) ([]uint16, bool) {
			if qty == 0 {
				qty = 1
			}
			var b []byte
			var e error
			if fc == "04" {
				b, e = client.ReadInputRegisters(addr, qty)
			} else {
				b, e = client.ReadHoldingRegisters(addr, qty)
			}
			if e != nil || len(b) < int(qty)*2 {
				return nil, false
			}
			out := make([]uint16, qty)
			for i := uint16(0); i < qty; i++ {
				out[i] = binary.BigEndian.Uint16(b[i*2 : i*2+2])
			}
			return out, true
		}

		// Проверка по пользовательской базе ПК
		a.dbMu.Lock()
		sensorsSnap := append([]CustomSensorProfile(nil), a.db.Sensors...)
		vfdsSnap := append([]CustomVfdProfile(nil), a.db.VFDs...)
		a.dbMu.Unlock()

		bestScore := 0
		for _, cv := range vfdsSnap {
			if len(cv.Fingerprint) == 0 {
				continue
			}
			matched := 0
			for _, fp := range cv.Fingerprint {
				ad, pe := parseUint16(fp.Addr)
				if pe != nil {
					continue
				}
				vals, ok := readProbe(fp.FuncCode, ad, fp.Qty)
				if !ok {
					continue
				}
				if fp.MatchMode == "exact" && vals[0] != fp.ExpectedVal {
					continue
				}
				matched++
			}
			if matched == len(cv.Fingerprint) {
				bestScore = 95
				item.RecognizedKind = "vfd"
				item.RecognizedProfileID = cv.ID
				item.RecognizedName = strings.TrimSpace(cv.Brand + " " + cv.Model)
				item.IdSource = "База"
				break
			}
		}
		if bestScore == 0 {
			for _, cs := range sensorsSnap {
				if len(cs.Fingerprint) == 0 {
					continue
				}
				matched := 0
				for _, fp := range cs.Fingerprint {
					ad, pe := parseUint16(fp.Addr)
					if pe != nil {
						continue
					}
					vals, ok := readProbe(fp.FuncCode, ad, fp.Qty)
					if !ok {
						continue
					}
					if fp.MatchMode == "exact" && vals[0] != fp.ExpectedVal {
						continue
					}
					matched++
				}
				if matched == len(cs.Fingerprint) {
					bestScore = 95
					item.RecognizedKind = "sensor"
					item.RecognizedProfileID = cs.ID
					item.RecognizedName = strings.TrimSpace(cs.Brand + " " + cs.Model)
					item.IdSource = "База"
					break
				}
			}
		}

		// Встроенные сигнатуры: сначала проверяем модули ввода-вывода (FC 01 / FC 02 / FC 04),
		// так как ЧРП ONI A650 не поддерживает одновременно катушки DO и дискретные входы DI,
		// а контроллеры вроде Ebyte M31 часто возвращают 0 на Holding-регистры 0x2100 / 0x3000.
		if bestScore == 0 {
			_, errCoils := client.ReadCoils(0x0000, 4)
			_, errDisc := client.ReadDiscreteInputs(0x0000, 4)
			if errCoils == nil && errDisc == nil {
				if _, hasAi := readProbe("04", 0x0000, 4); hasAi {
					item.RecognizedKind = "io"
					item.RecognizedProfileID = "ebyte_m31"
					item.RecognizedName = "Модуль I/O (Ebyte M31 · DI/DO/AI)"
					item.IdSource = "FC01/02/04"
					bestScore = 94
				} else {
					item.RecognizedKind = "io"
					item.RecognizedProfileID = "oven_mk110"
					item.RecognizedName = "Модуль I/O (DI + DO · FC01/02)"
					item.IdSource = "FC01/02"
					bestScore = 90
				}
			} else {
				// Сигнатура ЧРП ONI A650: обязательно проверяем реальное напряжение шины DC (0x3002: 100..900 В),
				// чтобы устройство, отдающее нули на все Holding-регистры, не определялось ошибочно как ЧРП
				if st, ok := readProbe("03", 0x2100, 1); ok && st[0] <= 10 {
					if _, ok2 := readProbe("03", 0x3000, 1); ok2 {
						if dc, ok3 := readProbe("03", 0x3002, 1); ok3 && dc[0] >= 1000 && dc[0] <= 9000 {
							item.RecognizedKind = "vfd"
							item.RecognizedProfileID = "oni_a650"
							item.RecognizedName = "ЧРП ONI A650 / совместимый"
							item.IdSource = "База"
							bestScore = 88
						}
					}
				}
				if bestScore == 0 && errCoils == nil {
					item.RecognizedKind = "io"
					item.RecognizedProfileID = "oven_mu110"
					item.RecognizedName = "Релейный модуль DO (FC01/05)"
					item.IdSource = "FC01"
					bestScore = 82
				} else if bestScore == 0 && errDisc == nil {
					item.RecognizedKind = "io"
					item.RecognizedProfileID = "universal_8io"
					item.RecognizedName = "Модуль входов DI (FC02)"
					item.IdSource = "FC02"
					bestScore = 81
				}
				if bestScore == 0 {
					if r5, ok := readProbe("03", 0x0005, 1); ok && r5[0] == uint16(hitUID) {
						if r9, ok2 := readProbe("03", 0x0009, 1); ok2 && r9[0] <= 10 {
							item.RecognizedKind = "sensor"
							item.RecognizedProfileID = "pressure_lft2800"
							item.RecognizedName = "Датчик давления LFT2800"
							item.IdSource = "База"
							bestScore = 85
						}
					}
				}
			}
		}
	}

	// Закрываем Modbus-сокет ДО пробы FC43, чтобы не держать 2 соединения одновременно
	_ = h.Close()

	if recognize && ctx.Err() == nil {
		vendor, product, rev, src := tryReadDeviceIDTCPRaw(hostPort, hitUID, 240*time.Millisecond)
		if src != "" {
			item.DeviceVendor = vendor
			item.DeviceProduct = product
			item.DeviceRevision = rev
			item.IdSource = src
			full := strings.TrimSpace(vendor + " " + product)
			if full != "" {
				item.RecognizedName = full
			}
			if full != "" {
				low := strings.ToLower(full)
				switch {
				case strings.Contains(low, "ebyte") || strings.Contains(low, "m31") || strings.Contains(low, "waveshare") ||
					strings.Contains(low, "mk110") || strings.Contains(low, "mu110") || strings.Contains(low, "mv110") ||
					strings.Contains(low, "relay") || strings.Contains(low, "i/o"):
					item.RecognizedKind = "io"
				case item.RecognizedKind == "" && (strings.Contains(low, "vfd") || strings.Contains(low, "drive") || strings.Contains(low, "invert") ||
					strings.Contains(low, "oni") || strings.Contains(low, "delta") || strings.Contains(low, "vesper") ||
					strings.Contains(low, "danfoss") || strings.Contains(low, "sinamics") || strings.Contains(low, "atv")):
					item.RecognizedKind = "vfd"
				case item.RecognizedKind == "" && (strings.Contains(low, "sensor") || strings.Contains(low, "press") || strings.Contains(low, "flow") ||
					strings.Contains(low, "coriolis") || strings.Contains(low, "krohne") || strings.Contains(low, "lft") ||
					strings.Contains(low, "oven") || strings.Contains(low, "овен")):
					item.RecognizedKind = "sensor"
				}
			}
		}
	}

	return item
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

func formatTargetParamCode(addr uint16, targetKind string) string {
	if targetKind == "sensor" {
		return fmt.Sprintf("Reg 0x%04X", addr)
	}
	return formatParamCode(addr)
}

func isStandardBaudValue(v uint16) bool {
	switch v {
	case 1200, 2400, 4800, 9600, 19200, 38400, 57600:
		return true
	default:
		return false
	}
}

func (a *App) classifyDeviceRegister(profileID, detectedKind string, fc int, addr uint16) (label, source, hint string, writable bool) {
	writable = (fc == 1 || fc == 3)

	// 1. Пользовательская база профилей (devices_db.json)
	if profileID != "" {
		a.dbMu.Lock()
		for _, cs := range a.db.Sensors {
			if cs.ID == profileID {
				for _, ch := range cs.Channels {
					chFc := 3
					if ch.FuncCode == "04" || ch.FuncCode == "4" {
						chFc = 4
					} else if ch.FuncCode == "01" || ch.FuncCode == "1" {
						chFc = 1
					} else if ch.FuncCode == "02" || ch.FuncCode == "2" {
						chFc = 2
					}
					if chFc == fc {
						if chAddr, err := parseUint16(ch.Addr); err == nil && chAddr == addr {
							a.dbMu.Unlock()
							unitSuffix := ""
							if strings.TrimSpace(ch.Unit) != "" {
								unitSuffix = " (" + strings.TrimSpace(ch.Unit) + ")"
							}
							return ch.Name + unitSuffix, "passport", "Подтверждено профилем из базы: " + strings.TrimSpace(cs.Brand+" "+cs.Model), writable
						}
					}
				}
				break
			}
		}
		a.dbMu.Unlock()
	}

	// 2. Модули ввода-вывода (Ebyte M31 / ОВЕН МК110 / МУ110 / универсальный I/O)
	if detectedKind == "io" || profileID == "ebyte_m31" || profileID == "oven_mk110" || profileID == "oven_mu110" || profileID == "universal_8io" {
		switch fc {
		case 1:
			if profileID == "ebyte_m31" && addr < 4 {
				return fmt.Sprintf("Выход DO%d (Реле %d)", addr+1, addr+1), "passport", "Ebyte M31 · дискретный выход (FC01 чтение / FC05 запись)", true
			}
			if (profileID == "oven_mk110" && addr < 4) || (profileID == "oven_mu110" && addr < 8) {
				return fmt.Sprintf("Выход DO%d (Реле %d)", addr+1, addr+1), "passport", "Дискретный выход модуля I/O (FC01 / FC05)", true
			}
			return fmt.Sprintf("Выход DO%d (Coil 0x%04X)", addr+1, addr), "fc_type", "Дискретный выход (FC01 чтение / FC05 запись)", true
		case 2:
			if profileID == "ebyte_m31" && addr < 4 {
				return fmt.Sprintf("Дискретный вход DI%d", addr+1), "passport", "Ebyte M31 · сухой контакт / вход DI (только чтение FC02)", false
			}
			return fmt.Sprintf("Дискретный вход DI%d (0x%04X)", addr+1, addr), "fc_type", "Дискретный вход (только чтение FC02)", false
		case 4:
			if profileID == "ebyte_m31" && addr < 4 {
				return fmt.Sprintf("Аналоговый вход AI%d (0–20 мА)", addr+1), "passport", "Ebyte M31 · аналоговый канал AI (только чтение FC04)", false
			}
			return fmt.Sprintf("Входной регистр AI / замер (0x%04X)", addr), "fc_type", "Входной измерительный регистр (только чтение FC04)", false
		case 3:
			if profileID == "ebyte_m31" {
				switch addr {
				case 0x03E8:
					return "Адрес Modbus (Slave ID)", "passport", "Ebyte M31 · системная настройка", true
				case 0x03E9:
					return "Скорость RS-485 (Baudrate)", "passport", "Ebyte M31 · системная настройка", true
				case 0x03EA:
					return "Чётность / Стоп-биты", "passport", "Ebyte M31 · системная настройка", true
				}
			}
			return fmt.Sprintf("Holding-регистр 0x%04X (не DO)", addr), "fc_type", "У модуля I/O выходы DO находятся в области FC01 (Coils), а не в FC03", true
		}
	}

	// 3. Датчик давления LFT2800 (только если действительно опознан как LFT2800!)
	if profileID == "pressure_lft2800" && fc == 3 {
		lftLabels := map[uint16]string{
			0x0000: "Давление (INT16)",
			0x0001: "Температура (INT16)",
			0x0002: "Конфиг / Версия 1",
			0x0003: "Конфиг / Версия 2",
			0x0004: "Скорость (Baudrate: 2=9600)",
			0x0005: "Slave ID датчика",
			0x0006: "Чётность / Стоп-биты",
			0x0007: "Знаки после запятой",
			0x0008: "Диапазон / Фильтр",
			0x0009: "Единицы (1=Бар, 3=кПа)",
			0x000A: "Давление Float32 (Hi)",
			0x000B: "Давление Float32 (Lo)",
			0x000C: "Температура Float32 (Hi)",
			0x000D: "Температура Float32 (Lo)",
			0x000E: "Float Swap (порядок слов)",
		}
		if name, ok := lftLabels[addr]; ok {
			return name, "passport", "Паспорт датчика давления LFT2800", true
		}
	}

	// 4. Датчик температуры/влажности XY-MD02
	if profileID == "temp_hum_xy" {
		if fc == 4 {
			switch addr {
			case 0x0001:
				return "Температура (°C ×10)", "passport", "Паспорт XY-MD02 (только чтение FC04)", false
			case 0x0002:
				return "Влажность (% ×10)", "passport", "Паспорт XY-MD02 (только чтение FC04)", false
			}
		} else if fc == 3 {
			switch addr {
			case 0x0101:
				return "Slave ID датчика", "passport", "Паспорт XY-MD02", true
			case 0x0102:
				return "Скорость (Baudrate)", "passport", "Паспорт XY-MD02", true
			}
		}
	}

	// 5. Счётчик / анализатор сети SDM
	if profileID == "sdm_meter" && fc == 4 {
		sdmLabels := map[uint16]string{
			0x0000: "Напряжение L1 (Float32 Hi)",
			0x0001: "Напряжение L1 (Float32 Lo)",
			0x0006: "Ток L1 (Float32 Hi)",
			0x0007: "Ток L1 (Float32 Lo)",
			0x000C: "Активная мощность (Float32 Hi)",
			0x000D: "Активная мощность (Float32 Lo)",
			0x0046: "Частота сети (Float32 Hi)",
			0x0047: "Частота сети (Float32 Lo)",
		}
		if name, ok := sdmLabels[addr]; ok {
			return name, "passport", "Паспорт счётчика SDM (только чтение FC04)", false
		}
	}

	// 6. Кориолисовы расходомеры
	if strings.HasPrefix(profileID, "coriolis") {
		if fc == 4 {
			corLabels := map[uint16]string{
				0x00A7: "Массовый расход (Float32 Hi)",
				0x00A8: "Массовый расход (Float32 Lo)",
				0x00A9: "Плотность (Float32 Hi)",
				0x00AA: "Плотность (Float32 Lo)",
				0x00AB: "Температура (Float32 Hi)",
				0x00AC: "Температура (Float32 Lo)",
			}
			if name, ok := corLabels[addr]; ok {
				return name, "passport", "Паспорт расходомера Кориолиса (FC04)", false
			}
		} else if fc == 3 {
			mmLabels := map[uint16]string{
				0x00F6: "Массовый расход (Float32 Hi)",
				0x00F7: "Массовый расход (Float32 Lo)",
				0x00F8: "Плотность (Float32 Hi)",
				0x00F9: "Плотность (Float32 Lo)",
				0x00FA: "Температура (Float32 Hi)",
				0x00FB: "Температура (Float32 Lo)",
			}
			if name, ok := mmLabels[addr]; ok {
				return name, "passport", "Паспорт расходомера Micro Motion (FC03)", true
			}
		}
	}

	// 7. ЧРП (ONI A650 / Delta / Vesper)
	if detectedKind == "vfd" && fc == 3 {
		vfdLabels := map[uint16]string{
			0x2000: "Команда управления ЧРП",
			0x2001: "Задание частоты ЧРП",
			0x2100: "Статус работы ЧРП",
			0x2101: "Код аварии ЧРП",
			0x3000: "Текущая частота ЧРП",
			0x3002: "Напряжение шины DC ЧРП",
		}
		if name, ok := vfdLabels[addr]; ok {
			return name, "passport", "Опознан ЧРП · для безопасной настройки используйте вкладку «Параметры ЧРП»", true
		}
	}

	// 8. Честная маркировка без ложных подписей (по типу функции Modbus)
	switch fc {
	case 1:
		return fmt.Sprintf("Выход DO (Coil 0x%04X)", addr), "fc_type", "Дискретный выход (FC01 чтение / FC05 запись)", true
	case 2:
		return fmt.Sprintf("Дискретный вход DI (0x%04X)", addr), "fc_type", "Дискретный вход (только чтение FC02)", false
	case 4:
		return fmt.Sprintf("Входной регистр AI / замер (0x%04X)", addr), "fc_type", "Входной регистр (только чтение FC04)", false
	default:
		return fmt.Sprintf("Holding-регистр 0x%04X", addr), "raw", "Назначение не подтверждено паспортом устройства", true
	}
}

func (a *App) handleParamsRead(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		StartAddr    string `json:"startAddr"`
		EndAddr      string `json:"endAddr"`
		FuncCode     int    `json:"funcCode"` // 0=Авто (FC01/02/04/03), 1=FC01, 2=FC02, 3=FC03, 4=FC04
		SlaveID      byte   `json:"slaveId"`
		TargetKind   string `json:"targetKind"`
		ProfileMode  string `json:"profileMode"` // "auto" | "raw" | explicit profileID
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректные параметры чтения группы"})
		return
	}
	targetKind := "vfd"
	if req.TargetKind == "sensor" {
		targetKind = "sensor"
	}
	if targetKind == "vfd" {
		if req.FuncCode != 3 && req.FuncCode != 4 {
			req.FuncCode = 3
		}
	} else {
		if req.FuncCode < 0 || req.FuncCode > 4 {
			req.FuncCode = 0
		}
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
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Максимум 256 регистров за один проход"})
		return
	}

	a.mu.Lock()
	isConn := a.hasTransportLocked()
	effSlaveID := req.SlaveID
	if effSlaveID < 1 || effSlaveID > 247 {
		effSlaveID = a.cfg.SlaveID
	}
	a.mu.Unlock()
	if !isConn {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "Нет активного подключения (RS-485 / Modbus TCP)"})
		return
	}

	a.stopParamJob()
	ctx, cancel := context.WithCancel(context.Background())

	initTotal := total
	if targetKind == "sensor" && req.FuncCode == 0 {
		coilSpan := total
		if coilSpan > 16 {
			coilSpan = 16
		}
		initTotal = coilSpan*2 + total*2
	}

	a.paramMu.Lock()
	a.paramCancel = cancel
	a.paramState = ParamState{
		Running:      true,
		Mode:         "read",
		TargetKind:   targetKind,
		SlaveID:      effSlaveID,
		Progress:     0,
		Total:        initTotal,
		CurrentLabel: "Определение типа устройства...",
		Items:        make([]ParamItem, 0, total),
	}
	a.paramMu.Unlock()

	if targetKind == "sensor" {
		fcText := "АВТО (FC01/02/04/03)"
		if req.FuncCode > 0 {
			fcText = fmt.Sprintf("FC %02d", req.FuncCode)
		}
		a.logs.Publish("INFO", fmt.Sprintf("Умное чтение регистров ID=%d (%s): 0x%04X..0x%04X", effSlaveID, fcText, startAddr, endAddr))
	} else {
		a.logs.Publish("INFO", fmt.Sprintf("Чтение группы параметров ЧРП ID=%d: 0x%04X..0x%04X (%d шт.)", effSlaveID, startAddr, endAddr, total))
	}
	go a.runParamsRead(ctx, targetKind, effSlaveID, req.FuncCode, startAddr, endAddr, strings.TrimSpace(req.ProfileMode))
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *App) runParamsRead(ctx context.Context, targetKind string, slaveID byte, fc int, startAddr, endAddr uint16, profileMode string) {
	var jobErr string
	processed := 0
	okCount := 0
	failCount := 0

	// Шаг 1: Для экрана регистров устройств сначала выполняем авто-определение прибора на этом Slave ID
	var detected recognitionResult
	effProfileID := ""
	effKind := ""
	if targetKind == "sensor" {
		a.paramMu.Lock()
		a.paramState.CurrentLabel = fmt.Sprintf("Идентификация устройства ID=%d...", slaveID)
		a.paramMu.Unlock()

		a.mu.Lock()
		curBaud := a.cfg.BaudRate
		detected = a.identifySlaveLocked(slaveID, curBaud, "any")
		a.mu.Unlock()

		detName := detected.Name
		detSource := detected.Source
		detKind := detected.Kind
		if detName == "" {
			detName = fmt.Sprintf("Неизвестное устройство (ID=%d)", slaveID)
			detKind = "unknown"
			detSource = "Не опознано"
		}
		a.paramMu.Lock()
		a.paramState.DetectedKind = detKind
		a.paramState.DetectedProfileID = detected.ProfileID
		a.paramState.DetectedName = detName
		a.paramState.DetectedSource = detSource
		a.paramState.DetectedScore = detected.Score
		a.paramMu.Unlock()

		a.logs.Publish("INFO", fmt.Sprintf("Авто-определение ID=%d: %s (профиль=%s, уверенность=%d%%, источник=%s)",
			slaveID, detName, detected.ProfileID, detected.Score, detSource))

		if profileMode == "raw" {
			effProfileID = ""
			effKind = ""
		} else if profileMode != "" && profileMode != "auto" {
			effProfileID = profileMode
			if profileMode == "ebyte_m31" || profileMode == "oven_mk110" || profileMode == "oven_mu110" || profileMode == "universal_8io" {
				effKind = "io"
			} else {
				effKind = "sensor"
			}
		} else {
			effProfileID = detected.ProfileID
			effKind = detKind
		}
	}

	// Формируем список областей Modbus для обхода
	type scanPass struct {
		fc    int
		start uint16
		end   uint16
	}
	var passes []scanPass
	if targetKind == "sensor" && fc == 0 {
		coilEnd := endAddr
		if int(endAddr)-int(startAddr)+1 > 16 {
			coilEnd = startAddr + 15
		}
		passes = []scanPass{
			{fc: 1, start: startAddr, end: coilEnd},
			{fc: 2, start: startAddr, end: coilEnd},
			{fc: 4, start: startAddr, end: endAddr},
			{fc: 3, start: startAddr, end: endAddr},
		}
	} else {
		effFc := fc
		if effFc == 0 {
			effFc = 3
		}
		passes = []scanPass{{fc: effFc, start: startAddr, end: endAddr}}
	}

	totalSteps := 0
	for _, p := range passes {
		totalSteps += int(p.end) - int(p.start) + 1
	}
	a.paramMu.Lock()
	a.paramState.Total = totalSteps
	a.paramMu.Unlock()

	for _, pass := range passes {
		if ctx.Err() != nil || jobErr != "" {
			break
		}
		passHits := 0
		consecMiss := 0
		for cur := int(pass.start); cur <= int(pass.end); cur++ {
			if ctx.Err() != nil {
				break
			}
			regAddr := uint16(cur)
			codeLabel := formatTargetParamCode(regAddr, targetKind)
			a.paramMu.Lock()
			if targetKind == "sensor" {
				a.paramState.CurrentLabel = fmt.Sprintf("FC%02d · 0x%04X", pass.fc, regAddr)
			} else {
				a.paramState.CurrentLabel = fmt.Sprintf("%s (0x%04X)", codeLabel, regAddr)
			}
			a.paramMu.Unlock()

			v, err := a.readModbusPointWithSlaveID(slaveID, pass.fc, regAddr)
			if err == nil {
				okCount++
				passHits++
				consecMiss = 0
				item := ParamItem{
					FuncCode: pass.fc,
					Address:  regAddr,
					AddrHex:  fmt.Sprintf("0x%04X", regAddr),
					Code:     codeLabel,
					Writable: pass.fc == 1 || pass.fc == 3,
					Value:    v,
					ValueHex: fmt.Sprintf("0x%04X", v),
					Status:   "ok",
				}
				if targetKind == "sensor" {
					lbl, src, hint, wr := a.classifyDeviceRegister(effProfileID, effKind, pass.fc, regAddr)
					item.Label = lbl
					item.Source = src
					item.Hint = hint
					item.Writable = wr
				} else {
					item.Label = codeLabel
					item.Source = "passport"
				}
				a.paramMu.Lock()
				a.paramState.Items = append(a.paramState.Items, item)
				a.paramMu.Unlock()
			} else {
				var mbErr *modbus.ModbusError
				if errors.As(err, &mbErr) {
					failCount++
					consecMiss++
					// Если устройство не поддерживает данную функцию (Illegal Function = 1),
					// или после найденных DO/DI пошли адреса за пределами модуля (Illegal Data Address = 2),
					// досрочно завершаем текущую область FC.
					if mbErr.ExceptionCode == 0x01 ||
						(fc == 0 && (pass.fc == 1 || pass.fc == 2) && passHits > 0 && consecMiss >= 2) ||
						(fc == 0 && (pass.fc == 1 || pass.fc == 2) && passHits == 0 && consecMiss >= 2) {
						remaining := int(pass.end) - cur
						processed += remaining + 1
						a.paramMu.Lock()
						a.paramState.Progress = processed
						a.paramState.FailCount = failCount
						a.paramMu.Unlock()
						break
					}
				} else {
					// В авто-режиме (FC=0) таймаут на FC01/FC02 у простых датчиков может означать отсутствие поддержки катушек:
					// если это ещё первый проход и мы не получили fatal на FC03/04, переходим к следующей области FC
					if targetKind == "sensor" && fc == 0 && (pass.fc == 1 || pass.fc == 2) && passHits == 0 {
						remaining := int(pass.end) - cur
						processed += remaining + 1
						a.paramMu.Lock()
						a.paramState.Progress = processed
						a.paramMu.Unlock()
						break
					}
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
	}

	// Шаг 2: Живая эвристика для неопознанных / сырых регистров (2-й контрольный замер через 120 мс)
	if targetKind == "sensor" && jobErr == "" && ctx.Err() == nil {
		a.paramMu.Lock()
		candidates := make([]int, 0, 24)
		for idx, it := range a.paramState.Items {
			if (it.Source == "raw" || (it.Source == "fc_type" && it.FuncCode == 4)) && len(candidates) < 24 {
				candidates = append(candidates, idx)
			}
		}
		a.paramMu.Unlock()

		if len(candidates) > 0 {
			a.paramMu.Lock()
			a.paramState.CurrentLabel = "Анализ поведения неопознанных регистров..."
			a.paramMu.Unlock()

			select {
			case <-time.After(120 * time.Millisecond):
			case <-ctx.Done():
			}

			for _, idx := range candidates {
				if ctx.Err() != nil {
					break
				}
				a.paramMu.Lock()
				if idx >= len(a.paramState.Items) {
					a.paramMu.Unlock()
					continue
				}
				it := a.paramState.Items[idx]
				a.paramMu.Unlock()

				v2, err := a.readModbusPointWithSlaveID(slaveID, it.FuncCode, it.Address)
				if err != nil {
					continue
				}
				a.paramMu.Lock()
				if idx < len(a.paramState.Items) {
					curIt := &a.paramState.Items[idx]
					if v2 != curIt.Value {
						prevVal := curIt.Value
						curIt.Value = v2
						curIt.ValueHex = fmt.Sprintf("0x%04X", v2)
						curIt.Source = "heuristic"
						curIt.Label = fmt.Sprintf("Живой замер? (0x%04X)", curIt.Address)
						curIt.Hint = fmt.Sprintf("Значение меняется в реальном времени (%d → %d) — похоже на показание датчика / AI", prevVal, v2)
					} else if curIt.FuncCode == 3 && curIt.Source == "raw" {
						if isStandardBaudValue(curIt.Value) {
							curIt.Source = "heuristic"
							curIt.Label = fmt.Sprintf("Скорость Baudrate? (0x%04X)", curIt.Address)
							curIt.Hint = fmt.Sprintf("Значение %d совпадает со стандартной скоростью RS-485 (требует проверки)", curIt.Value)
						} else if curIt.Value == uint16(slaveID) && slaveID >= 1 && curIt.Address <= 0x0110 {
							curIt.Source = "heuristic"
							curIt.Label = fmt.Sprintf("Slave ID устройства? (0x%04X)", curIt.Address)
							curIt.Hint = fmt.Sprintf("Значение %d совпадает с текущим Slave ID (требует проверки)", curIt.Value)
						}
					}
				}
				a.paramMu.Unlock()
			}
		}
	}

	a.paramMu.Lock()
	a.paramState.Running = false
	a.paramState.Error = jobErr
	a.paramCancel = nil
	a.paramMu.Unlock()

	targetWord := "параметров ЧРП"
	if targetKind == "sensor" {
		targetWord = fmt.Sprintf("регистров устройства ID=%d", slaveID)
	}
	if jobErr != "" {
		a.logs.Publish("ERR", "Чтение "+targetWord+" прервано: "+jobErr)
	} else {
		a.logs.Publish("INFO", fmt.Sprintf("Чтение %s завершено: считано %d, пропущено %d.", targetWord, okCount, failCount))
	}
}

func (a *App) handleParamWriteSingle(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		Address    string `json:"address"`
		Value      string `json:"value"`
		SlaveID    byte   `json:"slaveId"`
		TargetKind string `json:"targetKind"`
		FuncCode   int    `json:"funcCode"` // 1/5 -> WriteSingleCoil (FC05), 3/6/0 -> WriteSingleRegister (FC06)
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректный JSON"})
		return
	}
	if req.FuncCode == 2 || req.FuncCode == 4 {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "Область FC02 (DI) / FC04 (Input) доступна только для чтения"})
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
	targetKind := "vfd"
	if req.TargetKind == "sensor" {
		targetKind = "sensor"
	}

	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.hasTransportLocked() {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "Нет подключения (RS-485 / Modbus TCP)"})
		return
	}

	origID := a.getSlaveIDLocked()
	effSlaveID := origID
	if req.SlaveID >= 1 && req.SlaveID <= 247 {
		effSlaveID = req.SlaveID
		a.setSlaveIDLocked(effSlaveID)
	}
	start := time.Now()
	isCoil := req.FuncCode == 1 || req.FuncCode == 5
	if isCoil {
		coilVal := uint16(0x0000)
		if val != 0 {
			coilVal = 0xFF00
			val = 1
		} else {
			val = 0
		}
		_, err = a.client.WriteSingleCoil(addr, coilVal)
	} else {
		_, err = a.client.WriteSingleRegister(addr, val)
	}
	ms := time.Since(start).Milliseconds()
	a.setSlaveIDLocked(origID)

	if err != nil {
		msg := formatModbusError(err)
		a.logs.Publish("ERR", fmt.Sprintf("Запись (ID=%d, 0x%04X): %s", effSlaveID, addr, msg))
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": msg})
		return
	}

	if isCoil {
		a.logs.Publish("INFO", fmt.Sprintf("Выход DO (Coil FC05) ID=%d (0x%04X) записан: %d, %d мс",
			effSlaveID, addr, val, ms))
	} else if targetKind == "sensor" {
		a.logs.Publish("INFO", fmt.Sprintf("Регистр устройства (FC06) ID=%d (0x%04X) записан: %d (0x%04X), %d мс",
			effSlaveID, addr, val, val, ms))
	} else {
		a.logs.Publish("INFO", fmt.Sprintf("Параметр ЧРП ID=%d %s (0x%04X) записан: %d (0x%04X), %d мс",
			effSlaveID, formatParamCode(addr), addr, val, val, ms))
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "address": addr, "value": val, "latencyMs": ms})
}

func (a *App) handleParamsBatchWrite(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		SlaveID    byte   `json:"slaveId"`
		TargetKind string `json:"targetKind"`
		Items      []struct {
			Address  uint16 `json:"address"`
			Value    uint16 `json:"value"`
			FuncCode int    `json:"funcCode"`
		} `json:"items"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.Items) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Передайте список регистров для записи"})
		return
	}
	if len(req.Items) > 256 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Максимум 256 регистров за один пакет"})
		return
	}
	targetKind := "vfd"
	if req.TargetKind == "sensor" {
		targetKind = "sensor"
	}

	a.mu.Lock()
	isConn := a.hasTransportLocked()
	effSlaveID := req.SlaveID
	if effSlaveID < 1 || effSlaveID > 247 {
		effSlaveID = a.cfg.SlaveID
	}
	a.mu.Unlock()
	if !isConn {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "Нет активного подключения (RS-485 / Modbus TCP)"})
		return
	}

	a.stopParamJob()
	ctx, cancel := context.WithCancel(context.Background())

	a.paramMu.Lock()
	a.paramCancel = cancel
	a.paramState = ParamState{
		Running:      true,
		Mode:         "write",
		TargetKind:   targetKind,
		SlaveID:      effSlaveID,
		Progress:     0,
		Total:        len(req.Items),
		CurrentLabel: fmt.Sprintf("0x%04X", req.Items[0].Address),
		Items:        make([]ParamItem, 0, len(req.Items)),
	}
	a.paramMu.Unlock()

	if targetKind == "sensor" {
		a.logs.Publish("INFO", fmt.Sprintf("Пакетная запись регистров устройства ID=%d: %d шт.", effSlaveID, len(req.Items)))
	} else {
		a.logs.Publish("INFO", fmt.Sprintf("Пакетная запись параметров ЧРП ID=%d: %d шт.", effSlaveID, len(req.Items)))
	}

	go func() {
		okCount := 0
		failCount := 0
		var fatalErr string
		for idx, item := range req.Items {
			if ctx.Err() != nil {
				break
			}
			// Пропускаем области только для чтения (FC02/FC04)
			if item.FuncCode == 2 || item.FuncCode == 4 {
				continue
			}
			codeLabel := formatTargetParamCode(item.Address, targetKind)
			a.paramMu.Lock()
			a.paramState.CurrentLabel = fmt.Sprintf("%s (0x%04X) = %d", codeLabel, item.Address, item.Value)
			a.paramMu.Unlock()

			a.mu.Lock()
			if !a.hasTransportLocked() {
				a.mu.Unlock()
				fatalErr = "Соединение разорвано"
				break
			}
			origID := a.getSlaveIDLocked()
			a.setSlaveIDLocked(effSlaveID)
			var err error
			outVal := item.Value
			if item.FuncCode == 1 || item.FuncCode == 5 {
				coilVal := uint16(0x0000)
				if item.Value != 0 {
					coilVal = 0xFF00
					outVal = 1
				} else {
					outVal = 0
				}
				_, err = a.client.WriteSingleCoil(item.Address, coilVal)
			} else {
				_, err = a.client.WriteSingleRegister(item.Address, item.Value)
			}
			a.setSlaveIDLocked(origID)
			a.mu.Unlock()

			effFc := item.FuncCode
			if effFc == 0 {
				effFc = 3
			}
			resItem := ParamItem{
				FuncCode: effFc,
				Address:  item.Address,
				AddrHex:  fmt.Sprintf("0x%04X", item.Address),
				Code:     codeLabel,
				Writable: true,
				Value:    outVal,
				ValueHex: fmt.Sprintf("0x%04X", outVal),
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
			a.logs.Publish("INFO", fmt.Sprintf("Пакетная запись (ID=%d) завершена: успешно %d, ошибок %d.", effSlaveID, okCount, failCount))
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
	if !a.hasTransportLocked() {
		a.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "Нет подключения (RS-485 / Modbus TCP)"})
		return
	}
	origID := a.getSlaveIDLocked()
	a.setSlaveIDLocked(req.SlaveID)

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

	a.setSlaveIDLocked(origID)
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
	if !a.hasTransportLocked() {
		a.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "Нет подключения (RS-485 / Modbus TCP)"})
		return
	}
	origID := a.getSlaveIDLocked()
	a.setSlaveIDLocked(req.SlaveID)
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
	a.setSlaveIDLocked(origID)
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
	if !a.hasTransportLocked() {
		a.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "Нет подключения (RS-485 / Modbus TCP)"})
		return
	}
	origID := a.getSlaveIDLocked()
	a.setSlaveIDLocked(req.CurrentSlaveID)
	start := time.Now()
	_, wErr := a.client.WriteSingleRegister(addr, uint16(req.NewSlaveID))
	ms := time.Since(start).Milliseconds()
	a.setSlaveIDLocked(origID)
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

// --- Локальная база пользовательских устройств (devices_db.json) и умное распознавание ---

func formatSensorCategoryLabelGo(category, customCategory string) string {
	switch strings.TrimSpace(category) {
	case "pressure":
		return "Давление"
	case "level":
		return "Уровень"
	case "temp":
		return "Температура / PT-100"
	case "humidity":
		return "Влажность"
	case "flow":
		return "Расходомер"
	case "power":
		return "Электросчётчик"
	case "io_module":
		return "Модуль входов"
	case "gas_chem":
		return "Газ / Среда"
	case "weight_vib":
		return "Вес / Вибрация"
	case "other":
		c := strings.TrimSpace(customCategory)
		if c != "" {
			return c
		}
		return "Другой датчик"
	default:
		return strings.TrimSpace(customCategory)
	}
}

func sanitizeSensorProfile(p *CustomSensorProfile) {
	p.Brand = strings.TrimSpace(p.Brand)
	p.Model = strings.TrimSpace(p.Model)
	p.Category = strings.TrimSpace(p.Category)
	if p.Category == "" {
		p.Category = "pressure"
	}
	p.CustomCategory = strings.TrimSpace(p.CustomCategory)
	if p.Category != "other" {
		p.CustomCategory = ""
	}
	p.Note = strings.TrimSpace(p.Note)
	if p.DefaultBaud <= 0 {
		p.DefaultBaud = 9600
	}
	if p.DefaultParity != "E" && p.DefaultParity != "O" {
		p.DefaultParity = "N"
	}
	if p.DefaultSlaveID < 1 || p.DefaultSlaveID > 247 {
		p.DefaultSlaveID = 1
	}
	if p.GaugeMax <= 0 {
		p.GaugeMax = 100
	}
	if strings.TrimSpace(p.IdRegAddr) == "" {
		p.IdRegAddr = "0x0005"
	}
	for i := range p.Channels {
		if strings.TrimSpace(p.Channels[i].ID) == "" {
			p.Channels[i].ID = fmt.Sprintf("ch%d", i+1)
		}
		if p.Channels[i].FuncCode != "04" {
			p.Channels[i].FuncCode = "03"
		}
		if p.Channels[i].Scale <= 0 {
			p.Channels[i].Scale = 1
		}
		if p.Channels[i].Multiplier <= 0 {
			p.Channels[i].Multiplier = 1
		}
		if strings.TrimSpace(p.Channels[i].Addr) == "" {
			p.Channels[i].Addr = fmt.Sprintf("0x%04X", i)
		}
		if strings.TrimSpace(p.Channels[i].DataType) == "" {
			p.Channels[i].DataType = "UINT16"
		}
	}
}

func sanitizeVfdProfile(p *CustomVfdProfile) {
	p.Brand = strings.TrimSpace(p.Brand)
	p.Model = strings.TrimSpace(p.Model)
	p.Note = strings.TrimSpace(p.Note)
	if p.DefaultBaud <= 0 {
		p.DefaultBaud = 9600
	}
	if p.DefaultParity != "E" && p.DefaultParity != "O" {
		p.DefaultParity = "N"
	}
	if p.DefaultSlaveID < 1 || p.DefaultSlaveID > 247 {
		p.DefaultSlaveID = 1
	}
	if p.MaxFreqHz < 5 || p.MaxFreqHz > 400 {
		p.MaxFreqHz = 50
	}
	tmp := defaultConfig()
	tmp.Registers = p.Registers
	sanitizeConfig(&tmp)
	p.Registers = tmp.Registers
}

func (a *App) handleDevicesGet(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	a.dbMu.Lock()
	snapshot := a.db
	a.dbMu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":     true,
		"db":     snapshot,
		"dbPath": a.dbPath,
	})
}

func (a *App) handleDeviceSensor(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodPost:
		var item CustomSensorProfile
		if err := json.NewDecoder(r.Body).Decode(&item); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректные данные датчика: " + err.Error()})
			return
		}
		sanitizeSensorProfile(&item)
		if item.Model == "" && item.Brand == "" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Укажите марку или модель датчика"})
			return
		}
		if len(item.Channels) == 0 {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Добавьте хотя бы один канал опроса"})
			return
		}
		now := time.Now().Format(time.RFC3339)
		a.dbMu.Lock()
		if strings.TrimSpace(item.ID) == "" {
			item.ID = fmt.Sprintf("usr_s_%d", time.Now().UnixMilli())
			item.CreatedAt = now
		}
		item.UpdatedAt = now
		updated := false
		for i := range a.db.Sensors {
			if a.db.Sensors[i].ID == item.ID {
				if item.CreatedAt == "" {
					item.CreatedAt = a.db.Sensors[i].CreatedAt
				}
				a.db.Sensors[i] = item
				updated = true
				break
			}
		}
		if !updated {
			if item.CreatedAt == "" {
				item.CreatedAt = now
			}
			a.db.Sensors = append(a.db.Sensors, item)
		}
		err := a.saveDeviceDBLocked()
		dbCopy := a.db
		a.dbMu.Unlock()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": "Ошибка записи devices_db.json: " + err.Error()})
			return
		}
		label := strings.TrimSpace(item.Brand + " " + item.Model)
		a.logs.Publish("INFO", fmt.Sprintf("Датчик «%s» сохранён в локальную базу (%s).", label, a.dbPath))
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "item": item, "db": dbCopy})

	case http.MethodDelete:
		id := strings.TrimSpace(r.URL.Query().Get("id"))
		if id == "" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Не указан ID датчика"})
			return
		}
		a.dbMu.Lock()
		next := make([]CustomSensorProfile, 0, len(a.db.Sensors))
		removedName := ""
		for _, s := range a.db.Sensors {
			if s.ID == id {
				removedName = strings.TrimSpace(s.Brand + " " + s.Model)
				continue
			}
			next = append(next, s)
		}
		a.db.Sensors = next
		err := a.saveDeviceDBLocked()
		dbCopy := a.db
		a.dbMu.Unlock()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": "Ошибка сохранения devices_db.json: " + err.Error()})
			return
		}
		if removedName != "" {
			a.logs.Publish("INFO", fmt.Sprintf("Датчик «%s» удалён из локальной базы.", removedName))
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "db": dbCopy})

	default:
		w.WriteHeader(http.StatusMethodNotAllowed)
	}
}

func (a *App) handleDeviceVfd(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodPost:
		var item CustomVfdProfile
		if err := json.NewDecoder(r.Body).Decode(&item); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректные данные ЧРП: " + err.Error()})
			return
		}
		sanitizeVfdProfile(&item)
		if item.Model == "" && item.Brand == "" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Укажите марку или модель ЧРП"})
			return
		}
		if err := validateRegisterMap(item.Registers); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		now := time.Now().Format(time.RFC3339)
		a.dbMu.Lock()
		if strings.TrimSpace(item.ID) == "" {
			item.ID = fmt.Sprintf("usr_v_%d", time.Now().UnixMilli())
			item.CreatedAt = now
		}
		item.UpdatedAt = now
		updated := false
		for i := range a.db.VFDs {
			if a.db.VFDs[i].ID == item.ID {
				if item.CreatedAt == "" {
					item.CreatedAt = a.db.VFDs[i].CreatedAt
				}
				a.db.VFDs[i] = item
				updated = true
				break
			}
		}
		if !updated {
			if item.CreatedAt == "" {
				item.CreatedAt = now
			}
			a.db.VFDs = append(a.db.VFDs, item)
		}
		err := a.saveDeviceDBLocked()
		dbCopy := a.db
		a.dbMu.Unlock()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": "Ошибка записи devices_db.json: " + err.Error()})
			return
		}
		label := strings.TrimSpace(item.Brand + " " + item.Model)
		a.logs.Publish("INFO", fmt.Sprintf("ЧРП «%s» сохранён в локальную базу (%s).", label, a.dbPath))
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "item": item, "db": dbCopy})

	case http.MethodDelete:
		id := strings.TrimSpace(r.URL.Query().Get("id"))
		if id == "" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Не указан ID профиля ЧРП"})
			return
		}
		a.dbMu.Lock()
		next := make([]CustomVfdProfile, 0, len(a.db.VFDs))
		removedName := ""
		for _, v := range a.db.VFDs {
			if v.ID == id {
				removedName = strings.TrimSpace(v.Brand + " " + v.Model)
				continue
			}
			next = append(next, v)
		}
		a.db.VFDs = next
		err := a.saveDeviceDBLocked()
		dbCopy := a.db
		a.dbMu.Unlock()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": "Ошибка сохранения devices_db.json: " + err.Error()})
			return
		}
		if removedName != "" {
			a.logs.Publish("INFO", fmt.Sprintf("ЧРП «%s» удалён из локальной базы.", removedName))
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "db": dbCopy})

	default:
		w.WriteHeader(http.StatusMethodNotAllowed)
	}
}

func (a *App) handleDevicesImport(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		Mode    string                `json:"mode"` // "merge" | "replace"
		Sensors []CustomSensorProfile `json:"sensors"`
		VFDs    []CustomVfdProfile    `json:"vfds"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректный JSON-файл базы: " + err.Error()})
		return
	}
	a.dbMu.Lock()
	if req.Mode == "replace" {
		a.db.Sensors = make([]CustomSensorProfile, 0, len(req.Sensors))
		a.db.VFDs = make([]CustomVfdProfile, 0, len(req.VFDs))
	}
	addedS, addedV := 0, 0
	for _, s := range req.Sensors {
		sanitizeSensorProfile(&s)
		if s.Brand == "" && s.Model == "" {
			continue
		}
		if s.ID == "" {
			s.ID = fmt.Sprintf("usr_s_%d_%d", time.Now().UnixMilli(), addedS)
		}
		replaced := false
		for i := range a.db.Sensors {
			if a.db.Sensors[i].ID == s.ID {
				a.db.Sensors[i] = s
				replaced = true
				break
			}
		}
		if !replaced {
			a.db.Sensors = append(a.db.Sensors, s)
			addedS++
		}
	}
	for _, v := range req.VFDs {
		sanitizeVfdProfile(&v)
		if v.Brand == "" && v.Model == "" {
			continue
		}
		if v.ID == "" {
			v.ID = fmt.Sprintf("usr_v_%d_%d", time.Now().UnixMilli(), addedV)
		}
		replaced := false
		for i := range a.db.VFDs {
			if a.db.VFDs[i].ID == v.ID {
				a.db.VFDs[i] = v
				replaced = true
				break
			}
		}
		if !replaced {
			a.db.VFDs = append(a.db.VFDs, v)
			addedV++
		}
	}
	err := a.saveDeviceDBLocked()
	dbCopy := a.db
	a.dbMu.Unlock()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": "Ошибка сохранения базы: " + err.Error()})
		return
	}
	a.logs.Publish("INFO", fmt.Sprintf("Импорт базы устройств: добавлено датчиков %d, ЧРП %d.", addedS, addedV))
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "db": dbCopy, "addedSensors": addedS, "addedVfds": addedV})
}

// crc16Modbus вычисляет стандартную контрольную сумму Modbus RTU (CRC-16/IBM, полином 0xA001).
func crc16Modbus(data []byte) uint16 {
	crc := uint16(0xFFFF)
	for _, b := range data {
		crc ^= uint16(b)
		for i := 0; i < 8; i++ {
			if crc&1 != 0 {
				crc = (crc >> 1) ^ 0xA001
			} else {
				crc >>= 1
			}
		}
	}
	return crc
}

func appendModbusCRC(pdu []byte) []byte {
	crc := crc16Modbus(pdu)
	out := make([]byte, len(pdu)+2)
	copy(out, pdu)
	out[len(pdu)] = byte(crc & 0xFF)
	out[len(pdu)+1] = byte((crc >> 8) & 0xFF)
	return out
}

func verifyModbusCRC(frame []byte) bool {
	if len(frame) < 4 {
		return false
	}
	calc := crc16Modbus(frame[:len(frame)-2])
	got := uint16(frame[len(frame)-2]) | (uint16(frame[len(frame)-1]) << 8)
	return calc == got
}

func extractPrintableASCII(b []byte) string {
	var sb strings.Builder
	for _, c := range b {
		if c >= 32 && c <= 126 {
			sb.WriteByte(c)
		}
	}
	return strings.TrimSpace(sb.String())
}

func rawReadSerialResponse(port serial.Port, maxWait time.Duration) []byte {
	_ = port.SetReadTimeout(60 * time.Millisecond)
	deadline := time.Now().Add(maxWait)
	out := make([]byte, 0, 128)
	buf := make([]byte, 64)
	for time.Now().Before(deadline) {
		n, err := port.Read(buf)
		if n > 0 {
			out = append(out, buf[:n]...)
			if len(out) >= 4 && verifyModbusCRC(out) {
				return out
			}
		}
		if err != nil {
			break
		}
		if n == 0 && len(out) > 0 {
			break
		}
	}
	return out
}

// tryReadDeviceIDTCPRaw отправляет FC 43/MEI 14 и FC 17 поверх Modbus TCP (с 6-байтным заголовком MBAP).
func tryReadDeviceIDTCPRaw(hostPort string, unitID byte, timeout time.Duration) (vendor, product, revision, source string) {
	conn, err := net.DialTimeout("tcp", hostPort, timeout)
	if err != nil {
		return "", "", "", ""
	}
	defer func() { _ = conn.Close() }()

	// 1) FC 43 / MEI 14 (0x2B 0x0E 0x01 0x00)
	req43 := []byte{0x00, 0x01, 0x00, 0x00, 0x00, 0x05, unitID, 0x2B, 0x0E, 0x01, 0x00}
	_ = conn.SetDeadline(time.Now().Add(timeout))
	if _, wErr := conn.Write(req43); wErr == nil {
		buf := make([]byte, 260)
		n, rErr := conn.Read(buf)
		if rErr == nil && n >= 14 {
			resp := buf[:n]
			// MBAP (6 байт) + UnitID (1 байт) + FC 0x2B (1) + MEI 0x0E (1) + ReadDevIDCode (1) + Conformity (1) + More (1) + NextObj (1) + NumObjs (1)
			if resp[6] == unitID && resp[7] == 0x2B && resp[8] == 0x0E {
				numObjs := int(resp[13])
				idx := 14
				for o := 0; o < numObjs && idx+2 <= len(resp); o++ {
					objID := resp[idx]
					objLen := int(resp[idx+1])
					idx += 2
					if idx+objLen > len(resp) {
						break
					}
					val := extractPrintableASCII(resp[idx : idx+objLen])
					idx += objLen
					switch objID {
					case 0x00:
						vendor = val
					case 0x01:
						product = val
					case 0x02:
						revision = val
					}
				}
				if vendor != "" || product != "" {
					return vendor, product, revision, "FC43"
				}
			}
		}
	}

	// 2) FC 17 (0x11) Report Server ID
	req17 := []byte{0x00, 0x02, 0x00, 0x00, 0x00, 0x02, unitID, 0x11}
	_ = conn.SetDeadline(time.Now().Add(timeout))
	if _, wErr := conn.Write(req17); wErr == nil {
		buf := make([]byte, 260)
		n, rErr := conn.Read(buf)
		if rErr == nil && n >= 10 {
			resp := buf[:n]
			if resp[6] == unitID && resp[7] == 0x11 {
				byteCount := int(resp[8])
				if 9+byteCount <= len(resp) && byteCount >= 2 {
					txt := extractPrintableASCII(resp[9 : 9+byteCount])
					if len(txt) >= 3 {
						return "", txt, "", "FC17"
					}
				}
			}
		}
	}
	return "", "", "", ""
}

// tryReadDeviceIDRawLocked отправляет стандартные Modbus FC 43/MEI 14 (Read Device Identification)
// и FC 17 (Report Server ID) напрямую через COM-порт (или TCP-сокет в режиме Modbus TCP).
func (a *App) tryReadDeviceIDRawLocked(slaveID byte, baud int) (vendor, product, revision, source string) {
	if a.simMode && a.simBus != nil {
		return a.simBus.tryReadDeviceIDSim(slaveID)
	}
	if a.isTCPLocked() {
		targetAddr := net.JoinHostPort(strings.TrimSpace(a.cfg.TcpHost), strconv.Itoa(a.cfg.TcpPort))
		return tryReadDeviceIDTCPRaw(targetAddr, slaveID, 260*time.Millisecond)
	}
	if !a.connected || a.handler == nil {
		return "", "", "", ""
	}
	portRaw := strings.TrimPrefix(strings.TrimSpace(a.cfg.Port), `\\.\`)
	dataBits := a.cfg.DataBits
	parityStr := a.cfg.Parity
	stopBitsCfg := a.cfg.StopBits
	origID := a.getSlaveIDLocked()
	origTimeout := a.getTimeoutLocked()

	// Кратковременно освобождаем порт от goburrow/modbus с паузой для Windows USB-RS485 (CH340/FTDI/CP210x),
	// иначе мгновенное переоткрытие вызывает "Access is denied."
	_ = a.handler.Close()
	a.handler = nil
	a.client = nil
	time.Sleep(90 * time.Millisecond)

	reopenModbus := func() {
		time.Sleep(110 * time.Millisecond)
		devPath := normalizeSerialPort(a.cfg.Port)
		var lastErr error
		for attempt := 0; attempt < 5; attempt++ {
			h := modbus.NewRTUClientHandler(devPath)
			h.BaudRate = baud
			h.DataBits = dataBits
			h.Parity = parityStr
			h.StopBits = stopBitsCfg
			h.SlaveId = origID
			h.Timeout = origTimeout
			h.Logger = log.New(&snifferWriter{broker: a.logs}, "", 0)
			if err := h.Connect(); err == nil {
				a.handler = h
				a.client = modbus.NewClient(h)
				a.connected = true
				return
			} else {
				lastErr = err
				_ = h.Close()
				time.Sleep(time.Duration(100+attempt*70) * time.Millisecond)
			}
		}
		a.handler = nil
		a.client = nil
		a.connected = false
		if lastErr != nil {
			a.logs.Publish("ERR", fmt.Sprintf("Не удалось переоткрыть %s после FC43/FC17: %v. Нажмите «Подключиться» повторно.", a.cfg.Port, lastErr))
		}
	}
	defer reopenModbus()

	var parityVal serial.Parity = serial.NoParity
	if parityStr == "E" {
		parityVal = serial.EvenParity
	} else if parityStr == "O" {
		parityVal = serial.OddParity
	}
	var stopVal serial.StopBits = serial.OneStopBit
	if stopBitsCfg == 2 {
		stopVal = serial.TwoStopBits
	}

	var port serial.Port
	var openErr error
	for attempt := 0; attempt < 3; attempt++ {
		port, openErr = serial.Open(portRaw, &serial.Mode{
			BaudRate: baud,
			DataBits: dataBits,
			Parity:   parityVal,
			StopBits: stopVal,
		})
		if openErr == nil {
			break
		}
		time.Sleep(90 * time.Millisecond)
	}
	if openErr != nil || port == nil {
		return "", "", "", ""
	}
	defer func() {
		_ = port.Close()
	}()

	// 1) Пробуем FC 43 / MEI 14 (0x2B 0x0E 0x01 0x00) — Read Basic Device Identification
	_ = port.ResetInputBuffer()
	req43 := appendModbusCRC([]byte{slaveID, 0x2B, 0x0E, 0x01, 0x00})
	if _, wErr := port.Write(req43); wErr == nil {
		resp := rawReadSerialResponse(port, 210*time.Millisecond)
		if len(resp) >= 10 && verifyModbusCRC(resp) && resp[0] == slaveID && resp[1] == 0x2B && resp[2] == 0x0E {
			numObjs := int(resp[7])
			idx := 8
			payloadEnd := len(resp) - 2
			for o := 0; o < numObjs && idx+2 <= payloadEnd; o++ {
				objID := resp[idx]
				objLen := int(resp[idx+1])
				idx += 2
				if idx+objLen > payloadEnd {
					break
				}
				val := extractPrintableASCII(resp[idx : idx+objLen])
				idx += objLen
				switch objID {
				case 0x00:
					vendor = val
				case 0x01:
					product = val
				case 0x02:
					revision = val
				}
			}
			if vendor != "" || product != "" {
				return vendor, product, revision, "FC43"
			}
		}
	}

	// 2) Если FC 43 не поддержан — пробуем FC 17 (0x11) Report Server ID
	_ = port.ResetInputBuffer()
	req17 := appendModbusCRC([]byte{slaveID, 0x11})
	if _, wErr := port.Write(req17); wErr == nil {
		resp := rawReadSerialResponse(port, 190*time.Millisecond)
		if len(resp) >= 6 && verifyModbusCRC(resp) && resp[0] == slaveID && resp[1] == 0x11 {
			byteCount := int(resp[2])
			if 3+byteCount <= len(resp)-2 && byteCount >= 2 {
				txt := extractPrintableASCII(resp[3 : 3+byteCount])
				if len(txt) >= 3 {
					return "", txt, "", "FC17"
				}
			}
		}
	}
	return "", "", "", ""
}

type regCacheEntry struct {
	ok   bool
	regs []uint16
}

type recognitionResult struct {
	Kind      string
	ProfileID string
	Name      string
	Score     int
	Source    string
	Vendor    string
	Product   string
	Revision  string
}

func (a *App) reconnectBaudLocked(baud int) error {
	if a.simMode && a.simBus != nil {
		a.simBus.mu.Lock()
		a.simBus.activeBaud = baud
		a.simBus.mu.Unlock()
		return nil
	}
	if !a.connected && strings.TrimSpace(a.cfg.Port) == "" {
		return errors.New("порт не задан")
	}
	if a.handler != nil {
		_ = a.handler.Close()
		a.handler = nil
		a.client = nil
		time.Sleep(90 * time.Millisecond)
	}
	devPath := normalizeSerialPort(a.cfg.Port)
	var lastErr error
	for attempt := 0; attempt < 4; attempt++ {
		h := modbus.NewRTUClientHandler(devPath)
		h.BaudRate = baud
		h.DataBits = a.cfg.DataBits
		h.Parity = a.cfg.Parity
		h.StopBits = a.cfg.StopBits
		h.SlaveId = a.cfg.SlaveID
		h.Timeout = time.Duration(a.cfg.TimeoutMs) * time.Millisecond
		h.Logger = log.New(&snifferWriter{broker: a.logs}, "", 0)
		if err := h.Connect(); err == nil {
			a.handler = h
			a.client = modbus.NewClient(h)
			a.connected = true
			return nil
		} else {
			lastErr = err
			_ = h.Close()
			time.Sleep(time.Duration(90+attempt*60) * time.Millisecond)
		}
	}
	a.connected = false
	return lastErr
}

// identifySlaveLocked выполняет 2-ступенчатое распознавание найденного Slave ID:
// 1) проверка по пользовательской базе (devices_db.json) и встроенным сигнатурам (FC03/04)
// 2) прямое чтение паспорта по Modbus FC43 (MEI 14) / FC17.
func (a *App) identifySlaveLocked(slaveID byte, curBaud int, targetKind string) recognitionResult {
	res := recognitionResult{}
	if !a.hasTransportLocked() {
		return res
	}

	origID := a.getSlaveIDLocked()
	origTimeout := a.getTimeoutLocked()
	a.setSlaveIDLocked(slaveID)
	probeTimeout := 150 * time.Millisecond
	if a.isTCPLocked() {
		probeTimeout = 240 * time.Millisecond
	}
	if origTimeout > probeTimeout {
		a.setTimeoutLocked(probeTimeout)
	}

	cache := make(map[string]regCacheEntry)
	probeRegs := func(fc string, addr uint16, qty uint16) regCacheEntry {
		if qty == 0 {
			qty = 1
		}
		key := fmt.Sprintf("%s:%04X:%d", fc, addr, qty)
		if e, ok := cache[key]; ok {
			return e
		}
		var raw []byte
		var err error
		if fc == "04" {
			raw, err = a.client.ReadInputRegisters(addr, qty)
		} else {
			raw, err = a.client.ReadHoldingRegisters(addr, qty)
		}
		if err != nil || len(raw) < int(qty)*2 {
			cache[key] = regCacheEntry{ok: false}
			return cache[key]
		}
		vals := make([]uint16, qty)
		for i := uint16(0); i < qty; i++ {
			vals[i] = binary.BigEndian.Uint16(raw[i*2 : i*2+2])
		}
		e := regCacheEntry{ok: true, regs: vals}
		cache[key] = e
		return e
	}

	isValidFloat32 := func(r0, r1 uint16, cdab bool, minV, maxV float64) bool {
		var u32 uint32
		if cdab {
			u32 = (uint32(r1) << 16) | uint32(r0)
		} else {
			u32 = (uint32(r0) << 16) | uint32(r1)
		}
		f := float64(math.Float32frombits(u32))
		if math.IsNaN(f) || math.IsInf(f, 0) {
			return false
		}
		return f >= minV && f <= maxV
	}

	bestScore := 0
	updateBest := func(kind, profID, name string, score int) {
		if score > bestScore {
			bestScore = score
			res.Kind = kind
			res.ProfileID = profID
			res.Name = name
			res.Score = score
			res.Source = "База"
		}
	}

	// Копируем пользовательскую базу
	a.dbMu.Lock()
	customSensors := make([]CustomSensorProfile, len(a.db.Sensors))
	copy(customSensors, a.db.Sensors)
	customVFDs := make([]CustomVfdProfile, len(a.db.VFDs))
	copy(customVFDs, a.db.VFDs)
	a.dbMu.Unlock()

	// 1. Проверяем пользовательские датчики из devices_db.json
	if targetKind == "" || targetKind == "any" || targetKind == "sensor" {
		for _, cs := range customSensors {
			earned, total := 0, 0
			for _, fp := range cs.Fingerprint {
				addr, err := parseUint16(fp.Addr)
				if err != nil {
					continue
				}
				qty := fp.Qty
				if qty == 0 {
					qty = 1
				}
				w := 25
				if fp.MatchMode == "exact" {
					w = 45
				}
				total += w
				e := probeRegs(fp.FuncCode, addr, qty)
				if e.ok && len(e.regs) > 0 {
					switch fp.MatchMode {
					case "exact":
						if e.regs[0] == fp.ExpectedVal {
							earned += w
						}
					case "range":
						if e.regs[0] >= fp.MinVal && e.regs[0] <= fp.MaxVal {
							earned += w
						}
					default:
						earned += w
					}
				}
			}
			checkedCh := 0
			for _, ch := range cs.Channels {
				if !ch.Enabled || checkedCh >= 3 {
					continue
				}
				addr, err := parseUint16(ch.Addr)
				if err != nil {
					continue
				}
				qty := uint16(1)
				if strings.HasPrefix(ch.DataType, "FLOAT32") || strings.HasPrefix(ch.DataType, "UINT32") || strings.HasPrefix(ch.DataType, "INT32") {
					qty = 2
				}
				total += 20
				e := probeRegs(ch.FuncCode, addr, qty)
				if e.ok {
					if strings.HasPrefix(ch.DataType, "FLOAT32") && len(e.regs) >= 2 {
						if isValidFloat32(e.regs[0], e.regs[1], strings.HasSuffix(ch.DataType, "CDAB"), -1e6, 1e6) {
							earned += 20
						} else {
							earned += 8
						}
					} else {
						earned += 20
					}
				}
				checkedCh++
			}
			if total > 0 {
				pct := (earned * 100) / total
				if len(cs.Fingerprint) > 0 && pct >= 70 && pct < 98 {
					pct += 2
				}
				if pct >= 60 {
					label := strings.TrimSpace(cs.Brand + " " + cs.Model)
					catLabel := formatSensorCategoryLabelGo(cs.Category, cs.CustomCategory)
					if catLabel != "" {
						label = label + " (" + catLabel + ")"
					}
					updateBest("sensor", cs.ID, "★ "+label, pct)
				}
			}
		}
	}

	// 2. Проверяем пользовательские ЧРП из devices_db.json
	if targetKind == "" || targetKind == "any" || targetKind == "vfd" {
		for _, cv := range customVFDs {
			earned, total := 0, 0
			for _, fp := range cv.Fingerprint {
				addr, err := parseUint16(fp.Addr)
				if err != nil {
					continue
				}
				qty := fp.Qty
				if qty == 0 {
					qty = 1
				}
				w := 25
				if fp.MatchMode == "exact" {
					w = 45
				}
				total += w
				e := probeRegs(fp.FuncCode, addr, qty)
				if e.ok && len(e.regs) > 0 {
					switch fp.MatchMode {
					case "exact":
						if e.regs[0] == fp.ExpectedVal {
							earned += w
						}
					case "range":
						if e.regs[0] >= fp.MinVal && e.regs[0] <= fp.MaxVal {
							earned += w
						}
					default:
						earned += w
					}
				}
			}
			checkAddrs := []struct {
				fc   string
				addr string
			}{
				{cv.Registers.FreqReadFunc, cv.Registers.FreqReadAddr},
				{cv.Registers.StatusReadFunc, cv.Registers.StatusReadAddr},
				{"03", cv.Registers.CurrReadAddr},
			}
			for _, ca := range checkAddrs {
				addr, err := parseUint16(ca.addr)
				if err != nil {
					continue
				}
				total += 20
				if probeRegs(ca.fc, addr, 1).ok {
					earned += 20
				}
			}
			if total > 0 {
				pct := (earned * 100) / total
				if len(cv.Fingerprint) > 0 && pct >= 70 && pct < 98 {
					pct += 2
				}
				if pct >= 60 {
					label := strings.TrimSpace(cv.Brand + " " + cv.Model)
					updateBest("vfd", cv.ID, "★ "+label, pct)
				}
			}
		}
	}

	// 3. Встроенные сигнатуры датчиков
	if targetKind == "" || targetKind == "any" || targetKind == "sensor" {
		lftScore := 0
		if probeRegs("03", 0x0000, 2).ok {
			lftScore += 25
		}
		if e5 := probeRegs("03", 0x0005, 1); e5.ok && len(e5.regs) > 0 && e5.regs[0] == uint16(slaveID) {
			lftScore += 35
		}
		if eA := probeRegs("03", 0x000A, 2); eA.ok && len(eA.regs) >= 2 && isValidFloat32(eA.regs[0], eA.regs[1], false, -1000, 100000) {
			if eA.regs[0] != 0 || eA.regs[1] != 0 || lftScore >= 60 {
				lftScore += 35
			}
		}
		if lftScore >= 60 {
			updateBest("sensor", "pressure_lft2800", "Датчик давления LFT2800", lftScore)
		}

		if eCor := probeRegs("04", 0x00A7, 6); eCor.ok && len(eCor.regs) >= 6 {
			s := 55
			if isValidFloat32(eCor.regs[4], eCor.regs[5], false, -50, 200) {
				s += 37
			}
			updateBest("sensor", "coriolis:sure_smf", "Кориолис Sure / SMF", s)
		}

		if eMm := probeRegs("03", 0x00F6, 6); eMm.ok && len(eMm.regs) >= 6 {
			s := 55
			if isValidFloat32(eMm.regs[4], eMm.regs[5], false, -50, 200) {
				s += 35
			}
			updateBest("sensor", "coriolis:emerson_micromotion", "Emerson Micro Motion", s)
		}

		if eEh := probeRegs("03", 0x07D6, 2); eEh.ok && len(eEh.regs) >= 2 {
			if isValidFloat32(eEh.regs[0], eEh.regs[1], false, -1e5, 1e5) {
				updateBest("sensor", "coriolis:eh_promass", "Endress+Hauser Promass", 84)
			}
		}

		if eXy := probeRegs("04", 0x0001, 2); eXy.ok && len(eXy.regs) >= 2 {
			t := int16(eXy.regs[0])
			h := eXy.regs[1]
			if t >= -400 && t <= 1250 && h <= 1000 && !probeRegs("04", 0x00A7, 2).ok {
				updateBest("sensor", "temp_hum_xy", "Датчик темп./влажн. XY-MD02", 86)
			}
		}

		if eSdmV := probeRegs("04", 0x0000, 2); eSdmV.ok && len(eSdmV.regs) >= 2 && isValidFloat32(eSdmV.regs[0], eSdmV.regs[1], false, 80, 450) {
			s := 62
			if eSdmF := probeRegs("04", 0x0046, 2); eSdmF.ok && len(eSdmF.regs) >= 2 && isValidFloat32(eSdmF.regs[0], eSdmF.regs[1], false, 45, 65) {
				s = 95
			}
			updateBest("sensor", "sdm_meter", "Счётчик / Анализатор SDM", s)
		}

		if lftScore < 60 {
			if eOv := probeRegs("03", 0x0004, 2); eOv.ok && len(eOv.regs) >= 2 && isValidFloat32(eOv.regs[0], eOv.regs[1], true, -1000, 100000) {
				if eOv2 := probeRegs("03", 0x000A, 2); eOv2.ok && len(eOv2.regs) >= 2 && isValidFloat32(eOv2.regs[0], eOv2.regs[1], true, -200, 1000) {
					updateBest("sensor", "oven_mv110", "ОВЕН МВ110 (Float32 CDAB)", 78)
				}
			}
		}

		// Модули ввода-вывода (Ebyte M31 / Waveshare / ОВЕН МК110 / релейные контроллеры):
		// проверяем поддержку FC 01 (Coils DO) и FC 02 (Discrete Inputs DI)
		_, errCoils := a.client.ReadCoils(0x0000, 4)
		_, errDisc := a.client.ReadDiscreteInputs(0x0000, 4)
		if errCoils == nil && errDisc == nil {
			ioScore := 95
			ioProf := "oven_mk110"
			ioName := "Модуль I/O (DI + DO · Ebyte / Реле)"
			ioSrc := "FC01/02"
			if eAi := probeRegs("04", 0x0000, 4); eAi.ok {
				ioScore = 97
				ioProf = "ebyte_m31"
				ioName = "Модуль I/O (Ebyte M31 · DI/DO/AI)"
				ioSrc = "FC01/02/04"
			}
			updateBest("io", ioProf, ioName, ioScore)
			if res.Kind == "io" {
				res.Source = ioSrc
			}
		} else if errCoils == nil {
			updateBest("io", "oven_mu110", "Релейный модуль DO (FC01/05)", 82)
			if res.Kind == "io" {
				res.Source = "FC01"
			}
		} else if errDisc == nil {
			updateBest("io", "universal_8io", "Модуль дискретных входов DI (FC02)", 81)
			if res.Kind == "io" {
				res.Source = "FC02"
			}
		}
	}

	// 4. Встроенные сигнатуры ЧРП (одиночное чтение Single WORD qty=1, как требует ONI A650)
	if targetKind == "" || targetKind == "any" || targetKind == "vfd" {
		oniScore := 0
		eOniStatus := probeRegs("03", 0x2100, 1)
		if eOniStatus.ok {
			oniScore += 30
			if len(eOniStatus.regs) > 0 && eOniStatus.regs[0] <= 0x000F {
				oniScore += 5
			}
		}
		eOniFreq := probeRegs("03", 0x3000, 1)
		if eOniFreq.ok {
			oniScore += 30
		}
		eDc := probeRegs("03", 0x3002, 1)
		hasRealDcBus := false
		if eDc.ok && len(eDc.regs) > 0 {
			if eDc.regs[0] >= 1000 && eDc.regs[0] <= 9000 {
				oniScore += 25
				hasRealDcBus = true
			}
		}
		if eOniFault := probeRegs("03", 0x2101, 1); eOniFault.ok {
			oniScore += 5
		}
		// Если шина DC == 0 (и статус/частота == 0), это не запитанный ЧРП ONI (часто так отвечают модули I/O или пустые ПЛК)
		if !hasRealDcBus && eOniStatus.ok && len(eOniStatus.regs) > 0 && eOniStatus.regs[0] == 0 &&
			eOniFreq.ok && len(eOniFreq.regs) > 0 && eOniFreq.regs[0] == 0 {
			oniScore = 35
		}
		if oniScore > 95 {
			oniScore = 95
		}
		if oniScore >= 60 {
			updateBest("vfd", "oni_a650", "ЧРП ONI A650 / A400", oniScore)
		}

		deltaScore := 0
		if oniScore < 70 && res.Kind != "io" {
			eD3 := probeRegs("03", 0x2103, 1)
			eD4 := probeRegs("03", 0x2104, 1)
			eD5 := probeRegs("03", 0x2105, 1) // DC bus on Delta VFD (в десятых вольта, обычно > 1000)
			if eOniStatus.ok {
				deltaScore += 20
			}
			if eD3.ok {
				deltaScore += 25
			}
			if eD4.ok {
				deltaScore += 20
			}
			if eD5.ok && len(eD5.regs) > 0 && eD5.regs[0] >= 1000 && eD5.regs[0] <= 9000 {
				deltaScore += 25
			}
			if deltaScore >= 70 {
				updateBest("vfd", "delta_vfd", "ЧРП Delta VFD-M / E / MS300", deltaScore)
			}
		}

		// Веспер проверяем только если НЕ определились ONI/Delta, и строго валидируем
		// значения статуса (0x0010 <= 0x00FF) и шины DC (0x0014 в пределах 150..850 В),
		// чтобы исключить ложное совпадение с параметрами P00/F00 других ЧРП.
		if oniScore < 60 && deltaScore < 60 {
			vesperScore := 0
			if eV10 := probeRegs("03", 0x0010, 1); eV10.ok && len(eV10.regs) > 0 {
				vesperScore += 20
				if eV10.regs[0] <= 0x00FF {
					vesperScore += 20
				}
			}
			if eV11 := probeRegs("03", 0x0011, 1); eV11.ok && len(eV11.regs) > 0 && eV11.regs[0] <= 40000 {
				vesperScore += 15
			}
			if eVdc := probeRegs("03", 0x0014, 1); eVdc.ok && len(eVdc.regs) > 0 {
				vesperScore += 10
				if eVdc.regs[0] >= 150 && eVdc.regs[0] <= 850 {
					vesperScore += 25
				}
			}
			if vesperScore >= 70 {
				updateBest("vfd", "vesper_e2", "ЧРП Веспер E2-8300 / EI-7011", vesperScore)
			}
		}
	}

	a.setSlaveIDLocked(origID)
	a.setTimeoutLocked(origTimeout)

	// 5. Прямая идентификация по стандарту Modbus (FC43 MEI 14 / FC17)
	vendor, product, rev, src := a.tryReadDeviceIDRawLocked(slaveID, curBaud)
	if src != "" {
		res.Vendor = vendor
		res.Product = product
		res.Revision = rev
		res.Source = src
		fullFactory := strings.TrimSpace(vendor + " " + product)
		if fullFactory != "" {
			if res.Name == "" || res.Score < 85 {
				res.Name = fullFactory
				if res.Score < 96 {
					res.Score = 96
				}
			}
			if fullFactory != "" {
				low := strings.ToLower(fullFactory)
				switch {
				case strings.Contains(low, "ebyte") || strings.Contains(low, "m31") || strings.Contains(low, "waveshare") ||
					strings.Contains(low, "mk110") || strings.Contains(low, "mu110") || strings.Contains(low, "mv110") ||
					strings.Contains(low, "relay") || strings.Contains(low, "i/o"):
					res.Kind = "io"
				case res.Kind == "" && (strings.Contains(low, "vfd") || strings.Contains(low, "drive") || strings.Contains(low, "invert") ||
					strings.Contains(low, "oni") || strings.Contains(low, "delta") || strings.Contains(low, "vesper") ||
					strings.Contains(low, "danfoss") || strings.Contains(low, "inovance") || strings.Contains(low, "atv") ||
					strings.Contains(low, "sinamics") || strings.Contains(low, "чрп") || strings.Contains(low, "пчв")):
					res.Kind = "vfd"
				case res.Kind == "" && (strings.Contains(low, "sensor") || strings.Contains(low, "press") || strings.Contains(low, "flow") ||
					strings.Contains(low, "coriolis") || strings.Contains(low, "krohne") || strings.Contains(low, "promass") ||
					strings.Contains(low, "micro motion") || strings.Contains(low, "lft") || strings.Contains(low, "sdm") ||
					strings.Contains(low, "oven") || strings.Contains(low, "овен") || strings.Contains(low, "sure") ||
					strings.Contains(low, "датчик") || strings.Contains(low, "расход")):
					res.Kind = "sensor"
				}
			}
		}
	}

	return res
}

// handleDeviceFingerprint снимает живой отпечаток с подключенного устройства (для сохранения в базу).
func (a *App) handleDeviceFingerprint(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		SlaveID byte `json:"slaveId"`
		Targets []struct {
			FuncCode string `json:"funcCode"`
			Addr     string `json:"addr"`
			Qty      uint16 `json:"qty"`
			Exact    bool   `json:"exact"`
		} `json:"targets"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректный запрос снятия отпечатка"})
		return
	}
	if req.SlaveID < 1 || req.SlaveID > 247 {
		req.SlaveID = 1
	}

	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.hasTransportLocked() {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "Нет подключения (RS-485 / Modbus TCP)"})
		return
	}

	origID := a.getSlaveIDLocked()
	a.setSlaveIDLocked(req.SlaveID)

	probes := make([]FingerprintProbe, 0, len(req.Targets))
	for _, t := range req.Targets {
		addr, err := parseUint16(t.Addr)
		if err != nil {
			continue
		}
		fc := t.FuncCode
		if fc != "04" {
			fc = "03"
		}
		qty := t.Qty
		if qty == 0 || qty > 2 {
			qty = 1
		}
		var raw []byte
		if fc == "04" {
			raw, err = a.client.ReadInputRegisters(addr, qty)
		} else {
			raw, err = a.client.ReadHoldingRegisters(addr, qty)
		}
		if err == nil && len(raw) >= int(qty)*2 {
			v0 := binary.BigEndian.Uint16(raw[:2])
			mode := "ok"
			if t.Exact {
				mode = "exact"
			}
			probes = append(probes, FingerprintProbe{
				FuncCode:    fc,
				Addr:        fmt.Sprintf("0x%04X", addr),
				Qty:         qty,
				MatchMode:   mode,
				ExpectedVal: v0,
			})
		}
	}
	a.setSlaveIDLocked(origID)

	vendor, product, rev, idSrc := a.tryReadDeviceIDRawLocked(req.SlaveID, a.cfg.BaudRate)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"probes":         probes,
		"deviceVendor":   vendor,
		"deviceProduct":  product,
		"deviceRevision": rev,
		"idSource":       idSrc,
	})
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
	a.logs.Publish("INFO", "Поиск устройств остановлен пользователем.")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *App) handleSensorScan(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		StartID    int    `json:"startId"`
		EndID      int    `json:"endId"`
		TestAddr   string `json:"testAddr"`
		Recognize  *bool  `json:"recognize"`
		ScanBauds  bool   `json:"scanBauds"`
		Bauds      []int  `json:"bauds"`
		TargetKind string `json:"targetKind"` // "sensor" | "vfd" | "any"
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректные параметры поиска устройств"})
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
	recognize := true
	if req.Recognize != nil {
		recognize = *req.Recognize
	}
	targetKind := strings.TrimSpace(req.TargetKind)
	if targetKind == "" {
		targetKind = "sensor"
	}
	testAddr, err := parseUint16(req.TestAddr)
	if err != nil {
		if targetKind == "vfd" {
			testAddr = 0x2100
		} else {
			testAddr = 0x0000
		}
	}

	a.mu.Lock()
	isConn := a.hasTransportLocked()
	isTCP := a.isTCPLocked()
	origBaud := a.cfg.BaudRate
	a.mu.Unlock()
	if !isConn {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "Нет подключения (RS-485 / Modbus TCP)"})
		return
	}

	baudList := []int{origBaud}
	if req.ScanBauds && !isTCP {
		candidates := req.Bauds
		if len(candidates) == 0 {
			candidates = []int{9600, 19200, 38400}
		}
		seen := map[int]bool{origBaud: true}
		for _, b := range candidates {
			if b > 0 && !seen[b] {
				baudList = append(baudList, b)
				seen[b] = true
			}
		}
	}

	a.stopSensorScan()
	ctx, cancel := context.WithCancel(context.Background())

	totalSteps := (req.EndID - req.StartID + 1) * len(baudList)
	startLabel := fmt.Sprintf("%d бод · ID %d", baudList[0], req.StartID)
	if isTCP {
		startLabel = fmt.Sprintf("TCP · Unit ID %d", req.StartID)
	}
	a.sensorScanMu.Lock()
	a.sensorScanCancel = cancel
	a.sensorScanState = SensorScanState{
		Running:      true,
		TargetKind:   targetKind,
		Progress:     0,
		Total:        totalSteps,
		CurrentLabel: startLabel,
		Results:      make([]SensorScanItem, 0, 8),
	}
	a.sensorScanMu.Unlock()

	if isTCP {
		a.logs.Publish("INFO", fmt.Sprintf("Умный поиск Modbus TCP (%s): Unit ID %d..%d, распознавание=%v", targetKind, req.StartID, req.EndID, recognize))
	} else {
		a.logs.Publish("INFO", fmt.Sprintf("Умный поиск (%s): ID %d..%d, скорости %v, распознавание=%v", targetKind, req.StartID, req.EndID, baudList, recognize))
	}

	go func() {
		step := 0
		switchedBaud := false
		for bi, curBaud := range baudList {
			if ctx.Err() != nil {
				break
			}
			if bi > 0 && !isTCP {
				a.mu.Lock()
				rErr := a.reconnectBaudLocked(curBaud)
				a.mu.Unlock()
				if rErr != nil {
					a.logs.Publish("ERR", fmt.Sprintf("Не удалось переключить порт на %d бод: %v", curBaud, rErr))
					step += (req.EndID - req.StartID + 1)
					continue
				}
				switchedBaud = true
			}

			for id := req.StartID; id <= req.EndID; id++ {
				if ctx.Err() != nil {
					break
				}
				a.sensorScanMu.Lock()
				if isTCP {
					a.sensorScanState.CurrentLabel = fmt.Sprintf("TCP · Unit ID %d", id)
				} else if len(baudList) > 1 {
					a.sensorScanState.CurrentLabel = fmt.Sprintf("%d бод · ID %d", curBaud, id)
				} else {
					a.sensorScanState.CurrentLabel = fmt.Sprintf("ID %d", id)
				}
				a.sensorScanMu.Unlock()

				a.mu.Lock()
				if !a.hasTransportLocked() {
					a.mu.Unlock()
					break
				}
				origID := a.getSlaveIDLocked()
				origTimeout := a.getTimeoutLocked()
				a.setSlaveIDLocked(byte(id))
				probeTimeout := 160 * time.Millisecond
				if isTCP {
					probeTimeout = 240 * time.Millisecond
				}
				if origTimeout > probeTimeout {
					a.setTimeoutLocked(probeTimeout)
				}

				start := time.Now()
				raw, rErr := a.client.ReadHoldingRegisters(testAddr, 1)
				ms := time.Since(start).Milliseconds()
				hitFC := "03"
				var mbErr *modbus.ModbusError
				hit := (rErr == nil && len(raw) >= 2) || errors.As(rErr, &mbErr)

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

				a.setSlaveIDLocked(origID)
				a.setTimeoutLocked(origTimeout)

				var rec recognitionResult
				if hit && recognize && ctx.Err() == nil {
					a.sensorScanMu.Lock()
					if isTCP {
						a.sensorScanState.CurrentLabel = fmt.Sprintf("Распознавание Unit ID %d (TCP)...", id)
					} else {
						a.sensorScanState.CurrentLabel = fmt.Sprintf("Распознавание ID %d (%d бод)...", id, curBaud)
					}
					a.sensorScanMu.Unlock()
					// Классифицируем все типы устройств на шине (и ЧРП, и датчики), чтобы сводка была точной
					rec = a.identifySlaveLocked(byte(id), curBaud, "any")
				}
				a.mu.Unlock()
				if isTCP && ctx.Err() == nil {
					time.Sleep(15 * time.Millisecond)
				}

				if hit {
					item := SensorScanItem{
						SlaveID:             byte(id),
						BaudRate:            curBaud,
						FuncCode:            "FC " + hitFC,
						LatencyMs:           ms,
						RecognizedKind:      rec.Kind,
						RecognizedProfileID: rec.ProfileID,
						RecognizedName:      rec.Name,
						Confidence:          rec.Score,
						IdSource:            rec.Source,
						DeviceVendor:        rec.Vendor,
						DeviceProduct:       rec.Product,
						DeviceRevision:      rec.Revision,
					}
					if rErr == nil && len(raw) >= 2 {
						v := binary.BigEndian.Uint16(raw[:2])
						item.Status = "Ответил (OK)"
						item.SampleValue = fmt.Sprintf("%d (0x%04X)", v, v)
					} else if mbErr != nil {
						item.Status = fmt.Sprintf("На шине (Exc 0x%02X)", mbErr.ExceptionCode)
						item.SampleValue = "—"
					}
					a.sensorScanMu.Lock()
					a.sensorScanState.Results = append(a.sensorScanState.Results, item)
					switch item.RecognizedKind {
					case "vfd":
						a.sensorScanState.VfdCount++
					case "sensor", "io":
						a.sensorScanState.SensorCount++
					default:
						a.sensorScanState.UnknownCount++
					}
					a.sensorScanMu.Unlock()
				}

				step++
				a.sensorScanMu.Lock()
				a.sensorScanState.Progress = step
				a.sensorScanMu.Unlock()
			}
		}

		if switchedBaud {
			a.mu.Lock()
			_ = a.reconnectBaudLocked(origBaud)
			a.mu.Unlock()
		}

		a.sensorScanMu.Lock()
		found := len(a.sensorScanState.Results)
		vfdCnt := a.sensorScanState.VfdCount
		sensCnt := a.sensorScanState.SensorCount
		unkCnt := a.sensorScanState.UnknownCount
		a.sensorScanState.Running = false
		a.sensorScanCancel = nil
		a.sensorScanMu.Unlock()
		a.logs.Publish("INFO", fmt.Sprintf("Умный поиск завершен: всего %d (ЧРП: %d, датчиков: %d, неизвестных: %d).", found, vfdCnt, sensCnt, unkCnt))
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
	mux.HandleFunc("/api/net/interfaces", app.handleNetInterfaces)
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
	mux.HandleFunc("/api/scan/tcp", app.handleScanTcp)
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
	mux.HandleFunc("/api/devices", app.handleDevicesGet)
	mux.HandleFunc("/api/devices/sensor", app.handleDeviceSensor)
	mux.HandleFunc("/api/devices/vfd", app.handleDeviceVfd)
	mux.HandleFunc("/api/devices/import", app.handleDevicesImport)
	mux.HandleFunc("/api/devices/fingerprint", app.handleDeviceFingerprint)
	mux.HandleFunc("/api/sim/status", app.handleSimStatus)
	mux.HandleFunc("/api/sim/devices/load", app.handleSimDevicesLoad)
	mux.HandleFunc("/api/sim/devices/update", app.handleSimDeviceUpdate)
	mux.HandleFunc("/api/sim/devices/delete", app.handleSimDeviceDelete)
	mux.HandleFunc("/api/sim/devices/export", app.handleSimDeviceExport)
	mux.HandleFunc("/api/sim/tcp-server/start", app.handleSimTcpStart)
	mux.HandleFunc("/api/sim/tcp-server/stop", app.handleSimTcpStop)
	mux.HandleFunc("/api/sim/capture/start", app.handleSimCaptureStart)
	mux.HandleFunc("/api/sim/capture/status", app.handleSimCaptureStatus)
	mux.HandleFunc("/api/sim/capture/stop", app.handleSimCaptureStop)
	mux.HandleFunc("/api/sim/io/toggle-di", app.handleSimIoToggleDI)
	mux.HandleFunc("/api/io/config", app.handleIoConfig)
	mux.HandleFunc("/api/io/poll", app.handleIoPoll)
	mux.HandleFunc("/api/io/write-coil", app.handleIoWriteCoil)
	mux.HandleFunc("/api/io/write-all-coils", app.handleIoWriteAllCoils)

	ln, err := net.Listen("tcp", "127.0.0.1:47891")
	if err != nil {
		ln, err = net.Listen("tcp", "127.0.0.1:0")
	}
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
