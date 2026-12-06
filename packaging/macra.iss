#define MyAppName "MahCaster"
[Setup]
AppId={{BA52667D-98DB-43AA-97B8-E158AD3C3189}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher=Moonkeeper-hub
AppPublisherURL=https://github.com/Moonkeeper-hub/MahCaster
AppSupportURL=https://github.com/Moonkeeper-hub/MahCaster/issues
VersionInfoVersion={#MyAppVersion}.0
VersionInfoDescription=MahCaster installer for OBS Studio
DefaultDirName={commonpf}\obs-studio
AppendDefaultDirName=no
UsePreviousAppDir=yes
DisableProgramGroupPage=yes
OutputDir={#OutputDirectory}
OutputBaseFilename=MahCaster-Setup-v{#MyAppVersion}-win-x64
SetupArchitecture=x64
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=admin
PrivilegesRequiredOverridesAllowed=dialog
UninstallDisplayName={#MyAppName}
CreateUninstallRegKey=not IsTaskSelected('portable')
[Tasks]
Name: portable; Description: "Install into the selected portable OBS instance"; Flags: unchecked
[Files]
Source: "{#StageDirectory}\*"; DestDir: "{code:PluginDirectory}"; Flags: ignoreversion recursesubdirs createallsubdirs
[Messages]
SelectDirDesc=Select the OBS Studio root containing bin\64bit\obs64.exe.
[Code]
function ValidateRoot(Root: String): Boolean;
var
  Version: String;
begin
  Result := GetVersionNumbersString(AddBackslash(Root) + 'bin\64bit\obs64.exe', Version) and
    ((Version = '33.0.3') or (Version = '33.0.3.0'));
end;

function PluginDirectory(Param: String): String;
begin
  if WizardIsTaskSelected('portable') then
    Result := ExpandConstant('{app}\plugins\macra-broadcast')
  else
    Result := ExpandConstant('{commonappdata}\obs-studio\plugins\macra-broadcast');
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not ValidateRoot(ExpandConstant('{app}')) then
    Result := 'Select the OBS Studio 33.0.3 x64 root folder containing bin\64bit\obs64.exe.';
end;
