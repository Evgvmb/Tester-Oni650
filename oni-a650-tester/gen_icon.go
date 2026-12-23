//go:build ignore

package main

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"math"
	"os"
)

// Генератор индустриальной иконки app.ico (64x64, 32-bit BGRA DIB).
// Запуск: go run gen_icon.go
func main() {
	const size = 64
	pixels := renderIcon(size)

	icoData, err := encodeICO(size, pixels)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Ошибка кодирования ICO: %v\n", err)
		os.Exit(1)
	}

	if err := os.WriteFile("app.ico", icoData, 0644); err != nil {
		fmt.Fprintf(os.Stderr, "Ошибка записи app.ico: %v\n", err)
		os.Exit(1)
	}

	fmt.Println("[OK] Иконка app.ico (64x64) успешно создана.")
}

type rgba struct {
	r, g, b, a uint8
}

func blend(dst, src rgba) rgba {
	sa := float64(src.a) / 255.0
	da := float64(dst.a) / 255.0
	outA := sa + da*(1-sa)
	if outA <= 0 {
		return rgba{}
	}
	r := (float64(src.r)*sa + float64(dst.r)*da*(1-sa)) / outA
	g := (float64(src.g)*sa + float64(dst.g)*da*(1-sa)) / outA
	b := (float64(src.b)*sa + float64(dst.b)*da*(1-sa)) / outA
	return rgba{
		r: clampU8(r),
		g: clampU8(g),
		b: clampU8(b),
		a: clampU8(outA * 255.0),
	}
}

func clampU8(v float64) uint8 {
	if v < 0 {
		return 0
	}
	if v > 255 {
		return 255
	}
	return uint8(math.Round(v))
}

func roundedRectSDF(px, py, cx, cy, hw, hh, radius float64) float64 {
	dx := math.Abs(px-cx) - (hw - radius)
	dy := math.Abs(py-cy) - (hh - radius)
	outside := math.Hypot(math.Max(dx, 0), math.Max(dy, 0))
	inside := math.Min(math.Max(dx, dy), 0)
	return outside + inside - radius
}

func renderIcon(size int) []rgba {
	buf := make([]rgba, size*size)
	s := float64(size)
	c := s / 2.0

	// Палитра индустриального ЧРП
	chassisOuter := rgba{20, 30, 46, 255}  // #141E2E
	chassisBevel := rgba{56, 75, 102, 255} // #384B66
	screenBg := rgba{8, 13, 22, 255}       // #080D16
	gridCol := rgba{24, 40, 62, 255}       // #18283E
	ledGreen := rgba{16, 185, 129, 255}    // #10B981
	accentBar := rgba{14, 165, 233, 255}   // #0EA5E9

	// Предвычисляем точки синусоиды внутри экрана ЧРП
	const waveSamples = 180
	waveX := make([]float64, waveSamples)
	waveY := make([]float64, waveSamples)
	for i := 0; i < waveSamples; i++ {
		t := float64(i) / float64(waveSamples-1)
		waveX[i] = 13.0 + t*38.0
		// Полтора периода синусоиды с плавным входом/выходом
		waveY[i] = 35.5 - math.Sin(t*2.0*math.Pi)*11.5
	}

	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			px := float64(x) + 0.5
			py := float64(y) + 0.5

			// 1. Внешний корпус ЧРП со скругленными углами
			dOuter := roundedRectSDF(px, py, c, c, 29.0, 29.0, 9.0)
			if dOuter > 1.0 {
				continue
			}

			alpha := clampU8((1.0 - math.Max(0, dOuter)) * 255.0)
			col := rgba{chassisOuter.r, chassisOuter.g, chassisOuter.b, alpha}

			// 2. Металлическая рамка корпуса (2px)
			if dOuter <= 0 && dOuter >= -2.4 {
				col = blend(col, rgba{chassisBevel.r, chassisBevel.g, chassisBevel.b, 215})
			}

			// 3. Верхняя индикаторная панель (статус ЧРП)
			if py >= 9.0 && py <= 13.0 && px >= 12.0 && px <= 34.0 {
				col = blend(col, rgba{accentBar.r, accentBar.g, accentBar.b, 220})
			}
			// Индикатор RUN (справа вверху)
			dLed := math.Hypot(px-49.0, py-11.0)
			if dLed <= 3.0 {
				la := clampU8((3.0 - dLed) / 1.0 * 255.0)
				col = blend(col, rgba{ledGreen.r, ledGreen.g, ledGreen.b, la})
			}

			// 4. Экран осциллограммы / частотного индикатора
			dScreen := roundedRectSDF(px, py, 32.0, 35.5, 22.0, 17.5, 4.0)
			if dScreen <= 0.5 {
				sa := clampU8((0.5 - math.Max(-0.5, dScreen)) * 255.0)
				col = blend(col, rgba{screenBg.r, screenBg.g, screenBg.b, sa})

				// Тонкая сетка внутри экрана
				if dScreen < -1.0 {
					if math.Abs(py-35.5) < 0.55 || math.Abs(px-32.0) < 0.55 ||
						math.Abs(px-21.0) < 0.45 || math.Abs(px-43.0) < 0.45 {
						col = blend(col, gridCol)
					}
				}

				// 5. Бирюзовая/голубая синусоида частоты с мягким свечением
				minDist := 1e9
				for i := 0; i < waveSamples-1; i++ {
					d := distToSegment(px, py, waveX[i], waveY[i], waveX[i+1], waveY[i+1])
					if d < minDist {
						minDist = d
					}
				}

				if minDist < 5.5 {
					glow := math.Exp(-(minDist * minDist) / 7.5)
					col = blend(col, rgba{6, 182, 212, clampU8(glow * 140.0)})
				}
				if minDist < 2.2 {
					core := math.Max(0, math.Min(1, (2.2-minDist)/1.1))
					col = blend(col, rgba{56, 232, 248, clampU8(core * 255.0)})
				}
			} else if dScreen <= 1.6 {
				// Рамка вокруг дисплея
				col = blend(col, rgba{45, 66, 94, 200})
			}

			// 6. Нижняя декоративная клеммная полоска (RS-485)
			if py >= 55.5 && py <= 57.5 {
				if (px >= 16 && px <= 22) || (px >= 29 && px <= 35) || (px >= 42 && px <= 48) {
					col = blend(col, rgba{71, 85, 105, 220})
				}
			}

			buf[y*size+x] = col
		}
	}
	return buf
}

