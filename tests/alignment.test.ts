import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {bodyItems} from "../src/body-module";
import {onTrace,type TraceEvent} from "../src/flow";
import {DoubleEnded} from "../src/host-adaptors";
import {iteratorItems} from "../src/iterator-query";
import {variants} from "../src/record-fields";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {Align} from "../output/rustc_abi/src/lib.scalars";
import {auditProbe,buildProbe} from "./native-audit";
import {runLayout} from "./alignment-aot";

const root=resolve(import.meta.dir,".."),id="rustc_const_eval/src/util/alignment";
const read=(path:string)=>readFileSync(join(root,path),"utf8");
const rs=read("compiler/"+id+".rs"),ts=read("output/"+id+".ts");

test("MIR queries follow source names, signatures and guards",()=>{
  const projection=variants(rustTokens("Deref,Field(FieldIdx,T)")),kinds=variants(rustTokens("Slice(T),Str,Bool,Char"));
  function emit(text:string){
    return iteratorItems(bodyItems(rustTokens(text,"docs")),{projection,kinds,reexport:t=>t!=="Char"}).join("\n");
  }
  expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.60);
  expect(ts).toContain(emit(rs).trim());
  const other=rs.replaceAll("most_packed_projection","query_projection").replaceAll("local_decls","decls")
    .replaceAll("unsized_tail","tail_of").replace("ty::Str","ty::Bool").replace("<= pack","> pack");
  const out=emit(other);
  expect(out).toContain("query_projection(tcx, decls, place)");
  expect(out).toContain('matches(tail_of().kind(), "Slice", "Bool")');
  expect(out).toContain("align.bytes() > pack.bytes()");
  for(const [from,to] of [["ty::Str","ty::Char"],["Slice(..)","Slice"],["::Deref","::Field"],[".rev()",""],
    ["ty_adt_def()?","ty_adt_def()"],["(local_decls, tcx)","(tcx, local_decls)"],["*align","align"],
    ["L: HasLocalDecls","L: Unknown"],["layout.align","layout.size"],[".filter_map",".map"]]){
    expect(()=>emit(rs.replace(from,to))).toThrow(SyntaxError);
  }
});

test("reverse adaptors are lazy and a minimum consumes the iterator once",()=>{
  const xs=[{k:0n},{k:2n**64n-2n},{k:2n**64n-1n}];
  const iter=new DoubleEnded({next_back(){return xs.pop()??null;}}).rev()
    .take_while(v=>v.k!==0n).filter_map(v=>v);
  expect(xs).toHaveLength(3);
  expect(iter.min_by_key(v=>v.k)?.k).toBe(2n**64n-2n);
  expect(()=>iter.min_by_key(v=>v.k)).toThrow("consumed");
});

test("projections stop at deref and preserve the first equal minimum in reverse order",()=>{
  const {ONE,FOUR,EIGHT}=Align,log:string[]=[];
  expect(runLayout(log,[ONE,"Deref",EIGHT,FOUR,FOUR],EIGHT,"Sized")).toBe(4);
  expect(log).toEqual(["pull4","base4","pull3","base3","pull2","base2","pull1","ty","layout"]);
  log.length=0;
  expect(runLayout(log,[null,"NoAdt"],EIGHT,"Bool")).toBe(-1);
  expect(log).toEqual(["pull1","base1","pull0","base0"]);
  expect(runLayout([],[ONE,EIGHT,FOUR],null,"Bool")).toBe(0);
  expect(runLayout([],[EIGHT,ONE,FOUR],EIGHT,"Sized")).toBe(1);
  for(const kind of ["Sized","Slice","Str","Bool"] as const){
    const log:string[]=[];
    expect(runLayout(log,[FOUR],FOUR,kind)).toBe(kind==="Bool"?0:-1);
    expect(log.includes("tail")).toBe(kind!=="Sized");
  }
  const events:TraceEvent[]=[],stop=onTrace(e=>events.push(e));
  try{expect(runLayout([],[EIGHT],FOUR,"Sized")).toBe(-1);}finally{stop();}
  expect(events).toHaveLength(2);
  expect(events[1].pattern).toContain("not unaligned");
  expect(events[1].value).toEqual([events[0].value,4n,8n]);
});

test("projection query and caller execute as native code without causes",()=>{
  const cwd=mkdtempSync(join(tmpdir(),"rc2ts-layout-"));
  try{
    expect(auditProbe(cwd,"output/"+id+".ts").causes).toBe(0);
    const {probe,causes}=buildProbe(cwd,"tests/alignment-aot.ts");
    expect(causes).toBe(0);
    const result=Bun.spawnSync([probe],{cwd});
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString().trim()).toBe("pull3 base3 pull2 base2 pull1 ty layout pull1 base1 pull0 base0 pull0 base0 ty layout sized tail pull0 base0 ty layout");
  }finally{rmSync(cwd,{recursive:true,force:true});}
},120000);
