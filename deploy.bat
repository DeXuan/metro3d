@echo off
REM ============================================================
REM 一键部署（静态托管）——与 deploy.sh 对齐：同步运行文件 + PWA/OTA 清单 + 图标，并先备份
REM 用法：设置环境变量后运行
REM   set DEPLOY_HOST=user@your-server
REM   set DEPLOY_DIR=/var/www/metro3d
REM   set PUBLIC_URL=https://example.com/web/metro3d/  (可选，用于部署后自检)
REM   deploy.bat
REM ============================================================
setlocal

if "%DEPLOY_HOST%"=="" (
  echo [错误] 请先设置 DEPLOY_HOST，如: set DEPLOY_HOST=user@server.example.com
  exit /b 1
)
if "%DEPLOY_DIR%"=="" (
  echo [错误] 请先设置 DEPLOY_DIR，如: set DEPLOY_DIR=/var/www/metro3d
  exit /b 1
)

if not exist "index.html" (
  echo [错误] 找不到 index.html，请在本项目目录下执行
  exit /b 1
)

echo ==^> [1/3] 确保远端目录存在
ssh %DEPLOY_HOST% "mkdir -p %DEPLOY_DIR% %DEPLOY_DIR%/icons"

echo ==^> [2/3] 备份远端旧版（index.html + PWA/OTA 文件）
ssh %DEPLOY_HOST% "for f in index.html manifest.json sw.js version.json ota-manifest.js; do if [ -f %DEPLOY_DIR%/$f ]; then cp -f %DEPLOY_DIR%/$f %DEPLOY_DIR%/$f.bak-$(date +%%Y%%m%%d-%%H%%M%%S); fi; done"

echo ==^> [3/3] 上传 index.html + PWA/OTA 文件 + 图标
scp index.html %DEPLOY_HOST%:%DEPLOY_DIR%/
scp manifest.json sw.js version.json ota-manifest.js %DEPLOY_HOST%:%DEPLOY_DIR%/
scp icons/*.png %DEPLOY_HOST%:%DEPLOY_DIR%/icons/

echo 部署完成
if not "%PUBLIC_URL%"=="" (
  ssh %DEPLOY_HOST% "curl -skI '%PUBLIC_URL%' | head -1 || true"
)
endlocal
