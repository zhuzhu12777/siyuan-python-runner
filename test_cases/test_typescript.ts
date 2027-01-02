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
