; NetraIQ Offline - client installer (app + AI engine + models, no customer data)
Unicode true
!include "MUI2.nsh"

!define APPNAME "NetraIQ Offline"
; name people see (install folder, data folder and exe keep APPNAME)
!define SHOWNAME "NetraIQ WorkPass"
!define VERSION "1.0.1"
!ifndef DISPVER
  !define DISPVER "${VERSION}"
!endif
!define PUBLISHER "Hyphen Labs"
!define EXE "NetraIQ Offline.exe"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APPNAME}"

Name "${SHOWNAME}"
OutFile "..\dist\NetraIQ-Offline-Setup-${DISPVER}-client.exe"
InstallDir "$LOCALAPPDATA\Programs\${APPNAME}"
RequestExecutionLevel user
SetCompressor lzma
SetCompressorDictSize 64
ManifestDPIAware true
BrandingText "${SHOWNAME} ${DISPVER}"

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${SHOWNAME}"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "FileDescription" "${SHOWNAME} Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${DISPVER}"
VIAddVersionKey "LegalCopyright" "${PUBLISHER}"

!define MUI_ICON "netraiq.ico"
!define MUI_UNICON "netraiq.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Start ${SHOWNAME}"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Install"
  ; close a running copy (app, AI engines and live views are its child processes)
  nsExec::Exec 'taskkill /F /T /IM "${EXE}"'
  Sleep 1500
  SetOutPath "$INSTDIR"
  File /r "stage-slim\*"
  WriteUninstaller "$INSTDIR\Uninstall ${APPNAME}.exe"
  Delete "$SMPROGRAMS\${APPNAME}.lnk"
  Delete "$SMPROGRAMS\NetraIQ Vision.lnk"
  CreateShortcut "$SMPROGRAMS\${SHOWNAME}.lnk" "$INSTDIR\${EXE}"
  Delete "$DESKTOP\${APPNAME}.lnk"
  Delete "$DESKTOP\NetraIQ Vision.lnk"
  CreateShortcut "$DESKTOP\${SHOWNAME}.lnk" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${SHOWNAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${DISPVER}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall ${APPNAME}.exe"'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" 2200000
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /F /T /IM "${EXE}"'
  Sleep 1500
  Delete "$SMPROGRAMS\${APPNAME}.lnk"
  Delete "$DESKTOP\${APPNAME}.lnk"
  Delete "$SMPROGRAMS\${SHOWNAME}.lnk"
  Delete "$DESKTOP\${SHOWNAME}.lnk"
  Delete "$SMPROGRAMS\NetraIQ Vision.lnk"
  Delete "$DESKTOP\NetraIQ Vision.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete all ${APPNAME} data on this PC (cameras, staff faces, counts, photos)?" IDNO keep
    RMDir /r "$APPDATA\${APPNAME}"
  keep:
SectionEnd
