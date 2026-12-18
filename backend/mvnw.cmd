@echo off
setlocal
set "M2_HOME=%USERPROFILE%\.m2\tools\apache-maven-3.9.9"
if exist "%M2_HOME%\bin\mvn.cmd" (
  call "%M2_HOME%\bin\mvn.cmd" %*
  exit /b %ERRORLEVEL%
)
mvn %*
