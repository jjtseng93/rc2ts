import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {bodyItems} from "../src/body-module";
import {formatWidth} from "../src/host-width";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {widthItems} from "../src/width-body";
import {auditProbe,buildProbe} from "./native-audit";
import {render} from "./width-aot";

const id="rustc_codegen_cranelift/src/abi/comments";
const read=(path:string)=>readFileSync(resolve(import.meta.dir,"..",path),"utf8");
const rs=read("compiler/"+id+".rs"),ts=read("output/"+id+".ts");

test("Cow, slice pattern bindings and format arguments follow the AST and entity formats",()=>{
  function emit(text:string,value="v"){
    return widthItems(bodyItems(rustTokens(text,"docs")),{value,local:"_"}).lines.join("\n");
  }
  expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.60);
  expect(ts).toContain(emit(rs).trim());
  const variant=emit(rs.replaceAll("param_a","first").replaceAll("param_b","second")
    .replace("add_arg_comment","show_args").replace("kind:5","kind:8").replaceAll("???","未設🧶"),"r");
  expect(variant).toContain("export function show_args");
  expect(variant).toContain("let [first, second] = params");
  expect(variant).toContain('"r" + first, "r" + second');
  expect(variant).toContain('joinDisplay(params, "r", ",")');
  expect(variant).toContain("{kind:8}");
  expect(variant).toContain('Cow.Borrowed("未設🧶")');
  for(const [from,to] of [["{kind:5}","{k:5}"],["{kind:5}","{kind:05}"],["kind = kind","kind = arg_abi_mode"],
    ["layout.0.0","layout.0"],["ToString::to_string","ignore"],["[param]","[]"],["size.bytes()","size.bits()"],
    ["arg_layout.ty","arg_layout.layout"],["Option<usize>","usize"]]){
    expect(()=>emit(rs.replace(from,to))).toThrow(SyntaxError);
  }
});

test("enabled comments honor positional and named widths, UTF-8 and present zero indices",()=>{
  expect(render(false,[1],null,null,"🧶")).toEqual([]);
  expect(formatWidth("{:>4}|{:<4}|{:5}|{}","🧶語","e\u0301",1n,"{x}")).toBe("  🧶語|e\u0301  |    1|{x}");
  expect(formatWidth("{:1}","🌕🌕")).toBe("🌕🌕");
  for(const [params,text] of [[[],"-"],[[1],"= v1"],[[2,3],"= v2,v3"],[[4,5,6],"= v4,v5,v6"],[[12,34,56],"= v12,v34,v56"]] as [number[],string][]){
    const lines=render(true,params,0,0,"🧶");
    expect(lines[0]).toBe("kind  loc.idx   param    pass mode                            ty");
    expect(lines[1]).toBe("arg   _0.0    "+text.padEnd(10)+" "+"Ignore".padEnd(36)+" 🌕");
    expect(lines[2]).toBe("");
    expect(lines[3]).toBe("kind  local ty                              size align (abi)");
    expect(lines[4]).toBe("addr  _0    🌕"+" ".repeat(32)+"42b 4"+" ".repeat(16)+"🧶");
  }
  const lines=render(true,[],null,null,"");
  expect(lines[1]).toStartWith("arg  ???      -");
  expect(lines[4]).toEndWith("42b 4");
});

test("all four formatting entry points execute natively without causes",()=>{
  const cwd=mkdtempSync(join(tmpdir(),"rc2ts-width-"));
  try{
    expect(auditProbe(cwd,"output/"+id+".ts").causes).toBe(0);
    const {probe,causes}=buildProbe(cwd,"tests/width-aot.ts");
    expect(causes).toBe(0);
    const result=Bun.spawnSync([probe],{cwd});
    expect(result.exitCode).toBe(0);
    const lines=[[],[1],[2,3],[4,5,6]].flatMap(v=>render(true,v,0,0,"🧵"));
    expect(result.stdout.toString()).toBe(lines.join("\n")+"\n");
  }finally{rmSync(cwd,{recursive:true,force:true});}
},120000);
