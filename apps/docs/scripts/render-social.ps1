Add-Type -AssemblyName System.Drawing
$cards = @(
  @{ key = 'en'; text = 'Documentation'; subtitle = 'Set up KomaBot and learn how to use it'; font = 'Segoe UI' },
  @{ key = 'ar'; text = 'التوثيق'; subtitle = 'تعرّف على إعداد KomaBot وطريقة استخدامه'; font = 'Segoe UI'; rtl = $true },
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

$public = Join-Path $PSScriptRoot '..\public'
$mascot = [System.Drawing.Image]::FromFile((Join-Path $public 'icon-48.png'))
$brand = [System.Drawing.Font]::new('Segoe UI', 35, 'Bold', 'Pixel')
$light = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(245, 244, 240))
$muted = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(166, 164, 159))
$rule = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(48, 48, 47))

try {
  foreach ($card in $cards) {
    $bmp = [System.Drawing.Bitmap]::new(1200, 630)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $title = [System.Drawing.Font]::new($card.font, 80, 'Bold', 'Pixel')
    $subtitle = [System.Drawing.Font]::new($card.font, 34, 'Regular', 'Pixel')
    $flow = [System.Drawing.StringFormat]::new()
    try {
      $g.Clear([System.Drawing.Color]::FromArgb(13, 13, 13))
      $g.InterpolationMode = 'HighQualityBicubic'
      $g.TextRenderingHint = 'AntiAliasGridFit'
      $markX = if ($card.rtl) { 1048 } else { 92 }
      $brandBox = if ($card.rtl) { [System.Drawing.RectangleF]::new(92, 104, 944, 60) } else { [System.Drawing.RectangleF]::new(166, 104, 942, 60) }
      $g.DrawImage($mascot, [System.Drawing.Rectangle]::new($markX, 89, 60, 60))
      $flow.Alignment = if ($card.rtl) { 'Far' } else { 'Near' }
      $g.DrawString('KomaBot', $brand, $light, $brandBox, $flow)
      $g.DrawLine($rule, 92, 211, 1108, 211)
      if ($card.rtl) {
        $flow.Alignment = 'Near'
        $flow.FormatFlags = 'DirectionRightToLeft'
      }
      $g.DrawString($card.text, $title, $light, [System.Drawing.RectangleF]::new(92, 252, 1016, 118), $flow)
      if ($card.subtitle) {
        $g.DrawString($card.subtitle, $subtitle, $muted, [System.Drawing.RectangleF]::new(92, 388, 1016, 80), $flow)
      }
      $path = Join-Path $public ('social\' + $card.key + '.png')
      $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally {
      $flow.Dispose()
      $subtitle.Dispose()
      $title.Dispose()
      $g.Dispose()
      $bmp.Dispose()
    }
  }
} finally {
  $rule.Dispose()
  $muted.Dispose()
  $light.Dispose()
  $brand.Dispose()
  $mascot.Dispose()
}
