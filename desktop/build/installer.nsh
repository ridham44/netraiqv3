; Uninstall keeps the user's data (cameras, staff photos, figures) unless they choose to delete it.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete all NetraIQ Offline data on this PC (cameras, staff photos, daily figures)?$\r$\n$\r$\nChoose No to keep it for a later reinstall." IDNO keepData
      RMDir /r "$APPDATA\NetraIQ Offline"
    keepData:
  ${endIf}
!macroend
