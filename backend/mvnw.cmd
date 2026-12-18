@echo off
setlocal
if not defined JAVA_HOME (
  if exist "%USERPROFILE%\.m2\tools\jdk-21\bin\javac.exe" set "JAVA_HOME=%USERPROFILE%\.m2\tools\jdk-21"
)
if not exist "%JAVA_HOME%\bin\javac.exe" (
  if exist "%USERPROFILE%\.m2\tools\jdk-21\bin\javac.exe" set "JAVA_HOME=%USERPROFILE%\.m2\tools\jdk-21"
)
set "M2_HOME=%USERPROFILE%\.m2\tools\apache-maven-3.9.9"
if exist "%M2_HOME%\bin\mvn.cmd" (
  call "%M2_HOME%\bin\mvn.cmd" %*
  exit /b %ERRORLEVEL%
)
mvn %*
