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
