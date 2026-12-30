; Before files are replaced or removed: ask the app to close (it makes a backup and stops the
; database), wait for it, then end whatever is left so that no program file is in use.
!macro SARBAST_CLOSE
  nsExec::Exec 'taskkill /IM sarbast-desktop.exe'
  Pop $0
  StrCpy $1 0
  ${DoWhile} $1 < 60
    nsExec::Exec 'cmd /c tasklist /FI "IMAGENAME eq sarbast-desktop.exe" | find /I "sarbast-desktop.exe"'
    Pop $0
    ${If} $0 != 0
      ${ExitDo}
    ${EndIf}
    Sleep 1000
    IntOp $1 $1 + 1
  ${Loop}
  nsExec::Exec 'taskkill /F /IM sarbast-server.exe'
  Pop $0
  ${If} ${FileExists} "$INSTDIR\program\pg\bin\pg_ctl.exe"
    nsExec::Exec '"$INSTDIR\program\pg\bin\pg_ctl.exe" stop -D "$LOCALAPPDATA\Sarbast Data\pg" -m fast -w -t 30'
    Pop $0
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro SARBAST_CLOSE
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro SARBAST_CLOSE
!macroend

; A silent installation does not keep the language, and the next update would stop to ask for it.
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "${MANUPRODUCTKEY}" "Installer Language" $LANGUAGE
!macroend
