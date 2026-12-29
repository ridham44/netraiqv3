; NetraIQ Offline - small UPDATE package: replaces the app code and the AI engine code only.
; Never touches the customer's data (%APPDATA%\NetraIQ Offline: staff faces, photos, cameras, counts).
Unicode true
!include "MUI2.nsh"

!define APPNAME "NetraIQ Offline"
!ifndef UPD
  !define UPD "1.0.1-w24.dept1"
!endif
!define EXE "NetraIQ Offline.exe"
; name people see (install folder, data folder and exe keep APPNAME)
!define SHOWNAME "NetraIQ WorkPass"
!define OLDSHOW "NetraIQ Vision"
!ifndef OUTNAME
  !define OUTNAME "NetraIQ-Update-${UPD}"
!endif

Name "${SHOWNAME} update ${UPD}"
OutFile "..\..\dist\${OUTNAME}.exe"
InstallDir "$LOCALAPPDATA\Programs\${APPNAME}"
RequestExecutionLevel user
SetCompressor /SOLID lzma
ManifestDPIAware true
BrandingText "${SHOWNAME} update ${UPD}"
VIProductVersion "1.0.1.0"
VIAddVersionKey "ProductName" "${SHOWNAME} update"
VIAddVersionKey "CompanyName" "Hyphen Labs"
VIAddVersionKey "FileDescription" "${SHOWNAME} update ${UPD}"
VIAddVersionKey "FileVersion" "${UPD}"
VIAddVersionKey "ProductVersion" "${UPD}"

!define MUI_ICON "netraiq.ico"
!define MUI_WELCOMEPAGE_TITLE "Update ${SHOWNAME}"
!define MUI_WELCOMEPAGE_TEXT "This updates ${SHOWNAME} to ${UPD}.$\r$\n$\r$\nYour cameras, staff faces, photos and counts stay exactly as they are.$\r$\n$\r$\n${SHOWNAME} is closed during the update and started again afterwards."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Start ${SHOWNAME}"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  IfFileExists "$INSTDIR\${EXE}" +3
    MessageBox MB_ICONSTOP "${SHOWNAME} is not installed on this PC. Install it first with the full installer." /SD IDOK
    Abort
!ifdef NEEDS
  ; small update: leaves out the big AI files an earlier update already installed, so stop if they are missing
  IfFileExists "$INSTDIR\resources\engine\models\face\auraface_fp16.onnx" 0 needs_missing
  IfFileExists "$INSTDIR\resources\python\Lib\site-packages\openvino\__init__.py" needs_ok 0
needs_missing:
    MessageBox MB_ICONSTOP "This small update needs ${NEEDS} on this PC first. Install ${NEEDS}, then run this update again. Nothing was changed." /SD IDOK
    Abort
needs_ok:
!endif
FunctionEnd

Section "Update"
  DetailPrint "Closing ${SHOWNAME}..."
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
  ; person model for the graphics card (OpenVINO); the engine falls back to the processor model without it
  SetOutPath "$INSTDIR\resources\engine\models\yolo11n-pose_openvino_model"
  File /nonfatal "upd\engine\models\yolo11n-pose_openvino_model\*.*"
!ifdef AURAFACE
  ; accurate face recogniser, half size (124 MB, weights stored as 16-bit, same results as the 249 MB file):
  ; makensis /DAURAFACE=<path to auraface_fp16.onnx>. It replaces the 249 MB file where an earlier update put it.
  SetOutPath "$INSTDIR\resources\engine\models\face"
  File "/oname=auraface_fp16.onnx" "${AURAFACE}"
  Delete "$INSTDIR\resources\engine\models\face\auraface_glintr100.onnx"
!endif

!ifdef OVDIR
  ; small OpenVINO (Intel graphics + processor only) for PCs set up with the slim installer, so the AI can use the
  ; graphics chip: makensis /DOVDIR=<folder holding openvino\>. Left alone when the PC already has OpenVINO.
  IfFileExists "$INSTDIR\resources\python\Lib\site-packages\openvino\__init__.py" ov_done 0
  DetailPrint "Adding graphics card support..."
  SetOutPath "$INSTDIR\resources\python\Lib\site-packages"
  File /r /x __pycache__ "${OVDIR}\*.*"
ov_done:
!endif

!ifdef PWFILE
  ; one-time NVR password: the app encrypts it for this Windows user on start and deletes this file
  DetailPrint "Saving the NVR password..."
  SetOutPath "$APPDATA\${APPNAME}"
  File "/oname=nvr-password.pending" "${PWFILE}"
!endif
  ; shortcuts and Apps list show the new name
  ; replace shortcuts made under an earlier name (NetraIQ Offline, NetraIQ Vision)
  StrCpy $0 0
  IfFileExists "$DESKTOP\${APPNAME}.lnk" 0 +3
    Delete "$DESKTOP\${APPNAME}.lnk"
    StrCpy $0 1
  IfFileExists "$DESKTOP\${OLDSHOW}.lnk" 0 +3
    Delete "$DESKTOP\${OLDSHOW}.lnk"
    StrCpy $0 1
  StrCmp $0 1 0 +2
    CreateShortcut "$DESKTOP\${SHOWNAME}.lnk" "$INSTDIR\${EXE}"
  StrCpy $1 0
  IfFileExists "$SMPROGRAMS\${APPNAME}.lnk" 0 +3
    Delete "$SMPROGRAMS\${APPNAME}.lnk"
    StrCpy $1 1
  IfFileExists "$SMPROGRAMS\${OLDSHOW}.lnk" 0 +3
    Delete "$SMPROGRAMS\${OLDSHOW}.lnk"
    StrCpy $1 1
  StrCmp $1 1 0 +2
    CreateShortcut "$SMPROGRAMS\${SHOWNAME}.lnk" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APPNAME}" "DisplayName" "${SHOWNAME}"

  DetailPrint "Done. Backup of the previous version: $INSTDIR\update-backup\${UPD}"
  IfSilent 0 +2
    Exec '"$INSTDIR\${EXE}"'
SectionEnd
