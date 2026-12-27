package main

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/goburrow/modbus"
)

// DeviceSnapshot описывает переносимый JSON-снимок реального ЧРП или датчика
// для офлайн-симуляции (статической и с живой физикой) и локального Modbus TCP-сервера.
type DeviceSnapshot struct {
	Format         string            `json:"format"`
	Version        int               `json:"version"`
	ID             string            `json:"id"`
	Name           string            `json:"name"`
	Note           string            `json:"note,omitempty"`
	CapturedAt     string            `json:"capturedAt"`
	SlaveID        byte              `json:"slaveId"`
	BaudRate       int               `json:"baudRate"`
	Parity         string            `json:"parity"`
	Kind           string            `json:"kind"`           // "vfd" | "sensor" | "io"
	Profile        string            `json:"profile"`        // "oni_a650", "delta_vfd", "ebyte_m31", ...
	LivePhysics    bool              `json:"livePhysics"`    // true = Вариант Б (живой прибор), false = Вариант А (статический снимок)
	SingleWordOnly bool              `json:"singleWordOnly"` // true = запрет qty>1 (как у реального ONI A650)
	MaxFreqHz      float64           `json:"maxFreqHz"`
	DeviceVendor   string            `json:"deviceVendor,omitempty"`
	DeviceProduct  string            `json:"deviceProduct,omitempty"`
	DeviceRevision string            `json:"deviceRevision,omitempty"`
	Registers      RegisterMap       `json:"registers"`
	Holding        map[string]uint16 `json:"holding"`
	Input          map[string]uint16 `json:"input,omitempty"`
	Coils          map[string]bool   `json:"coils,omitempty"`
	Discrete       map[string]bool   `json:"discrete,omitempty"`
	Exceptions     map[string]byte   `json:"exceptions,omitempty"`
}

// SimDeviceSummary используется для компактного отображения виртуальных устройств в UI.
type SimDeviceSummary struct {
	ID             string  `json:"id"`
	Name           string  `json:"name"`
	Note           string  `json:"note,omitempty"`
	CapturedAt     string  `json:"capturedAt"`
	SlaveID        byte    `json:"slaveId"`
	BaudRate       int     `json:"baudRate"`
	Kind           string  `json:"kind"`
	Profile        string  `json:"profile"`
	LivePhysics    bool    `json:"livePhysics"`
	SingleWordOnly bool    `json:"singleWordOnly"`
	HoldingCount   int     `json:"holdingCount"`
	InputCount     int     `json:"inputCount"`
	Running        bool    `json:"running"`
	ActualHz       float64 `json:"actualHz"`
	SetpointHz     float64 `json:"setpointHz"`
	DeviceVendor   string  `json:"deviceVendor,omitempty"`
	DeviceProduct  string  `json:"deviceProduct,omitempty"`
}

// SimCaptureState хранит прогресс фонового снятия снимка регистров с реального прибора.
type SimCaptureState struct {
	Running      bool            `json:"running"`
	Progress     int             `json:"progress"`
	Total        int             `json:"total"`
	FoundCount   int             `json:"foundCount"`
	CurrentLabel string          `json:"currentLabel"`
	Error        string          `json:"error"`
	Snapshot     *DeviceSnapshot `json:"snapshot,omitempty"`
}

type simDeviceRuntime struct {
	snap       DeviceSnapshot
	holding    map[uint16]uint16
	input      map[uint16]uint16
	coils      map[uint16]bool
	discrete   map[uint16]bool
	exceptions map[string]byte
	aiBase     map[uint16]uint16
	simPhase   float64

	// Живая физика ЧРП (Вариант Б)
	running    bool
	reverse    bool
	faultCode  uint16
	setpointHz float64
	actualHz   float64
	lastTick   time.Time

	// Кэш разобранных адресов карты регистров ЧРП
	hasCmdAddr   bool
	cmdAddr      uint16
	cmdStartVal  uint16
	cmdRevVal    uint16
	cmdStopVal   uint16
	cmdCoastVal  uint16
	cmdResetVal  uint16
	hasFreqSet   bool
	freqSetAddr  uint16
	hasFreqRead  bool
	freqReadAddr uint16
	hasStatus    bool
	statusAddr   uint16
	hasFault     bool
	faultAddr    uint16
	hasCurr      bool
	currAddr     uint16
	hasVolt      bool
	voltAddr     uint16
	hasDc        bool
	dcAddr       uint16
	hasRpm       bool
	rpmAddr      uint16
}

func newSimDeviceRuntime(s DeviceSnapshot) *simDeviceRuntime {
	if s.Format == "" {
		s.Format = "modbus-vfd-lab-snapshot"
	}
	if s.Version <= 0 {
		s.Version = 1
	}
	if s.ID == "" {
		s.ID = fmt.Sprintf("snap_%d", time.Now().UnixNano())
	}
	if s.CapturedAt == "" {
		s.CapturedAt = time.Now().Format(time.RFC3339)
	}
	if s.SlaveID == 0 {
		s.SlaveID = 1
	}
	if s.BaudRate <= 0 {
		s.BaudRate = 9600
	}
	if s.Parity == "" {
		s.Parity = "N"
	}
	if s.Kind != "sensor" && s.Kind != "io" {
		s.Kind = "vfd"
	}
	if s.MaxFreqHz < 5 || s.MaxFreqHz > 400 {
		s.MaxFreqHz = 50
	}
	if s.Registers.CmdAddr == "" && s.Kind == "vfd" {
		s.Registers = defaultConfig().Registers
	}
	if s.Registers.FreqSetScale <= 0 {
		s.Registers.FreqSetScale = 100
	}
	if s.Registers.FreqReadScale <= 0 {
		s.Registers.FreqReadScale = 100
	}
	if s.Registers.CurrReadScale <= 0 {
		s.Registers.CurrReadScale = 10
	}
	if s.Registers.VoltReadScale <= 0 {
		s.Registers.VoltReadScale = 1
	}
	if s.Registers.DcBusReadScale <= 0 {
		s.Registers.DcBusReadScale = 10
	}
	if s.Registers.RpmReadScale <= 0 {
		s.Registers.RpmReadScale = 1
	}

	rt := &simDeviceRuntime{
		snap:       s,
		holding:    make(map[uint16]uint16),
		input:      make(map[uint16]uint16),
		coils:      make(map[uint16]bool),
		discrete:   make(map[uint16]bool),
		exceptions: make(map[string]byte),
		aiBase:     make(map[uint16]uint16),
		setpointHz: 25.0,
		lastTick:   time.Now(),
	}

	for k, v := range s.Holding {
		if addr, err := parseUint16(k); err == nil {
			rt.holding[addr] = v
		}
	}
	for k, v := range s.Input {
		if addr, err := parseUint16(k); err == nil {
			rt.input[addr] = v
			rt.aiBase[addr] = v
		}
	}
	for k, v := range s.Coils {
		if addr, err := parseUint16(k); err == nil {
			rt.coils[addr] = v
		}
	}
	for k, v := range s.Discrete {
		if addr, err := parseUint16(k); err == nil {
			rt.discrete[addr] = v
		}
	}
	for k, v := range s.Exceptions {
		rt.exceptions[strings.ToLower(strings.TrimSpace(k))] = v
	}

	rt.parseRegisterMap()
	if rt.snap.Kind == "vfd" && rt.snap.LivePhysics {
		if rt.hasFreqSet {
			if rawSp, ok := rt.holding[rt.freqSetAddr]; ok && rawSp > 0 {
				sp := float64(rawSp) / rt.snap.Registers.FreqSetScale
				if sp > 0 && sp <= rt.snap.MaxFreqHz {
					rt.setpointHz = sp
				}
			} else {
				rt.holding[rt.freqSetAddr] = uint16(math.Round(rt.setpointHz * rt.snap.Registers.FreqSetScale))
			}
		}
		rt.syncVfdRegisters()
	}
	return rt
}

