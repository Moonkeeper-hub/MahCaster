#define MyAppName "MahCaster"
#define MyAppId "BA52667D-98DB-43AA-97B8-E158AD3C3189"
#ifndef SharedPluginsRoot
  #define SharedPluginsRoot "{commonappdata}\obs-studio\plugins"
#endif
[Setup]
AppId={{{#MyAppId}}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher=Moonkeeper-hub
AppPublisherURL=https://github.com/Moonkeeper-hub/MahCaster
AppSupportURL=https://github.com/Moonkeeper-hub/MahCaster/issues
VersionInfoVersion={#MyAppVersion}.0
VersionInfoDescription=MahCaster installer for OBS Studio
DefaultDirName={code:DefaultObsRoot}
DisableDirPage=no
DirExistsWarning=no
AppendDefaultDirName=no
UsePreviousAppDir=no
UsePreviousTasks=no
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
CreateUninstallRegKey=not WizardIsTaskSelected('portable')
UninstallFilesDir={code:UninstallDirectory}
[Tasks]
Name: portable; Description: "Portable OBS only: install into the selected OBS folder instead of the shared ProgramData folder"; Flags: unchecked
[Files]
Source: "{#StageDirectory}\*"; DestDir: "{code:PluginDirectory}"; Flags: ignoreversion recursesubdirs createallsubdirs
[Messages]
SelectDirDesc=Select the OBS Studio root containing bin\64bit\obs64.exe.
SelectDirLabel3=Choose the OBS Studio folder you use.
ReadyMemoDir=Selected OBS Studio folder:
[Code]
const
  UninstallKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{{#MyAppId}}_is1';
  InvalidRoot = 'Select an OBS Studio x64 folder containing bin\64bit\obs64.exe, obs.dll and obs-browser.';
  MinimumObsMajorMinor = 33 shl 16;
  MinimumObsPatch = 3;

var
  ObsRoots: TNewComboBox;
  DisabledDll: String;
  InstallCompleted: Boolean;

function ObsRootError(Root: String): String;
var
  VersionMajorMinor, VersionPatchBuild: Cardinal;
begin
  Root := AddBackslash(Root);
  if not GetVersionNumbers(Root + 'bin\64bit\obs64.exe', VersionMajorMinor, VersionPatchBuild) then
    Result := InvalidRoot
  else if (VersionMajorMinor < MinimumObsMajorMinor) or
    ((VersionMajorMinor = MinimumObsMajorMinor) and ((VersionPatchBuild shr 16) < MinimumObsPatch)) then
    Result := 'Update OBS Studio to version 33.0.3 x64 or newer before installing MahCaster.'
  else if not FileExists(Root + 'bin\64bit\obs.dll') or
    not FileExists(Root + 'bin\64bit\obs-frontend-api.dll') or
    not FileExists(Root + 'core\obs-browser\obs-browser.dll') then
    Result := InvalidRoot
  else
    Result := '';
end;

procedure AddRoot(List: TStrings; Root: String);
begin
  Root := RemoveBackslashUnlessRoot(Trim(Root));
  if (Root <> '') and (ObsRootError(Root) = '') and (List.IndexOf(Root) < 0) then
    List.Add(Root);
end;

procedure AddRegistryRoot(List: TStrings; Hive: Integer; Key, Value: String);
var
  Root: String;
begin
  if RegQueryStringValue(Hive, Key, Value, Root) then
    AddRoot(List, Root);
end;

procedure FindObsRoots(List: TStrings);
begin
  AddRegistryRoot(List, HKA, UninstallKey, 'InstallLocation');
  AddRegistryRoot(List, HKCU, 'Software\OBS Studio', '');
  AddRegistryRoot(List, HKLM64, 'Software\OBS Studio', '');
  AddRegistryRoot(List, HKLM32, 'Software\OBS Studio', '');
  AddRoot(List, ExpandConstant('{commonpf64}\obs-studio'));
end;

function DefaultObsRoot(Param: String): String;
var
  Roots: TStringList;
begin
  Result := ExpandConstant('{commonpf64}\obs-studio');
  Roots := TStringList.Create;
  try
    FindObsRoots(Roots);
    if Roots.Count > 0 then
      Result := Roots[0];
  finally
    Roots.Free;
  end;
end;

procedure SelectDetectedRoot(Sender: TObject);
begin
  if ObsRoots.ItemIndex >= 0 then
    WizardForm.DirEdit.Text := ObsRoots.Items[ObsRoots.ItemIndex];
end;

procedure InitializeWizard;
var
  Caption: TNewStaticText;
begin
  ObsRoots := TNewComboBox.Create(WizardForm);
  ObsRoots.Parent := WizardForm.SelectDirPage;
  ObsRoots.Style := csDropDownList;
  FindObsRoots(ObsRoots.Items);
  ObsRoots.ItemIndex := ObsRoots.Items.IndexOf(WizardForm.DirEdit.Text);
  ObsRoots.OnChange := @SelectDetectedRoot;
  Caption := TNewStaticText.Create(WizardForm);
  Caption.Parent := WizardForm.SelectDirPage;
  Caption.Caption := 'Detected OBS folders:';
  Caption.Left := WizardForm.DirEdit.Left;
  Caption.Top := WizardForm.DirEdit.Top + WizardForm.DirEdit.Height + ScaleY(12);
  ObsRoots.Left := Caption.Left;
  ObsRoots.Top := Caption.Top + Caption.Height + ScaleY(4);
  ObsRoots.Width := WizardForm.DirEdit.Width;
  ObsRoots.Visible := ObsRoots.Items.Count > 0;
  Caption.Visible := ObsRoots.Visible;
  if ObsRoots.Visible then
    WizardForm.DiskSpaceLabel.Visible := False;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Problem: String;
begin
  Result := True;
  if (CurPageID = wpSelectDir) and not WizardSilent then
  begin
    Problem := ObsRootError(WizardDirValue);
    if Problem <> '' then
    begin
      MsgBox(Problem, mbError, MB_OK);
      Result := False;
    end;
  end;
end;

function PluginDirectory(Param: String): String;
begin
  if WizardIsTaskSelected('portable') then
    Result := ExpandConstant('{app}\plugins\macra-broadcast')
  else
    Result := ExpandConstant('{#SharedPluginsRoot}\macra-broadcast');
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfo, MemoDirInfo, MemoTypeInfo,
  MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
begin
  Result := MemoDirInfo + NewLine + NewLine + 'MahCaster plugin files:' + NewLine +
    Space + PluginDirectory('') + NewLine + NewLine + MemoTasksInfo;
end;

function UninstallDirectory(Param: String): String;
var
  PreviousTasks, PreviousUninstaller, FileName: String;
begin
  if WizardIsTaskSelected('portable') then
  begin
    Result := ExpandConstant('{app}');
    exit;
  end;

  Result := ExtractFileDir(ExpandConstant('{#SharedPluginsRoot}')) + '\mahcaster-uninstall';
  { Reuse the shared installation's log when the selected OBS root changes. }
  if RegQueryStringValue(HKA, UninstallKey, 'Inno Setup: Selected Tasks', PreviousTasks) and
    (Pos(',portable,', ',' + PreviousTasks + ',') > 0) then
    exit;
  if RegQueryStringValue(HKA, UninstallKey, 'UninstallString', PreviousUninstaller) then
  begin
    PreviousUninstaller := RemoveQuotes(PreviousUninstaller);
    FileName := ExtractFileName(PreviousUninstaller);
    if (Length(FileName) = 12) and (CompareText(Copy(FileName, 1, 5), 'unins') = 0) and
      (CompareText(ExtractFileExt(FileName), '.exe') = 0) and
      FileExists(PreviousUninstaller) and FileExists(ChangeFileExt(PreviousUninstaller, '.dat')) then
      Result := ExtractFileDir(PreviousUninstaller);
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  LegacyDll, Backup: String;
begin
  Result := ObsRootError(ExpandConstant('{app}'));
  if Result <> '' then
    exit;
  LegacyDll := ExpandConstant('{app}\obs-plugins\64bit\macra-broadcast.dll');
  if not FileExists(LegacyDll) then
    exit;

  Backup := LegacyDll + '.mahcaster-disabled';
  if FileExists(Backup) then
  begin
    Result := 'A legacy MahCaster DLL and its backup are both present. Resolve the duplicate before continuing: ' + LegacyDll;
    exit;
  end;
  if WizardSilent or (SuppressibleMsgBox('An older MahCaster DLL is installed in this OBS folder. To prevent a duplicate, Setup can rename it to a backup. Close OBS before continuing.' + #13#10 +
    LegacyDll + #13#10 + 'Backup: ' + Backup,
    mbConfirmation, MB_YESNO, IDNO) <> IDYES) then
  begin
    Result := 'Disable the legacy MahCaster DLL before continuing: ' + LegacyDll;
    exit;
  end;
  if RenameFile(LegacyDll, Backup) then
    DisabledDll := LegacyDll
  else
    Result := 'Could not back up the legacy MahCaster DLL. Close OBS and try again: ' + LegacyDll;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssDone then
    InstallCompleted := True;
end;

procedure DeinitializeSetup;
begin
  if (DisabledDll <> '') and not InstallCompleted then
    if not RenameFile(DisabledDll + '.mahcaster-disabled', DisabledDll) then
      Log('Could not restore the legacy MahCaster DLL from ' + DisabledDll + '.mahcaster-disabled');
end;
