# 2026-12-29 增加 start.bat / stop.bat

## 本次实现功能
- 新增 `start.bat`：
  - 双击即可在后台启动 PicTool（默认端口 23801，`PORT` 环境变量可覆盖）。
  - 自动检查 node 是否可用；`node_modules` 缺失时自动执行 `npm install`。
  - 端口被占用时识别是否已是 PicTool：是则直接打开页面提示已在运行；否则报错退出。
  - 启动后轮询 `/api/health`（最多 10 秒）等待就绪，成功后打开浏览器并写入 `logs\pictool.pid`，日志写入 `logs\pictool.out.log`。
- 新增 `stop.bat`：
  - 优先读取 `logs\pictool.pid`，回退到按端口查找 node 进程。
  - 通过 PowerShell `EncodedCommand` 识别进程命令行（必须匹配 `picTool` 或 `src/server.js`），避免误杀无关进程。
  - `taskkill /T /F` 停止并清理 PID 文件；未发现进程时输出友好提示。
- `tests/scripts.test.js`：校验两个脚本的关键逻辑，包括解码 EncodedCommand 后确实包含 picTool 进程命令行校验。
- `.gitignore` 增加 `logs/`。

## 测试与验证
- `npm test`：10/10 通过。
- 实际执行验证（本轮真实命令）：
  - `cmd //c stop.bat`：成功停止 PID 17352，端口释放。
  - `cmd //c start.bat`：日志输出「启动成功（PID 17992）」，`curl /api/health` 返回 `{"ok":true}`，`logs\pictool.pid` 内容为 `17992`。
  - 再次 `cmd //c stop.bat` 成功停止 PID 17992；随后再次 start 成功。
- 两个脚本均转为 GBK+CRLF 编码，中文提示在 Windows cmd 下显示正常；`start.bat` 的健康检查改用原生 `curl`，等待用 `ping` 延时，避免 PowerShell 旧版本 `try` 语法与 `timeout` 交互环境问题。

## Git 提交
- `78db212` 新增 start.bat/stop.bat：一键后台启动、健康检查、安全停止并按 PID 防误杀；已推送到 `origin/main`（`022a9c1..78db212`）。

## 未解决事项 / 风险
- `start.bat` 健康检查依赖系统自带的 `curl.exe`（Windows 10 1803+ 自带）；极旧系统上需要改为 PowerShell 探测。
- 双击运行时 `pause` 行为依赖用户交互，脚本化调用请直接用 `cmd /c`。
