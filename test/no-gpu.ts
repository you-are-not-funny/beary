// bun test is headless: never load the native GPU library here. test/e2e.ts covers the GPU.
process.env.MGPU_LIB_PATH = "disabled-in-tests";
