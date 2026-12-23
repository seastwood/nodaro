/**
 * Windows computers
 * =================
 *
 * Everything Nodaro runs on another computer is a bash command (git, claude,
 * tmux, the PATH set-up in userSsh.ts OTHER_MACHINE), and its files go over
 * SFTP. A Windows PC can do all of that with what Windows itself ships plus Git
 * for Windows (which Claude Code on Windows needs anyway):
 *
 *   - OpenSSH Server, Windows' own (an optional feature), started at boot and
 *     let through the firewall.
 *   - Git Bash as the SSH shell (HKLM\SOFTWARE\OpenSSH DefaultShell), so a
 *     command arrives at bash exactly as on a Mac. Out of the box it's cmd.exe,
 *     where `bash -lc '…'` either isn't found or starts WSL's Linux, whose files
 *     aren't the ones SFTP shows.
 *   - Nodaro's key where Windows' sshd looks for it: an administrator's in
 *     C:\ProgramData\ssh\administrators_authorized_keys (its sshd_config says
 *     so, and ignores their own ~/.ssh/authorized_keys), anyone else's in
 *     C:\Users\<them>\.ssh\authorized_keys. Both must be writable only by them,
 *     Administrators and SYSTEM, or sshd ignores the file. The user's own file
 *     always gets the key too (and an administrator's the shared one as well):
 *     admin membership is checked by SID, since a name match can miss it. A file
 *     left by a setup by hand may shut Administrators out, or be UTF-16 (from
 *     `echo key > file` in PowerShell), so the block takes ownership first, then
 *     writes it again as ASCII and hands it back to its owner.
 *
 * `windowsSetup()` is one PowerShell block that does all of it (each part only
 * when needed, so running it again, e.g. for another user, is safe) and ends by
 * printing the host key's fingerprint, to compare with what Nodaro shows.
 */

/** A string for PowerShell, single-quoted. */
const ps = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** The PowerShell block to paste into PowerShell (as administrator) on the PC: lets Nodaro in as `user`. */
export function windowsSetup(keyLine: string, user: string): string {
  return `& {
$ErrorActionPreference = 'Stop'
$key = ${ps(keyLine)}
$user = ${ps(user)}
Write-Host '1/4 OpenSSH Server'
if (-not (Get-Service sshd -ErrorAction SilentlyContinue)) { Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0 | Out-Null }
Set-Service sshd -StartupType Automatic
Start-Service sshd
if (-not (Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue)) { New-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -DisplayName 'OpenSSH Server (sshd)' -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22 | Out-Null }
Write-Host '2/4 Git for Windows'
$find = { @("$env:ProgramFiles\\Git\\bin\\bash.exe", "\${env:ProgramFiles(x86)}\\Git\\bin\\bash.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1 }
$bash = & $find
if (-not $bash) {
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { throw 'Git for Windows is needed. Get it from https://git-scm.com/download/win, then paste this again.' }
  winget install --id Git.Git -e --source winget --silent --scope machine --accept-package-agreements --accept-source-agreements
  $bash = & $find
  if (-not $bash) { throw 'Git for Windows did not install. Get it from https://git-scm.com/download/win, then paste this again.' }
}
Write-Host '3/4 Git Bash as the SSH shell'
New-Item -Path 'HKLM:\\SOFTWARE\\OpenSSH' -Force | Out-Null
New-ItemProperty -Path 'HKLM:\\SOFTWARE\\OpenSSH' -Name DefaultShell -Value $bash -PropertyType String -Force | Out-Null
New-ItemProperty -Path 'HKLM:\\SOFTWARE\\OpenSSH' -Name DefaultShellCommandOption -Value '-c' -PropertyType String -Force | Out-Null
Write-Host "4/4 Nodaro's key for $user"
try { $sid = (New-Object Security.Principal.NTAccount $user).Translate([Security.Principal.SecurityIdentifier]).Value } catch { throw "There's no Windows user called $user on this PC: in Nodaro, use the name of their folder in C:\\Users." }
$isAdmin = $false
try { $isAdmin = [bool](Get-LocalGroupMember -SID 'S-1-5-32-544' | Where-Object { $_.SID.Value -eq $sid }) } catch {
  $adminGroup = (New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-544').Translate([Security.Principal.NTAccount]).Value.Split('\\')[-1]
  $isAdmin = [bool](net localgroup $adminGroup | Where-Object { $_.Trim() -match ('(^|\\\\)' + [regex]::Escape($user) + '$') })
}
$addKey = {
  param($file, $owner, $grant)
  $parent = Split-Path $file
  $own = $owner -ne '*S-1-5-32-544'
  if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null } elseif ($own) { takeown /f $parent /a | Out-Null; icacls $parent /grant '*S-1-5-32-544:(OI)(CI)F' | Out-Null }
  if (Test-Path $file) { takeown /f $file /a | Out-Null; icacls $file /grant '*S-1-5-32-544:F' | Out-Null }
  try { $lines = @(if (Test-Path $file) { Get-Content $file | ForEach-Object { $_.Trim() } | Where-Object { $_ } }) } catch { throw "Couldn't read $file even as administrator: delete it, then paste this again. ($_)" }
  if ($lines -notcontains $key) { $lines += $key }
  Set-Content -Path $file -Value $lines -Encoding ascii
  icacls $file /inheritance:r /grant $grant | Out-Null
  icacls $file /setowner $owner | Out-Null
  if ($own) { icacls $parent /setowner $owner | Out-Null }
}
$dir = (Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\ProfileList\\$sid" -ErrorAction SilentlyContinue).ProfileImagePath
if (-not $dir) { $dir = "$env:SystemDrive\\Users\\$user" }
& $addKey "$dir\\.ssh\\authorized_keys" "*$sid" @("*\${sid}:F", '*S-1-5-32-544:F', '*S-1-5-18:F')
if ($isAdmin) { & $addKey "$env:ProgramData\\ssh\\administrators_authorized_keys" '*S-1-5-32-544' @('*S-1-5-32-544:F', '*S-1-5-18:F') }
Restart-Service sshd
$print = & "$env:WINDIR\\System32\\OpenSSH\\ssh-keygen.exe" -lf "$env:ProgramData\\ssh\\ssh_host_ed25519_key.pub"
Write-Host ''
Write-Host "Done: Nodaro can log in as $user$(if ($isAdmin) { ' (an administrator)' })."
Write-Host "Fingerprint for Nodaro to show: $print"
}`;
}

