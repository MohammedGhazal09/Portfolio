# Prints the CV onto the sheet in the room. Run with Windows PowerShell (powershell, not pwsh) after replacing the PDF; it uses Windows' own PDF renderer.
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime], [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime], [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$tasks = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
$ofOp = $tasks | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
$ofAct = $tasks | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } | Select-Object -First 1
function Wait-Op($op, $t) { $k = $ofOp.MakeGenericMethod($t).Invoke($null, @($op)); $k.Wait(); $k.Result }
$root = Split-Path $PSScriptRoot
$file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync("$root\src\assets\Mohammed_Ghazal_Full_Stack_Engineer_Resume.pdf")) ([Windows.Storage.StorageFile])
$page = (Wait-Op ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])).GetPage(0)
$opt = New-Object Windows.Data.Pdf.PdfPageRenderOptions
$opt.DestinationWidth = 4096
$mem = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
$ofAct.Invoke($null, @($page.RenderToStreamAsync($mem, $opt))).Wait()
$png = "$env:TEMP\cv-page.png"
$out = [IO.File]::Create($png)
[System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($mem).CopyTo($out)
$out.Close()
ffmpeg -y -loglevel error -i $png -vf "scale=2048:-1:flags=area" -c:v libwebp -lossless 1 "$root\src\room\assets\cv.webp"
Remove-Item $png