func (rt *simDeviceRuntime) parseRegisterMap() {
	r := rt.snap.Registers
	if a, err := parseUint16(r.CmdAddr); err == nil {
		rt.hasCmdAddr = true
		rt.cmdAddr = a
	}
	if v, err := parseUint16(r.CmdStartVal); err == nil {
		rt.cmdStartVal = v
	} else {
		rt.cmdStartVal = 1
	}
	if v, err := parseUint16(r.CmdRevVal); err == nil {
		rt.cmdRevVal = v
	} else {
		rt.cmdRevVal = 2
	}
	if v, err := parseUint16(r.CmdStopVal); err == nil {
		rt.cmdStopVal = v
	} else {
		rt.cmdStopVal = 5
	}
	if v, err := parseUint16(r.CmdCoastVal); err == nil {
		rt.cmdCoastVal = v
	} else {
		rt.cmdCoastVal = 6
	}
	if v, err := parseUint16(r.CmdResetVal); err == nil {
		rt.cmdResetVal = v
	} else {
		rt.cmdResetVal = 7
	}
	if a, err := parseUint16(r.FreqSetAddr); err == nil {
		rt.hasFreqSet = true
		rt.freqSetAddr = a
	}
	if a, err := parseUint16(r.FreqReadAddr); err == nil {
		rt.hasFreqRead = true
		rt.freqReadAddr = a
	}
	if a, err := parseUint16(r.StatusReadAddr); err == nil {
		rt.hasStatus = true
		rt.statusAddr = a
	}
	if a, err := parseUint16(r.FaultReadAddr); err == nil {
		rt.hasFault = true
		rt.faultAddr = a
	}
	if a, err := parseUint16(r.CurrReadAddr); err == nil {
		rt.hasCurr = true
		rt.currAddr = a
	}
	if a, err := parseUint16(r.VoltReadAddr); err == nil {
		rt.hasVolt = true
		rt.voltAddr = a
	}
	if a, err := parseUint16(r.DcBusReadAddr); err == nil {
		rt.hasDc = true
		rt.dcAddr = a
	}
	if a, err := parseUint16(r.RpmReadAddr); err == nil {
		rt.hasRpm = true
		rt.rpmAddr = a
	}
}

func (rt *simDeviceRuntime) tickPhysics(now time.Time) {
	if !rt.snap.LivePhysics {
		rt.lastTick = now
		return
	}
	dt := now.Sub(rt.lastTick).Seconds()
	rt.lastTick = now
	if dt <= 0 || dt > 2.0 {
		dt = 0.15
	}
	if rt.snap.Kind == "io" {
		rt.simPhase += dt * 0.9
		for addr, base := range rt.aiBase {
			// Плавные промышленные колебания аналоговых входов AI вокруг базового уровня
			wave := math.Sin(rt.simPhase+float64(addr)*1.35) * 420.0
			if rt.coils[addr] {
				// Если соответствующее реле DO включено — плавно поднимаем ток/уровень (имитация расхода/давления)
				wave += 1400.0
			}
			v := float64(base) + wave
			if v < 0 {
				v = 0
			}
			if v > 20000 {
				v = 20000
			}
			rt.input[addr] = uint16(math.Round(v))
		}
		return
	}
	if rt.snap.Kind != "vfd" {
		return
	}
	target := 0.0
	if rt.running && rt.faultCode == 0 {
		target = rt.setpointHz
	}
	// Разгон/торможение ~12 Гц/сек для наглядного тренда
	step := 12.0 * dt
	diff := target - rt.actualHz
	if math.Abs(diff) <= step {
		rt.actualHz = target
	} else if diff > 0 {
		rt.actualHz += step
	} else {
		rt.actualHz -= step
	}
	if rt.actualHz < 0 {
		rt.actualHz = 0
	}
	rt.syncVfdRegisters()
}

func (rt *simDeviceRuntime) syncVfdRegisters() {
	r := rt.snap.Registers
	if rt.hasFreqRead {
		raw := uint16(math.Round(rt.actualHz * r.FreqReadScale))
		if r.FreqReadFunc == "04" {
			rt.input[rt.freqReadAddr] = raw
		} else {
			rt.holding[rt.freqReadAddr] = raw
		}
	}
	if rt.hasStatus {
		var st uint16
		switch rt.snap.Profile {
		case "vesper_e2":
			if rt.faultCode != 0 {
				st = 0x0008
			} else if rt.running {
				st = 0x0001
				if rt.reverse {
					st |= 0x0002
				}
			}
		case "delta_vfd":
			if rt.running {
				st = 0x0001
				if rt.reverse {
					st |= 0x0010
				}
			}
		default: // ONI A650 / A400
			if rt.faultCode != 0 {
				st = 0x0004
			} else if rt.running {
				if rt.reverse {
					st = 0x0002
				} else {
					st = 0x0001
				}
			} else {
				st = 0x0003
			}
		}
		if r.StatusReadFunc == "04" {
			rt.input[rt.statusAddr] = st
		} else {
			rt.holding[rt.statusAddr] = st
		}
	}
	if rt.hasFault {
		if r.FaultReadFunc == "04" {
			rt.input[rt.faultAddr] = rt.faultCode
		} else {
			rt.holding[rt.faultAddr] = rt.faultCode
		}
	}
	ratio := 0.0
	if rt.snap.MaxFreqHz > 0 {
		ratio = rt.actualHz / rt.snap.MaxFreqHz
	}
	if rt.hasCurr {
		currA := 0.0
		if rt.actualHz > 0.1 {
			currA = 1.4 + ratio*4.8
		}
		rt.holding[rt.currAddr] = uint16(math.Round(currA * r.CurrReadScale))
	}
	if rt.hasVolt {
		voltV := ratio * 380.0
		rt.holding[rt.voltAddr] = uint16(math.Round(voltV * r.VoltReadScale))
	}
	if rt.hasDc {
		dcV := 538.0
		if rt.actualHz > 0.1 {
			dcV = 534.0
		}
		rt.holding[rt.dcAddr] = uint16(math.Round(dcV * r.DcBusReadScale))
	}
	if rt.hasRpm {
		rpm := ratio * 1480.0
		rt.holding[rt.rpmAddr] = uint16(math.Round(rpm * r.RpmReadScale))
	}
}

func (rt *simDeviceRuntime) exportSnapshot() DeviceSnapshot {
	out := rt.snap
	out.Holding = make(map[string]uint16, len(rt.holding))
	for a, v := range rt.holding {
		out.Holding[fmt.Sprintf("0x%04X", a)] = v
	}
	if len(rt.input) > 0 {
		out.Input = make(map[string]uint16, len(rt.input))
		for a, v := range rt.input {
			out.Input[fmt.Sprintf("0x%04X", a)] = v
		}
	} else {
		out.Input = nil
	}
	if len(rt.coils) > 0 {
		out.Coils = make(map[string]bool, len(rt.coils))
		for a, v := range rt.coils {
			out.Coils[fmt.Sprintf("0x%04X", a)] = v
		}
	} else {
		out.Coils = nil
	}
	if len(rt.discrete) > 0 {
		out.Discrete = make(map[string]bool, len(rt.discrete))
		for a, v := range rt.discrete {
			out.Discrete[fmt.Sprintf("0x%04X", a)] = v
		}
	} else {
		out.Discrete = nil
	}
	if len(rt.exceptions) > 0 {
		out.Exceptions = make(map[string]byte, len(rt.exceptions))
		for k, v := range rt.exceptions {
			out.Exceptions[k] = v
		}
	}
	return out
}

