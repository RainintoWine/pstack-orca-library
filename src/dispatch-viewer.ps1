$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework

$documentPath = $env:PSTACK_DISPATCH_VIEWER_PATH
$window = [System.Windows.Window]::new()
$window.Title = [IO.Path]::GetFileName($documentPath) + ' - pstack'
$window.Width = 900
$window.Height = 680
$window.MinWidth = 340
$window.MinHeight = 280
$window.WindowStartupLocation = 'CenterScreen'

$layout = [System.Windows.Controls.DockPanel]::new()
$layout.Margin = '16'
$pathLabel = [System.Windows.Controls.TextBlock]::new()
$pathLabel.Text = $documentPath
$pathLabel.TextWrapping = 'Wrap'
$pathLabel.Margin = '0,0,0,12'
[System.Windows.Controls.DockPanel]::SetDock($pathLabel, 'Top')
[void]$layout.Children.Add($pathLabel)

$body = [System.Windows.Controls.TextBox]::new()
$body.Text = [IO.File]::ReadAllText($documentPath)
$body.IsReadOnly = $true
$body.TextWrapping = 'Wrap'
$body.VerticalScrollBarVisibility = 'Auto'
$body.FontFamily = 'Consolas'
$body.FontSize = 14
$body.Padding = '10'
[System.Windows.Automation.AutomationProperties]::SetName($body, 'Document contents')
[void]$layout.Children.Add($body)
$window.Content = $layout

$window.Add_KeyDown({
    param($sender, $eventArgs)
    if ($eventArgs.Key -eq 'Escape') { $sender.Close() }
})
$window.Add_ContentRendered({
    [Console]::WriteLine('ready')
    [Console]::Out.Flush()
})
[void]$window.ShowDialog()