/**
 * A command to run in a terminal (a pty) on Windows. There, sshd hands it to the shell without quoting it
 * (`bash.exe -c bash -lc '…'`), so bash -c got only the first word: an empty prompt opened and the command never
 * ran. This makes it one word with nothing to quote: bash decodes it and runs it, the terminal still its input.
 */
export function windowsPtyCommand(command: string): string {
  return `.\${IFS}<(base64\${IFS}-d<<<${Buffer.from(command).toString("base64")})`;
}

/** `uname -s` of Git Bash (MINGW64_NT-10.0-22631), MSYS2 or Cygwin: a Windows PC. */
export function isWindowsUname(s: string): boolean {
  return /MINGW|MSYS|CYGWIN/i.test(s);
}

/**
 * A path as bash on Windows has it (/c/Users/me) → as Windows' SFTP server takes it (C:/Users/me).
 * Anything else is left as it is.
 */
export function winSftpPath(p: string): string {
  const m = p.match(/^\/([a-zA-Z])(\/.*)?$/);
  return m ? `${m[1].toUpperCase()}:${m[2] ?? "/"}` : p;
}

/** C:\Users\me\x (as you'd type it on Windows) → /c/Users/me/x (as bash there has it). */
export function fromWindowsPath(p: string): string {
  const m = p.match(/^([a-zA-Z]):[\\/](.*)$/);
  return m ? `/${m[1].toLowerCase()}/${m[2].replace(/\\/g, "/")}` : p;
}

/**
 * Logged in, but a bash command didn't run in Git Bash: what Windows' shell said, said plainly (null: nothing like that).
 * `uname` is what `uname -s` printed, when anything did.
 */
export function windowsShellProblem(
  name: string,
  out: string,
  uname: string,
): string | null {
  const fix = `run the Windows setup (step 1 under ${name}) in PowerShell as administrator: it makes Git Bash the SSH shell`;
  if (
    /is not recognized as|not recognized as the name of a cmdlet|CommandNotFoundException/i.test(
      out,
    )
  )
    return `Logged in to ${name}, but Windows’ SSH shell there is cmd or PowerShell, which can’t run Nodaro’s commands: ${fix}.`;
  if (
    /Windows Subsystem for Linux|wsl\.exe|has no installed distributions/i.test(
      out,
    ) ||
    /^Linux/.test(uname)
  )
    return `Logged in to ${name}, but its commands went to WSL’s Linux instead of Windows (Nodaro’s files there are Windows’ own): ${fix}.`;
  return null;
}
