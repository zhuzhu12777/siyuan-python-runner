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
