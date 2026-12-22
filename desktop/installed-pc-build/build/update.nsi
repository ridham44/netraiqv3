; NetraIQ Offline - small UPDATE package: replaces the app code and the AI engine code only.
; Never touches the customer's data (%APPDATA%\NetraIQ Offline: staff faces, photos, cameras, counts).
Unicode true
!include "MUI2.nsh"

!define APPNAME "NetraIQ Offline"
!ifndef UPD
  !define UPD "1.0.1-w24.dept1"
!endif
!define EXE "NetraIQ Offline.exe"
!ifndef OUTNAME
  !define OUTNAME "NetraIQ-Update-${UPD}"
!endif

Name "${APPNAME} update ${UPD}"
OutFile "..\..\dist\${OUTNAME}.exe"
InstallDir "$LOCALAPPDATA\Programs\${APPNAME}"
RequestExecutionLevel user
SetCompressor /SOLID lzma
ManifestDPIAware true
BrandingText "${APPNAME} update ${UPD}"
VIProductVersion "1.0.1.0"
VIAddVersionKey "ProductName" "${APPNAME} update"
VIAddVersionKey "CompanyName" "Hyphen Labs"
VIAddVersionKey "FileDescription" "${APPNAME} update ${UPD}"
VIAddVersionKey "FileVersion" "${UPD}"
VIAddVersionKey "ProductVersion" "${UPD}"

!define MUI_ICON "netraiq.ico"
!define MUI_WELCOMEPAGE_TITLE "Update ${APPNAME}"
!define MUI_WELCOMEPAGE_TEXT "This updates ${APPNAME} to ${UPD}.$\r$\n$\r$\nYour cameras, staff faces, photos and counts stay exactly as they are.$\r$\n$\r$\n${APPNAME} is closed during the update and started again afterwards."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Start ${APPNAME}"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  IfFileExists "$INSTDIR\${EXE}" +3
    MessageBox MB_ICONSTOP "${APPNAME} is not installed on this PC. Install it first with the full installer." /SD IDOK
    Abort
FunctionEnd

Section "Update"
  DetailPrint "Closing ${APPNAME}..."
  nsExec::Exec 'taskkill /T /IM "${EXE}"'
  Sleep 6000
  nsExec::Exec 'taskkill /F /T /IM "${EXE}"'
  Sleep 1500

  DetailPrint "Backing up the current version..."
  CreateDirectory "$INSTDIR\update-backup\${UPD}\engine"
  CopyFiles /SILENT "$INSTDIR\resources\app.asar" "$INSTDIR\update-backup\${UPD}"
  CopyFiles /SILENT "$INSTDIR\resources\engine\*.py" "$INSTDIR\update-backup\${UPD}\engine"
  CopyFiles /SILENT "$INSTDIR\resources\engine\*.yaml" "$INSTDIR\update-backup\${UPD}\engine"

  DetailPrint "Installing the new version..."
  SetOutPath "$INSTDIR\resources"
  File "upd\app.asar"
  SetOutPath "$INSTDIR\resources\engine"
  File "upd\engine\*.py"
  File "upd\engine\*.yaml"
  File /nonfatal "upd\engine\*.html"

!ifdef PWFILE
  ; one-time NVR password: the app encrypts it for this Windows user on start and deletes this file
  DetailPrint "Saving the NVR password..."
  SetOutPath "$APPDATA\${APPNAME}"
  File "/oname=nvr-password.pending" "${PWFILE}"
!endif
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APPNAME}" "DisplayVersion" "${UPD}"
  DetailPrint "Done. Backup of the previous version: $INSTDIR\update-backup\${UPD}"
  IfSilent 0 +2
    Exec '"$INSTDIR\${EXE}"'
SectionEnd
