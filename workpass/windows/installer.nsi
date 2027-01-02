; NetraIQ WorkPass 2: installer and uninstaller, for one Windows user, without administrator rights.
; makensis /DSTAGE=<folder made by build.mjs> /DOUT=<exe to make> /DVERSION=2.0.0 installer.nsi
; It lives beside the first WorkPass ("NetraIQ Offline") and never touches that app or its data. It holds no password.
Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!define NAME "NetraIQ WorkPass 2"
!define EXE "${NAME}.exe"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${NAME}"
Name "${NAME}"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\${NAME}"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64
ManifestDPIAware true
BrandingText "${NAME} ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${NAME}"
VIAddVersionKey "CompanyName" "Hyphen Labs"
VIAddVersionKey "FileDescription" "${NAME} Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Hyphen Labs"
!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "This installs ${NAME}.$\r$\n$\r$\nAn earlier NetraIQ WorkPass on this PC stays as it is. At the first start you can copy its staff, cameras and entries.$\r$\n$\r$\nIf ${NAME} is already installed, it is updated and its data is kept."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; Asks the running app to stop, so that it saves what it counted; ends it by force only when it has not stopped after 15 s.
!macro Stop
  ${If} ${FileExists} "$INSTDIR\${EXE}"
    nsExec::Exec '"$INSTDIR\${EXE}" --quit'
    Pop $0
    ${For} $1 1 15
      nsExec::Exec 'cmd /c tasklist /NH /FI "IMAGENAME eq ${EXE}" | find "${NAME}"'
      Pop $0
      ${If} $0 != 0
        ${Break}
      ${EndIf}
      Sleep 1000
    ${Next}
    nsExec::Exec 'taskkill /F /T /IM "${EXE}"'
    Pop $0
  ${EndIf}
!macroend

Section
  !insertmacro Stop
  Sleep 500
  RMDir /r "$INSTDIR\resources"
  SetOutPath "$INSTDIR"
  File /r "${STAGE}\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\${NAME}.lnk" "$INSTDIR\${EXE}"
  CreateShortcut "$DESKTOP\${NAME}.lnk" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${KEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "Publisher" "Hyphen Labs"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${KEY}" "EstimatedSize" 850000
SectionEnd

Section "Uninstall"
  !insertmacro Stop
  Sleep 500
  Delete "$SMPROGRAMS\${NAME}.lnk"
  Delete "$DESKTOP\${NAME}.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${KEY}"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${NAME}"
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete all data of ${NAME} on this PC (staff faces, entries, photos, cameras)?" /SD IDNO IDNO keep
    RMDir /r "$APPDATA\${NAME}"
  keep:
SectionEnd
