param(
  [string]$Src = ".shots",
  [string]$Dst = ".shots/reel"
)
Add-Type -AssemblyName System.Drawing
$targets = @(
  @{ Name = "landing-hero";     Width = 1200; Quality = 70 },
  @{ Name = "console-1440";     Width = 1080; Quality = 62 },
  @{ Name = "console-globex";   Width = 1080; Quality = 62 },
  @{ Name = "console-vertex";   Width = 1080; Quality = 62 },
  @{ Name = "console-fx";       Width = 1080; Quality = 62 },
  @{ Name = "console-approval"; Width = 1080; Quality = 62 },
  @{ Name = "console-northwind";Width = 1080; Quality = 62 },
  @{ Name = "console-lumen";    Width = 1080; Quality = 62 },
  @{ Name = "console-audit";    Width = 1080; Quality = 62 },
  @{ Name = "console-mobile";   Width = 520;  Quality = 70 },
  @{ Name = "console-chores";   Width = 1080; Quality = 62 },
  @{ Name = "letter-p1";        Width = 860;  Quality = 72 }
)
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() |
  Where-Object { $_.MimeType -eq "image/jpeg" } |
  Select-Object -First 1
New-Item -ItemType Directory -Force -Path $Dst | Out-Null
foreach ($t in $targets) {
  $in = Join-Path $Src ($t.Name + ".png")
  if (-not (Test-Path $in)) { Write-Output ("MISS " + $in); continue }
  $img = [System.Drawing.Image]::FromFile((Resolve-Path $in))
  $scale = [Math]::Min(1.0, $t.Width / $img.Width)
  $w = [int]($img.Width * $scale)
  $h = [int]($img.Height * $scale)
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = "HighQualityBicubic"
  $g.DrawImage($img, 0, 0, $w, $h)
  $g.Dispose()
  $img.Dispose()
  $ps = New-Object System.Drawing.Imaging.EncoderParameters 1
  $ps.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]$t.Quality)
  $out = Join-Path $Dst ($t.Name + ".jpg")
  $bmp.Save($out, $codec, $ps)
  $bmp.Dispose()
  Write-Output ("{0}  {1}x{2}  {3} bytes" -f $t.Name, $w, $h, (Get-Item $out).Length)
}
