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