func (rt *simDeviceRuntime) summary() SimDeviceSummary {
	return SimDeviceSummary{
		ID:             rt.snap.ID,
		Name:           rt.snap.Name,
		Note:           rt.snap.Note,
		CapturedAt:     rt.snap.CapturedAt,
		SlaveID:        rt.snap.SlaveID,
		BaudRate:       rt.snap.BaudRate,
		Kind:           rt.snap.Kind,
		Profile:        rt.snap.Profile,
		LivePhysics:    rt.snap.LivePhysics,
		SingleWordOnly: rt.snap.SingleWordOnly,
		HoldingCount:   len(rt.holding),
		InputCount:     len(rt.input),
		Running:        rt.running,
		ActualHz:       math.Round(rt.actualHz*100) / 100,
		SetpointHz:     math.Round(rt.setpointHz*100) / 100,
		DeviceVendor:   rt.snap.DeviceVendor,
		DeviceProduct:  rt.snap.DeviceProduct,
	}
}

// buildDefaultOniSnapshot создаёт готовый реалистичный снимок ONI A650 (с поведением Single WORD).
func buildDefaultOniSnapshot(slaveID byte) DeviceSnapshot {
	if slaveID == 0 {
		slaveID = 5
	}
	return DeviceSnapshot{
		Format:         "modbus-vfd-lab-snapshot",
		Version:        1,
		ID:             fmt.Sprintf("tpl_oni_a650_%d", slaveID),
		Name:           fmt.Sprintf("ONI A650 (Шаблон ID %d)", slaveID),
		Note:           "Реалистичный снимок ЧРП ONI A650 (0x2000/0x2001/0x2100/0x3000, Single WORD)",
		CapturedAt:     time.Now().Format(time.RFC3339),
		SlaveID:        slaveID,
		BaudRate:       9600,
		Parity:         "N",
		Kind:           "vfd",
		Profile:        "oni_a650",
		LivePhysics:    true,
		SingleWordOnly: true,
		MaxFreqHz:      50,
		Registers:      defaultConfig().Registers,
		Holding: map[string]uint16{
			"0x0000": 0,
			"0x0001": 2,    // P00.01 = RS-485
			"0x0002": 0,
			"0x0003": 5000, // P00.03 = 50.00 Гц макс
			"0x0004": 5000,
			"0x0006": 8,    // P00.06 = источник частоты Modbus
			"0x0010": 1000, // Уставки P00 (как на реальном ONI A650)
			"0x0011": 1,
			"0x0012": 1,
			"0x0013": 0,
			"0x0014": 900,
			"0x0015": 380,
			"0x0016": 1760,
			"0x2000": 0x0005,
			"0x2001": 2500,
			"0x2100": 0x0003,
			"0x2101": 0x0000,
			"0x3000": 0,
			"0x3001": 2500,
			"0x3002": 5380,
			"0x3003": 0,
			"0x3004": 0,
			"0x3005": 0,
		},
	}
}

// buildDefaultSensorSnapshot создаёт готовый снимок датчика давления LFT2800.
func buildDefaultSensorSnapshot(slaveID byte) DeviceSnapshot {
	if slaveID == 0 {
		slaveID = 10
	}
	bits := math.Float32bits(14.75)
	hi := uint16(bits >> 16)
	lo := uint16(bits & 0xFFFF)
	return DeviceSnapshot{
		Format:         "modbus-vfd-lab-snapshot",
		Version:        1,
		ID:             fmt.Sprintf("tpl_lft2800_%d", slaveID),
		Name:           fmt.Sprintf("Датчик давления LFT2800 (Шаблон ID %d)", slaveID),
		Note:           "Реалистичный снимок датчика давления LFT2800",
		CapturedAt:     time.Now().Format(time.RFC3339),
		SlaveID:        slaveID,
		BaudRate:       9600,
		Parity:         "N",
		Kind:           "sensor",
		Profile:        "pressure_lft2800",
		LivePhysics:    false,
		SingleWordOnly: false,
		MaxFreqHz:      50,
		Holding: map[string]uint16{
			"0x0000": 1475,
			"0x0001": 2,
			"0x0002": 0,
			"0x0005": uint16(slaveID),
			"0x000A": hi,
			"0x000B": lo,
		},
	}
}

// buildDefaultIoModuleSnapshot создаёт готовый снимок модуля ввода-вывода Ebyte M31-AAAX4440G (4 DI / 4 DO / 4 AI).
func buildDefaultIoModuleSnapshot(slaveID byte) DeviceSnapshot {
	if slaveID == 0 {
		slaveID = 1
	}
	return DeviceSnapshot{
		Format:         "modbus-vfd-lab-snapshot",
		Version:        1,
		ID:             fmt.Sprintf("tpl_ebyte_m31_%d", slaveID),
		Name:           fmt.Sprintf("Ebyte M31-AAAX4440G (4DI/4DO/4AI, ID %d)", slaveID),
		Note:           "Модуль ввода-вывода: DO=FC01/05/15 (0x0000..0x0003), DI=FC02 (0x0000..0x0003), AI=FC04 (0x0000..0x0003)",
		CapturedAt:     time.Now().Format(time.RFC3339),
		SlaveID:        slaveID,
		BaudRate:       9600,
		Parity:         "N",
		Kind:           "io",
		Profile:        "ebyte_m31",
		LivePhysics:    true,
		SingleWordOnly: false,
		MaxFreqHz:      50,
		DeviceVendor:   "Ebyte",
		DeviceProduct:  "M31-AAAX4440G-L",
		DeviceRevision: "1.4",
		Holding: map[string]uint16{
			"0x0000": 0,
			"0x0001": 0,
			"0x0002": 0,
			"0x0003": 0,
		},
		Input: map[string]uint16{
			"0x0000": 12450, // AI1 ~12.45 мА
			"0x0001": 8320,  // AI2 ~8.32 мА
			"0x0002": 16180, // AI3 ~16.18 мА
			"0x0003": 4560,  // AI4 ~4.56 мА
		},
		Coils: map[string]bool{
			"0x0000": true,
			"0x0001": false,
			"0x0002": false,
			"0x0003": false,
		},
		Discrete: map[string]bool{
			"0x0000": true,
			"0x0001": false,
			"0x0002": true,
			"0x0003": false,
		},
	}
}

// VirtualBus управляет виртуальной шиной RS-485 из загруженных снимков и опциональным Modbus TCP-сервером.
type VirtualBus struct {
	mu            sync.Mutex
	devices       map[byte]*simDeviceRuntime
	activeSlaveID byte
	activeBaud    int
	timeout       time.Duration
	logs          *LogBroker

	// Локальный Modbus TCP Slave сервер (Вариант В)
	tcpListener net.Listener
	tcpRunning  bool
	tcpBind     string
	tcpClients  int
	tcpRequests int64
	tcpLastErr  string

	stopTicker chan struct{}
}

func newVirtualBus(logs *LogBroker) *VirtualBus {
	vb := &VirtualBus{
		devices:       make(map[byte]*simDeviceRuntime),
		activeSlaveID: 5,
		activeBaud:    9600,
		timeout:       500 * time.Millisecond,
		logs:          logs,
		tcpBind:       "0.0.0.0:502",
		stopTicker:    make(chan struct{}),
	}
	go vb.physicsLoop()
	return vb
}

func (vb *VirtualBus) physicsLoop() {
	ticker := time.NewTicker(150 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-vb.stopTicker:
			return
		case now := <-ticker.C:
			vb.mu.Lock()
			for _, dev := range vb.devices {
				dev.tickPhysics(now)
			}
			vb.mu.Unlock()
		}
	}
}

func (vb *VirtualBus) Shutdown() {
	vb.StopTCPServer()
	select {
	case <-vb.stopTicker:
	default:
		close(vb.stopTicker)
	}
}

func (vb *VirtualBus) ensureNotEmptyLocked() {
	if len(vb.devices) == 0 {
		tpl := buildDefaultOniSnapshot(5)
		vb.devices[tpl.SlaveID] = newSimDeviceRuntime(tpl)
	}
}

func (vb *VirtualBus) LoadSnapshots(snaps []DeviceSnapshot, replace bool) []SimDeviceSummary {
	vb.mu.Lock()
	defer vb.mu.Unlock()
	if replace {
		vb.devices = make(map[byte]*simDeviceRuntime)
	}
	for _, s := range snaps {
		rt := newSimDeviceRuntime(s)
		vb.devices[rt.snap.SlaveID] = rt
	}
	return vb.summariesLocked()
}

