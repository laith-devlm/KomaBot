Add-Type -AssemblyName System.Drawing
$cards = @(
  @{ key = 'de'; text = 'Deutsch'; font = 'Segoe UI' },
  @{ key = 'es'; text = 'Español'; font = 'Segoe UI' },
  @{ key = 'fr'; text = 'Français'; font = 'Segoe UI' },
  @{ key = 'hi'; text = 'हिन्दी'; font = 'Nirmala UI' },
  @{ key = 'it'; text = 'Italiano'; font = 'Segoe UI' },
  @{ key = 'ja'; text = '日本語'; font = 'Yu Gothic UI' },
  @{ key = 'ko'; text = '한국어'; font = 'Malgun Gothic' },
  @{ key = 'pl'; text = 'Polski'; font = 'Segoe UI' },
  @{ key = 'pt-br'; text = 'Português (Brasil)'; font = 'Segoe UI' },
  @{ key = 'ru'; text = 'Русский'; font = 'Segoe UI' },
  @{ key = 'tr'; text = 'Türkçe'; font = 'Segoe UI' },
  @{ key = 'uk'; text = 'Українська'; font = 'Segoe UI' },
  @{ key = 'vi'; text = 'Tiếng Việt'; font = 'Segoe UI' },
  @{ key = 'zh'; text = '简体中文'; font = 'Microsoft YaHei' },
  @{ key = 'zh-tw'; text = '繁體中文'; font = 'Microsoft JhengHei' }
)
$dir = Join-Path $PSScriptRoot '..\public\social'
foreach ($card in $cards) {
  $bmp = New-Object System.Drawing.Bitmap 1200, 630
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.TextRenderingHint = 'AntiAliasGridFit'
  $g.Clear([System.Drawing.Color]::FromArgb(255, 11, 11, 10))
  $brand = New-Object System.Drawing.Font 'Segoe UI', 28
  $title = New-Object System.Drawing.Font $card.font, 64, ([System.Drawing.FontStyle]::Bold)
  $light = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 245, 244, 240))
  $muted = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 166, 164, 159))
  $g.DrawString('KomaBot', $brand, $muted, 72, 180)
  $g.DrawString($card.text, $title, $light, 72, 250)
  $path = Join-Path (Resolve-Path $dir) ($card.key + '.png')
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}
