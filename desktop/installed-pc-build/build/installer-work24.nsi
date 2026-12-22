; NetraIQ Work24 - installer with the app AND the Work24 data
; (staff and their trained face photos, face galleries, cameras, NVR, departments, people seen, counts)
; The NVR password is included as a one-time file; the app encrypts it for the Windows user on first start and deletes the file.
Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"

!define APPNAME "NetraIQ Offline"
; name people see (install folder, data folder and exe keep APPNAME)
!define SHOWNAME "NetraIQ WorkPass"
!define TITLE "NetraIQ WorkPass Work24"
!define VERSION "1.0.1"
!ifndef DISPVER
  !define DISPVER "${VERSION}"
!endif
!define PUBLISHER "Hyphen Labs"
!define EXE "NetraIQ Offline.exe"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APPNAME}"
!define DATA "$APPDATA\${APPNAME}"

Name "${TITLE}"
OutFile "..\dist\NetraIQ-Work24-Setup-${DISPVER}.exe"
InstallDir "$LOCALAPPDATA\Programs\${APPNAME}"
RequestExecutionLevel user
SetCompressor lzma
SetCompressorDictSize 64
ManifestDPIAware true
BrandingText "${TITLE} ${DISPVER}"

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${TITLE}"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "FileDescription" "${TITLE} Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${DISPVER}"
VIAddVersionKey "LegalCopyright" "${PUBLISHER}"

!define MUI_ICON "netraiq.ico"
!define MUI_UNICON "netraiq.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Install ${TITLE}"
!define MUI_WELCOMEPAGE_TEXT "This installs NetraIQ WorkPass with the Work24 data already set up:$\r$\n$\r$\n  - staff and their trained face photos$\r$\n  - cameras, NVR and departments$\r$\n  - people seen and counts so far$\r$\n$\r$\nThe NVR password is included, so the cameras connect straight away.$\r$\n$\r$\nClick Next to continue."
!define MUI_FINISHPAGE_TEXT "${TITLE} is installed.$\r$\n$\r$\nStart it: the cameras connect by themselves. If a camera shows a login or network error, it says what to do."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Start ${SHOWNAME}"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "App"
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
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" 1700000
SectionEnd

Section "Work24 data"
  IfFileExists "${DATA}\netraiq.db" 0 copy
    ; this PC already has NetraIQ data: replace only if the user says so (silent install keeps it)
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "This PC already has NetraIQ data (cameras, staff, counts).$\r$\n$\r$\nReplace it with the Work24 data?$\r$\n$\r$\nYes: the current data is moved to a backup folder first.$\r$\nNo: keep the current data (only the app is updated)." /SD IDNO IDYES backup
    DetailPrint "Kept the data already on this PC."
    Goto done
  backup:
    ${GetTime} "" "L" $0 $1 $2 $3 $4 $5 $6
    StrCpy $7 "${DATA}\backup-before-work24-$2$1$0-$4$5$6"
    CreateDirectory "$7"
    Rename "${DATA}\netraiq.db" "$7\netraiq.db"
    Rename "${DATA}\netraiq.db-wal" "$7\netraiq.db-wal"
    Rename "${DATA}\netraiq.db-shm" "$7\netraiq.db-shm"
    Rename "${DATA}\photos" "$7\photos"
    Rename "${DATA}\slots" "$7\slots"
    DetailPrint "Old data moved to $7"
  copy:
    SetOutPath "${DATA}"
    File /r "w24data\*"
    DetailPrint "Work24 data installed."
  done:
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
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete all ${APPNAME} data on this PC (cameras, staff faces, counts, photos)?" /SD IDNO IDNO keep
    RMDir /r "${DATA}"
  keep:
SectionEnd
