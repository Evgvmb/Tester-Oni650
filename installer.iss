; Скрипт Inno Setup 6 для сборки установщика Modbus VFD & Sensor Lab из корня репозитория
; Перед компиляцией выполните build.bat — он соберёт oni-a650-tester\modbus-vfd-sensor-lab.exe и app.ico

#define MyAppName "Modbus VFD & Sensor Lab"
#define MyAppVersion "2.0.0"
#define MyAppPublisher "ИП Моисеев"
#define MyAppExeName "modbus-vfd-sensor-lab.exe"
#define SourceDir "oni-a650-tester"

[Setup]
AppId={{A7E4C92B-4F65-4B28-9E13-8C5F650A1650}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
AllowNoIcons=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=Output
OutputBaseFilename=Modbus-VFD-Sensor-Lab-Setup
SetupIconFile={#SourceDir}\app.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
DisableProgramGroupPage=auto
ChangesEnvironment=no

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Dirs]
Name: "{app}"; Permissions: users-modify

[Files]
Source: "{#SourceDir}\{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#SourceDir}\app.ico"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\app.ico"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\app.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: files; Name: "{app}\config.json"
Type: files; Name: "{app}\devices_db.json"

[Code]
var
  RestorePage: TInputFileWizardPage;

procedure InitializeWizard;
begin
  RestorePage := CreateInputFilePage(
    wpSelectTasks,
    'Восстановление базы устройств (необязательно)',
    'Если ранее вы сохраняли базу на флешку, укажите сохранённые файлы',
    'Вы можете сразу восстановить базу пользовательских ЧРП/датчиков (devices_db.json) и настройки (config.json) с флешки или диска. Оставьте поля пустыми для чистой установки.'
  );
  RestorePage.Add(
    'Файл базы устройств (devices_db.json):',
    'JSON файлы (*.json)|*.json|Все файлы (*.*)|*.*',
    '.json'
  );
  RestorePage.Add(
    'Файл настроек (config.json) — необязательно:',
    'JSON файлы (*.json)|*.json|Все файлы (*.*)|*.*',
    '.json'
  );
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  DbSrc, CfgSrc, AppDir: String;
begin
  if CurStep = ssPostInstall then
  begin
    AppDir := AddBackslash(ExpandConstant('{app}'));
    DbSrc := Trim(RestorePage.Values[0]);
    CfgSrc := Trim(RestorePage.Values[1]);

    if (DbSrc <> '') and FileExists(DbSrc) then
    begin
      if not CopyFile(DbSrc, AppDir + 'devices_db.json', False) then
      begin
        if not WizardSilent then
          MsgBox('Не удалось скопировать файл базы devices_db.json в папку программы.', mbError, MB_OK);
      end;
    end;

    if (CfgSrc <> '') and FileExists(CfgSrc) then
    begin
      if not CopyFile(CfgSrc, AppDir + 'config.json', False) then
      begin
        if not WizardSilent then
          MsgBox('Не удалось скопировать файл настроек config.json в папку программы.', mbError, MB_OK);
      end;
    end;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  AppDir, DbFile, CfgFile, BackupDir, SavedList: String;
  HasDb, HasCfg, TryAgain, OkDb, OkCfg: Boolean;
begin
  if (CurUninstallStep = usUninstall) and (not UninstallSilent) then
  begin
    AppDir := AddBackslash(ExpandConstant('{app}'));
    DbFile := AppDir + 'devices_db.json';
    CfgFile := AppDir + 'config.json';
    HasDb := FileExists(DbFile);
    HasCfg := FileExists(CfgFile);

    if HasDb or HasCfg then
    begin
      if MsgBox(
        'Перед удалением программы обнаружены локальные данные:' + #13#10 +
        '• База устройств (devices_db.json) и/или настройки (config.json).' + #13#10#13#10 +
        'Сохранить их резервную копию на флешку или в выбранную папку, чтобы потом восстановить после переустановки?',
        mbConfirmation, MB_YESNO) = IDYES then
      begin
        BackupDir := ExpandConstant('{userdesktop}');
        TryAgain := True;
        while TryAgain do
        begin
          TryAgain := False;
          if BrowseForFolder(
            'Выберите флешку или папку для сохранения базы устройств (devices_db.json и config.json):',
            BackupDir, True) then
          begin
            OkDb := True;
            OkCfg := True;
            SavedList := '';

            if HasDb then
            begin
              OkDb := CopyFile(DbFile, AddBackslash(BackupDir) + 'devices_db.json', False);
              if OkDb then
                SavedList := SavedList + #13#10 + '• ' + AddBackslash(BackupDir) + 'devices_db.json';
            end;

            if HasCfg then
            begin
              OkCfg := CopyFile(CfgFile, AddBackslash(BackupDir) + 'config.json', False);
              if OkCfg then
                SavedList := SavedList + #13#10 + '• ' + AddBackslash(BackupDir) + 'config.json';
            end;

            if OkDb and OkCfg then
            begin
              MsgBox(
                'Резервная копия успешно сохранена:' + SavedList + #13#10#13#10 +
                'При следующей установке укажите эти файлы в мастере установки или просто скопируйте их в папку программы.',
                mbInformation, MB_OK);
            end
            else
            begin
              if MsgBox(
                'Не удалось сохранить один или несколько файлов в папку:' + #13#10 +
                BackupDir + #13#10#13#10 +
                'Попробовать выбрать другую флешку или папку?',
                mbError, MB_YESNO) = IDYES then
                TryAgain := True;
            end;
          end
          else
          begin
            if MsgBox(
              'Папка для сохранения не выбрана. Выбрать папку ещё раз?' + #13#10 +
              '(Нажмите «Нет», чтобы продолжить удаление без сохранения копии.)',
              mbConfirmation, MB_YESNO) = IDYES then
              TryAgain := True;
          end;
        end;
      end;
    end;
  end;
end;

