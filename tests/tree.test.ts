import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { translateTree } from "../src/main";

test("mirror compiler, report unsupported files and prune previous output", async () => {
  const root = mkdtempSync(join(tmpdir(), "rc2ts-"));
  const input = join(root, "compiler");
  const output = join(root, "output");
  try {
    mkdirSync(join(input, "crate/src"), { recursive: true });
    const source = join(input, "crate/src/main.rs");
    const target = join(output, "crate/src/main.ts");
    await Bun.write(source, 'fn main() { println!("verify the mirrored compiler directory structure"); }');
    await Bun.write(join(input, "lib.rs"), "pub struct X;");
    await expect(translateTree(input,output)).rejects.toThrow("低於 60%");
    expect(existsSync(join(output,"lib.ts"))).toBe(false);
    await Bun.write(join(input,"lib.rs"),"pub struct X<T>(T);");
    const first = await translateTree(input, output);
    expect(first.written).toBe(1);
    expect(first.errors[0]).toContain("lib.rs");
    expect(await Bun.file(target).text()).toContain('console.log("verify the mirrored compiler directory structure")');
    expect(existsSync(join(output, "lib.ts"))).toBe(false);

    await Bun.write(join(output, "manual.ts"), "// keep");
    rmSync(join(input, "crate"), { recursive: true });
    await translateTree(input, output);
    expect(existsSync(join(output, "crate"))).toBe(false);
    expect(existsSync(join(output, "manual.ts"))).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("full translation mirrors only error code documents and removes obsolete codes", async () => {
  const root = mkdtempSync(join(tmpdir(), "rc2ts-docs-"));
  const input = join(root, "compiler");
  const output = join(root, "output");
  const dir = "rustc_error_codes/src/error_codes";
  const doc = join(dir, "E0004.md");
  try {
    const text = "測試 🦀\r\n";
    await Bun.write(join(input, doc), text);
    await Bun.write(join(input, dir, "notes.md"), "ignore");
    await Bun.write(join(output, dir, "local.md"), "keep");
    expect(await translateTree(input, output)).toEqual({ written: 0, errors: [] });
    expect(await Bun.file(join(output, doc)).text()).toBe(text);
    expect(existsSync(join(output, dir, "notes.md"))).toBe(false);
    await Bun.write(join(input, doc), "updated");
    await translateTree(input, output);
    expect(await Bun.file(join(output, doc)).text()).toBe("updated");
    rmSync(join(input, dir), { recursive: true });
    await translateTree(input, output);
    expect(existsSync(join(output, doc))).toBe(false);
    expect(await Bun.file(join(output, dir, "local.md")).text()).toBe("keep");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
