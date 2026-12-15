param(
    [ValidateSet('approved-answer.txt', 'honesty-diagnostics.json', 'semantic-evidence.json')]
    [string]$ArtifactName = 'approved-answer.txt'
)

$ErrorActionPreference = 'Stop'
$directory = $env:ARCANOS_DAEMON_PRIVATE_ANSWER_DIRECTORY
$expectedHash = $env:ARCANOS_DAEMON_PRIVATE_ANSWER_SHA256
$sidType = [Security.Principal.SecurityIdentifier]
$fullControl = [Security.AccessControl.FileSystemRights]::FullControl
$allow = [Security.AccessControl.AccessControlType]::Allow
$containerRules = [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
$fileRules = [Security.AccessControl.InheritanceFlags]::None

function Set-OwnerOnlyDescriptor($descriptor, $inheritance) {
    $descriptor.SetOwner($sid)
    $descriptor.SetAccessRuleProtection($true, $false)
    $descriptor.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
        $sid, $fullControl, $inheritance, [Security.AccessControl.PropagationFlags]::None, $allow
    ))
}

function Assert-OwnerOnlyDescriptor($descriptor, $inheritance) {
    $rules = @($descriptor.GetAccessRules($true, $true, $sidType))
    if (!$descriptor.AreAccessRulesProtected -or !$descriptor.GetOwner($sidType).Equals($sid) -or $rules.Count -ne 1 -or
        !$rules[0].IdentityReference.Equals($sid) -or $rules[0].FileSystemRights -ne $fullControl -or
        $rules[0].IsInherited -or $rules[0].InheritanceFlags -ne $inheritance -or
        $rules[0].PropagationFlags -ne [Security.AccessControl.PropagationFlags]::None -or $rules[0].AccessControlType -ne $allow) {
        throw 'Private answer permissions could not be verified'
    }
}

$file = $null
$stream = $null
$createdFile = $false
$saved = $false
try {
    if ($expectedHash -cnotmatch '^[a-f0-9]{64}$') { throw 'Invalid answer fingerprint' }
    $item = [IO.DirectoryInfo]::new($directory)
    if (!$item.Exists -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Invalid answer directory' }
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $directorySecurity = [Security.AccessControl.DirectorySecurity]::new()
    Set-OwnerOnlyDescriptor $directorySecurity $containerRules
    $item.SetAccessControl($directorySecurity)
    Assert-OwnerOnlyDescriptor ($item.GetAccessControl()) $containerRules

    $file = [IO.Path]::Combine($item.FullName, $ArtifactName)
    $fileSecurity = [Security.AccessControl.FileSecurity]::new()
    Set-OwnerOnlyDescriptor $fileSecurity $fileRules
    $stream = [IO.FileStream]::new($file, [IO.FileMode]::CreateNew, $fullControl,
        [IO.FileShare]::None, 4096, [IO.FileOptions]::WriteThrough, $fileSecurity)
    $createdFile = $true
    Assert-OwnerOnlyDescriptor ($stream.GetAccessControl()) $fileRules

    [Console]::OpenStandardInput().CopyTo($stream)
    $stream.Flush($true)
    $stream.Position = 0
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $actualHash = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
    if ($actualHash -cne $expectedHash) { throw 'Private answer fingerprint does not match' }
    $saved = $true
} catch {
    # Keep response text and storage details out of subprocess output.
} finally {
    if ($null -ne $stream) { $stream.Dispose() }
    if ($createdFile -and !$saved) { try { [IO.File]::Delete($file) } catch {} }
}
if (!$saved) { exit 1 }
