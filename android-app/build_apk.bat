@echo off
chcp 65001 >nul
setlocal

echo ============================================================
echo   Modbus VFD ^& Sensor Lab — Сборка Android APK (Kotlin)
echo ============================================================
echo.

where gradle >nul 2>nul
if %errorlevel%==0 (
    echo [1/2] Найден локальный Gradle. Запускаю сборку debug APK...
    call gradle assembleDebug
    goto :check_apk
)

if exist "gradlew.bat" (
    echo [1/2] Запускаю Gradle Wrapper (gradlew.bat assembleDebug)...
    call gradlew.bat assembleDebug
    goto :check_apk
)

echo [INFO] Локальный gradle / gradlew.bat не найден в PATH.
echo.
echo Как собрать APK двумя простыми способами:
echo   Способ 1 (Android Studio / Kotlin):
echo     1. Откройте эту папку в Android Studio (File -^> Open).
echo     2. Дождитесь синхронизации Gradle.
echo     3. Нажмите Build -^> Build Bundle(s) / APK(s) -^> Build APK(s).
echo.
echo   Способ 2 (Автосборка в облаке GitHub без Android Studio):
echo     1. Загрузите эту папку в репозиторий GitHub.
echo     2. Откройте вкладку Actions -^> Build Android APK -^> Run workflow.
echo     3. Через 2-3 минуты скачайте готовый ModbusVfdSensorLab.apk из Artifacts.
echo.
pause
exit /b 1

:check_apk
if %errorlevel% neq 0 (
    echo.
    echo [ОШИБКА] Сборка завершилась с ошибкой. Проверьте Android SDK / JDK 17.
    pause
    exit /b 1
)

if exist "app\build\outputs\apk\debug\app-debug.apk" (
    copy /Y "app\build\outputs\apk\debug\app-debug.apk" "ModbusVfdSensorLab.apk" >nul
    echo.
    echo [OK] Готово! Файл создан: ModbusVfdSensorLab.apk
    echo Перекиньте его на телефон Android и установите.
) else (
    echo [WARN] APK не найден по стандартному пути app\build\outputs\apk\debug\app-debug.apk
)
echo.
pause
