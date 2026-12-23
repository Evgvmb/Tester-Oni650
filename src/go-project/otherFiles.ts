export const GO_MOD_CONTENT = `module oni-a650-tester

go 1.22

require (
\tgithub.com/goburrow/modbus v0.1.0
\tgithub.com/jchv/go-webview2 v1.0.21
\tgo.bug.st/serial v1.6.2
)
`;

export const BUILD_BAT_CONTENT = `@echo off
setlocal EnableDelayedExpansion
chcp 65001 >nul

echo ============================================================
echo   Сборка ONI A650 Modbus Tester (Windows x64, без CGO)
echo ============================================================
echo.

where go >nul 2>&1
if errorlevel 1 (
    echo [ОШИБКА] Компилятор Go не найден в PATH.
    echo Установите Go 1.22+ с https://go.dev/dl/ и повторите сборку.
    goto :fail
)

for /f "tokens=*" %%v in ('go version') do echo [INFO] %%v
echo.

echo [1/4] Проверка и загрузка зависимостей (go mod tidy)...
go mod tidy
if errorlevel 1 (
    echo [ОШИБКА] Не удалось выполнить go mod tidy.
    goto :fail
)
echo.

echo [2/4] Генерация иконки приложения app.ico...
go run gen_icon.go
if errorlevel 1 (
    echo [ОШИБКА] Не удалось сгенерировать app.ico через gen_icon.go.
    goto :fail
)
echo.

echo [3/4] Встраивание иконки в ресурсы Windows (rsrc)...
where rsrc >nul 2>&1
if errorlevel 1 (
    echo [ПРЕДУПРЕЖДЕНИЕ] Утилита rsrc не найдена — сборка продолжится без вшитой иконки .exe.
    echo Чтобы вшить иконку app.ico в .exe, выполните один раз:
    echo     go install github.com/akavel/rsrc@latest
    echo и затем снова запустите build.bat.
) else (
    rsrc -arch amd64 -ico app.ico -o rsrc_windows_amd64.syso
    if errorlevel 1 (
        echo [ОШИБКА] Не удалось создать rsrc_windows_amd64.syso.
        goto :fail
    )
    echo [OK] Файл ресурсов rsrc_windows_amd64.syso успешно создан.
)
echo.

echo [4/4] Компиляция oni-modbus-tester.exe (CGO_ENABLED=0, windowsgui)...
set CGO_ENABLED=0
set GOOS=windows
set GOARCH=amd64
go build -trimpath -ldflags="-s -w -H=windowsgui" -o oni-modbus-tester.exe .
if errorlevel 1 (
    echo [ОШИБКА] Компиляция завершилась с ошибкой.
    goto :fail
)

echo.
echo ============================================================
echo   Сборка успешно завершена!
echo   Готовый файл: %~dp0oni-modbus-tester.exe
echo ============================================================
echo.
pause
exit /b 0

:fail
echo.
echo ============================================================
echo   Ошибка сборки! Проверьте сообщения выше.
echo ============================================================
echo.
pause
exit /b 1
`;

