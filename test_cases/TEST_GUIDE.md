# `siyuan-python-runner` 多语言测试说明

本文档提供插件的完整手工验收步骤与各语言测试用例。可直接将本文档导入（或复制各代码块到）思源笔记中，逐块点击右上角 **▶** 按钮或按 `Ctrl + Enter` 进行验证。

---

## 一、测试前准备

1. **覆盖安装最新插件**：
   - 将仓库根目录下的 `dist/` 全部文件（或解压 `package.zip`）覆盖到 `<思源工作空间>/data/plugins/siyuan-python-runner/`。
   - 刷新页面或重启思源笔记。
   - 打开 **设置 → 集市 → 已下载 → 插件**，确认 **Python / 多语言代码运行器** 已更新为最新构建版本且处于启用状态。
2. **文件清单（位于本目录 `test_cases/`）**：
   - `i3c_hci_desc_decoder.py`：核心 Python 实战脚本（CLI 传参 + 交互 REPL + 批量 stdin + Markdown 输出）
   - `test_python_matplotlib.py`：Python `numpy` + `matplotlib` 嵌图 + Markdown 表格
   - `test_python_interactive.py`：Python 轻量实时 `input()` 弹窗与回显开关测试
   - `test_javascript.js`：JavaScript（桌面端 Node.js / 浏览器端 Blob Web Worker 沙箱）
   - `test_typescript.ts`：TypeScript（自动探测 `tsx` / `ts-node` / `bun` / `deno` / `node`）
   - `test_shell.sh`：Bash / Shell 脚本（`# @args` + `# @stdin`）
   - `test_powershell.ps1`：Windows PowerShell（`# @args` + Markdown 渲染）
   - `test_c.c`：C 语言两步编译运行（`gcc` / `clang` + `-lm` + `// @args` + `// @stdin`）
   - `test_cpp.cpp`：C++17 两步编译运行（`g++` / `clang++` + Markdown 渲染）
   - `test_go.go`：Go（`go run` + `os.Args` + `os.Stdin`）
   - `test_rust.rs`：Rust（`rustc` 编译运行 + `args` + `stdin`）
   - `test_java.java`：Java（自动识别 `public class HelloSiYuan`）
   - `test_perl.pl` / `test_lua.lua` / `test_ruby.rb` / `test_php.php` / `test_r.R`：脚本语言用例
   - `test_verilog_custom.v`：自定义语言 JSON 配置示例（Verilog `iverilog` + `vvp`）

---

## 二、Python 重点回归测试（使用 `i3c_hci_desc_decoder.py`）

将同目录下的 `i3c_hci_desc_decoder.py` 完整内容粘贴到思源的一个 `python` 代码块中，依次测试以下 4 个场景：

### 场景 1A：首次无 `# @args` 自动弹窗 + 命令行单次解码（原生 Markdown 渲染）
1. 保持代码顶部**没有任何 `# @args:` 注释**，按 `Ctrl + Enter` 运行。
2. **期望行为**：
   - 自动弹出「输入命令行参数 (sys.argv)」对话框，且「写入代码块顶部 `# @args` 注释」默认勾选。
   - 在输入框填入：
     ```text
     --format md cmd 101_5188_4000_0000_0000_0007_c883_c061
     ```
   - 点击 **运行**。
3. **期望结果**：
   - 代码块顶部自动写入 `# @args: --format md cmd 101_5188_4000_0000_0000_0007_c883_c061`。
   - 下方生成唯一一个「✅ Python 运行结果」块，且**直接渲染为思源原生二级/三级标题和 Markdown 表格**（不再包在 `text` 代码块里）。
   - 右上角无任何 `block not found` 提示。

### 场景 1B：交互式 `i3c-hci>` REPL 实时弹窗 + 实时刷新结果块
1. 点击代码块右上角 **参数图标**，清空命令行参数和标准输入，点击 **保存并运行**（顶部写入空 `# @args:`）。
2. **期望行为**：
   - 代码进入交互模式，弹出「Python 交互输入」弹窗，预览区显示 3 行交互模式 header，下方结果块同步显示 `⏳ 交互运行中`。
   - 第 1 次输入：`dat 0x2008_9030 0x0406_A5FF --format md` 按 Enter。
   - 弹窗再次弹出等待下一条命令时，**预览区与笔记下方的结果块应已实时刷新出刚才的 DAT 原生 Markdown 解析表格**。
   - 第 2 次输入：`resp 0x5200_0004 --format md` 按 Enter。
   - 点击 **结束输入 (EOF)**（或输入 `q` 按 Enter）。
