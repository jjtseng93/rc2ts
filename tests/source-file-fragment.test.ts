import {expect,test} from "bun:test";
import {SourceFile} from "../output/rustc_span/src/lib.partial";
import {sourceFileFragment} from "../src/source-file-fragment";

test("SourceFile is regenerated from the upstream size limit",async()=>{
  const {target,ts}=await sourceFileFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const input=await Bun.file("compiler/rustc_span/src/lib.rs").text();
  expect((await sourceFileFragment(input.replace("MAX_FILE_SIZE: u32 = u32::MAX - 1","MAX_FILE_SIZE: u32 = u32::MAX - 2"))).ts).toContain("u32.MAX - 2");
});

test("byte offsets round trip across BOM, CRLF and multibyte scalars",()=>{
  const f=SourceFile.new("a.rs","\uFEFF中\r\n🙂\r\nz");
  f.start_pos=20;
  expect(f.src).toBe("中\n🙂\nz");
  expect(f.unnormalized_source_len).toBe(15);
  expect(f.end_position()).toBe(30);
  expect(f.contains(30)).toBeTrue();
  expect(f.contains(31)).toBeFalse();
  for(const [char,offset,original] of [[0,0,3],[1,3,6],[2,4,8],[3,8,12],[4,9,14],[5,10,15]]) {
    expect(f.bytepos_to_file_charpos(offset)).toBe(char);
    expect(f.original_relative_byte_pos(20+offset)).toBe(original);
    expect(f.normalized_byte_pos(original)).toBe(20+offset);
  }
  expect(()=>f.bytepos_to_file_charpos(6)).toThrow(RangeError);
});

test("one BOM only, consecutive newlines, lone carriage returns and empty files",()=>{
  expect(SourceFile.new("a","\uFEFF").is_empty()).toBeTrue();
  expect(SourceFile.new("b","\uFEFF\uFEFF\r\n\r\n\r").src).toBe("\uFEFF\n\n\r");
  expect(SourceFile.new("c","\r\r\n").src).toBe("\r\n");
});
