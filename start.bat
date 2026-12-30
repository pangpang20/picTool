@echo off
setlocal enabledelayedexpansion

rem PicTool 启动脚本：默认端口 23801，可用环境变量 PORT 覆盖
if not defined PORT set "PORT=23801"

set "SCRIPT_DIR=%~dp0"
cd /d "%SCRIPT_DIR%"
if errorlevel 1 goto :error

where node >nul 2>nul
if errorlevel 1 (
  echo [start.bat] 错误: 未找到 node，请先安装 Node.js ^>= 18.17
  pause
  exit /b 1
)

rem 端口被占用时：若是 PicTool 进程则直接打开页面，否则报错退出
set "PID_ON_PORT="
for /f "tokens=5" %%P in ('netstat -ano ^| findstr /R /C:":%PORT% .*LISTENING" 2^>nul') do set "PID_ON_PORT=%%P"
if defined PID_ON_PORT (
  powershell -NoProfile -Command "if((Get-CimInstance Win32_Process -Filter 'ProcessId=%PID_ON_PORT%').CommandLine -match 'picTool|src[\/]server\.js'){exit 0}else{exit 1}" >nul 2>nul
  if not errorlevel 1 (
    echo [start.bat] PicTool 已在端口 %PORT% 上运行（PID %PID_ON_PORT%），直接打开页面。
    start "" http://localhost:%PORT%/
    ping -n 2 127.0.0.1 >nul
    exit /b 0
  )
  echo [start.bat] 端口 %PORT% 已被其他进程占用（PID %PID_ON_PORT%）。可 set PORT=其他端口 后重试。
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo [start.bat] 首次运行，正在安装依赖...
  call npm install
  if errorlevel 1 goto :error
)

if not exist "logs" mkdir logs
set "LOG_FILE=%SCRIPT_DIR%logs\pictool.out.log"
set "PID_FILE=%SCRIPT_DIR%logs\pictool.pid"

echo [start.bat] 正在启动 PicTool：http://localhost:%PORT%/
start "PicTool" /min cmd /c "node src/server.js > "%LOG_FILE%" 2>&1"

set /a TRIES=0
set "HTTP_CODE=000"
:wait_ready
ping -n 2 127.0.0.1 >nul
for /f %%C in ('curl -s -o nul -w "%%{http_code}" http://localhost:%PORT%/api/health 2^>nul') do set "HTTP_CODE=%%C"
if "%HTTP_CODE%"=="200" goto :ready
set /a TRIES+=1
if %TRIES% lss 10 goto :wait_ready
echo [start.bat] 启动超时，最近日志：
if exist "%LOG_FILE%" type "%LOG_FILE%"
pause
exit /b 1

:ready
set "PID_ON_PORT="
for /f "tokens=5" %%P in ('netstat -ano ^| findstr /R /C:":%PORT% .*LISTENING" 2^>nul') do set "PID_ON_PORT=%%P"
echo !PID_ON_PORT!> "%PID_FILE%"
echo [start.bat] 启动成功（PID !PID_ON_PORT!），日志：%LOG_FILE%
start "" http://localhost:%PORT%/
ping -n 2 127.0.0.1 >nul
exit /b 0

:error
echo [start.bat] 启动失败，错误码 %errorlevel%
pause
exit /b %errorlevel%
