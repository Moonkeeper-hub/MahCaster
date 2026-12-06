@echo off
setlocal
if not defined MACRA_VS_ROOT (
  echo Set MACRA_VS_ROOT to the Visual Studio installation directory.
  exit /b 1
)
call "%MACRA_VS_ROOT%\VC\Auxiliary\Build\vcvars64.bat" 10.0.26100.0 -vcvars_ver=14.44 >nul || exit /b 1
set "PATH=%MACRA_VS_ROOT%\Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja;%PATH%"
if not defined MACRA_BUILD_DIR set "MACRA_BUILD_DIR=obs-plugin/build-ninja"
if not defined MACRA_INTEGRATION_TEST set "MACRA_INTEGRATION_TEST=OFF"
"%MACRA_VS_ROOT%\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe" -S obs-plugin -B "%MACRA_BUILD_DIR%" -G Ninja -DCMAKE_BUILD_TYPE=Release "-DMACRA_INTEGRATION_TEST:BOOL=%MACRA_INTEGRATION_TEST%" -DOBS_SOURCE_DIR="%CD%/.deps-stage4/src/obs-studio-33.0.3" -DOBS_BROWSER_SOURCE_DIR="%CD%/.deps-stage4/src/obs-browser-08a0ada1d77b7003735823ff07cf1be1fb427ac1" -DOBS_IMPORT_DIR="%CD%/.deps-stage4" -DCMAKE_PREFIX_PATH="%CD%/.deps-stage4/qt" || exit /b 1
"%MACRA_VS_ROOT%\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe" --build "%MACRA_BUILD_DIR%"
