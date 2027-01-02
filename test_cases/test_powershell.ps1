# @args: SiYuan PowerShell 2027
# @output: markdown
Write-Output "## PowerShell 运行测试"
Write-Output ""
Write-Output "- **版本**: $($PSVersionTable.PSVersion)"
Write-Output "- **传入参数**: $($args -join ', ')"
Write-Output "- **计算结果**: 1..10 求和 = $((1..10 | Measure-Object -Sum).Sum)"
