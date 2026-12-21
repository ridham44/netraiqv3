; NetraIQ edge installer for Windows (Inno Setup 6). Build with deploy\edge\windows\build.ps1, not by hand.
; The setup copies the ready-to-run edge app to C:\NetraIQ: the packed edge app with its own Node.js, the compiled AI
; engine with its own Python and AI libraries, the AI models and ffmpeg. No source code, nothing downloaded on the PC.
; It asks for the setup code shown on the website, then runs deploy\edge\windows\device-setup.ps1 (about a minute):
; the code becomes the device's token, the settings are written and the "NetraIQ Edge" start-up task is started.
; Running it again on a PC that is set up already updates it (the code can then stay empty).

#ifndef Stage
  #error "Stage is not defined: build with build.ps1"
#endif
#ifndef Server
  #define Server "https://admin.netraiq.hanaplatform.com"
#endif
#ifndef Version
  #define Version "2.0.0"
#endif
#define AppDir "C:\NetraIQ"

[Setup]
AppId={{49B770A6-3689-40D2-B43F-C9D2FE699955}
AppName=NetraIQ Edge
AppVersion={#Version}
AppVerName=NetraIQ Edge {#Version}
AppPublisher=NetraIQ
AppPublisherURL={#Server}
DefaultDirName={#AppDir}
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputBaseFilename=NetraIQ-Edge-Setup
Compression=lzma2/ultra64
LZMAUseSeparateProcess=yes
LZMANumBlockThreads=4
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName=NetraIQ Edge
UninstallDisplayIcon={app}\runtime\node\node.exe
SetupLogging=yes
CloseApplications=no

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "{#Stage}\deploy\edge\windows\stop-edge.ps1"; Flags: dontcopy

[InstallDelete]
; an older NetraIQ install that was built on this PC from the source code: its sources and Python environment
Type: filesandordirs; Name: "{app}\engine\.venv"
Type: filesandordirs; Name: "{app}\edge\src"
Type: filesandordirs; Name: "{app}\edge\dist"
Type: filesandordirs; Name: "{app}\edge\node_modules"
Type: files; Name: "{app}\engine\*.py"
Type: files; Name: "{app}\edge\*.json"
Type: files; Name: "{app}\deploy\edge\*.ps1"
Type: files; Name: "{app}\deploy\edge\*.sh"
Type: filesandordirs; Name: "{app}\engine\tools"
Type: filesandordirs; Name: "{app}\engine\__pycache__"

[UninstallRun]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\deploy\edge\windows\stop-edge.ps1"" -Root ""{app}"" -Remove"; Flags: runhidden waituntilterminated; RunOnceId: "StopEdge"

[UninstallDelete]
Type: filesandordirs; Name: "{app}"

[Code]
var
  CodePage: TInputQueryWizardPage;
  Updating, InstallOk: Boolean;

function IsUpdate(): Boolean;
begin
  Result := FileExists('{#AppDir}\edge\.env');
end;

procedure InitializeWizard();
begin
  Updating := IsUpdate();
  if Updating then
    CodePage := CreateInputQueryPage(wpWelcome, 'Update NetraIQ Edge',
      'This PC is set up already.',
      'Leave the setup code empty to update this PC and keep its connection. Enter a new code only to connect it ' +
      'again (e.g. after "New setup code" on the website).')
  else
    CodePage := CreateInputQueryPage(wpWelcome, 'Connect to NetraIQ',
      'Enter the setup code from the NetraIQ website.',
      'Your NetraIQ administrator added this PC on the website and got a setup code like K7Q2-M9XF. ' +
      'Installing takes about two minutes; the PC needs internet to connect.');
  CodePage.Add('Setup code:', False);
  CodePage.Add('NetraIQ website:', False);
  CodePage.Values[1] := '{#Server}';
end;

function CleanCode(S: String): String;
var I: Integer; C: Char;
begin
  Result := '';
  S := Uppercase(Trim(S));
  for I := 1 to Length(S) do begin
    C := S[I];
    if ((C >= 'A') and (C <= 'Z')) or ((C >= '0') and (C <= '9')) or (C = '-') then Result := Result + C;
  end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var Code: String;
begin
  Result := True;
  if CurPageID = CodePage.ID then begin
    Code := CleanCode(CodePage.Values[0]);
    CodePage.Values[0] := Code;
    if (Code = '') and not Updating then begin
      MsgBox('Enter the setup code shown on the NetraIQ website.', mbError, MB_OK);
      Result := False;
    end else if (Code <> '') and (Length(Code) < 8) then begin
      MsgBox('The setup code looks like K7Q2-M9XF (8 letters and digits).', mbError, MB_OK);
      Result := False;
    end else if Pos('https://', Lowercase(Trim(CodePage.Values[1]))) <> 1 then begin
      MsgBox('The NetraIQ website must start with https://', mbError, MB_OK);
      Result := False;
    end;
  end;
end;

{ Before files are copied: stop a running NetraIQ edge app (an update), so its files can be replaced. }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var ResultCode: Integer;
begin
  Result := '';
  if DirExists('{#AppDir}') then begin
    ExtractTemporaryFile('stop-edge.ps1');
    Exec('powershell.exe', '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{tmp}') + '\stop-edge.ps1" -Root "{#AppDir}"',
      '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var Params, Code: String; ResultCode: Integer;
begin
  if CurStep = ssPostInstall then begin
    Code := CleanCode(CodePage.Values[0]);
    Params := '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{app}') + '\deploy\edge\windows\device-setup.ps1" -Server "' +
      Trim(CodePage.Values[1]) + '"';
    if Code <> '' then Params := Params + ' -SetupCode "' + Code + '"';
    WizardForm.StatusLabel.Caption := 'Connecting this PC and starting NetraIQ Edge (about a minute)...';
    WizardForm.ProgressGauge.Style := npbstMarquee;
    InstallOk := Exec('powershell.exe', Params, ExpandConstant('{app}'), SW_SHOWNORMAL, ewWaitUntilTerminated, ResultCode)
      and (ResultCode = 0);
    WizardForm.ProgressGauge.Style := npbstNormal;
    if not InstallOk then
      MsgBox('The setup did not finish. The reason is at the end of ' + ExpandConstant('{app}') + '\install.log.' + #13#10#13#10 +
        'Fix it (e.g. internet connection, or a new setup code from the website) and run this installer again.',
        mbError, MB_OK);
  end;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = wpFinished then
    if InstallOk then
      WizardForm.FinishedLabel.Caption := 'NetraIQ Edge is installed and running. It starts with this PC by itself.' + #13#10#13#10 +
        'On the NetraIQ website this PC now shows as online; add or check its cameras there (Setup).'
    else
      WizardForm.FinishedLabel.Caption := 'The setup did not finish: see ' + ExpandConstant('{app}') + '\install.log, then run this installer again.';
end;