func (vb *VirtualBus) summariesLocked() []SimDeviceSummary {
	ids := make([]int, 0, len(vb.devices))
	for id := range vb.devices {
		ids = append(ids, int(id))
	}
	sort.Ints(ids)
	out := make([]SimDeviceSummary, 0, len(ids))
	for _, id := range ids {
		out = append(out, vb.devices[byte(id)].summary())
	}
	return out
}

func (vb *VirtualBus) Status() map[string]any {
	vb.mu.Lock()
	defer vb.mu.Unlock()
	return map[string]any{
		"ok":          true,
		"devices":     vb.summariesLocked(),
		"tcpRunning":  vb.tcpRunning,
		"tcpBind":     vb.tcpBind,
		"tcpClients":  vb.tcpClients,
		"tcpRequests": vb.tcpRequests,
		"tcpLastErr":  vb.tcpLastErr,
	}
}

func (vb *VirtualBus) findDeviceLocked(unitID byte, allowBroadcastFallback bool) *simDeviceRuntime {
	if dev, ok := vb.devices[unitID]; ok {
		return dev
	}
	if allowBroadcastFallback && (unitID == 0 || unitID == 255) && len(vb.devices) > 0 {
		// В Modbus TCP многие ПЛК/клиенты шлют Unit ID 0 или 255 — берём первый прибор по ID
		minID := byte(255)
		var first *simDeviceRuntime
		for id, d := range vb.devices {
			if first == nil || id < minID {
				minID = id
				first = d
			}
		}
		return first
	}
	return nil
}

// execPDU обрабатывает стандартный Modbus PDU для заданного Slave/Unit ID
// и возвращает responsePDU (без адреса и CRC) или ошибку Modbus.
func (vb *VirtualBus) execPDULocked(unitID byte, pdu []byte, allowBroadcastFallback bool) ([]byte, error) {
	if len(pdu) < 1 {
		return nil, &modbus.ModbusError{FunctionCode: 0x80, ExceptionCode: 0x03}
	}
	fc := pdu[0]
	dev := vb.findDeviceLocked(unitID, allowBroadcastFallback)
	if dev == nil {
		return nil, errors.New("serial: timeout")
	}
	dev.tickPhysics(time.Now())

	switch fc {
	case 0x01: // Read Coils (DO)
		if len(pdu) < 5 {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x03}
		}
		if dev.snap.Kind != "io" && len(dev.coils) == 0 && dev.snap.Registers.CmdFunc != "05" {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x01}
		}
		addr := binary.BigEndian.Uint16(pdu[1:3])
		qty := binary.BigEndian.Uint16(pdu[3:5])
		if qty == 0 || qty > 2000 {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x03}
		}
		byteCnt := (int(qty) + 7) / 8
		resp := make([]byte, 2+byteCnt)
		resp[0] = fc
		resp[1] = byte(byteCnt)
		for i := uint16(0); i < qty; i++ {
			if dev.coils[addr+i] {
				resp[2+i/8] |= 1 << (i % 8)
			}
		}
		return resp, nil

	case 0x02: // Read Discrete Inputs (DI)
		if len(pdu) < 5 {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x03}
		}
		if dev.snap.Kind != "io" && len(dev.discrete) == 0 {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x01}
		}
		addr := binary.BigEndian.Uint16(pdu[1:3])
		qty := binary.BigEndian.Uint16(pdu[3:5])
		if qty == 0 || qty > 2000 {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x03}
		}
		byteCnt := (int(qty) + 7) / 8
		resp := make([]byte, 2+byteCnt)
		resp[0] = fc
		resp[1] = byte(byteCnt)
		for i := uint16(0); i < qty; i++ {
			if dev.discrete[addr+i] {
				resp[2+i/8] |= 1 << (i % 8)
			}
		}
		return resp, nil

	case 0x03, 0x04: // Read Holding / Input Registers
		if len(pdu) < 5 {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x03}
		}
		addr := binary.BigEndian.Uint16(pdu[1:3])
		qty := binary.BigEndian.Uint16(pdu[3:5])
		if qty == 0 || qty > 125 {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x03}
		}
		fcHex := fmt.Sprintf("%02x", fc)
		if qty > 1 {
			if exc, has := dev.exceptions[fmt.Sprintf("%s:0x%04x:multi", fcHex, addr)]; has {
				return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: exc}
			}
			if dev.snap.SingleWordOnly {
				return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x03}
			}
		}
		regMap := dev.holding
		if fc == 0x04 {
			regMap = dev.input
		}
		if len(regMap) == 0 {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x01}
		}
		data := make([]byte, int(qty)*2)
		for i := uint16(0); i < qty; i++ {
			curAddr := addr + i
			if exc, has := dev.exceptions[fmt.Sprintf("%s:0x%04x", fcHex, curAddr)]; has {
				return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: exc}
			}
			val, ok := regMap[curAddr]
			if !ok {
				return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x02}
			}
			binary.BigEndian.PutUint16(data[i*2:i*2+2], val)
		}
		resp := make([]byte, 2+len(data))
		resp[0] = fc
		resp[1] = byte(len(data))
		copy(resp[2:], data)
		return resp, nil

	case 0x05: // Write Single Coil
		if len(pdu) < 5 {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x03}
		}
		addr := binary.BigEndian.Uint16(pdu[1:3])
		val := binary.BigEndian.Uint16(pdu[3:5])
		on := val == 0xFF00
		dev.coils[addr] = on
		if dev.snap.Kind == "vfd" && dev.snap.LivePhysics && dev.snap.Registers.CmdFunc == "05" && dev.hasCmdAddr && addr == dev.cmdAddr {
			dev.running = on
			if !on {
				dev.reverse = false
			}
			dev.syncVfdRegisters()
		}
		return append([]byte(nil), pdu[:5]...), nil

	case 0x06: // Write Single Holding Register
		if len(pdu) < 5 {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x03}
		}
		addr := binary.BigEndian.Uint16(pdu[1:3])
		val := binary.BigEndian.Uint16(pdu[3:5])
		dev.holding[addr] = val
		if dev.snap.Kind == "vfd" && dev.snap.LivePhysics {
			dev.applyVfdWrite(addr, val)
		}
		return append([]byte(nil), pdu[:5]...), nil

	case 0x0F: // Write Multiple Coils (FC 15)
		if len(pdu) < 6 {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x03}
		}
		addr := binary.BigEndian.Uint16(pdu[1:3])
		qty := binary.BigEndian.Uint16(pdu[3:5])
		bc := int(pdu[5])
		expectedBc := (int(qty) + 7) / 8
		if qty == 0 || qty > 1968 || bc != expectedBc || len(pdu) < 6+bc {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x03}
		}
		for i := uint16(0); i < qty; i++ {
			on := (pdu[6+int(i)/8] & (1 << (i % 8))) != 0
			dev.coils[addr+i] = on
		}
		resp := make([]byte, 5)
		resp[0] = fc
		binary.BigEndian.PutUint16(resp[1:3], addr)
		binary.BigEndian.PutUint16(resp[3:5], qty)
		return resp, nil

	case 0x10: // Write Multiple Holding Registers (FC 16)
		if len(pdu) < 6 {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x03}
		}
		addr := binary.BigEndian.Uint16(pdu[1:3])
		qty := binary.BigEndian.Uint16(pdu[3:5])
		bc := int(pdu[5])
		if qty == 0 || qty > 123 || bc != int(qty)*2 || len(pdu) < 6+bc {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x03}
		}
		if dev.snap.SingleWordOnly && qty > 1 {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x03}
		}
		for i := uint16(0); i < qty; i++ {
			v := binary.BigEndian.Uint16(pdu[6+int(i)*2 : 8+int(i)*2])
			dev.holding[addr+i] = v
			if dev.snap.Kind == "vfd" && dev.snap.LivePhysics {
				dev.applyVfdWrite(addr+i, v)
			}
		}
		resp := make([]byte, 5)
		resp[0] = fc
		binary.BigEndian.PutUint16(resp[1:3], addr)
		binary.BigEndian.PutUint16(resp[3:5], qty)
		return resp, nil

	case 0x11: // Report Server ID (FC 17)
		txt := strings.TrimSpace(dev.snap.DeviceVendor + " " + dev.snap.DeviceProduct)
		if txt == "" {
			txt = dev.snap.Name
		}
		if len(txt) > 48 {
			txt = txt[:48]
		}
		b := []byte(txt)
		resp := make([]byte, 2+len(b))
		resp[0] = 0x11
		resp[1] = byte(len(b))
		copy(resp[2:], b)
		return resp, nil

	case 0x2B: // FC 43 / MEI 14 Read Device Identification
		if len(pdu) < 4 || pdu[1] != 0x0E {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x01}
		}
		if dev.snap.DeviceVendor == "" && dev.snap.DeviceProduct == "" {
			return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x01}
		}
		objs := make([]byte, 0, 64)
		cnt := byte(0)
		addObj := func(id byte, val string) {
			if val == "" {
				return
			}
			if len(val) > 32 {
				val = val[:32]
			}
			objs = append(objs, id, byte(len(val)))
			objs = append(objs, []byte(val)...)
			cnt++
		}
		addObj(0x00, dev.snap.DeviceVendor)
		addObj(0x01, dev.snap.DeviceProduct)
		addObj(0x02, dev.snap.DeviceRevision)
		resp := []byte{0x2B, 0x0E, 0x01, 0x01, 0x00, 0x00, cnt}
		resp = append(resp, objs...)
		return resp, nil

	default:
		return nil, &modbus.ModbusError{FunctionCode: fc | 0x80, ExceptionCode: 0x01}
	}
}