3. **期望结果**：
   - 进程优雅退出，结果块状态变为 `✅ 成功`，完整保留两条解码表格，不重复生成多个输出块、无空块。

### 场景 1C：批量 `# @stdin:` 管道模式
1. 点击代码块右上角 **参数图标**：
   - 命令行参数填：`--format md`
   - 预填标准输入填两行：
     ```text
     resp 0x0200_0010
     ibi 0x0301_1104
     ```
   - 点击 **保存并运行**。
2. **期望结果**：不弹出交互框，直接一次性解码两条描述符并自动退出，下方输出两份原生 Markdown 解析表。

### 场景 1D：Python Matplotlib 嵌图测试（`test_python_matplotlib.py`）
直接运行下方代码块（桌面端和网页端 Pyodide 均可测试）：

```python
# @output: markdown
import numpy as np
import matplotlib.pyplot as plt

x = np.linspace(0, 2 * np.pi, 200)
y1 = np.sin(x)
y2 = np.cos(x)

print("## Python Matplotlib 嵌图测试")
print()
print("| 曲线 | 最大值 | 最小值 | 均值 |")
print("| :---: | :---: | :---: | :---: |")
print(f"| `sin(x)` | {y1.max():.4f} | {y1.min():.4f} | {y1.mean():.4f} |")
print(f"| `cos(x)` | {y2.max():.4f} | {y2.min():.4f} | {y2.mean():.4f} |")

plt.figure(figsize=(6, 3.2))
plt.plot(x, y1, label="sin(x)")
plt.plot(x, y2, label="cos(x)", linestyle="--")
plt.title("思源笔记 Matplotlib 自动嵌图测试")
plt.xlabel("x (rad)")
plt.ylabel("value")
plt.grid(True, alpha=0.3)
plt.legend()
plt.show()
```

- **期望结果**：同一结果块中上方渲染 Markdown 表格，下方自动嵌入上传至 `assets/` 的正弦/余弦 PNG 图表。

---

## 三、跨端语言测试（桌面端 + 浏览器 / Docker 端）

### 1. JavaScript（`test_javascript.js`）
> 桌面端若已安装 Node.js 会显示 `本机 JavaScript`；未安装 Node.js 或在浏览器/Docker 端会自动切换至 `JS 沙箱 (Worker)`。

```javascript
// @args: --env prod "SiYuan Note"
// @output: markdown
const userArgs = typeof process !== "undefined" ? process.argv.slice(2) : [];

async function main() {
  await new Promise((r) => setTimeout(r, 30));
  const data = [
    { item: "Runtime", value: typeof process !== "undefined" ? process.argv[0] : "JS Worker" },
    { item: "Args", value: JSON.stringify(userArgs) },
    { item: "Sum 1..100", value: String((100 * 101) / 2) }
  ];

  console.log("## JavaScript 运行测试");
  console.log("");
  console.log("| 项目 | 结果 |");
  console.log("| :--- | :--- |");
  for (const row of data) {
    console.log(`| **${row.item}** | \`${row.value}\` |`);
  }
}

main();
```

- **期望结果**：渲染出 Markdown 表格，`Args` 为 `["--env","prod","SiYuan Note"]`，`Sum 1..100` 为 `5050`。

---

## 四、桌面端多语言测试（按本机已安装环境挑选测试）

> 注：在浏览器 / Docker 端点击以下语言块时，应弹出友好提示「仅支持在思源桌面客户端运行」，不会报错崩溃。

### 2. C 语言（`test_c.c` — 验证 `gcc`/`clang` 编译 + 运行 + `// @args` + `// @stdin`）

```c
// @args: 9 16 25
// @stdin: 42
#include <math.h>
#include <stdio.h>
#include <stdlib.h>

int main(int argc, char *argv[]) {
    printf("C Compiler Test (argc=%d)\n", argc);
    for (int i = 1; i < argc; i++) {
        double v = atof(argv[i]);
        printf("  sqrt(%.1f) = %.2f\n", v, sqrt(v));
    }
    int x = 0;
    if (scanf("%d", &x) == 1) {
        printf("Stdin integer = %d, squared = %d\n", x, x * x);
    }
    return 0;
}
```

