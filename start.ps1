# Starts Lingo and opens it in your browser.
Set-Location $PSScriptRoot
if (-not (Get-Process ollama -ErrorAction SilentlyContinue)) {
    Start-Process "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe" -ArgumentList "serve" -WindowStyle Hidden
}
Start-Job { Start-Sleep 3; Start-Process "http://localhost:8000" } | Out-Null
& "$PSScriptRoot\.venv\Scripts\python.exe" "$PSScriptRoot\server.py"
