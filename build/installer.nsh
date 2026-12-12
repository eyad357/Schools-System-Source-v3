; Custom NSIS steps for the school-accreditation installer.
;
; Goal: the evidence folder must exist as a SIBLING of the .exe the moment
; setup finishes — not only after the app is launched for the first time.
; electron-builder already copies resources\evidence-template (via
; extraResources) into "$INSTDIR\resources\evidence-template" as part of the
; normal file-copy step; all this macro does is mirror that read-only
; template into a normal, writable folder next to the .exe, using $INSTDIR
; (never a hardcoded drive letter) so it always lands wherever the user
; chose to install — C:, D:, a USB drive, anywhere.
;
; It is safe to run on every install AND every upgrade/repair: CreateDirectory
; is a no-op if the folder already exists, and CopyFiles only ever adds the
; template's folder structure. Any real evidence files a school has already
; added are never touched.
;
; NOTE on _placeholder.txt: electron-builder's file-based packaging only
; stages directories that contain at least one file, so every leaf
; (indicator) folder in resources\evidence-template carries a placeholder
; file named "_placeholder.txt" purely so the folder itself survives
; packaging. After copying the template into the live evidence folder, this
; macro deletes every "_placeholder.txt" it finds there (recursively, via
; the standard cmd.exe /S switch) so the live tree the school actually uses
; ends up with zero real files, same as before — the app's own file listing
; does not otherwise distinguish evidence files from any other file in an
; indicator folder, so leaving a placeholder behind would show up as a
; phantom evidence entry. The read-only template under resources\ is left
; untouched.

!macro customInstall
  CreateDirectory "$INSTDIR\معايير التقويم والاعتماد المدرسي"
  IfFileExists "$INSTDIR\resources\evidence-template\*.*" 0 +3
    CopyFiles /SILENT "$INSTDIR\resources\evidence-template\*.*" "$INSTDIR\معايير التقويم والاعتماد المدرسي\"
    nsExec::ExecToLog 'cmd.exe /c del /s /q "$INSTDIR\معايير التقويم والاعتماد المدرسي\_placeholder.txt"'
!macroend

; This app is per-user only (see "perMachine": false and "allowElevation":
; false in package.json's nsis config) — there is nothing to actually choose
; between. Without this hook, electron-builder's assisted-installer template
; still shows the "Anyone who uses this computer / Only for me" page (with
; the "Anyone" option merely grayed out), because that page is inserted
; whenever the install isn't forced fully per-machine, regardless of the
; elevation setting. customInstallMode is the officially supported hook for
; skipping that page outright: setting $isForceCurrentInstall causes the
; page's own PRE function to Abort before it ever builds the dialog, and the
; installer silently proceeds as a per-current-user install.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; ── Uninstall keeps the user's data (v3) ────────────────────────────────
; The stock uninstaller runs "RMDir /r $INSTDIR", which also wipes the live
; evidence folder that sits next to the .exe. A customer who uninstalls (or
; whose update runs the old uninstaller) must keep their evidence files, so
; this macro replaces that step: it removes everything inside $INSTDIR EXCEPT
; the evidence folder, then removes $INSTDIR only if nothing is left in it.
; Together with "deleteAppDataOnUninstall": false (settings in %APPDATA%) and
; the license cache living in a sibling folder, uninstall no longer deletes
; school data, evidence or activation. Nothing here talks to the server.
!macro customRemoveFiles
  SetOutPath $TEMP
  FindFirst $R0 $R1 "$INSTDIR\*.*"
  keepdata_loop:
    StrCmp $R1 "" keepdata_done
    StrCmp $R1 "." keepdata_next
    StrCmp $R1 ".." keepdata_next
    StrCmp $R1 "معايير التقويم والاعتماد المدرسي" keepdata_next
    IfFileExists "$INSTDIR\$R1\*.*" 0 keepdata_file
      RMDir /r "$INSTDIR\$R1"
      Goto keepdata_next
    keepdata_file:
      Delete "$INSTDIR\$R1"
  keepdata_next:
    FindNext $R0 $R1
    Goto keepdata_loop
  keepdata_done:
  FindClose $R0
  RMDir "$INSTDIR"
!macroend
