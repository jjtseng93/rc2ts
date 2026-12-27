import {test,expect} from "bun:test";
import {ByteInputs,as_str,as_u8,std} from "../src/compat";

test("from_utf8 preserves BOM, NUL, Unicode scalars and replacement characters",()=>{
  const enc=new TextEncoder();
  for(const s of ["","\uFEFF🦀測試\u0000😺","�","\x7f\u0080\u07ff\u0800\ud7ff\ue000\uffff\u{10000}\u{10ffff}"]){
    expect(std.str.from_utf8(enc.encode(s))).toEqual({ok:true,value:s});
  }
  expect(as_str("🦀測試").strip_prefix("🦀").unwrap()).toBe("測試");
  expect(as_str("🦀測試").strip_prefix("🦀測試").unwrap()).toBe("");
  expect(as_str("😺").strip_prefix("🦀").is_none()).toBe(true);
  expect(as_str("abc🦀").contains("🦀")).toBe(true);
});

test("Utf8Error counts valid bytes and separates truncated sequences from bad continuations",()=>{
  const prefix=new TextEncoder().encode("🦀測");
  for(const [bad,len] of [
    [[0x80],1],[[0xc0,0x80],1],[[0xc1,0xbf],1],[[0xf5],1],[[0xff],1],
    [[0xc2],null],[[0xc2,0x20],1],[[0xe0,0x80,0x80],1],[[0xed,0xa0,0x80],1],
    [[0xe1,0x80],null],[[0xe1,0x80,0x41],2],[[0xf0,0x80],1],[[0xf4,0x90],1],
    [[0xf0,0x90,0x80,0],3],[[0xf0,0x90,0x80],null]
  ] as const){
    const result=std.str.from_utf8(new Uint8Array([...prefix,...bad]));
    if(result.ok)throw Error("accepted invalid bytes");
    expect(result.error.valid_up_to()).toBe(7);
    expect(result.error.error_len()).toBe(len);
    expect(std.str.from_utf8(prefix)).toEqual({ok:true,value:"🦀測"});
  }
});

test("byte casts use the low bits of a u128 and Option collect stops at None",()=>{
  const input=new ByteInputs([0n,0x101n,2n,(1n<<128n)-1n]);
  const visited:bigint[]=[];
  expect(input.iter().map(n=>{visited.push(n);return n===2n?null:as_u8(n);}).collect()).toBeNull();
  expect(visited).toEqual([0n,0x101n,2n]);
  expect(input.iter().map(as_u8).collect()).toEqual(new Uint8Array([0,1,2,255]));
});