func (rt *simDeviceRuntime) applyVfdWrite(addr, val uint16) {
	if rt.hasCmdAddr && addr == rt.cmdAddr {
		switch val {
		case rt.cmdStartVal:
			if rt.faultCode == 0 {
				rt.running = true
				rt.reverse = false
			}
		case rt.cmdRevVal:
			if rt.faultCode == 0 {
				rt.running = true
				rt.reverse = true
			}
		case rt.cmdStopVal, rt.cmdCoastVal:
			rt.running = false
			rt.reverse = false
		case rt.cmdResetVal:
			rt.faultCode = 0
		}
		rt.syncVfdRegisters()
		return
	}
	if rt.hasFreqSet && addr == rt.freqSetAddr {
		sc := rt.snap.Registers.FreqSetScale
		if sc <= 0 {
			sc = 100
		}
		hz := float64(val) / sc
		if hz < 0 {
			hz = 0
		}
		if hz > rt.snap.MaxFreqHz {
			hz = rt.snap.MaxFreqHz
		}
		rt.setpointHz = hz
		rt.syncVfdRegisters()
	}
}

func formatHexBytes(data []byte) string {
	parts := make([]string, len(data))
	for i, b := range data {
		parts[i] = fmt.Sprintf("%02X", b)
	}
	return strings.Join(parts, " ")
}

func (vb *VirtualBus) tryReadDeviceIDSim(slaveID byte) (vendor, product, revision, source string) {
	vb.mu.Lock()
	defer vb.mu.Unlock()
	dev := vb.findDeviceLocked(slaveID, false)
	if dev == nil {
		return "", "", "", ""
	}
	if dev.snap.DeviceVendor != "" || dev.snap.DeviceProduct != "" {
		return dev.snap.DeviceVendor, dev.snap.DeviceProduct, dev.snap.DeviceRevision, "FC43"
	}
	return "", "", "", ""
}

// --- Реализация интерфейса modbus.Client для виртуальной шины ---

type simModbusClient struct {
	bus *VirtualBus
}

func newSimModbusClient(bus *VirtualBus) *simModbusClient {
	return &simModbusClient{bus: bus}
}

func (c *simModbusClient) roundTrip(pdu []byte) ([]byte, error) {
	c.bus.mu.Lock()
	sid := c.bus.activeSlaveID
	txFrame := appendModbusCRC(append([]byte{sid}, pdu...))
	if c.bus.logs != nil {
		c.bus.logs.Publish("TX", "[SIM] "+formatHexBytes(txFrame))
	}
	respPDU, err := c.bus.execPDULocked(sid, pdu, false)
	if err != nil {
		var mbErr *modbus.ModbusError
		if errors.As(err, &mbErr) && c.bus.logs != nil {
			rxExc := appendModbusCRC([]byte{sid, mbErr.FunctionCode, mbErr.ExceptionCode})
			c.bus.logs.Publish("RX", "[SIM] "+formatHexBytes(rxExc))
		}
		c.bus.mu.Unlock()
		return nil, err
	}
	rxFrame := appendModbusCRC(append([]byte{sid}, respPDU...))
	if c.bus.logs != nil {
		c.bus.logs.Publish("RX", "[SIM] "+formatHexBytes(rxFrame))
	}
	c.bus.mu.Unlock()
	return respPDU, nil
}

func (c *simModbusClient) ReadCoils(address, quantity uint16) ([]byte, error) {
	pdu := make([]byte, 5)
	pdu[0] = 0x01
	binary.BigEndian.PutUint16(pdu[1:3], address)
	binary.BigEndian.PutUint16(pdu[3:5], quantity)
	resp, err := c.roundTrip(pdu)
	if err != nil {
		return nil, err
	}
	if len(resp) < 2 {
		return nil, errors.New("sim: short response")
	}
	return resp[2:], nil
}

func (c *simModbusClient) ReadDiscreteInputs(address, quantity uint16) ([]byte, error) {
	pdu := make([]byte, 5)
	pdu[0] = 0x02
	binary.BigEndian.PutUint16(pdu[1:3], address)
	binary.BigEndian.PutUint16(pdu[3:5], quantity)
	resp, err := c.roundTrip(pdu)
	if err != nil {
		return nil, err
	}
	if len(resp) < 2 {
		return nil, errors.New("sim: short response")
	}
	return resp[2:], nil
}

func (c *simModbusClient) WriteSingleCoil(address, value uint16) ([]byte, error) {
	pdu := make([]byte, 5)
	pdu[0] = 0x05
	binary.BigEndian.PutUint16(pdu[1:3], address)
	binary.BigEndian.PutUint16(pdu[3:5], value)
	resp, err := c.roundTrip(pdu)
	if err != nil {
		return nil, err
	}
	if len(resp) < 5 {
		return nil, errors.New("sim: short response")
	}
	return resp[3:5], nil
}

func (c *simModbusClient) WriteMultipleCoils(address, quantity uint16, value []byte) ([]byte, error) {
	pdu := make([]byte, 6+len(value))
	pdu[0] = 0x0F
	binary.BigEndian.PutUint16(pdu[1:3], address)
	binary.BigEndian.PutUint16(pdu[3:5], quantity)
	pdu[5] = byte(len(value))
	copy(pdu[6:], value)
	resp, err := c.roundTrip(pdu)
	if err != nil {
		return nil, err
	}
	if len(resp) < 5 {
		return nil, errors.New("sim: short response")
	}
	return resp[3:5], nil
}

func (c *simModbusClient) ReadInputRegisters(address, quantity uint16) ([]byte, error) {
	pdu := make([]byte, 5)
	pdu[0] = 0x04
	binary.BigEndian.PutUint16(pdu[1:3], address)
	binary.BigEndian.PutUint16(pdu[3:5], quantity)
	resp, err := c.roundTrip(pdu)
	if err != nil {
		return nil, err
	}
	if len(resp) < 2 {
		return nil, errors.New("sim: short response")
	}
	return resp[2:], nil
}

