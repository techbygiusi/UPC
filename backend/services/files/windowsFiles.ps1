# 1.5.4: file actions of the file manager in a Windows VM (QEMU Guest Agent).
# Runs with Windows PowerShell 5.1 and PowerShell 7. The portal sends this script and its
# values as JSON on stdin; values are never part of the script text.
# Rules: every path is resolved below the root folder; reparse points (symbolic links,
# junctions) are never followed, only removed or renamed as themselves.
# Output: one line "OK:<head>:<base64 of gzip data>" or "ERR:<message>".
param($a)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$sep = [IO.Path]::DirectorySeparatorChar
$win = ($sep -eq '\')
$cmp = [StringComparison]::OrdinalIgnoreCase
if (-not $win) { $cmp = [StringComparison]::Ordinal }
$epoch = New-Object DateTime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc)
$inv = [Globalization.CultureInfo]::InvariantCulture
$RP = [IO.FileAttributes]::ReparsePoint
$DIR = [IO.FileAttributes]::Directory

function Fail([string]$m) { throw ('PORTAL:' + $m) }

$R = [IO.Path]::GetFullPath([string]$a.root)
if ($R.Length -gt 3) { $R = $R.TrimEnd('\', '/') }
if ($R.EndsWith([string]$sep)) { $Rs = $R } else { $Rs = $R + $sep }

function Attr([string]$p) { try { return [IO.File]::GetAttributes($p) } catch { return $null } }
function IsLink([string]$p) { $x = Attr $p; return ($null -ne $x -and ($x -band $RP) -ne 0) }
function IsDir([string]$p) { $x = Attr $p; return ($null -ne $x -and ($x -band $DIR) -ne 0) }
function Exists([string]$p) { return ($null -ne (Attr $p)) }

# <root>/<rel>; $leaf: the last part may be a link itself (delete, rename).
function Res([string]$rel, [bool]$leaf) {
  if ($win -and $rel -match '[\\:*?"<>|]') { Fail 'Invalid path' }
  $parts = @()
  if ($rel) { $parts = $rel.Split('/') }
  $p = $R
  for ($i = 0; $i -lt $parts.Count; $i++) {
    $part = $parts[$i]
    if ($part -eq '' -or $part -eq '.' -or $part -eq '..') { Fail 'Invalid path' }
    $p = [IO.Path]::Combine($p, $part)
    if ((IsLink $p) -and -not ($leaf -and $i -eq $parts.Count - 1)) { Fail 'The path is outside the file manager folder' }
  }
  $full = [IO.Path]::GetFullPath($p)
  if (-not ($full.Equals($R, $cmp) -or $full.StartsWith($Rs, $cmp))) { Fail 'The path is outside the file manager folder' }
  return $full
}

function Name([string]$n) {
  if (-not $n -or $n -eq '.' -or $n -eq '..' -or $n.Contains('/') -or ($win -and $n -match '[\\:*?"<>|]')) { Fail 'Invalid name' }
  return $n
}

function Ver($fi) { return ([long][Math]::Floor(($fi.LastWriteTimeUtc - $epoch).TotalSeconds)).ToString($inv) + '.' + $fi.Length.ToString($inv) }

function Sha([string]$f) {
  $h = [Security.Cryptography.SHA256]::Create()
  $s = [IO.File]::Open($f, 'Open', 'Read', 'ReadWrite')
  try { return ([BitConverter]::ToString($h.ComputeHash($s))).Replace('-', '').ToLowerInvariant() } finally { $s.Close() }
}

function Done([byte[]]$bytes, [string]$head) {
  $ms = New-Object IO.MemoryStream
  $gz = New-Object IO.Compression.GZipStream($ms, [IO.Compression.CompressionMode]::Compress)
  if ($bytes.Length) { $gz.Write($bytes, 0, $bytes.Length) }
  $gz.Close()
  [Console]::Out.Write('OK:' + $head + ':' + [Convert]::ToBase64String($ms.ToArray()) + "`n")
}
function Text([string]$t) { return [Text.Encoding]::UTF8.GetBytes($t) }

# Nine NUL separated fields per entry, as `find -printf` in Linux containers.
function Fmt($fi, [string]$name, $sb) {
  $at = $fi.Attributes
  $isDir = (($at -band $DIR) -ne 0)
  $isLink = (($at -band $RP) -ne 0)
  $kind = 'f'
  if ($isLink) { $kind = 'l' } elseif ($isDir) { $kind = 'd' }
  $tk = 'f'
  if ($isDir) { $tk = 'd' }
  $size = 0
  if (-not $isDir) { try { $size = $fi.Length } catch { $size = 0 } }
  $t = ($fi.LastWriteTimeUtc - $epoch).TotalSeconds.ToString('0.###', $inv)
  $target = ''
  if ($isLink) { try { $target = [string]$fi.LinkTarget } catch { $target = '' } }
  [void]$sb.Append($kind).Append("`0").Append($tk).Append("`0").Append($size.ToString($inv)).Append("`0").Append($t).Append("`0`0`0`0").Append($target).Append("`0").Append($name).Append("`0")
}

function RmTree([string]$p) {
  $at = [IO.File]::GetAttributes($p)
  if (($at -band $RP) -ne 0) {
    if (($at -band $DIR) -ne 0) { try { [IO.Directory]::Delete($p, $false) } catch { [IO.File]::Delete($p) } } else { [IO.File]::Delete($p) }
    return
  }
  if (($at -band $DIR) -ne 0) {
    foreach ($k in (New-Object IO.DirectoryInfo $p).GetFileSystemInfos()) { RmTree $k.FullName }
    [IO.Directory]::Delete($p, $false)
  } else {
    if (($at -band [IO.FileAttributes]::ReadOnly) -ne 0) { [IO.File]::SetAttributes($p, [IO.FileAttributes]::Normal) }
    [IO.File]::Delete($p)
  }
}

# Copies without following links (links are left out).
function CopyTree([string]$from, [string]$to) {
  $at = [IO.File]::GetAttributes($from)
  if (($at -band $RP) -ne 0) { return }
  if (($at -band $DIR) -ne 0) {
    [void][IO.Directory]::CreateDirectory($to)
    foreach ($k in (New-Object IO.DirectoryInfo $from).GetFileSystemInfos()) { CopyTree $k.FullName ([IO.Path]::Combine($to, $k.Name)) }
  } else {
    [IO.File]::Copy($from, $to, $true)
  }
}

function MoveAny([string]$from, [string]$to) {
  try {
    if ((IsDir $from) -and -not (IsLink $from)) { [IO.Directory]::Move($from, $to) } elseif (IsDir $from) { [IO.Directory]::Move($from, $to) } else { [IO.File]::Move($from, $to) }
  } catch {
    # Another volume: copy, then remove the source.
    $x = $_.Exception
    if ($x.InnerException) { $x = $x.InnerException }
    if (-not ($x -is [IO.IOException]) -or (IsLink $from) -or (Exists $to)) { throw }
    CopyTree $from $to
    RmTree $from
  }
}

function Tls() { try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072 } catch { } }

# Loads an upload from the portal; a broken connection continues with a Range request.
function Fetch([string]$url, [string]$file, [long]$size) {
  Tls
  $done = [long]0
  $fails = 0
  $out = [IO.File]::Open($file, 'Create', 'Write', 'None')
  try {
    while ($done -lt $size) {
      $before = $done
      try {
        $req = [Net.HttpWebRequest]::Create($url)
        $req.UserAgent = 'HostingPortal-FileTransfer'
        $req.Timeout = 60000
        $req.ReadWriteTimeout = 120000
        if ($done -gt 0) { $req.AddRange([long]$done) }
        $resp = $req.GetResponse()
        try {
          $s = $resp.GetResponseStream()
          $buf = New-Object byte[] 262144
          while ($true) {
            $r = $s.Read($buf, 0, $buf.Length)
            if ($r -le 0) { break }
            $out.Write($buf, 0, $r)
            $done += $r
          }
        } finally { $resp.Close() }
      } catch {
        if ($done -eq $before) { $fails++ } else { $fails = 0 }
        if ($fails -gt 5) { Fail 'FETCHFAIL' }
        Start-Sleep -Seconds 2
      }
      if ($done -eq $before -and $done -lt $size) { $fails++; if ($fails -gt 5) { Fail 'FETCHFAIL' } }
    }
  } finally { $out.Close() }
}

function Put([string]$u, [byte[]]$buf, [int]$len) {
  Tls
  $req = [Net.HttpWebRequest]::Create($u)
  $req.Method = 'PUT'
  $req.UserAgent = 'HostingPortal-FileTransfer'
  $req.ContentType = 'application/octet-stream'
  $req.Timeout = 300000
  $req.ReadWriteTimeout = 300000
  $req.AllowWriteStreamBuffering = $false
  $req.ContentLength = $len
  if ($len -gt 0) { $s = $req.GetRequestStream(); try { $s.Write($buf, 0, $len) } finally { $s.Close() } }
  $resp = $req.GetResponse()
  $resp.Close()
}

# Sends a stream in parts to the transfer address of the portal.
function Send($in, [long]$size) {
  $part = [long]$a.partBytes
  $buf = New-Object byte[] ([Math]::Max([long]1, [Math]::Min($part, $size)))
  $sent = [long]0
  while ($sent -lt $size) {
    $n = [int][Math]::Min($part, $size - $sent)
    $got = 0
    while ($got -lt $n) {
      $r = $in.Read($buf, $got, $n - $got)
      if ($r -le 0) { Fail 'The file changed while it was read' }
      $got += $r
    }
    Put ($a.url + '?size=' + $size) $buf $got
    $sent += $got
  }
  Put ($a.url + '?done=' + $size) $buf 0
}

function AddTree($zip, [string]$path, [string]$name, [long]$max, $zs) {
  $at = [IO.File]::GetAttributes($path)
  if (($at -band $RP) -ne 0) { return }
  if (($at -band $DIR) -ne 0) {
    if ($name) { [void]$zip.CreateEntry($name + '/') }
    foreach ($k in (New-Object IO.DirectoryInfo $path).GetFileSystemInfos()) {
      $child = $k.Name
      if ($name) { $child = $name + '/' + $k.Name }
      AddTree $zip $k.FullName $child $max $zs
    }
    return
  }
  try { $in = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite') } catch { return }
  try {
    $e = $zip.CreateEntry($name, [IO.Compression.CompressionLevel]::Optimal)
    try { $e.LastWriteTime = (New-Object IO.FileInfo $path).LastWriteTime } catch { }
    $w = $e.Open()
    try { $in.CopyTo($w) } finally { $w.Close() }
  } finally { $in.Close() }
  if ($zs.Length -gt $max) { Fail 'TOOLARGE' }
}

function CheckTarget([string]$t, [string]$expect) {
  if (IsLink $t) { Fail 'The path is outside the file manager folder' }
  if (IsDir $t) { Fail 'A folder with this name already exists' }
  if ($expect -and [IO.File]::Exists($t)) {
    if ((Ver (New-Object IO.FileInfo $t)) -ne $expect) { Fail 'CHANGED' }
  }
}

try {
  switch ([string]$a.op) {
    'list' {
      $d = Res ([string]$a.path) $false
      if (-not [IO.Directory]::Exists($d)) {
        if (-not $a.path) { [void][IO.Directory]::CreateDirectory($d) } else { Fail 'Folder not found' }
      }
      $sb = New-Object Text.StringBuilder
      $n = 0
      $max = [int]$a.max
      foreach ($fi in (New-Object IO.DirectoryInfo $d).EnumerateFileSystemInfos()) {
        if ($n -gt $max) { break }
        Fmt $fi $fi.Name $sb
        $n++
      }
      Done (Text $sb.ToString()) ''
    }
    'search' {
      $d = Res ([string]$a.path) $false
      if (-not [IO.Directory]::Exists($d)) { Fail 'Folder not found' }
      $sb = New-Object Text.StringBuilder
      $n = 0
      $max = [int]$a.max
      $term = [string]$a.term
      $sw = [Diagnostics.Stopwatch]::StartNew()
      $stack = New-Object Collections.Stack
      $stack.Push([object[]]@($d, ''))
      while ($stack.Count -gt 0 -and $n -le $max -and $sw.Elapsed.TotalSeconds -lt 25) {
        $item = $stack.Pop()
        $list = @()
        try { $list = (New-Object IO.DirectoryInfo $item[0]).GetFileSystemInfos() } catch { $list = @() }
        foreach ($fi in $list) {
          $rel = $fi.Name
          if ($item[1]) { $rel = $item[1] + '/' + $fi.Name }
          if ($fi.Name.IndexOf($term, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
            Fmt $fi $rel $sb
            $n++
            if ($n -gt $max) { break }
          }
          if ((($fi.Attributes -band $DIR) -ne 0) -and (($fi.Attributes -band $RP) -eq 0)) { $stack.Push([object[]]@($fi.FullName, $rel)) }
        }
      }
      Done (Text $sb.ToString()) ''
    }
    'read' {
      $f = Res ([string]$a.path) $false
      if (-not [IO.File]::Exists($f)) { Fail 'File not found' }
      $fs = [IO.File]::Open($f, 'Open', 'Read', 'ReadWrite')
      try {
        $size = $fs.Length
        $ver = Ver (New-Object IO.FileInfo $f)
        $tail = ([string]$a.mode -eq 'tail')
        $sn = [int][Math]::Min([long]8000, $size)
        $buf = New-Object byte[] $sn
        if ($tail) { [void]$fs.Seek($size - $sn, 'Begin') } else { [void]$fs.Seek(0, 'Begin') }
        $got = 0
        while ($got -lt $sn) { $r = $fs.Read($buf, $got, $sn - $got); if ($r -le 0) { break }; $got += $r }
        $clean = $sn
        if ([Array]::IndexOf($buf, [byte]0) -ge 0) { $clean = $sn - 1 }
        $head = "$size $sn $clean $ver"
        $limit = [long]$a.limit
        if ($clean -ne $sn -or (-not $tail -and $size -gt $limit)) {
          Done (New-Object byte[] 0) $head
        } else {
          $take = $size
          if ($tail) { $take = [Math]::Min($limit, $size) }
          [void]$fs.Seek($size - $take, 'Begin')
          $data = New-Object byte[] $take
          $got = 0
          while ($got -lt $take) { $r = $fs.Read($data, $got, $take - $got); if ($r -le 0) { break }; $got += $r }
          Done $data $head
        }
      } finally { $fs.Close() }
    }
    'prepare' {
      $d = Res ([string]$a.parent) $false
      if (-not [IO.Directory]::Exists($d)) { Fail 'Folder not found' }
      CheckTarget ([IO.Path]::Combine($d, (Name ([string]$a.name)))) ([string]$a.expect)
      Done (Text ([IO.Path]::GetTempPath())) ''
    }
    'write' {
      $d = Res ([string]$a.parent) $false
      if (-not [IO.Directory]::Exists($d)) { Fail 'Folder not found' }
      $t = [IO.Path]::Combine($d, (Name ([string]$a.name)))
      CheckTarget $t ([string]$a.expect)
      $tmp = [IO.Path]::Combine($d, '.portal-upload-' + [Guid]::NewGuid().ToString('N') + '.tmp')
      try {
        if ($a.parts) {
          $out = [IO.File]::Open($tmp, 'CreateNew', 'Write', 'None')
          try {
            foreach ($part in $a.parts) {
              $in = [IO.File]::OpenRead([string]$part)
              try { $in.CopyTo($out) } finally { $in.Close() }
            }
          } finally { $out.Close() }
        } elseif ($a.url) {
          Fetch ([string]$a.url) $tmp ([long]$a.size)
        } else {
          [IO.File]::WriteAllBytes($tmp, [Convert]::FromBase64String([string]$a.content))
        }
        if ((New-Object IO.FileInfo $tmp).Length -ne [long]$a.size) { Fail 'INCOMPLETE' }
        if ([IO.File]::Exists($t)) {
          # Replace keeps the permissions of the old file; [NullString] because PowerShell
          # would turn $null into an empty path.
          try { [IO.File]::Replace($tmp, $t, [NullString]::Value) }
          catch { [IO.File]::Delete($t); [IO.File]::Move($tmp, $t) }
        } else { [IO.File]::Move($tmp, $t) }
      } finally {
        if ([IO.File]::Exists($tmp)) { try { [IO.File]::Delete($tmp) } catch { } }
        if ($a.parts) { foreach ($part in $a.parts) { try { [IO.File]::Delete([string]$part) } catch { } } }
      }
      Done (Text ((Ver (New-Object IO.FileInfo $t)) + ' ' + (Sha $t))) ''
    }
    'mkdir' {
      $d = Res ([string]$a.parent) $false
      if (-not [IO.Directory]::Exists($d)) { Fail 'Folder not found' }
      $t = [IO.Path]::Combine($d, (Name ([string]$a.name)))
      if (Exists $t) { Fail 'An entry with this name already exists' }
      [void][IO.Directory]::CreateDirectory($t)
      Done (New-Object byte[] 0) ''
    }
    'rename' {
      $d = Res ([string]$a.parent) $false
      if (-not [IO.Directory]::Exists($d)) { Fail 'Folder not found' }
      $old = [IO.Path]::Combine($d, (Name ([string]$a.name)))
      $new = [IO.Path]::Combine($d, (Name ([string]$a.newName)))
      if (-not (Exists $old)) { Fail 'Entry not found' }
      $caseOnly = $win -and $old.Equals($new, [StringComparison]::OrdinalIgnoreCase)
      if ((Exists $new) -and -not $caseOnly) { Fail 'An entry with this name already exists' }
      if ($caseOnly) {
        $mid = [IO.Path]::Combine($d, '.portal-rename-' + [Guid]::NewGuid().ToString('N'))
        MoveAny $old $mid
        MoveAny $mid $new
      } else {
        MoveAny $old $new
      }
      Done (New-Object byte[] 0) ''
    }
    'batch' {
      $act = [string]$a.action
      $ow = [bool]$a.overwrite
      $T = ''
      if ($act -ne 'delete') {
        $T = Res ([string]$a.target) $false
        if (-not [IO.Directory]::Exists($T)) { Fail 'Target folder not found' }
      }
      $sb = New-Object Text.StringBuilder
      $i = 0
      foreach ($it in $a.items) {
        $i++
        $d = Res ([string]$it[0]) $false
        $nm = Name ([string]$it[1])
        $p = [IO.Path]::Combine($d, $nm)
        if (-not (Exists $p)) { [void]$sb.Append('?' + $i + "`n"); continue }
        try {
          if ($act -eq 'delete') {
            RmTree $p
          } else {
            $dest = [IO.Path]::Combine($T, $nm)
            if (Exists $dest) {
              if (-not $ow) { [void]$sb.Append('=' + $i + "`n"); continue }
              RmTree $dest
            }
            if ($act -eq 'move') { MoveAny $p $dest } else {
              if (IsLink $p) { throw 'link' }
              CopyTree $p $dest
            }
          }
          [void]$sb.Append('+' + $i + "`n")
        } catch {
          [void]$sb.Append('-' + $i + "`n")
        }
      }
      Done (Text $sb.ToString()) ''
    }
    'stat' {
      $d = Res ([string]$a.parent) $false
      if (-not [IO.Directory]::Exists($d)) { Fail 'Folder not found' }
      foreach ($nm in $a.names) {
        if ([string]$nm -ne '.') { if (-not (Exists ([IO.Path]::Combine($d, (Name ([string]$nm)))))) { Fail 'Entry not found' } }
      }
      $single = ''
      if (@($a.names).Count -eq 1 -and [string]$a.names[0] -ne '.') {
        $p = [IO.Path]::Combine($d, [string]$a.names[0])
        if ([IO.File]::Exists($p) -and -not (IsLink $p)) { $single = (New-Object IO.FileInfo $p).Length.ToString($inv) }
      }
      Done (Text $single) ''
    }
    'download' {
      $d = Res ([string]$a.parent) $false
      if (-not [IO.Directory]::Exists($d)) { Fail 'Folder not found' }
      $max = [long]$a.maxBytes
      if ($a.single) {
        $f = Res ($(if ($a.parent) { [string]$a.parent + '/' + [string]$a.names[0] } else { [string]$a.names[0] })) $false
        if (-not [IO.File]::Exists($f)) { Fail 'File not found' }
        $in = [IO.File]::Open($f, 'Open', 'Read', 'ReadWrite')
        try {
          if ($in.Length -gt $max) { Fail 'TOOLARGE' }
          Send $in $in.Length
        } finally { $in.Close() }
      } else {
        try { Add-Type -AssemblyName System.IO.Compression } catch { }
        $zp = [IO.Path]::Combine([IO.Path]::GetTempPath(), 'portal-' + [Guid]::NewGuid().ToString('N') + '.zip')
        $zs = [IO.File]::Open($zp, 'CreateNew', 'ReadWrite', 'None')
        try {
          $zip = New-Object IO.Compression.ZipArchive($zs, [IO.Compression.ZipArchiveMode]::Create, $true)
          try {
            foreach ($nm in $a.names) {
              if ([string]$nm -eq '.') { AddTree $zip $d '' $max $zs }
              else {
                $p = [IO.Path]::Combine($d, (Name ([string]$nm)))
                if (-not (Exists $p)) { Fail 'Entry not found' }
                AddTree $zip $p ([string]$nm) $max $zs
              }
            }
          } finally { $zip.Dispose() }
          if ($zs.Length -gt $max) { Fail 'TOOLARGE' }
          [void]$zs.Seek(0, 'Begin')
          Send $zs $zs.Length
        } finally {
          $zs.Close()
          try { [IO.File]::Delete($zp) } catch { }
        }
      }
      Done (New-Object byte[] 0) ''
    }
    default { Fail 'Unknown file action' }
  }
} catch {
  $e = $_.Exception
  while ($e.InnerException -and -not $e.Message.StartsWith('PORTAL:')) { if ($e -is [UnauthorizedAccessException]) { break }; $e = $e.InnerException }
  $m = [string]$e.Message
  if ($m.StartsWith('PORTAL:')) { [Console]::Out.Write('ERR:' + $m.Substring(7) + "`n") }
  elseif ($e -is [UnauthorizedAccessException]) { [Console]::Out.Write("ERR:!denied`n") }
  elseif ($e.HResult -eq -2147024784 -or $e.HResult -eq -2147024857) { [Console]::Out.Write("ERR:!full`n") }
  elseif ($e.HResult -eq -2147024864 -or $e.HResult -eq -2147024863) { [Console]::Out.Write("ERR:!busy`n") }
  else { [Console]::Out.Write('ERR:!' + ($m -replace '[\r\n]+', ' ') + "`n") }
}
