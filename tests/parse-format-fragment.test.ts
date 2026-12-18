import {expect,test} from "bun:test";
import {parseFormatFragment} from "../src/parse-format-fragment";
import {Parser,ParseMode} from "../output/rustc_parse_format/src/lib.partial";

function parse(input:string,newline=false){
  return Parser.new(input,null,null,newline,ParseMode.Format);
}
test("format parser regenerates declarations and diagnostics from upstream",async()=>{
  const {target,ts}=await parseFormatFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const source=await Bun.file("compiler/rustc_parse_format/src/lib.rs").text();
  const changed=await parseFormatFragment(source.replace("unmatched `}` found","bad brace"));
  expect(changed.ts).toContain('description: "bad brace"');
  await expect(parseFormatFragment(source.replace("idx + quote_offset","idx + 42"))).rejects.toThrow();
});

test("literal pieces retain scalar boundaries and double braces",()=>{
  const p=parse("嗨👩🏽‍💻{{hello}}🙂\n",true);
  expect(p.peek()?.ch).toBe("嗨");
  expect(p.peek_ahead()?.ch).toBe("👩");
  expect(p.input_vec_index2pos(1)).toBe(3);
  expect(p.input_vec_index2range(1)).toEqual({start:4,end:8});
  expect(p.next()?.data).toBe("嗨👩🏽‍💻");
  expect(p.next()?.data).toBe("{hello");
  expect(p.next()?.data).toBe("}🙂\n");
  expect(p.next()).toBeNull();
  expect(p.errors).toEqual([]);
  expect(p.input_vec_index2pos(p.input_vec_index)).toBe(Buffer.byteLength(p.input));
  expect(p.end_of_snippet).toBe(Buffer.byteLength(p.input)-1);
  expect(parse("").next()).toBeNull();
});

test("invalid braces preserve diagnostics and unsupported placeholders fail",()=>{
  const p=parse("🙂}");
  expect(p.next()?.data).toBe("🙂");
  expect(p.next()).toBeNull();
  expect(p.errors[0].description).toBe("unmatched `}` found");
  expect(p.errors[0].span).toEqual({start:5,end:6});
  expect(()=>parse("{}").next()).toThrow("argument");
  expect(()=>parse("🙂").string(1)).toThrow("Invalid UTF-8 start");
});
