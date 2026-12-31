// Does a program that used mgpu exit cleanly? Run with and without "finish".
import { Gpu } from "../src/gpu/mgpu.ts";
import { ShaderSurface } from "../src/gpu/shader.ts";

const image = new ShaderSurface().render(({ x, w }) => [x.div(w), 0, 0], 64, 64, 1, 0);
console.log(image ? "shader ran" : "no GPU");
if (process.argv.includes("finish")) Gpu.get()?.finish();
process.on("exit", (code) => console.log("exiting with code", code));