func (c *simModbusClient) ReadHoldingRegisters(address, quantity uint16) ([]byte, error) {
	pdu := make([]byte, 5)
	pdu[0] = 0x03
	binary.BigEndian.PutUint16(pdu[1:3], address)
	binary.BigEndian.PutUint16(pdu[3:5], quantity)
	resp, err := c.roundTrip(pdu)
	if err != nil {
		return nil, err
	}
	if len(resp) < 2 {
		return nil, errors.New("sim: short response")
	}
	return resp[2:], nil
}

func (c *simModbusClient) WriteSingleRegister(address, value uint16) ([]byte, error) {
	pdu := make([]byte, 5)
	pdu[0] = 0x06
	binary.BigEndian.PutUint16(pdu[1:3], address)
	binary.BigEndian.PutUint16(pdu[3:5], value)
	resp, err := c.roundTrip(pdu)
	if err != nil {
		return nil, err
	}
	if len(resp) < 5 {
		return nil, errors.New("sim: short response")
	}
	return resp[3:5], nil
}

func (c *simModbusClient) WriteMultipleRegisters(address, quantity uint16, value []byte) ([]byte, error) {
	pdu := make([]byte, 6+len(value))
	pdu[0] = 0x10
	binary.BigEndian.PutUint16(pdu[1:3], address)
	binary.BigEndian.PutUint16(pdu[3:5], quantity)
	pdu[5] = byte(len(value))
	copy(pdu[6:], value)
	resp, err := c.roundTrip(pdu)
	if err != nil {
		return nil, err
	}
	if len(resp) < 5 {
		return nil, errors.New("sim: short response")
	}
	return resp[3:5], nil
}

func (c *simModbusClient) ReadWriteMultipleRegisters(readAddress, readQuantity, writeAddress, writeQuantity uint16, value []byte) ([]byte, error) {
	return nil, &modbus.ModbusError{FunctionCode: 0x97, ExceptionCode: 0x01}
}

func (c *simModbusClient) MaskWriteRegister(address, andMask, orMask uint16) ([]byte, error) {
	return nil, &modbus.ModbusError{FunctionCode: 0x96, ExceptionCode: 0x01}
}

func (c *simModbusClient) ReadFIFOQueue(address uint16) ([]byte, error) {
	return nil, &modbus.ModbusError{FunctionCode: 0x98, ExceptionCode: 0x01}
}

// --- Локальный Modbus TCP Slave сервер (Вариант В) ---

func (vb *VirtualBus) StartTCPServer(bindAddr string) error {
	bindAddr = strings.TrimSpace(bindAddr)
	if bindAddr == "" {
		bindAddr = "0.0.0.0:502"
	}
	vb.StopTCPServer()

	ln, err := net.Listen("tcp", bindAddr)
	if err != nil {
		vb.mu.Lock()
		vb.tcpLastErr = err.Error()
		vb.mu.Unlock()
		return err
	}

	vb.mu.Lock()
	vb.ensureNotEmptyLocked()
	vb.tcpListener = ln
	vb.tcpRunning = true
	vb.tcpBind = ln.Addr().String()
	vb.tcpLastErr = ""
	vb.mu.Unlock()

	if vb.logs != nil {
		vb.logs.Publish("INFO", fmt.Sprintf("Modbus TCP-сервер (Симулятор) запущен на %s — внешние ПЛК и SCADA могут подключаться.", ln.Addr().String()))
	}

	go func(listener net.Listener) {
		for {
			conn, aErr := listener.Accept()
			if aErr != nil {
				return
			}
			go vb.handleTCPClient(conn)
		}
	}(ln)
	return nil
}

func (vb *VirtualBus) StopTCPServer() {
	vb.mu.Lock()
	ln := vb.tcpListener
	wasRunning := vb.tcpRunning
	vb.tcpListener = nil
	vb.tcpRunning = false
	vb.mu.Unlock()
	if ln != nil {
		_ = ln.Close()
	}
	if wasRunning && vb.logs != nil {
		vb.logs.Publish("INFO", "Modbus TCP-сервер (Симулятор) остановлен.")
	}
}

func (vb *VirtualBus) handleTCPClient(conn net.Conn) {
	defer conn.Close()
	vb.mu.Lock()
	vb.tcpClients++
	vb.mu.Unlock()
	defer func() {
		vb.mu.Lock()
		if vb.tcpClients > 0 {
			vb.tcpClients--
		}
		vb.mu.Unlock()
	}()

	header := make([]byte, 7)
	for {
		_ = conn.SetReadDeadline(time.Now().Add(60 * time.Second))
		if _, err := io.ReadFull(conn, header); err != nil {
			return
		}
		txID := binary.BigEndian.Uint16(header[0:2])
		protoID := binary.BigEndian.Uint16(header[2:4])
		length := binary.BigEndian.Uint16(header[4:6])
		unitID := header[6]

		if protoID != 0 || length < 2 || length > 260 {
			return
		}
		pduLen := int(length) - 1
		pdu := make([]byte, pduLen)
		if _, err := io.ReadFull(conn, pdu); err != nil {
			return
		}

		vb.mu.Lock()
		vb.tcpRequests++
		respPDU, execErr := vb.execPDULocked(unitID, pdu, true)
		vb.mu.Unlock()

		var outPDU []byte
		if execErr != nil {
			var mbErr *modbus.ModbusError
			if errors.As(execErr, &mbErr) {
				outPDU = []byte{mbErr.FunctionCode, mbErr.ExceptionCode}
			} else {
				// Узел не найден — Gateway Target Device Failed to Respond (0x0B)
				outPDU = []byte{pdu[0] | 0x80, 0x0B}
			}
		} else {
			outPDU = respPDU
		}

		resp := make([]byte, 7+len(outPDU))
		binary.BigEndian.PutUint16(resp[0:2], txID)
		binary.BigEndian.PutUint16(resp[2:4], 0)
		binary.BigEndian.PutUint16(resp[4:6], uint16(1+len(outPDU)))
		resp[6] = unitID
		copy(resp[7:], outPDU)

		_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
		if _, wErr := conn.Write(resp); wErr != nil {
			return
		}

		if vb.logs != nil {
			vb.logs.Publish("INFO", fmt.Sprintf("[TCP-SRV %s] Unit=%d FC=0x%02X -> %s",
				conn.RemoteAddr().String(), unitID, pdu[0], formatHexBytes(outPDU)))
		}
	}
}

// --- Разбор диапазонов для снятия снимка реального устройства ---

type regRangeSpec struct {
	fc    string
	start uint16
	end   uint16
}

func parseCaptureRanges(raw string) []regRangeSpec {
	out := make([]regRangeSpec, 0)
	parts := strings.FieldsFunc(raw, func(r rune) bool {
		return r == ',' || r == ';' || r == '\n'
	})
	for _, p := range parts {
		token := strings.TrimSpace(p)
		if token == "" {
			continue
		}
		fc := "03"
		lower := strings.ToLower(token)
		if strings.HasPrefix(lower, "04:") || strings.HasPrefix(lower, "fc04:") {
			fc = "04"
			token = token[strings.Index(token, ":")+1:]
		} else if strings.HasPrefix(lower, "03:") || strings.HasPrefix(lower, "fc03:") {
			fc = "03"
			token = token[strings.Index(token, ":")+1:]
		}
		token = strings.TrimSpace(token)
		if idx := strings.IndexAny(token, "-:"); idx > 0 {
			a, err1 := parseUint16(token[:idx])
			b, err2 := parseUint16(token[idx+1:])
			if err1 == nil && err2 == nil {
				if b < a {
					a, b = b, a
				}
				if int(b)-int(a) > 256 {
					b = a + 256
				}
				out = append(out, regRangeSpec{fc: fc, start: a, end: b})
			}
		} else if a, err := parseUint16(token); err == nil {
			out = append(out, regRangeSpec{fc: fc, start: a, end: a})
		}
	}
	return out
}

// --- HTTP-обработчики симулятора, снимков и TCP-сервера ---

