@echo off
setlocal EnableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"

set "GOPROXY=https://proxy.golang.org,direct"
set "GOSUMDB=sum.golang.org"

echo ============================================================
echo   Сборка Modbus VFD ^& Sensor Lab (Windows x64, без CGO)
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

echo [1/5] Проверка и загрузка зависимостей (go mod tidy)...
go mod tidy
if errorlevel 1 (
    echo [ОШИБКА] Не удалось выполнить go mod tidy.
    goto :fail
)
echo.

echo [2/5] Генерация иконки приложения app.ico...
go run gen_icon.go
if errorlevel 1 (
    echo [ОШИБКА] Не удалось сгенерировать app.ico через gen_icon.go.
    goto :fail
)
echo.

echo [3/5] Встраивание иконки в ресурсы Windows (rsrc)...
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

echo [4/5] Компиляция modbus-vfd-sensor-lab.exe (CGO_ENABLED=0, windowsgui)...
set CGO_ENABLED=0
set GOOS=windows
set GOARCH=amd64
go build -buildvcs=false -trimpath -ldflags="-s -w -H=windowsgui" -o modbus-vfd-sensor-lab.exe .
if errorlevel 1 (
    echo [ОШИБКА] Компиляция завершилась с ошибкой.
    goto :fail
)
echo [OK] Портативный файл готов: %~dp0modbus-vfd-sensor-lab.exe
echo.

echo [5/5] Сборка установщика Windows через Inno Setup (installer.iss)...
set "ISCC_BIN="
for /f "delims=" %%I in ('where ISCC.exe 2^>nul') do if not defined ISCC_BIN set "ISCC_BIN=%%I"
if not defined ISCC_BIN if exist "%ProgramFiles(x86)%\Inno Setup 7\ISCC.exe" set "ISCC_BIN=%ProgramFiles(x86)%\Inno Setup 7\ISCC.exe"
if not defined ISCC_BIN if exist "%ProgramFiles%\Inno Setup 7\ISCC.exe" set "ISCC_BIN=%ProgramFiles%\Inno Setup 7\ISCC.exe"
if not defined ISCC_BIN if exist "%LocalAppData%\Programs\Inno Setup 7\ISCC.exe" set "ISCC_BIN=%LocalAppData%\Programs\Inno Setup 7\ISCC.exe"
if not defined ISCC_BIN if exist "%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe" set "ISCC_BIN=%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe"
if not defined ISCC_BIN if exist "%ProgramFiles%\Inno Setup 6\ISCC.exe" set "ISCC_BIN=%ProgramFiles%\Inno Setup 6\ISCC.exe"
if not defined ISCC_BIN if exist "%LocalAppData%\Programs\Inno Setup 6\ISCC.exe" set "ISCC_BIN=%LocalAppData%\Programs\Inno Setup 6\ISCC.exe"

if defined ISCC_BIN (
    echo [INFO] Найден Inno Setup: !ISCC_BIN!
    "!ISCC_BIN!" "installer.iss"
    if errorlevel 1 (
        echo [ОШИБКА] Не удалось собрать установщик через installer.iss.
        goto :fail
    )
    echo [OK] Установщик создан: %~dp0Output\Modbus-VFD-Sensor-Lab-Setup.exe
) else (
    echo [INFO] Inno Setup 6 (ISCC.exe) не найден — шаг создания инсталлятора пропущен.
    echo Портативный modbus-vfd-sensor-lab.exe уже готов к запуску без установки.
    echo Чтобы собрать установщик Setup.exe, установите Inno Setup 6 ^(https://jrsoftware.org/isinfo.php^)
    echo и запустите build.bat повторно или откройте installer.iss в Inno Setup Compiler.
)

echo.
echo ============================================================
echo   Сборка успешно завершена!
echo   Портативный .exe: %~dp0modbus-vfd-sensor-lab.exe
if defined ISCC_BIN echo   Установщик .exe:  %~dp0Output\Modbus-VFD-Sensor-Lab-Setup.exe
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