- **期望结果**：右上角先短暂显示 `正在编译...`，随后输出 `sqrt(9.0)=3.00`、`sqrt(16.0)=4.00`、`sqrt(25.0)=5.00` 及 `Stdin integer = 42, squared = 1764`。
- **异常测试**：故意删掉一个分号 `;` 再运行，确认结果块清晰输出编译器 `stderr` 报错且标题变为 `❌ C 运行结果`。

### 3. C++17（`test_cpp.cpp` — 验证 `g++`/`clang++` + 多行 `// @stdin` + Markdown 输出）

```cpp
// @args: C++17 SiYuan
// @stdin: 5
// @stdin: 10 2 8 1 9
// @output: markdown
#include <algorithm>
#include <iostream>
#include <vector>

int main(int argc, char* argv[]) {
    std::cout << "## C++17 运行测试\n\n";
    std::cout << "- **命令行参数**：";
    for (int i = 1; i < argc; ++i) {
        std::cout << "`" << argv[i] << "`" << (i + 1 < argc ? ", " : "");
    }
    std::cout << "\n";

    int n = 0;
    if (std::cin >> n && n > 0) {
        std::vector<int> nums(n);
        for (int i = 0; i < n; ++i) std::cin >> nums[i];
        std::sort(nums.begin(), nums.end());
        std::cout << "- **排序结果**：";
        for (int i = 0; i < n; ++i) {
            std::cout << nums[i] << (i + 1 < n ? " < " : "\n");
        }
    }
    return 0;
}
```

- **期望结果**：原生 Markdown 渲染出排序结果 `1 < 2 < 8 < 9 < 10`。

### 4. Shell / Bash（`test_shell.sh` — macOS / Linux / Windows Git Bash）

```bash
#!/usr/bin/env bash
# @args: hello "SiYuan Shell"
# @stdin: line_from_stdin_1
# @stdin: line_from_stdin_2

echo "Shell Args ($#): $*"
echo "Arg1=$1 | Arg2=$2"
read -r first_line
read -r second_line
echo "Stdin1=${first_line}"
echo "Stdin2=${second_line}"
uname -s
```

- **期望结果**：`Arg1=hello | Arg2=SiYuan Shell`（带引号参数不拆碎），正确打印两行 stdin 与系统名。

### 5. PowerShell（`test_powershell.ps1` — Windows 重点验证）

```powershell
# @args: SiYuan PowerShell 2027
# @output: markdown
Write-Output "## PowerShell 运行测试"
Write-Output ""
Write-Output "- **版本**: $($PSVersionTable.PSVersion)"
Write-Output "- **传入参数**: $($args -join ', ')"
Write-Output "- **计算结果**: 1..10 求和 = $((1..10 | Measure-Object -Sum).Sum)"
```

### 6. TypeScript（`test_typescript.ts`）

```typescript
// @args: alpha beta 42
interface TaskItem {
  id: number;
  title: string;
  done: boolean;
}

const tasks: TaskItem[] = [
  { id: 1, title: "解析 TypeScript 类型", done: true },
  { id: 2, title: "传递命令行参数", done: true }
];

console.log("TypeScript OK! Args:", process.argv.slice(2));
for (const t of tasks) {
  console.log(`[${t.done ? "x" : " "}] #${t.id} ${t.title}`);
}
```

### 7. Go（`test_go.go`）

```go
// @args: go-runner demo
// @stdin: Alice
// @stdin: Bob
package main

import (
	"bufio"
	"fmt"
	"os"
	"strings"
)

func main() {
	fmt.Printf("Go Args: %v\n", os.Args[1:])
	scanner := bufio.NewScanner(os.Stdin)
	var names []string
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line != "" {
			names = append(names, line)
		}
	}
	fmt.Printf("Go Stdin Names (%d): %s\n", len(names), strings.Join(names, ", "))
}
```

### 8. Rust（`test_rust.rs`）

```rust
// @args: rustc siyuan
// @stdin: hello rust
use std::env;
use std::io::{self, BufRead};

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    println!("Rust Args: {:?}", args);
    let stdin = io::stdin();
    for (idx, line) in stdin.lock().lines().enumerate() {
        if let Ok(text) = line {
            println!("Line {}: {}", idx + 1, text.to_uppercase());
        }
    }
}
```

### 9. Java（`test_java.java` — 验证自动识别 `public class HelloSiYuan`）

```java
// @args: Java11+ SiYuan
// @stdin: 100 200
import java.util.Arrays;
import java.util.Scanner;