func (a *App) handleSimStatus(w http.ResponseWriter, r *http.Request) {
	status := a.simBus.Status()
	a.mu.Lock()
	status["simConnected"] = a.connected && a.simMode
	a.mu.Unlock()
	writeJSON(w, http.StatusOK, status)
}

func (a *App) handleSimDevicesLoad(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		Template  string           `json:"template"` // "oni_a650" | "lft2800" | "warehouse_demo"
		SlaveID   byte             `json:"slaveId"`
		Replace   bool             `json:"replace"`
		Snapshot  *DeviceSnapshot  `json:"snapshot"`
		Snapshots []DeviceSnapshot `json:"snapshots"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректный JSON снимка: " + err.Error()})
		return
	}

	toLoad := make([]DeviceSnapshot, 0)
	switch req.Template {
	case "oni_a650":
		sid := req.SlaveID
		if sid == 0 {
			sid = 5
		}
		toLoad = append(toLoad, buildDefaultOniSnapshot(sid))
	case "lft2800":
		sid := req.SlaveID
		if sid == 0 {
			sid = 10
		}
		toLoad = append(toLoad, buildDefaultSensorSnapshot(sid))
	case "ebyte_m31":
		sid := req.SlaveID
		if sid == 0 {
			sid = 1
		}
		toLoad = append(toLoad, buildDefaultIoModuleSnapshot(sid))
	case "warehouse_demo":
		toLoad = append(toLoad,
			buildDefaultIoModuleSnapshot(1),
			buildDefaultOniSnapshot(2),
			buildDefaultOniSnapshot(3),
			buildDefaultOniSnapshot(4),
			buildDefaultSensorSnapshot(10),
		)
	default:
		if req.Snapshot != nil {
			toLoad = append(toLoad, *req.Snapshot)
		}
		if len(req.Snapshots) > 0 {
			toLoad = append(toLoad, req.Snapshots...)
		}
	}

	if len(toLoad) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "В запросе не передано ни одного снимка устройства."})
		return
	}

	list := a.simBus.LoadSnapshots(toLoad, req.Replace)
	a.logs.Publish("INFO", fmt.Sprintf("Симулятор: загружено устройств %d (всего на виртуальной шине: %d).", len(toLoad), len(list)))
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "devices": list})
}

func (a *App) handleSimDeviceUpdate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		SlaveID        byte   `json:"slaveId"`
		NewSlaveID     byte   `json:"newSlaveId"`
		Name           string `json:"name"`
		LivePhysics    *bool  `json:"livePhysics"`
		SingleWordOnly *bool  `json:"singleWordOnly"`
		FaultCode      *uint16 `json:"faultCode"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}

	a.simBus.mu.Lock()
	dev, ok := a.simBus.devices[req.SlaveID]
	if !ok {
		a.simBus.mu.Unlock()
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": fmt.Sprintf("Виртуальное устройство ID %d не найдено.", req.SlaveID)})
		return
	}
	if req.Name != "" {
		dev.snap.Name = strings.TrimSpace(req.Name)
	}
	if req.LivePhysics != nil {
		dev.snap.LivePhysics = *req.LivePhysics
		if !dev.snap.LivePhysics {
			dev.running = false
		}
	}
	if req.SingleWordOnly != nil {
		dev.snap.SingleWordOnly = *req.SingleWordOnly
	}
	if req.FaultCode != nil {
		dev.faultCode = *req.FaultCode
		if dev.faultCode != 0 {
			dev.running = false
		}
		dev.syncVfdRegisters()
	}
	if req.NewSlaveID >= 1 && req.NewSlaveID <= 247 && req.NewSlaveID != req.SlaveID {
		delete(a.simBus.devices, req.SlaveID)
		dev.snap.SlaveID = req.NewSlaveID
		a.simBus.devices[req.NewSlaveID] = dev
	}
	list := a.simBus.summariesLocked()
	a.simBus.mu.Unlock()

	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "devices": list})
}

func (a *App) handleSimDeviceDelete(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		SlaveID byte `json:"slaveId"`
		All     bool `json:"all"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	a.simBus.mu.Lock()
	if req.All {
		a.simBus.devices = make(map[byte]*simDeviceRuntime)
	} else {
		delete(a.simBus.devices, req.SlaveID)
	}
	list := a.simBus.summariesLocked()
	a.simBus.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "devices": list})
}

func (a *App) handleSimDeviceExport(w http.ResponseWriter, r *http.Request) {
	sidStr := strings.TrimSpace(r.URL.Query().Get("slaveId"))
	a.simBus.mu.Lock()
	defer a.simBus.mu.Unlock()

	if sidStr == "" || sidStr == "all" {
		ids := make([]int, 0, len(a.simBus.devices))
		for id := range a.simBus.devices {
			ids = append(ids, int(id))
		}
		sort.Ints(ids)
		snaps := make([]DeviceSnapshot, 0, len(ids))
		for _, id := range ids {
			snaps = append(snaps, a.simBus.devices[byte(id)].exportSnapshot())
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "snapshots": snaps})
		return
	}
	sidNum, err := strconv.Atoi(sidStr)
	if err != nil || sidNum < 1 || sidNum > 247 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Некорректный slaveId"})
		return
	}
	dev, ok := a.simBus.devices[byte(sidNum)]
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "Устройство не найдено"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "snapshot": dev.exportSnapshot()})
}

func (a *App) handleSimTcpStart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		BindAddr string `json:"bindAddr"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	if err := a.simBus.StartTCPServer(req.BindAddr); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{
			"ok":    false,
			"error": fmt.Sprintf("Не удалось запустить TCP-сервер (%s): %v. Попробуйте порт 5020 или запуск от администратора.", req.BindAddr, err),
		})
		return
	}
	writeJSON(w, http.StatusOK, a.simBus.Status())
}

func (a *App) handleSimTcpStop(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	a.simBus.StopTCPServer()
	writeJSON(w, http.StatusOK, a.simBus.Status())
}

func (a *App) stopSimCapture() {
	a.simCapMu.Lock()
	if a.simCapCancel != nil {
		a.simCapCancel()
		a.simCapCancel = nil
	}
	a.simCapState.Running = false
	a.simCapMu.Unlock()
}