export const GEN_ICON_GO_CONTENT = `//go:build ignore

package main

import (
\t"bytes"
\t"encoding/binary"
\t"fmt"
\t"math"
\t"os"
)

// Генератор индустриальной иконки app.ico (64x64, 32-bit BGRA DIB).
// Запуск: go run gen_icon.go
func main() {
\tconst size = 64
\tpixels := renderIcon(size)

\ticoData, err := encodeICO(size, pixels)
\tif err != nil {
\t\tfmt.Fprintf(os.Stderr, "Ошибка кодирования ICO: %v\\n", err)
\t\tos.Exit(1)
\t}

\tif err := os.WriteFile("app.ico", icoData, 0644); err != nil {
\t\tfmt.Fprintf(os.Stderr, "Ошибка записи app.ico: %v\\n", err)
\t\tos.Exit(1)
\t}

\tfmt.Println("[OK] Иконка app.ico (64x64) успешно создана.")
}

type rgba struct {
\tr, g, b, a uint8
}

func blend(dst, src rgba) rgba {
\tsa := float64(src.a) / 255.0
\tda := float64(dst.a) / 255.0
\toutA := sa + da*(1-sa)
\tif outA <= 0 {
\t\treturn rgba{}
\t}
\tr := (float64(src.r)*sa + float64(dst.r)*da*(1-sa)) / outA
\tg := (float64(src.g)*sa + float64(dst.g)*da*(1-sa)) / outA
\tb := (float64(src.b)*sa + float64(dst.b)*da*(1-sa)) / outA
\treturn rgba{
\t\tr: clampU8(r),
\t\tg: clampU8(g),
\t\tb: clampU8(b),
\t\ta: clampU8(outA * 255.0),
\t}
}

func clampU8(v float64) uint8 {
\tif v < 0 {
\t\treturn 0
\t}
\tif v > 255 {
\t\treturn 255
\t}
\treturn uint8(math.Round(v))
}

func roundedRectSDF(px, py, cx, cy, hw, hh, radius float64) float64 {
\tdx := math.Abs(px-cx) - (hw - radius)
\tdy := math.Abs(py-cy) - (hh - radius)
\toutside := math.Hypot(math.Max(dx, 0), math.Max(dy, 0))
\tinside := math.Min(math.Max(dx, dy), 0)
\treturn outside + inside - radius
}

func renderIcon(size int) []rgba {
\tbuf := make([]rgba, size*size)
\ts := float64(size)
\tc := s / 2.0

\t// Палитра индустриального ЧРП
\tchassisOuter := rgba{20, 30, 46, 255}  // #141E2E
\tchassisBevel := rgba{56, 75, 102, 255} // #384B66
\tscreenBg := rgba{8, 13, 22, 255}       // #080D16
\tgridCol := rgba{24, 40, 62, 255}       // #18283E
\tledGreen := rgba{16, 185, 129, 255}    // #10B981
\taccentBar := rgba{14, 165, 233, 255}   // #0EA5E9

\t// Предвычисляем точки синусоиды внутри экрана ЧРП
\tconst waveSamples = 180
\twaveX := make([]float64, waveSamples)
\twaveY := make([]float64, waveSamples)
\tfor i := 0; i < waveSamples; i++ {
\t\tt := float64(i) / float64(waveSamples-1)
\t\twaveX[i] = 13.0 + t*38.0
\t\t// Полтора периода синусоиды с плавным входом/выходом
\t\twaveY[i] = 35.5 - math.Sin(t*2.0*math.Pi)*11.5
\t}

\tfor y := 0; y < size; y++ {
\t\tfor x := 0; x < size; x++ {
\t\t\tpx := float64(x) + 0.5
\t\t\tpy := float64(y) + 0.5

\t\t\t// 1. Внешний корпус ЧРП со скругленными углами
\t\t\tdOuter := roundedRectSDF(px, py, c, c, 29.0, 29.0, 9.0)
\t\t\tif dOuter > 1.0 {
\t\t\t\tcontinue
\t\t\t}

\t\t\talpha := clampU8((1.0 - math.Max(0, dOuter)) * 255.0)
\t\t\tcol := rgba{chassisOuter.r, chassisOuter.g, chassisOuter.b, alpha}

\t\t\t// 2. Металлическая рамка корпуса (2px)
\t\t\tif dOuter <= 0 && dOuter >= -2.4 {
\t\t\t\tcol = blend(col, rgba{chassisBevel.r, chassisBevel.g, chassisBevel.b, 215})
\t\t\t}

\t\t\t// 3. Верхняя индикаторная панель (статус ЧРП)
\t\t\tif py >= 9.0 && py <= 13.0 && px >= 12.0 && px <= 34.0 {
\t\t\t\tcol = blend(col, rgba{accentBar.r, accentBar.g, accentBar.b, 220})
\t\t\t}
\t\t\t// Индикатор RUN (справа вверху)
\t\t\tdLed := math.Hypot(px-49.0, py-11.0)
\t\t\tif dLed <= 3.0 {
\t\t\t\tla := clampU8((3.0 - dLed) / 1.0 * 255.0)
\t\t\t\tcol = blend(col, rgba{ledGreen.r, ledGreen.g, ledGreen.b, la})
\t\t\t}

\t\t\t// 4. Экран осциллограммы / частотного индикатора
\t\t\tdScreen := roundedRectSDF(px, py, 32.0, 35.5, 22.0, 17.5, 4.0)
\t\t\tif dScreen <= 0.5 {
\t\t\t\tsa := clampU8((0.5 - math.Max(-0.5, dScreen)) * 255.0)
\t\t\t\tcol = blend(col, rgba{screenBg.r, screenBg.g, screenBg.b, sa})

\t\t\t\t// Тонкая сетка внутри экрана
\t\t\t\tif dScreen < -1.0 {
\t\t\t\t\tif math.Abs(py-35.5) < 0.55 || math.Abs(px-32.0) < 0.55 ||
\t\t\t\t\t\tmath.Abs(px-21.0) < 0.45 || math.Abs(px-43.0) < 0.45 {
\t\t\t\t\t\tcol = blend(col, gridCol)
\t\t\t\t\t}
\t\t\t\t}

\t\t\t\t// 5. Бирюзовая/голубая синусоида частоты с мягким свечением
\t\t\t\tminDist := 1e9
\t\t\t\tfor i := 0; i < waveSamples-1; i++ {
\t\t\t\t\td := distToSegment(px, py, waveX[i], waveY[i], waveX[i+1], waveY[i+1])
\t\t\t\t\tif d < minDist {
\t\t\t\t\t\tminDist = d
\t\t\t\t\t}
\t\t\t\t}

\t\t\t\tif minDist < 5.5 {
\t\t\t\t\tglow := math.Exp(-(minDist * minDist) / 7.5)
\t\t\t\t\tcol = blend(col, rgba{6, 182, 212, clampU8(glow * 140.0)})
\t\t\t\t}
\t\t\t\tif minDist < 2.2 {
\t\t\t\t\tcore := math.Max(0, math.Min(1, (2.2-minDist)/1.1))
\t\t\t\t\tcol = blend(col, rgba{56, 232, 248, clampU8(core * 255.0)})
\t\t\t\t}
\t\t\t} else if dScreen <= 1.6 {
\t\t\t\t// Рамка вокруг дисплея
\t\t\t\tcol = blend(col, rgba{45, 66, 94, 200})
\t\t\t}

\t\t\t// 6. Нижняя декоративная клеммная полоска (RS-485)
\t\t\tif py >= 55.5 && py <= 57.5 {
\t\t\t\tif (px >= 16 && px <= 22) || (px >= 29 && px <= 35) || (px >= 42 && px <= 48) {
\t\t\t\t\tcol = blend(col, rgba{71, 85, 105, 220})
\t\t\t\t}
\t\t\t}

\t\t\tbuf[y*size+x] = col
\t\t}
\t}
\treturn buf
}

func distToSegment(px, py, x1, y1, x2, y2 float64) float64 {
\tdx := x2 - x1
\tdy := y2 - y1
\tl2 := dx*dx + dy*dy
\tif l2 == 0 {
\t\treturn math.Hypot(px-x1, py-y1)
\t}
\tt := ((px-x1)*dx + (py-y1)*dy) / l2
\tif t < 0 {
\t\tt = 0
\t} else if t > 1 {
\t\tt = 1
\t}
\tprojX := x1 + t*dx
\tprojY := y1 + t*dy
\treturn math.Hypot(px-projX, py-projY)
}

// encodeICO упаковывает RGBA-буфер в стандартный 32-битный Windows ICO (DIB без сжатия).
func encodeICO(size int, pixels []rgba) ([]byte, error) {
\txorSize := size * size * 4
\tandRowBytes := ((size + 31) / 32) * 4
\tandSize := andRowBytes * size
\tdibSize := 40 + xorSize + andSize

\tvar out bytes.Buffer
\t// ICONDIR (6 байт)
\t_ = binary.Write(&out, binary.LittleEndian, uint16(0)) // Reserved
\t_ = binary.Write(&out, binary.LittleEndian, uint16(1)) // Type = 1 (ICO)
\t_ = binary.Write(&out, binary.LittleEndian, uint16(1)) // Count = 1

\t// ICONDIRENTRY (16 байт)
\twh := uint8(size)
\tif size >= 256 {
\t\twh = 0
\t}
\tout.WriteByte(wh)                                              // Width
\tout.WriteByte(wh)                                              // Height
\tout.WriteByte(0)                                               // ColorCount
\tout.WriteByte(0)                                               // Reserved
\t_ = binary.Write(&out, binary.LittleEndian, uint16(1))         // Planes
\t_ = binary.Write(&out, binary.LittleEndian, uint16(32))        // BitCount
\t_ = binary.Write(&out, binary.LittleEndian, uint32(dibSize))   // BytesInRes
\t_ = binary.Write(&out, binary.LittleEndian, uint32(6+16))      // ImageOffset

\t// BITMAPINFOHEADER (40 байт)
\t_ = binary.Write(&out, binary.LittleEndian, uint32(40))        // biSize
\t_ = binary.Write(&out, binary.LittleEndian, int32(size))       // biWidth
\t_ = binary.Write(&out, binary.LittleEndian, int32(size*2))     // biHeight (XOR + AND)
\t_ = binary.Write(&out, binary.LittleEndian, uint16(1))         // biPlanes
\t_ = binary.Write(&out, binary.LittleEndian, uint16(32))        // biBitCount
\t_ = binary.Write(&out, binary.LittleEndian, uint32(0))         // biCompression (BI_RGB)
\t_ = binary.Write(&out, binary.LittleEndian, uint32(xorSize+andSize))
\t_ = binary.Write(&out, binary.LittleEndian, int32(0))          // biXPelsPerMeter
\t_ = binary.Write(&out, binary.LittleEndian, int32(0))          // biYPelsPerMeter
\t_ = binary.Write(&out, binary.LittleEndian, uint32(0))         // biClrUsed
\t_ = binary.Write(&out, binary.LittleEndian, uint32(0))         // biClrImportant

\t// XOR-маска (BGRA, снизу вверх по стандарту BMP/ICO)
\tfor y := size - 1; y >= 0; y-- {
\t\tfor x := 0; x < size; x++ {
\t\t\tp := pixels[y*size+x]
\t\t\tout.WriteByte(p.b)
\t\t\tout.WriteByte(p.g)
\t\t\tout.WriteByte(p.r)
\t\t\tout.WriteByte(p.a)
\t\t}
\t}

\t// AND-маска (1 бит на пиксель, снизу вверх; 1 = прозрачный)
\tandRow := make([]byte, andRowBytes)
\tfor y := size - 1; y >= 0; y-- {
\t\tfor i := range andRow {
\t\t\tandRow[i] = 0
\t\t}
\t\tfor x := 0; x < size; x++ {
\t\t\tif pixels[y*size+x].a == 0 {
\t\t\t\tandRow[x/8] |= 1 << (7 - uint(x%8))
\t\t\t}
\t\t}
\t\tout.Write(andRow)
\t}

\treturn out.Bytes(), nil
}
`;
