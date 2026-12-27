import { existsSync, mkdirSync, watch } from "node:fs";

import { announce, CHANGING, change, changingNow } from "./terminals";

/**
 * Terminal number `number` of the benchmark: a page of text that stays as it
 * is, but for one character that changes ten times a second when the
 * measurement in `directory` says so. Runs until interrupted.
 */
const CHANGE_MS = 100;
const LINES = 20;
const FRAMES = "|/-\\";

const [directory, number] = process.argv.slice(2);
if (directory === undefined || number === undefined || !/^\d+$/.test(number)) {
  throw new Error("usage: terminal.ts <directory> <its number, from 1>");
}
const own = Number(number);

const draw = () => {
  const text = Array.from(
    { length: LINES },
    (_, line) => `${line.toString().padStart(2)} The quick brown fox jumps.`,
  );
  // Clears the screen and hides the cursor, whose blink would be a change.
  process.stdout.write(
    `\u001B[2J\u001B[?25l\u001B[H  Terminal ${number}\r\n${text.join("\r\n")}`,
  );
  announce(directory, own, {
    columns: process.stdout.columns,
    rows: process.stdout.rows,
  });
};

let timer: NodeJS.Timeout | undefined;
let frame = 0;
const follow = () => {
  clearInterval(timer);
  timer = changingNow(directory).includes(own)
    ? setInterval(() => {
        frame = (frame + 1) % FRAMES.length;
        process.stdout.write(`\u001B[H${FRAMES[frame] ?? ""}`);
      }, CHANGE_MS)
    : undefined;
};

mkdirSync(directory, { recursive: true });
if (!existsSync(`${directory}/${CHANGING}`)) {
  change(directory, []);
}
draw();
process.stdout.on("resize", draw);
process.on("SIGINT", () => {
  process.stdout.write("\u001B[2J\u001B[H\u001B[?25h");
  process.exit(0);
});
watch(directory, (_, name) => {
  if (name === CHANGING) {
    follow();
  }
});
