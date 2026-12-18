!tempfile closeHelper
!system '"$%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe" /nologo /target:winexe /out:"${closeHelper}.exe" "${BUILD_RESOURCES_DIR}\CloseForUpdate.cs"' = 0
!delfile "${closeHelper}"

!macro customCheckAppRunning
  InitPluginsDir
  File "/oname=$PLUGINSDIR\CloseForUpdate.exe" "${closeHelper}.exe"
  StrCpy $R2 "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${IfNot} ${FileExists} "$R2"
    StrCpy $R2 "$INSTDIR\Daily Maintain Routine.exe"
  ${EndIf}
  ${If} ${FileExists} "$R2"
    retryShutdown:
    StrCpy $R0 "interactive"
    ${If} ${Silent}
      StrCpy $R0 "silent"
    ${EndIf}
    ClearErrors
    ExecWait '"$PLUGINSDIR\CloseForUpdate.exe" "$R2" $R0' $R1
    ${If} ${Errors}
    ${OrIf} $R1 != 0
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Could not close OrbitDesk. Click Retry and allow the Windows permission prompt, or Cancel to leave your installation unchanged." /SD IDCANCEL IDRETRY retryShutdown
      SetErrorLevel 1
      Quit
    ${EndIf}
  ${EndIf}
  !delfile "${closeHelper}.exe"
!macroend

; One-click setup normally quits immediately after this hook.
!macro customInstall
  ${IfNot} ${Silent}
  ${AndIfNot} ${isForceRun}
    SpiderBanner::Destroy
    ClearErrors
    ExecWait '"$PLUGINSDIR\CloseForUpdate.exe" "$appExe" finish' $R1
    ${If} ${Errors}
    ${OrIf} $R1 == 1
      MessageBox MB_OK|MB_ICONINFORMATION "Installation complete. Open OrbitDesk from the Start menu."
    ${ElseIf} $R1 == 10
      ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
    ${EndIf}
  ${EndIf}
!macroend