func (a *App) handleSimCaptureStart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		SlaveID     byte   `json:"slaveId"`
		Name        string `json:"name"`
		Note        string `json:"note"`
		Kind        string `json:"kind"` // "vfd" | "sensor"
		Ranges      string `json:"ranges"`
		LivePhysics bool   `json:"livePhysics"`
		AutoLoad    bool   `json:"autoLoad"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}

	a.mu.Lock()
	if !a.hasTransportLocked() {
		a.mu.Unlock()
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Сначала подключитесь к реальному COM-порту или Modbus TCP."})
		return
	}
	cfgCopy := a.cfg
	a.mu.Unlock()

	if req.SlaveID == 0 {
		req.SlaveID = cfgCopy.SlaveID
	}
	if req.Kind != "sensor" {
		req.Kind = "vfd"
	}
	if strings.TrimSpace(req.Ranges) == "" {
		if req.Kind == "sensor" {
			req.Ranges = "03:0x0000-0x002F, 04:0x0000-0x001F"
		} else {
			req.Ranges = "03:0x0000-0x002F, 03:0x2100-0x2105, 03:0x3000-0x300F"
		}
	}
	specs := parseCaptureRanges(req.Ranges)
	if len(specs) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Укажите корректные диапазоны адресов (например: 03:0x0000-0x002F, 03:0x2100-0x2105, 03:0x3000-0x300F)."})
		return
	}

	// Формируем плоский список (fc, addr) для одиночного чтения Single WORD
	type probeJob struct {
		fc   string
		addr uint16
	}
	seen := make(map[string]bool)
	jobs := make([]probeJob, 0, 128)
	addAddr := func(fc string, addr uint16) {
		k := fmt.Sprintf("%s:%04X", fc, addr)
		if !seen[k] {
			seen[k] = true
			jobs = append(jobs, probeJob{fc: fc, addr: addr})
		}
	}
	for _, sp := range specs {
		for addr := int(sp.start); addr <= int(sp.end); addr++ {
			addAddr(sp.fc, uint16(addr))
		}
	}
	// Гарантированно добавляем ключевые регистры текущего профиля ЧРП
	if req.Kind == "vfd" {
		for _, raw := range []struct{ fc, a string }{
			{cfgCopy.Registers.FreqReadFunc, cfgCopy.Registers.FreqReadAddr},
			{cfgCopy.Registers.StatusReadFunc, cfgCopy.Registers.StatusReadAddr},
			{cfgCopy.Registers.FaultReadFunc, cfgCopy.Registers.FaultReadAddr},
			{"03", cfgCopy.Registers.CurrReadAddr},
			{"03", cfgCopy.Registers.VoltReadAddr},
			{"03", cfgCopy.Registers.DcBusReadAddr},
			{"03", cfgCopy.Registers.RpmReadAddr},
		} {
			if addr, err := parseUint16(raw.a); err == nil {
				addAddr(raw.fc, addr)
			}
		}
	}

	a.stopSimCapture()
	ctx, cancel := context.WithCancel(context.Background())

	a.simCapMu.Lock()
	a.simCapCancel = cancel
	a.simCapState = SimCaptureState{
		Running:      true,
		Progress:     0,
		Total:        len(jobs),
		FoundCount:   0,
		CurrentLabel: fmt.Sprintf("Старт снятия снимка ID %d...", req.SlaveID),
	}
	a.simCapMu.Unlock()

	go func() {
		defer func() {
			a.simCapMu.Lock()
			a.simCapState.Running = false
			a.simCapMu.Unlock()
		}()

		holding := make(map[string]uint16)
		input := make(map[string]uint16)
		exceptions := make(map[string]byte)
		foundCnt := 0
		firstHoldingAddr := uint16(0)
		hasFirstHolding := false

		for idx, j := range jobs {
			if ctx.Err() != nil {
				return
			}
			a.mu.Lock()
			if !a.hasTransportLocked() {
				a.mu.Unlock()
				a.simCapMu.Lock()
				a.simCapState.Error = "Соединение потеряно во время снятия снимка."
				a.simCapMu.Unlock()
				return
			}
			origID := a.getSlaveIDLocked()
			origTo := a.getTimeoutLocked()
			a.setSlaveIDLocked(req.SlaveID)
			if origTo > 220*time.Millisecond {
				a.setTimeoutLocked(220 * time.Millisecond)
			}
			val, _, err := a.readSingleRegLocked(j.fc, j.addr)
			a.setSlaveIDLocked(origID)
			a.setTimeoutLocked(origTo)
			a.mu.Unlock()

			addrHex := fmt.Sprintf("0x%04X", j.addr)
			if err == nil {
				foundCnt++
				if j.fc == "04" {
					input[addrHex] = val
				} else {
					holding[addrHex] = val
					if !hasFirstHolding {
						firstHoldingAddr = j.addr
						hasFirstHolding = true
					}
				}
			} else {
				var mbErr *modbus.ModbusError
				if errors.As(err, &mbErr) {
					exceptions[fmt.Sprintf("%s:%s", j.fc, strings.ToLower(addrHex))] = mbErr.ExceptionCode
				}
			}

			a.simCapMu.Lock()
			a.simCapState.Progress = idx + 1
			a.simCapState.FoundCount = foundCnt
			a.simCapState.CurrentLabel = fmt.Sprintf("FC%s %s (найдено: %d)", j.fc, addrHex, foundCnt)
			a.simCapMu.Unlock()
		}

		// Проверяем, поддерживает ли прибор блочное чтение (qty=2) на статусе/первом регистре
		singleWordOnly := false
		testAddr := firstHoldingAddr
		if sAddr, err := parseUint16(cfgCopy.Registers.StatusReadAddr); err == nil {
			if _, ok := holding[fmt.Sprintf("0x%04X", sAddr)]; ok {
				testAddr = sAddr
				hasFirstHolding = true
			}
		}
		if hasFirstHolding && ctx.Err() == nil {
			a.mu.Lock()
			if a.hasTransportLocked() {
				origID := a.getSlaveIDLocked()
				a.setSlaveIDLocked(req.SlaveID)
				_, _, mErr := a.readMultiRegsLocked("03", testAddr, 2)
				a.setSlaveIDLocked(origID)
				var mbErr *modbus.ModbusError
				if mErr != nil && errors.As(mErr, &mbErr) && mbErr.ExceptionCode == 0x03 {
					singleWordOnly = true
				}
			}
			a.mu.Unlock()
		}

		// Пробуем прочитать паспорт FC43/FC17
		vendor, product, rev := "", "", ""
		if ctx.Err() == nil {
			a.mu.Lock()
			if a.hasTransportLocked() {
				v, p, rv, _ := a.tryReadDeviceIDRawLocked(req.SlaveID, cfgCopy.BaudRate)
				vendor, product, rev = v, p, rv
			}
			a.mu.Unlock()
		}

		name := strings.TrimSpace(req.Name)
		if name == "" {
			if vendor != "" || product != "" {
				name = strings.TrimSpace(vendor + " " + product)
			} else {
				name = fmt.Sprintf("%s (Снимок ID %d)", cfgCopy.Profile, req.SlaveID)
			}
		}

		snap := DeviceSnapshot{
			Format:         "modbus-vfd-lab-snapshot",
			Version:        1,
			ID:             fmt.Sprintf("snap_%d_%d", req.SlaveID, time.Now().Unix()),
			Name:           name,
			Note:           strings.TrimSpace(req.Note),
			CapturedAt:     time.Now().Format(time.RFC3339),
			SlaveID:        req.SlaveID,
			BaudRate:       cfgCopy.BaudRate,
			Parity:         cfgCopy.Parity,
			Kind:           req.Kind,
			Profile:        cfgCopy.Profile,
			LivePhysics:    req.LivePhysics,
			SingleWordOnly: singleWordOnly,
			MaxFreqHz:      cfgCopy.MaxFreqHz,
			DeviceVendor:   vendor,
			DeviceProduct:  product,
			DeviceRevision: rev,
			Registers:      cfgCopy.Registers,
			Holding:        holding,
			Input:          input,
			Exceptions:     exceptions,
		}

		if req.AutoLoad && foundCnt > 0 {
			a.simBus.LoadSnapshots([]DeviceSnapshot{snap}, false)
		}

		a.simCapMu.Lock()
		a.simCapState.Snapshot = &snap
		a.simCapState.CurrentLabel = fmt.Sprintf("Готово! Снято %d регистров (SingleWordOnly=%v).", foundCnt, singleWordOnly)
		a.simCapMu.Unlock()
		a.logs.Publish("INFO", fmt.Sprintf("Снимок «%s» (ID %d) снят: %d рабочих регистров, SingleWordOnly=%v.", name, req.SlaveID, foundCnt, singleWordOnly))
	}()

	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "total": len(jobs)})
}

func (a *App) handleSimCaptureStatus(w http.ResponseWriter, r *http.Request) {
	a.simCapMu.Lock()
	st := a.simCapState
	a.simCapMu.Unlock()
	writeJSON(w, http.StatusOK, st)
}

func (a *App) handleSimCaptureStop(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	a.stopSimCapture()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *App) handleSimIoToggleDI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		SlaveID byte   `json:"slaveId"`
		Addr    uint16 `json:"addr"`
		State   *bool  `json:"state"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	a.simBus.mu.Lock()
	dev := a.simBus.findDeviceLocked(req.SlaveID, false)
	if dev == nil {
		a.simBus.mu.Unlock()
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "Виртуальное устройство не найдено"})
		return
	}
	next := !dev.discrete[req.Addr]
	if req.State != nil {
		next = *req.State
	}
	dev.discrete[req.Addr] = next
	a.simBus.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "addr": req.Addr, "state": next})
}

