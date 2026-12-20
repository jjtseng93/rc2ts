import {expect,test} from "bun:test";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {sourceMapFragment} from "../src/source-map-fragment";
import {SourceMap} from "../output/rustc_span/src/source_map.partial";

test("source map follows upstream spacing and rejects unknown lookup semantics",async()=>{
  const {target,ts}=await sourceMapFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const input=await Bun.file("compiler/rustc_span/src/source_map.rs").text();
  const changed=input.replace("last_file.end_position().0.checked_add(1)","last_file.end_position().0.checked_add(2)");
  expect((await sourceMapFragment(changed)).ts).toContain("checked_add(last_file.end_position(), 2)");
  await expect(sourceMapFragment(input.replace("x.start_pos <= pos","x.start_pos < pos"))).rejects.toThrow(SyntaxError);
});

test("file registration distinguishes empty files and reuses stable IDs",()=>{
  const sm=new SourceMap();
  const a=sm.new_source_file("a","中\r\n"),b=sm.new_source_file("b",""),c=sm.new_source_file("c","🙂");
  expect(sm.new_source_file("b","changed")).toBe(b);
  expect(sm.source_file_by_stable_id(a.stable_id)).toBe(a);
  expect(sm.lookup_source_file(a.end_position())).toBe(a);
  expect(b.start_pos).toBe(5);
  expect(sm.lookup_source_file(5)).toBe(b);
  expect(c.start_pos).toBe(6);
  expect(sm.lookup_byte_offset(10)).toEqual({sf:c,pos:4});
  c.start_pos=0xffff_fffb;
  expect(()=>sm.new_source_file("d","")).toThrow(RangeError);
  expect(sm.source_file_by_stable_id("d")).toBeUndefined();
});

test("file loader preserves BOM for SourceFile and rejects malformed UTF-8 before registration",async()=>{
  const sm=new SourceMap();
  const dir=await mkdtemp(join(tmpdir(),"rc2ts-"));
  try {
    const path=join(dir,"測試🙂.rs");
    await expect(sm.load_file(path)).rejects.toThrow();
    for(const bytes of [[255],[226,130],[237,160,128],[240,144,128],[239,191,189,255]]) {
      await Bun.write(path,new Uint8Array(bytes));
      await expect(sm.load_file(path)).rejects.toThrow("invalid UTF-8");
    }
    const original="\uFEFF中\uFFFD🙂\uFFFD\r\n";
    await Bun.write(path,original);
    const f=await sm.load_file(path);
    expect(f.start_pos).toBe(0);
    expect(f.unnormalized_source_len).toBe(Buffer.byteLength(original));
    expect(f.src).toBe("中\uFFFD🙂\uFFFD\n");
    expect(f.original_relative_byte_pos(0)).toBe(3);
    expect(await sm.load_file(path)).toBe(f);
  } finally {await rm(dir,{recursive:true,force:true});}
});

test("parser accepts an rs path through SourceMap",()=>{
  const result=Bun.spawnSync([process.execPath,"tests/parser-aot.ts","tests/fixtures/hello.rs"]);
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toBe("main println Hello, world! 16 41\n1 12 43 44\n");
});