func distToSegment(px, py, x1, y1, x2, y2 float64) float64 {
	dx := x2 - x1
	dy := y2 - y1
	l2 := dx*dx + dy*dy
	if l2 == 0 {
		return math.Hypot(px-x1, py-y1)
	}
	t := ((px-x1)*dx + (py-y1)*dy) / l2
	if t < 0 {
		t = 0
	} else if t > 1 {
		t = 1
	}
	projX := x1 + t*dx
	projY := y1 + t*dy
	return math.Hypot(px-projX, py-projY)
}

// encodeICO упаковывает RGBA-буфер в стандартный 32-битный Windows ICO (DIB без сжатия).
func encodeICO(size int, pixels []rgba) ([]byte, error) {
	xorSize := size * size * 4
	andRowBytes := ((size + 31) / 32) * 4
	andSize := andRowBytes * size
	dibSize := 40 + xorSize + andSize

	var out bytes.Buffer
	// ICONDIR (6 байт)
	_ = binary.Write(&out, binary.LittleEndian, uint16(0)) // Reserved
	_ = binary.Write(&out, binary.LittleEndian, uint16(1)) // Type = 1 (ICO)
	_ = binary.Write(&out, binary.LittleEndian, uint16(1)) // Count = 1

	// ICONDIRENTRY (16 байт)
	wh := uint8(size)
	if size >= 256 {
		wh = 0
	}
	out.WriteByte(wh)                                              // Width
	out.WriteByte(wh)                                              // Height
	out.WriteByte(0)                                               // ColorCount
	out.WriteByte(0)                                               // Reserved
	_ = binary.Write(&out, binary.LittleEndian, uint16(1))         // Planes
	_ = binary.Write(&out, binary.LittleEndian, uint16(32))        // BitCount
	_ = binary.Write(&out, binary.LittleEndian, uint32(dibSize))   // BytesInRes
	_ = binary.Write(&out, binary.LittleEndian, uint32(6+16))      // ImageOffset

	// BITMAPINFOHEADER (40 байт)
	_ = binary.Write(&out, binary.LittleEndian, uint32(40))        // biSize
	_ = binary.Write(&out, binary.LittleEndian, int32(size))       // biWidth
	_ = binary.Write(&out, binary.LittleEndian, int32(size*2))     // biHeight (XOR + AND)
	_ = binary.Write(&out, binary.LittleEndian, uint16(1))         // biPlanes
	_ = binary.Write(&out, binary.LittleEndian, uint16(32))        // biBitCount
	_ = binary.Write(&out, binary.LittleEndian, uint32(0))         // biCompression (BI_RGB)
	_ = binary.Write(&out, binary.LittleEndian, uint32(xorSize+andSize))
	_ = binary.Write(&out, binary.LittleEndian, int32(0))          // biXPelsPerMeter
	_ = binary.Write(&out, binary.LittleEndian, int32(0))          // biYPelsPerMeter
	_ = binary.Write(&out, binary.LittleEndian, uint32(0))         // biClrUsed
	_ = binary.Write(&out, binary.LittleEndian, uint32(0))         // biClrImportant

	// XOR-маска (BGRA, снизу вверх по стандарту BMP/ICO)
	for y := size - 1; y >= 0; y-- {
		for x := 0; x < size; x++ {
			p := pixels[y*size+x]
			out.WriteByte(p.b)
			out.WriteByte(p.g)
			out.WriteByte(p.r)
			out.WriteByte(p.a)
		}
	}

	// AND-маска (1 бит на пиксель, снизу вверх; 1 = прозрачный)
	andRow := make([]byte, andRowBytes)
	for y := size - 1; y >= 0; y-- {
		for i := range andRow {
			andRow[i] = 0
		}
		for x := 0; x < size; x++ {
			if pixels[y*size+x].a == 0 {
				andRow[x/8] |= 1 << (7 - uint(x%8))
			}
		}
		out.Write(andRow)
	}

	return out.Bytes(), nil
}
