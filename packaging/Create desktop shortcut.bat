@echo off
rem Puts an "OpenKeyTranslate" shortcut on the desktop that starts OpenKeyTranslate.exe from THIS folder.
rem (A ready-made shortcut cannot be shipped in the zip: a shortcut holds an absolute path, and the zip is unpacked
rem anywhere.) Moved the folder later? Run this file again. The same button: Settings > About in the app.
"%~dp0OpenKeyTranslate.exe" --desktop-shortcut
echo.
pause
