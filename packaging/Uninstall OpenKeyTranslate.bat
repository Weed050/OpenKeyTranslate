@echo off
rem Uninstall OpenKeyTranslate: a list of everything the app keeps on this computer (path + size) opens in a new
rem window; what stays marked is moved to the Recycle Bin (Restore there brings it back). Your projects and the
rem database are listed but not marked. Nothing moves before you confirm. Close OpenKeyTranslate first.
rem The program folder (this one) goes last, after that window closes. Same as: OpenKeyTranslate.exe --uninstall
rem "start": the list runs in its own window, so this batch file is not running any more when its folder is moved.
start "OpenKeyTranslate - uninstall" /D "%USERPROFILE%" "%~dp0OpenKeyTranslate.exe" --uninstall