public class HelloSiYuan {
    public static void main(String[] args) {
        System.out.println("Java Class: HelloSiYuan");
        System.out.println("Args: " + Arrays.toString(args));
        try (Scanner sc = new Scanner(System.in)) {
            if (sc.hasNextInt()) {
                int a = sc.nextInt();
                int b = sc.hasNextInt() ? sc.nextInt() : 0;
                System.out.printf("Stdin sum: %d + %d = %d%n", a, b, a + b);
            }
        }
    }
}
```

### 10. 其他脚本语言（Perl / Lua / Ruby / PHP / R）

```perl
# @args: perl5 siyuan
# @stdin: MIPI I3C HCI
use strict;
use warnings;

print "Perl Args: ", join(", ", @ARGV), "\n";
my $line = <STDIN>;
chomp($line) if defined $line;
print "Perl Stdin: ", (defined $line ? $line : "(none)"), "\n";
```

```php
<?php
// @args: php8 siyuan
// @stdin: hello php
echo "PHP Args: " . implode(", ", array_slice($argv, 1)) . "\n";
$line = trim(fgets(STDIN) ?: "");
echo "PHP Stdin: " . $line . "\n";
```

```lua
-- @args: lua54 siyuan
-- @stdin: hello lua
print("Lua Args:", table.concat(arg, ", "))
local line = io.read("*l")
print("Lua Stdin:", line or "(none)")
```

---

## 五、自定义语言配置与边界功能测试

### 1. 自定义语言（Verilog 示例：`test_verilog_custom.v`）
1. 打开插件设置 → **自定义语言运行命令（JSON 数组）**，填入：
   ```json
   [
     {
       "id": "verilog",
       "label": "Verilog",
       "aliases": ["verilog", "v", "sv"],
       "ext": ".v",
       "commentPrefix": "//",
       "compile": "iverilog -g2012 -o {out} {file}",
       "run": "vvp {out}"
     }
   ]
   ```
2. 点击确认保存，回到文档查看下方 `verilog` 代码块，右上角应**立刻出现运行按钮**（无需重启思源）：

```verilog
module tb_counter;
    reg clk = 0;
    reg [3:0] cnt = 0;

    always #5 clk = ~clk;

    initial begin
        $display("=== Verilog Custom Runner Test ===");
        repeat (5) begin
            @(posedge clk);
            cnt <= cnt + 1;
            #1 $display("t=%0t cnt=%0d (0x%0h)", $time, cnt, cnt);
        end
        $display("PASS");
        $finish;
    end
endmodule
```

### 2. 参数面板回写注释前缀检查
- 在 `javascript` / `c` / `cpp` 代码块上点击右上角 **参数图标**，修改参数后点击 **仅保存注释**：
  - **期望**：自动使用 `// @args:`、`// @stdin:`、`// @output:`（而非 Python 的 `#`），不破坏代码语法。
- 在 `php` 代码块上点击参数图标保存：
  - **期望**：`<?php` 保留在第 1 行，`// @args:` 写在 `<?php` 之后。

### 3. 设置项开关与异常处理检查
- **禁用指定语言**：在设置页「禁用运行按钮的语言」填入 `bash`，保存后文档里的 `bash` 代码块运行按钮应即时消失。
- **关闭多语言开关**：关闭「启用多语言代码运行」，仅保留 Python 代码块运行按钮，其它语言按钮即时隐藏。
- **非法 JSON 校验**：在「自定义语言运行命令」故意填入 `[bad json`，点击保存应弹出红色错误提示并拒绝覆盖旧配置。
- **死循环中断测试**：在 `js` 或 `python` 代码块写 `while(true){}` / `while True: pass`，运行后点击右上角红色 **⏹ 停止** 按钮，确认立即中止且状态显示 `⏹ 已中断`。

---

## 六、验收清单汇总

- [ ] Python `i3c_hci_desc_decoder.py` 首次缺参弹窗、CLI `--format md`、交互 REPL 实时刷新、`# @stdin` 批处理均正常
- [ ] Python `matplotlib` 图表上传至 `assets/` 并与 Markdown 表格同块展示
- [ ] JavaScript 桌面端（Node / 沙箱）及浏览器端（JS Worker 沙箱）均正常输出
- [ ] 至少 2 种本机其他语言（如 C/C++、Shell/PowerShell、Go/Java/Perl）运行与传参正常
- [ ] 自定义语言 JSON、禁用语言、错误提示与停止中断均符合预期
