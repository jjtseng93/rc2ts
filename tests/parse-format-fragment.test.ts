import {expect,test} from "bun:test";
import {parseFormatFragment} from "../src/parse-format-fragment";
import {Parser,ParseMode,type Position} from "../output/rustc_parse_format/src/lib.partial";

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

test("invalid braces, argument names and out-of-range indexes fail",()=>{
  const p=parse("🙂}");
  expect(p.next()?.data).toBe("🙂");
  expect(p.next()).toBeNull();
  expect(p.errors[0].description).toBe("unmatched `}` found");
  expect(p.errors[0].span).toEqual({start:5,end:6});
  expect(()=>parse("{").next()).toThrow("closing brace");
  expect(()=>parse("{_}").next()).toThrow("invalid argument");
  expect(()=>parse("{65536}").next()).toThrow("u16");
  expect(()=>parse("🙂").string(1)).toThrow("Invalid UTF-8 start");
});

test("placeholder positions count implicit arguments separately and retain UTF-8 ranges",()=>{
  const p=parse("🙂{甲} {1} {} {0} {}");
  expect(p.next()?.data).toBe("🙂");
  for(const position of [["ArgumentNamed","甲"],["ArgumentIs",1],["ArgumentImplicitlyIs",0],["ArgumentIs",0],["ArgumentImplicitlyIs",1]] as Position[]){
    const item=p.next()?.data;
    if(!item || typeof item==="string")throw Error("argument");
    expect(item.position).toEqual(position);
    if(position[1]==="甲")expect(item.position_span).toEqual({start:6,end:9});
    p.next();
  }
  expect(p.curarg).toBe(2);
  const fmt=parse("{:🧮>+#08.2x}").next()?.data;
  if(!fmt || typeof fmt==="string")throw Error();
  expect(fmt.format).toMatchObject({fill:"🧮",alternate:true,zero_pad:true,width:["CountIs",8],precision:["CountIs",2],ty:"x"});
});
