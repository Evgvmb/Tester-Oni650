export const EMBEDDED_INDEX_HTML_CONTENT = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>ONI A650 Modbus Tester</title>
<style>
  :root {
    --bg: #0b1018;
    --panel: #121a26;
    --panel-alt: #0f1621;
    --border: #223045;
    --border-strong: #324766;
    --text: #e6edf6;
    --muted: #8fa3bd;
    --cyan: #22d3ee;
    --cyan-dim: #0e7490;
    --green: #16a34a;
    --green-hover: #15803d;
    --red: #dc2626;
    --red-hover: #b91c1c;
    --amber: #f59e0b;
    --mono: "Cascadia Mono", "Consolas", "Courier New", monospace;
    --sans: "Segoe UI", system-ui, -apple-system, sans-serif;
  }

  * { box-sizing: border-box; margin: 0; padding: 0; }

  html, body {
    height: 100%;
    background: var(--bg);
    color: var(--text);
    font-family: var(--sans);
    font-size: 13px;
    line-height: 1.4;
    overflow: hidden;
  }

  .app {
    display: grid;
    grid-template-rows: 46px 1fr;
    height: 100vh;
  }

  /* Верхняя панель состояния */
  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 16px;
    background: var(--panel);
    border-bottom: 1px solid var(--border);
  }

  .brand {
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.01em;
    color: #f8fafc;
  }

  .conn-status {
    display: flex;
    align-items: center;
    gap: 10px;
    font-family: var(--mono);
    font-size: 12px;
    color: var(--muted);
  }

  .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: #64748b;
    display: inline-block;
  }
  .dot.on { background: #22c55e; }
  .status-text.on { color: #86efac; font-weight: 600; }

  .top-tabs {
    display: flex;
    align-items: center;
    gap: 18px;
  }

  .tab-link {
    background: transparent;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    color: var(--muted);
    font-size: 13px;
    font-weight: 600;
    padding: 12px 2px 10px;
  }
  .tab-link:hover { background: transparent; color: var(--text); }
  .tab-link.active { color: #f8fafc; border-bottom-color: var(--cyan); }

  /* Основная двухколоночная сетка */
  .workspace {
    display: grid;
    grid-template-columns: 315px 1fr;
    height: 100%;
    overflow: hidden;
  }

  .hidden { display: none !important; }

  /* Отдельный экран сканера */
  .scanner-screen {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 16px;
    height: 100%;
    overflow: hidden;
  }

  .seg-group {
    display: inline-flex;
    background: #080d14;
    border: 1px solid var(--border);
    border-radius: 5px;
    padding: 2px;
    gap: 2px;
  }

  .seg-btn {
    background: transparent;
    border: none;
    border-radius: 4px;
    padding: 5px 12px;
    font-size: 12px;
    color: var(--muted);
  }
  .seg-btn:hover { background: #141f30; color: var(--text); }
  .seg-btn.active { background: #1d2d44; color: #f8fafc; }

  .scan-bar {
    display: grid;
    grid-template-columns: 165px 115px 115px 1fr auto;
    gap: 8px;
    align-items: end;
  }

  .preset-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    margin-top: 8px;
  }

  .preset-btn {
    background: #131e2e;
    border: 1px solid var(--border);
    color: #93c5fd;
    font-size: 11px;
    padding: 4px 8px;
    font-weight: 500;
  }
  .preset-btn:hover { background: #1a2a40; border-color: var(--border-strong); color: #e0f2fe; }

  .progress-wrap {
    height: 5px;
    background: #070b12;
    border-radius: 3px;
    overflow: hidden;
    margin-top: 8px;
    border: 1px solid var(--border);
  }
  .progress-fill {
    height: 100%;
    width: 0%;
    background: var(--cyan);
    transition: width 0.15s ease;
  }

  .table-wrap {
    flex: 1;
    overflow-y: auto;
    background: #070b12;
    border: 1px solid var(--border);
    border-radius: 5px;
  }

  table.scan-table {
    width: 100%;
    border-collapse: collapse;
    font-family: var(--mono);
    font-size: 12px;
  }
  table.scan-table th {
    position: sticky;
    top: 0;
    background: #101826;
    color: var(--muted);
    font-family: var(--sans);
    font-size: 11px;
    font-weight: 600;
    text-align: left;
    padding: 7px 10px;
    border-bottom: 1px solid var(--border);
  }
  table.scan-table td {
    padding: 6px 10px;
    border-bottom: 1px solid #131c2b;
    font-variant-numeric: tabular-nums;
  }
  table.scan-table tr:hover td { background: #0f1726; }
  table.scan-table tr.changed td { background: rgba(245, 158, 11, 0.12); }
  .diff-val { color: #fbbf24; font-weight: 600; }
  .empty-state {
    padding: 28px 16px;
    text-align: center;
    color: var(--muted);
    font-family: var(--sans);
    font-size: 12.5px;
  }

  .sidebar {
    background: var(--panel-alt);
    border-right: 1px solid var(--border);
    padding: 12px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .main {
    display: grid;
    grid-template-rows: auto auto 1fr;
    gap: 10px;
    padding: 12px;
    overflow: hidden;
  }

  .section {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 10px 12px;
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 8px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--border);
  }

  .section-title {
    font-size: 12px;
    font-weight: 600;
    color: #cbd5e1;
    letter-spacing: 0.02em;
  }

  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .grid-3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; }
  .row { display: flex; gap: 6px; align-items: center; }

  label {
    display: block;
    font-size: 11px;
    color: var(--muted);
    margin-bottom: 3px;
  }

  input, select {
    width: 100%;
    background: #0a0f17;
    color: var(--text);
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    padding: 5px 7px;
    font-family: var(--mono);
    font-size: 12px;
    outline: none;
  }
  input:focus, select:focus {
    border-color: var(--cyan);
  }

  button {
    cursor: pointer;
    border: 1px solid var(--border-strong);
    border-radius: 5px;
    background: #1b283b;
    color: #f1f5f9;
    font-family: var(--sans);
    font-size: 12px;
    font-weight: 600;
    padding: 6px 10px;
    transition: background 0.12s, border-color 0.12s, transform 0.06s;
    white-space: nowrap;
  }
  button:hover { background: #25364f; border-color: #4b6589; }
  button:active { transform: translateY(1px); }
  button:disabled { opacity: 0.45; cursor: not-allowed; }

  .btn-primary {
    background: #0284c7;
    border-color: #0ea5e9;
    color: #fff;
  }
  .btn-primary:hover { background: #0369a1; }

  .btn-danger-outline {
    background: #2a1215;
    border-color: #7f1d1d;
    color: #fecaca;
  }
  .btn-danger-outline:hover { background: #450a0a; }

  .btn-start {
    background: var(--green);
    border-color: #22c55e;
    color: #ffffff;
    font-size: 16px;
    font-weight: 700;
    padding: 14px 16px;
    letter-spacing: 0.04em;
  }
  .btn-start:hover { background: var(--green-hover); }

  .btn-stop {
    background: var(--red);
    border-color: #ef4444;
    color: #ffffff;
    font-size: 16px;
    font-weight: 700;
    padding: 14px 16px;
    letter-spacing: 0.04em;
  }
  .btn-stop:hover { background: var(--red-hover); }

  /* Блок HMI управления */
  .hmi-top {
    display: grid;
    grid-template-columns: 1.15fr 1fr;
    gap: 10px;
  }

  .freq-display {
    background: #070b12;
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    padding: 10px 14px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }

  .freq-label {
    font-size: 11px;
    color: var(--muted);
  }

  .freq-value {
    font-family: var(--mono);
    font-size: 36px;
    font-weight: 700;
    color: var(--cyan);
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.02em;
    margin: 2px 0 6px;
  }
  .freq-unit {
    font-size: 16px;
    color: #7dd3fc;
    margin-left: 6px;
    font-weight: 500;
  }

  .switch-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    cursor: pointer;
    font-size: 12px;
    color: var(--text);
    user-select: none;
  }
  .switch-label input { width: auto; accent-color: #06b6d4; }

  .diag-bar {
    margin-top: 8px;
    padding: 7px 10px;
    border-radius: 4px;
    background: #0a0f17;
    border: 1px solid var(--border);
    font-family: var(--mono);
    font-size: 12px;
    color: var(--muted);
    min-height: 32px;
    display: flex;
    align-items: center;
  }
  .diag-bar.ok { border-color: #166534; background: #071b10; color: #86efac; }
  .diag-bar.err { border-color: #991b1b; background: #20090b; color: #fca5a5; }

  /* Ручной запрос */
  .raw-grid {
    display: grid;
    grid-template-columns: 165px 120px 1fr auto;
    gap: 8px;
    align-items: end;
  }

  .raw-result {
    margin-top: 6px;
    font-family: var(--mono);
    font-size: 11.5px;
    color: #93c5fd;
    min-height: 18px;
  }
  .raw-result.err { color: #fca5a5; }

  /* Сниффер */
  .sniffer {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    min-height: 150px;
  }

  .log-box {
    flex: 1;
    background: #06090f;
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 8px;
    overflow-y: auto;
    font-family: var(--mono);
    font-size: 12px;
    line-height: 1.5;
    user-select: text;
  }

  .log-line { white-space: pre-wrap; word-break: break-all; }
  .log-ts { color: #64748b; }
  .log-tx { color: #38bdf8; }
  .log-rx { color: #4ade80; }
  .log-err { color: #f87171; background: rgba(127, 29, 29, 0.22); padding: 1px 4px; border-radius: 3px; }
  .log-info { color: #cbd5e1; }

  .subblock {
    padding-top: 6px;
    margin-top: 6px;
    border-top: 1px dashed var(--border);
  }
  .hint {
    font-size: 10.5px;
    color: #64748b;
    margin-top: 4px;
  }
</style>
</head>
<body>
<div class="app">
  <header class="topbar">
    <div class="brand">ONI A650 Modbus Tester</div>
    <nav class="top-tabs">
      <button id="tabHmi" class="tab-link active">Управление ЧРП</button>
      <button id="tabScanner" class="tab-link">Сканер Modbus</button>
    </nav>
    <div class="conn-status">
      <span id="statusDot" class="dot"></span>
      <span id="statusText" class="status-text">Отключено</span>
    </div>
  </header>

  <div id="screenHmi" class="workspace">
    <!-- Левая колонка: Настройки COM и Карта регистров -->
    <aside class="sidebar">
      <section class="section">
        <div class="section-head">
          <span class="section-title">Подключение RS-485 (Modbus RTU)</span>
          <button id="btnRefreshPorts" title="Обновить список COM-портов">Обновить</button>
        </div>

        <div style="margin-bottom: 7px;">
          <label for="portSelect">COM-порт (список или ручной ввод)</label>
          <div class="row">
            <select id="portSelect" style="flex: 1;"></select>
            <input id="portManual" type="text" placeholder="COM3" style="width: 92px;" />
          </div>
        </div>

        <div class="grid-2" style="margin-bottom: 7px;">
          <div>
            <label for="baudRate">Скорость (бод)</label>
            <select id="baudRate">
              <option value="4800">4800</option>
              <option value="9600" selected>9600</option>
              <option value="19200">19200</option>
              <option value="38400">38400</option>
              <option value="57600">57600</option>
              <option value="115200">115200</option>
            </select>
          </div>
          <div>
            <label for="parity">Четность</label>
            <select id="parity">
              <option value="N">None (N)</option>
              <option value="E">Even (E)</option>
              <option value="O">Odd (O)</option>
            </select>
          </div>
        </div>

        <div class="grid-3" style="margin-bottom: 7px;">
          <div>
            <label for="stopBits">Стоп-бит</label>
            <select id="stopBits">
              <option value="1">1</option>
              <option value="2">2</option>
            </select>
          </div>
          <div>
            <label for="dataBits">Биты</label>
            <select id="dataBits">
              <option value="8" selected>8</option>
            </select>
          </div>
          <div>
            <label for="slaveId">Slave ID</label>
            <input id="slaveId" type="number" min="1" max="247" value="1" />
          </div>
        </div>

        <div style="margin-bottom: 9px;">
          <label for="timeoutMs">Таймаут ответа (мс)</label>
          <input id="timeoutMs" type="number" min="50" max="10000" step="50" value="500" />
        </div>

        <button id="btnConnect" class="btn-primary" style="width: 100%; padding: 8px;">Подключиться</button>
      </section>

      <section class="section">
        <div class="section-head">
          <span class="section-title">Карта регистров (HEX / DEC)</span>
          <button id="btnResetRegs" title="Сбросить адреса по умолчанию для ONI A650">Сброс</button>
        </div>

        <div>
          <label for="cmdFunc">Пуск / Стоп — функция</label>
          <select id="cmdFunc">
            <option value="06">FC 0x06 (Write Single Register)</option>
            <option value="05">FC 0x05 (Write Single Coil)</option>
          </select>
        </div>

        <div class="grid-3" style="margin-top: 6px;">
          <div>
            <label for="cmdAddr">Адрес</label>
            <input id="cmdAddr" type="text" value="0x2000" />
          </div>
          <div>
            <label for="cmdStartVal">Пуск</label>
            <input id="cmdStartVal" type="text" value="0x0001" />
          </div>
          <div>
            <label for="cmdStopVal">Стоп</label>
            <input id="cmdStopVal" type="text" value="0x0005" />
          </div>
        </div>

        <div class="subblock">
          <div class="grid-2">
            <div>
              <label for="freqSetAddr">Задание частоты (FC06)</label>
              <input id="freqSetAddr" type="text" value="0x2001" />
            </div>
            <div>
              <label for="freqSetScale">Множитель</label>
              <input id="freqSetScale" type="number" min="1" step="1" value="100" />
            </div>
          </div>
        </div>

        <div class="subblock">
          <div style="margin-bottom: 6px;">
            <label for="freqReadFunc">Чтение частоты — функция</label>
            <select id="freqReadFunc">
              <option value="03">FC 0x03 (Read Holding)</option>
              <option value="04">FC 0x04 (Read Input)</option>
            </select>
          </div>
          <div class="grid-2">
            <div>
              <label for="freqReadAddr">Адрес частоты</label>
              <input id="freqReadAddr" type="text" value="0x3000" />
            </div>
            <div>
              <label for="freqReadScale">Делитель</label>
              <input id="freqReadScale" type="number" min="1" step="1" value="100" />
            </div>
          </div>
        </div>

        <div class="subblock">
          <div class="grid-2">
            <div>
              <label for="statusReadFunc">Статус ЧРП — функция</label>
              <select id="statusReadFunc">
                <option value="03">FC 0x03 (Holding)</option>
                <option value="04">FC 0x04 (Input)</option>
              </select>
            </div>
            <div>
              <label for="statusReadAddr">Адрес статуса</label>
              <input id="statusReadAddr" type="text" value="0x2100" />
            </div>
          </div>
        </div>

        <button id="btnSaveConfig" style="width: 100%; margin-top: 9px;">Сохранить в config.json</button>
        <div class="hint">По умолчанию (ONI A650): 0x2000, 0x2001, 0x2100, 0x3000 (в ПЛК: 0x42000..0x43000). Поддерживается HEX/DEC.</div>
      </section>
    </aside>

    <!-- Правая область: Основной HMI, Ручной запрос, Сниффер -->
    <main class="main">
      <section class="section">
        <div class="section-head">
          <span class="section-title">Управление и диагностика ЧРП</span>
          <button id="btnTestConn" class="btn-primary">ПРОВЕРКА СВЯЗИ</button>
        </div>

        <div class="hmi-top">
          <!-- Табло частоты -->
          <div class="freq-display">
            <div class="row" style="justify-content: space-between;">
              <span class="freq-label">Текущая частота</span>
              <label class="switch-label">
                <input id="autoPoll" type="checkbox" />
                <span>Автоопрос (1 сек)</span>
              </label>
            </div>
            <div class="freq-value">
              <span id="currentFreq">--.--</span><span class="freq-unit">Гц</span>
            </div>
            <div class="row" style="justify-content: space-between;">
              <span id="rawFreqInfo" style="font-family: var(--mono); font-size: 11px; color: var(--muted);">Регистр: —</span>
              <button id="btnReadFreq">СЧИТАТЬ ЧАСТОТУ</button>
            </div>
            <div class="row" style="justify-content: space-between; margin-top: 8px; padding-top: 7px; border-top: 1px solid var(--border);">
              <span id="statusRegInfo" style="font-family: var(--mono); font-size: 11px; color: var(--muted);">Статус (0x2100): —</span>
              <button id="btnReadStatus" style="padding: 3px 8px; font-size: 11px;">Считать статус</button>
            </div>
          </div>

          <!-- Старт / Стоп и задание частоты -->
          <div style="display: flex; flex-direction: column; justify-content: space-between; gap: 8px;">
            <div class="grid-2">
              <button id="btnStart" class="btn-start">СТАРТ</button>
              <button id="btnStop" class="btn-stop">СТОП</button>
            </div>

            <div class="row" style="align-items: flex-end;">
              <div style="flex: 1;">
                <label for="freqInput">Задание частоты (Гц)</label>
                <input id="freqInput" type="number" min="0" max="400" step="0.1" value="25.00" style="font-size: 15px; padding: 7px 8px;" />
              </div>
              <button id="btnWriteFreq" class="btn-primary" style="padding: 9px 12px;">ЗАПИСАТЬ ЧАСТОТУ</button>
            </div>
          </div>
        </div>

        <div id="diagBar" class="diag-bar">Ожидание подключения к COM-порту...</div>
      </section>

      <!-- Ручная отправка произвольного запроса -->
      <section class="section">
        <div class="section-head">
          <span class="section-title">Ручной запрос Modbus RTU (Отладка)</span>
        </div>
        <div class="raw-grid">
          <div>
            <label for="rawFunc">Функция</label>
            <select id="rawFunc">
              <option value="3">FC 03 — Read Holding</option>
              <option value="4">FC 04 — Read Input</option>
              <option value="6">FC 06 — Write Single Reg</option>
              <option value="16">FC 16 — Write Multi Regs</option>
            </select>
          </div>
          <div>
            <label for="rawAddr">Адрес (HEX/DEC)</label>
            <input id="rawAddr" type="text" value="0x3000" />
          </div>
          <div>
            <label id="rawValLabel" for="rawValue">Количество регистров</label>
            <input id="rawValue" type="text" value="1" />
          </div>
          <button id="btnSendRaw" class="btn-primary" style="padding: 6px 14px;">Отправить</button>
        </div>
        <div id="rawResult" class="raw-result"></div>
      </section>

      <!-- Сниффер -->
      <section class="section sniffer">
        <div class="section-head">
          <span class="section-title">Консоль пакетов Modbus RTU (HEX Sniffer)</span>
          <div class="row">
            <button id="btnCopyLog">Копировать лог</button>
            <button id="btnClearLog">Очистить лог</button>
          </div>
        </div>
        <div id="logBox" class="log-box"></div>
      </section>
    </main>
  </div>

  <!-- Отдельный лёгкий экран сканера Modbus -->
  <div id="screenScanner" class="scanner-screen hidden">
    <section class="section">
      <div class="section-head">
        <div class="seg-group">
          <button id="modeRegs" class="seg-btn active">Поиск регистров</button>
          <button id="modeSlaves" class="seg-btn">Поиск Slave ID</button>
        </div>
        <span id="scanMeta" style="font-family: var(--mono); font-size: 11.5px; color: var(--muted);">
          Адаптивное чтение блоками по 8 регистров
        </span>
      </div>

      <!-- Панель поиска регистров -->
      <div id="panelScanRegs">
        <div class="scan-bar">
          <div>
            <label for="scanFunc">Функция</label>
            <select id="scanFunc">
              <option value="3">FC 03 — Holding</option>
              <option value="4">FC 04 — Input</option>
            </select>
          </div>
          <div>
            <label for="scanStart">От адреса</label>
            <input id="scanStart" type="text" value="0x3000" />
          </div>
          <div>
            <label for="scanEnd">До адреса</label>
            <input id="scanEnd" type="text" value="0x301F" />
          </div>
          <div>
            <label style="visibility: hidden;">Фильтр</label>
            <label class="switch-label" style="height: 28px;">
              <input id="scanNonZero" type="checkbox" />
              <span>Только ненулевые</span>
            </label>
          </div>
          <div class="row">
            <button id="btnStartRegScan" class="btn-primary" style="padding: 6px 16px;">Сканировать</button>
            <button id="btnStopScan" class="btn-danger-outline hidden">Стоп</button>
          </div>
        </div>

        <div class="preset-row">
          <span style="font-size: 11px; color: var(--muted);">Пресеты ONI A650:</span>
          <button class="preset-btn" data-s="0x3000" data-e="0x301F">Монитор (0x3000–0x301F)</button>
          <button class="preset-btn" data-s="0x2100" data-e="0x210F">Статус (0x2100–0x210F)</button>
          <button class="preset-btn" data-s="0x2000" data-e="0x200F">Управление (0x2000–0x200F)</button>
          <button class="preset-btn" data-s="0x0000" data-e="0x002F">Базовые P0 (0x0000–0x002F)</button>
          <span style="font-size: 11px; color: #64748b; margin-left: auto;">Повторный скан подсветит изменившиеся значения</span>
        </div>
      </div>

      <!-- Панель поиска Slave ID -->
      <div id="panelScanSlaves" class="hidden">
        <div class="scan-bar" style="grid-template-columns: 110px 110px 150px 1fr auto;">
          <div>
            <label for="slaveStart">Slave ID от</label>
            <input id="slaveStart" type="number" min="1" max="247" value="1" />
          </div>
          <div>
            <label for="slaveEnd">Slave ID до</label>
            <input id="slaveEnd" type="number" min="1" max="247" value="32" />
          </div>
          <div>
            <label for="slaveTestAddr">Пробный адрес</label>
            <input id="slaveTestAddr" type="text" value="0x3000" />
          </div>
          <div style="font-size: 11.5px; color: var(--muted); padding-bottom: 5px;">
            Устройство фиксируется даже при ответе с Exception (значит, ID живой).
          </div>
          <div class="row">
            <button id="btnStartSlaveScan" class="btn-primary" style="padding: 6px 16px;">Найти ЧРП</button>
            <button id="btnStopSlaveScan" class="btn-danger-outline hidden">Стоп</button>
          </div>
        </div>
      </div>

      <div class="progress-wrap">
        <div id="scanProgressFill" class="progress-fill"></div>
      </div>
      <div id="scanStatusLine" style="margin-top: 6px; font-family: var(--mono); font-size: 11.5px; color: var(--muted);">
        Готов к сканированию.
      </div>
    </section>

    <!-- Таблица результатов сканирования -->
    <section class="section" style="flex: 1; display: flex; flex-direction: column; overflow: hidden;">
      <div class="section-head">
        <span id="scanTableTitle" class="section-title">Найденные регистры</span>
        <span id="scanCountInfo" style="font-family: var(--mono); font-size: 11.5px; color: var(--muted);">0 записей</span>
      </div>
      <div id="scanTableWrap" class="table-wrap">
        <div class="empty-state">Нажмите «Сканировать», чтобы найти отвечающие регистры ЧРП.</div>
      </div>
    </section>
  </div>
</div>

<script>
(function () {
  const $ = (id) => document.getElementById(id);

  let connected = false;
  let pollTimer = null;
  let pollBusy = false;
  const logLines = [];

  function setDiag(text, mode) {
    const bar = $("diagBar");
    bar.textContent = text;
    bar.className = "diag-bar" + (mode ? " " + mode : "");
  }

  function updateConnectionUI(isConn, cfg) {
    connected = isConn;
    const dot = $("statusDot");
    const txt = $("statusText");
    const btn = $("btnConnect");
    if (isConn) {
      dot.className = "dot on";
      txt.className = "status-text on";
      txt.textContent = "Подключено: " + cfg.port + " · " + cfg.baudRate + " " + cfg.dataBits + cfg.parity + cfg.stopBits + " · ID " + cfg.slaveId;
      btn.textContent = "Отключиться";
      btn.className = "btn-danger-outline";
    } else {
      dot.className = "dot";
      txt.className = "status-text";
      txt.textContent = "Отключено";
      btn.textContent = "Подключиться";
      btn.className = "btn-primary";
      stopAutoPoll();
    }
  }

  function collectConfig() {
    const manualPort = $("portManual").value.trim();
    const port = manualPort || $("portSelect").value || "COM1";
    return {
      port: port,
      baudRate: parseInt($("baudRate").value, 10) || 9600,
      dataBits: parseInt($("dataBits").value, 10) || 8,
      parity: $("parity").value || "N",
      stopBits: parseInt($("stopBits").value, 10) || 1,
      slaveId: Math.min(247, Math.max(1, parseInt($("slaveId").value, 10) || 1)),
      timeoutMs: Math.max(50, parseInt($("timeoutMs").value, 10) || 500),
      registers: {
        cmdFunc: $("cmdFunc").value,
        cmdAddr: $("cmdAddr").value.trim(),
        cmdStartVal: $("cmdStartVal").value.trim(),
        cmdStopVal: $("cmdStopVal").value.trim(),
        freqSetAddr: $("freqSetAddr").value.trim(),
        freqSetScale: parseFloat($("freqSetScale").value) || 100,
        freqReadFunc: $("freqReadFunc").value,
        freqReadAddr: $("freqReadAddr").value.trim(),
        freqReadScale: parseFloat($("freqReadScale").value) || 100,
        statusReadFunc: $("statusReadFunc").value,
        statusReadAddr: $("statusReadAddr").value.trim()
      }
    };
  }

  function applyConfig(cfg) {
    if (!cfg) return;
    $("portManual").value = cfg.port || "COM1";
    $("baudRate").value = String(cfg.baudRate || 9600);
    $("dataBits").value = String(cfg.dataBits || 8);
    $("parity").value = cfg.parity || "N";
    $("stopBits").value = String(cfg.stopBits || 1);
    $("slaveId").value = String(cfg.slaveId || 1);
    $("timeoutMs").value = String(cfg.timeoutMs || 500);
    if (cfg.registers) {
      $("cmdFunc").value = cfg.registers.cmdFunc || "06";
      $("cmdAddr").value = cfg.registers.cmdAddr || "0x2000";
      $("cmdStartVal").value = cfg.registers.cmdStartVal || "0x0001";
      $("cmdStopVal").value = cfg.registers.cmdStopVal || "0x0005";
      $("freqSetAddr").value = cfg.registers.freqSetAddr || "0x2001";
      $("freqSetScale").value = String(cfg.registers.freqSetScale || 100);
      $("freqReadFunc").value = cfg.registers.freqReadFunc || "03";
      $("freqReadAddr").value = cfg.registers.freqReadAddr || "0x3000";
      $("freqReadScale").value = String(cfg.registers.freqReadScale || 100);
      $("statusReadFunc").value = cfg.registers.statusReadFunc || "03";
      $("statusReadAddr").value = cfg.registers.statusReadAddr || "0x2100";
      $("statusRegInfo").textContent = "Статус (" + (cfg.registers.statusReadAddr || "0x2100") + "): —";
    }
  }

  async function api(path, method, body) {
    const opts = { method: method || "GET", headers: {} };
    if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(path, opts);
    return res.json();
  }

  async function refreshPorts() {
    try {
      const data = await api("/api/ports");
      const sel = $("portSelect");
      const current = $("portManual").value.trim();
      sel.innerHTML = "";
      const ports = data.ports || [];
      if (ports.length === 0) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = "(порты не найдены)";
        sel.appendChild(opt);
      } else {
        ports.forEach((p) => {
          const opt = document.createElement("option");
          opt.value = p;
          opt.textContent = p;
          if (p === current) opt.selected = true;
          sel.appendChild(opt);
        });
        if (!current && ports.length > 0) {
          $("portManual").value = ports[0];
        }
      }
    } catch (e) {
      setDiag("Ошибка обновления портов: " + e.message, "err");
    }
  }

  $("portSelect").addEventListener("change", () => {
    if ($("portSelect").value) {
      $("portManual").value = $("portSelect").value;
    }
  });

  $("btnRefreshPorts").addEventListener("click", refreshPorts);

  $("btnConnect").addEventListener("click", async () => {
    if (connected) {
      await api("/api/disconnect", "POST");
      updateConnectionUI(false, collectConfig());
      setDiag("Порт отключен.", "");
      return;
    }
    const cfg = collectConfig();
    const res = await api("/api/connect", "POST", cfg);
    if (res.connected) {
      updateConnectionUI(true, res.config || cfg);
      setDiag("Порт " + cfg.port + " открыт. Выполните «ПРОВЕРКА СВЯЗИ».", "ok");
    } else {
      setDiag(res.error || "Ошибка подключения", "err");
    }
  });

  $("btnSaveConfig").addEventListener("click", async () => {
    const res = await api("/api/config", "POST", collectConfig());
    if (res.ok) {
      setDiag("Настройки и карта регистров сохранены в config.json.", "ok");
    } else {
      setDiag(res.error || "Ошибка сохранения", "err");
    }
  });

  $("btnResetRegs").addEventListener("click", () => {
    $("cmdFunc").value = "06";
    $("cmdAddr").value = "0x2000";
    $("cmdStartVal").value = "0x0001";
    $("cmdStopVal").value = "0x0005";
    $("freqSetAddr").value = "0x2001";
    $("freqSetScale").value = "100";
    $("freqReadFunc").value = "03";
    $("freqReadAddr").value = "0x3000";
    $("freqReadScale").value = "100";
    $("statusReadFunc").value = "03";
    $("statusReadAddr").value = "0x2100";
    $("statusRegInfo").textContent = "Статус (0x2100): —";
    setDiag("Восстановлена стандартная карта регистров ONI A650 (0x2000, 0x2001, 0x2100, 0x3000). Нажмите «Сохранить».", "");
  });

  function updateStatusUI(statusVal, statusText) {
    const addr = $("statusReadAddr").value.trim() || "0x2100";
    const hex = "0x" + Number(statusVal).toString(16).toUpperCase().padStart(4, "0");
    const el = $("statusRegInfo");
    el.textContent = "Статус (" + addr + "): " + statusText + " (" + hex + ")";
    if (statusVal === 1 || statusVal === 2) {
      el.style.color = "#4ade80";
    } else if (statusVal === 4 || statusVal === 5) {
      el.style.color = "#f87171";
    } else {
      el.style.color = "#cbd5e1";
    }
  }

  $("btnTestConn").addEventListener("click", async () => {
    setDiag("Выполняется проверка связи...", "");
    const res = await api("/api/test", "POST");
    if (res.ok) {
      $("currentFreq").textContent = Number(res.frequency).toFixed(2);
      $("rawFreqInfo").textContent = "Регистр " + ($("freqReadAddr").value.trim() || "0x3000") + ": " + res.rawValue + " (0x" + res.rawValue.toString(16).toUpperCase().padStart(4, "0") + ")";
      let stPart = "";
      if (res.statusOk) {
        updateStatusUI(res.statusValue, res.statusText);
        stPart = ", статус: " + res.statusText;
      }
      setDiag("Связь ОК (время ответа: " + res.latencyMs + " мс, частота: " + Number(res.frequency).toFixed(2) + " Гц" + stPart + ")", "ok");
    } else {
      setDiag("Ошибка связи: " + (res.error || "нет ответа"), "err");
    }
  });

  async function readFrequencyOnce(silentOk) {
    if (pollBusy) return;
    pollBusy = true;
    try {
      const res = await api("/api/freq/read", "GET");
      if (res.ok) {
        $("currentFreq").textContent = Number(res.frequency).toFixed(2);
        $("rawFreqInfo").textContent = "Регистр " + ($("freqReadAddr").value.trim() || "0x3000") + ": " + res.rawValue + " (0x" + res.rawValue.toString(16).toUpperCase().padStart(4, "0") + ")";
        let stPart = "";
        if (res.statusOk) {
          updateStatusUI(res.statusValue, res.statusText);
          stPart = ", статус: " + res.statusText;
        }
        if (!silentOk) {
          setDiag("Частота считана: " + Number(res.frequency).toFixed(2) + " Гц" + stPart + " (" + res.latencyMs + " мс)", "ok");
        }
      } else {
        setDiag("Ошибка чтения частоты: " + (res.error || ""), "err");
      }
    } finally {
      pollBusy = false;
    }
  }

  $("btnReadFreq").addEventListener("click", () => readFrequencyOnce(false));

  $("btnReadStatus").addEventListener("click", async () => {
    const res = await api("/api/status/read", "GET");
    if (res.ok) {
      updateStatusUI(res.statusValue, res.statusText);
      const hex = "0x" + Number(res.statusValue).toString(16).toUpperCase().padStart(4, "0");
      setDiag("Статус ЧРП (" + ($("statusReadAddr").value.trim() || "0x2100") + "): " + res.statusText + " (" + hex + ", " + res.latencyMs + " мс)", res.statusValue === 4 || res.statusValue === 5 ? "err" : "ok");
    } else {
      setDiag("Ошибка чтения статуса: " + (res.error || ""), "err");
    }
  });

  function stopAutoPoll() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    $("autoPoll").checked = false;
  }

  $("autoPoll").addEventListener("change", () => {
    if ($("autoPoll").checked) {
      if (!connected) {
        $("autoPoll").checked = false;
        setDiag("Сначала подключитесь к COM-порту.", "err");
        return;
      }
      readFrequencyOnce(true);
      pollTimer = setInterval(() => {
        if (connected) readFrequencyOnce(true);
      }, 1000);
    } else {
      stopAutoPoll();
    }
  });

  $("btnStart").addEventListener("click", async () => {
    const res = await api("/api/command", "POST", { action: "start" });
    if (res.ok) {
      setDiag("Команда СТАРТ (ПУСК ВПЕРЕД) отправлена (" + res.latencyMs + " мс).", "ok");
    } else {
      setDiag("Ошибка команды СТАРТ: " + (res.error || ""), "err");
    }
  });

  $("btnStop").addEventListener("click", async () => {
    const res = await api("/api/command", "POST", { action: "stop" });
    if (res.ok) {
      setDiag("Команда СТОП отправлена (" + res.latencyMs + " мс).", "ok");
    } else {
      setDiag("Ошибка команды СТОП: " + (res.error || ""), "err");
    }
  });

  $("btnWriteFreq").addEventListener("click", async () => {
    const freq = parseFloat($("freqInput").value);
    if (isNaN(freq) || freq < 0) {
      setDiag("Введите корректную частоту >= 0 Гц.", "err");
      return;
    }
    const res = await api("/api/freq/write", "POST", { frequency: freq });
    if (res.ok) {
      setDiag("Задана частота " + freq.toFixed(2) + " Гц (raw=" + res.rawValue + ", " + res.latencyMs + " мс).", "ok");
    } else {
      setDiag("Ошибка записи частоты: " + (res.error || ""), "err");
    }
  });

  $("rawFunc").addEventListener("change", () => {
    const fc = $("rawFunc").value;
    const lbl = $("rawValLabel");
    const inp = $("rawValue");
    if (fc === "3" || fc === "4") {
      lbl.textContent = "Количество регистров (1..125)";
      inp.value = "1";
    } else if (fc === "6") {
      lbl.textContent = "Значение регистра (HEX/DEC)";
      inp.value = "0x0001";
    } else {
      lbl.textContent = "Значения через запятую (HEX/DEC)";
      inp.value = "0x0001, 2500";
    }
  });

  $("btnSendRaw").addEventListener("click", async () => {
    const out = $("rawResult");
    out.className = "raw-result";
    out.textContent = "Отправка...";
    const res = await api("/api/raw", "POST", {
      funcCode: parseInt($("rawFunc").value, 10),
      address: $("rawAddr").value.trim(),
      value: $("rawValue").value.trim()
    });
    if (res.ok) {
      out.textContent = "Ответ (" + res.latencyMs + " мс): " + res.summary;
    } else {
      out.className = "raw-result err";
      out.textContent = res.error || "Ошибка запроса";
    }
  });

  // Сниффер SSE
  function appendLog(entry) {
    const box = $("logBox");
    const div = document.createElement("div");
    div.className = "log-line";

    let prefix = "";
    let cls = "log-info";
    if (entry.kind === "TX") { prefix = "TX -> "; cls = "log-tx"; }
    else if (entry.kind === "RX") { prefix = "RX <- "; cls = "log-rx"; }
    else if (entry.kind === "ERR") { prefix = "ERR ! "; cls = "log-err"; }
    else { prefix = "INF : "; cls = "log-info"; }

    const plain = "[" + entry.timestamp + "] " + prefix + entry.text;
    logLines.push(plain);
    if (logLines.length > 600) logLines.shift();

    const tsSpan = document.createElement("span");
    tsSpan.className = "log-ts";
    tsSpan.textContent = "[" + entry.timestamp + "] ";

    const msgSpan = document.createElement("span");
    msgSpan.className = cls;
    msgSpan.textContent = prefix + entry.text;

    div.appendChild(tsSpan);
    div.appendChild(msgSpan);
    box.appendChild(div);

    while (box.childNodes.length > 600) {
      box.removeChild(box.firstChild);
    }
    box.scrollTop = box.scrollHeight;
  }

  function startLogStream() {
    const es = new EventSource("/api/logs/stream");
    es.onmessage = (ev) => {
      try {
        appendLog(JSON.parse(ev.data));
      } catch (_) {}
    };
  }

  $("btnClearLog").addEventListener("click", async () => {
    await api("/api/logs/clear", "POST");
    $("logBox").innerHTML = "";
    logLines.length = 0;
  });

  $("btnCopyLog").addEventListener("click", async () => {
    const text = logLines.join("\\n");
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    const btn = $("btnCopyLog");
    const prev = btn.textContent;
    btn.textContent = "Скопировано";
    setTimeout(() => { btn.textContent = prev; }, 1200);
  });

  // --- Переключение экранов и логика сканера Modbus ---
  let scanMode = "registers";
  let scanPollTimer = null;
  let lastScanState = { regResults: [], slaveResults: [] };

  function switchScreen(name) {
    const isHmi = name === "hmi";
    $("screenHmi").classList.toggle("hidden", !isHmi);
    $("screenScanner").classList.toggle("hidden", isHmi);
    $("tabHmi").classList.toggle("active", isHmi);
    $("tabScanner").classList.toggle("active", !isHmi);
  }

  $("tabHmi").addEventListener("click", () => switchScreen("hmi"));
  $("tabScanner").addEventListener("click", () => switchScreen("scanner"));

  function setScanMode(mode) {
    scanMode = mode;
    const isRegs = mode === "registers";
    $("modeRegs").classList.toggle("active", isRegs);
    $("modeSlaves").classList.toggle("active", !isRegs);
    $("panelScanRegs").classList.toggle("hidden", !isRegs);
    $("panelScanSlaves").classList.toggle("hidden", isRegs);
    $("scanMeta").textContent = isRegs
      ? "Адаптивное чтение блоками по 8 регистров"
      : "Быстрый опрос шины RS-485 (таймаут до 180 мс)";
    $("scanTableTitle").textContent = isRegs ? "Найденные регистры" : "Найденные устройства (Slave ID)";
    renderScanTable(lastScanState);
  }

  $("modeRegs").addEventListener("click", () => setScanMode("registers"));
  $("modeSlaves").addEventListener("click", () => setScanMode("slaves"));

  document.querySelectorAll(".preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("scanStart").value = btn.getAttribute("data-s");
      $("scanEnd").value = btn.getAttribute("data-e");
    });
  });

  $("scanNonZero").addEventListener("change", () => renderScanTable(lastScanState));

  function updateScanButtons(running) {
    $("btnStartRegScan").classList.toggle("hidden", running);
    $("btnStopScan").classList.toggle("hidden", !running);
    $("btnStartSlaveScan").classList.toggle("hidden", running);
    $("btnStopSlaveScan").classList.toggle("hidden", !running);
  }

  function renderScanTable(state) {
    const wrap = $("scanTableWrap");
    if (scanMode === "registers") {
      const onlyNonZero = $("scanNonZero").checked;
      const all = state.regResults || [];
      const rows = onlyNonZero ? all.filter((r) => r.value !== 0) : all;
      $("scanCountInfo").textContent = rows.length + " из " + all.length + " рег.";
      if (rows.length === 0) {
        wrap.innerHTML = '<div class="empty-state">' + (all.length > 0 ? "Все найденные регистры равны 0 (снимите фильтр «Только ненулевые»)." : "Нет данных. Нажмите «Сканировать».") + "</div>";
        return;
      }
      let html = '<table class="scan-table"><thead><tr><th>Адрес (HEX / DEC)</th><th>Значение DEC</th><th>HEX</th><th>÷100 (Гц/В/А)</th><th>Изменение</th><th style="text-align:right;">Действие</th></tr></thead><tbody>';
      rows.forEach((r) => {
        const diff = r.changed && r.prevValue !== undefined
          ? '<span class="diff-val">' + r.prevValue + " → " + r.value + "</span>"
          : (r.prevValue !== undefined ? "без изм." : "—");
        html += '<tr class="' + (r.changed ? "changed" : "") + '">' +
          "<td><strong>" + r.addrHex + '</strong> <span style="color:#64748b">(' + r.address + ")</span></td>" +
          "<td>" + r.value + "</td>" +
          '<td style="color:#94a3b8">' + r.valueHex + "</td>" +
          '<td style="color:#22d3ee">' + (r.value / 100).toFixed(2) + "</td>" +
          "<td>" + diff + "</td>" +
          '<td style="text-align:right;"><button class="use-reg-btn" data-addr="' + r.addrHex + '" data-fc="' + r.funcCode + '" style="padding:3px 8px;font-size:11px;">В чтение частоты</button></td>' +
          "</tr>";
      });
      html += "</tbody></table>";
      wrap.innerHTML = html;
      wrap.querySelectorAll(".use-reg-btn").forEach((b) => {
        b.addEventListener("click", async () => {
          $("freqReadAddr").value = b.getAttribute("data-addr");
          $("freqReadFunc").value = b.getAttribute("data-fc") === "4" ? "04" : "03";
          await api("/api/config", "POST", collectConfig());
          switchScreen("hmi");
          setDiag("Адрес " + b.getAttribute("data-addr") + " подставлен в чтение текущей частоты и сохранён.", "ok");
        });
      });
    } else {
      const rows = state.slaveResults || [];
      $("scanCountInfo").textContent = "Найдено: " + rows.length;
      if (rows.length === 0) {
        wrap.innerHTML = '<div class="empty-state">Нажмите «Найти ЧРП», чтобы просканировать адреса Slave ID на линии RS-485.</div>';
        return;
      }
      let html = '<table class="scan-table"><thead><tr><th>Slave ID</th><th>Статус ответа</th><th>Время</th><th>Пробный регистр</th><th style="text-align:right;">Действие</th></tr></thead><tbody>';
      rows.forEach((s) => {
        html += "<tr>" +
          '<td><strong style="color:#22d3ee">ID ' + s.slaveId + "</strong></td>" +
          "<td>" + s.status + "</td>" +
          "<td>" + s.latencyMs + " мс</td>" +
          "<td>" + s.sampleValue + "</td>" +
          '<td style="text-align:right;"><button class="use-slave-btn" data-id="' + s.slaveId + '" style="padding:3px 8px;font-size:11px;">Выбрать ID</button></td>' +
          "</tr>";
      });
      html += "</tbody></table>";
      wrap.innerHTML = html;
      wrap.querySelectorAll(".use-slave-btn").forEach((b) => {
        b.addEventListener("click", async () => {
          $("slaveId").value = b.getAttribute("data-id");
          await api("/api/config", "POST", collectConfig());
          updateConnectionUI(connected, collectConfig());
          switchScreen("hmi");
          setDiag("Выбран Slave ID " + b.getAttribute("data-id") + " и сохранён в config.json.", "ok");
        });
      });
    }
  }

  async function pollScanStatus() {
    try {
      const st = await api("/api/scan/status");
      lastScanState = st;
      const pct = st.total > 0 ? Math.min(100, Math.round((st.progress / st.total) * 100)) : 0;
      $("scanProgressFill").style.width = pct + "%";
      if (st.error) {
        $("scanStatusLine").style.color = "#f87171";
        $("scanStatusLine").textContent = st.error;
      } else if (st.running) {
        $("scanStatusLine").style.color = "#38bdf8";
        $("scanStatusLine").textContent = "Сканирование: " + st.currentLabel + " (" + st.progress + " / " + st.total + ", " + pct + "%)";
      } else {
        $("scanStatusLine").style.color = "#86efac";
        $("scanStatusLine").textContent = "Завершено (" + st.progress + " / " + st.total + ").";
      }
      renderScanTable(st);
      if (!st.running) {
        updateScanButtons(false);
        if (scanPollTimer) {
          clearInterval(scanPollTimer);
          scanPollTimer = null;
        }
      }
    } catch (_) {}
  }

  function startScanPolling() {
    updateScanButtons(true);
    if (scanPollTimer) clearInterval(scanPollTimer);
    pollScanStatus();
    scanPollTimer = setInterval(pollScanStatus, 200);
  }

  $("btnStartRegScan").addEventListener("click", async () => {
    if (!connected) {
      $("scanStatusLine").style.color = "#f87171";
      $("scanStatusLine").textContent = "Сначала подключитесь к COM-порту на экране «Управление ЧРП».";
      return;
    }
    const res = await api("/api/scan/registers", "POST", {
      funcCode: parseInt($("scanFunc").value, 10),
      startAddr: $("scanStart").value.trim(),
      endAddr: $("scanEnd").value.trim()
    });
    if (res.ok) {
      startScanPolling();
    } else {
      $("scanStatusLine").style.color = "#f87171";
      $("scanStatusLine").textContent = res.error || "Не удалось запустить сканирование";
    }
  });

  $("btnStartSlaveScan").addEventListener("click", async () => {
    if (!connected) {
      $("scanStatusLine").style.color = "#f87171";
      $("scanStatusLine").textContent = "Сначала подключитесь к COM-порту на экране «Управление ЧРП».";
      return;
    }
    const res = await api("/api/scan/slaves", "POST", {
      startId: parseInt($("slaveStart").value, 10) || 1,
      endId: parseInt($("slaveEnd").value, 10) || 32,
      funcCode: 3,
      testAddr: $("slaveTestAddr").value.trim() || "0x3000"
    });
    if (res.ok) {
      startScanPolling();
    } else {
      $("scanStatusLine").style.color = "#f87171";
      $("scanStatusLine").textContent = res.error || "Не удалось запустить поиск Slave ID";
    }
  });

  async function stopAnyScan() {
    await api("/api/scan/stop", "POST");
    pollScanStatus();
  }
  $("btnStopScan").addEventListener("click", stopAnyScan);
  $("btnStopSlaveScan").addEventListener("click", stopAnyScan);

  // Инициализация
  (async function init() {
    startLogStream();
    await refreshPorts();
    try {
      const state = await api("/api/config");
      applyConfig(state.config);
      updateConnectionUI(!!state.connected, state.config);
    } catch (_) {}
  })();
})();
</script>
</body>
</html>
`;
