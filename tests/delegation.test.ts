import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";
import {add_attrs_if_needed} from "../output/rustc_ast_lowering/src/delegation/attributes";
import {AttributeKind as A, InlineAttr, type Span, type DefId, hir, rustc_attr_ir as ir} from "../output/rustc_ast_lowering/src/delegation/attributes.api";
const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const id="rustc_ast_lowering/src/delegation/attributes",file=join(compiler,id+".rs");
const read=(f:string)=>readFileSync(f,"utf8"),source=read(file);

test("attribute rules are derived from static records, closures, lookup and allocation order",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-attributes-"));
  try{
    const {targets}=sourceOptions(["--compiler-targets"]);
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,work,hostCfg(arch),new Map(),"../rust/library",[],undefined,undefined,undefined,targets);
      const dest=db.target(file);
      const render=(s:string)=>translate(s,dest,db.resolver(file,dest,()=>undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(read(join(output,id+".ts"))).toEndWith(ts);
      if(arch==="x64")continue;
      expect(render(source.replaceAll("ADDITIONS","附加屬性"))).toContain("for(const addition of 附加屬性)");
      expect(render(source.replaceAll("create_new_attrs","collect_attrs"))).toContain("collect_attrs(self,span,sig_id,");
      expect(render(source.replace("InlineAttr::Hint","InlineAttr::Never"))).toContain("InlineAttr.Never");
      for(const [before,after] of [
        ["InlineAttr::Hint","InlineAttr::Force"],["AttributeKind::Inline(..)","AttributeKind::Other(..)"],
        ["ItemLocalId::ZERO","ItemLocalId::MAX"],["get_all_attrs","get_no_attrs"],[".clone()",".other()"],
        [".filter_map(",".map("],["a.clone()","a"],["span, reason","span, reason: None"],
        ["rustc_span::def_id::DefId","bad::def_id::DefId"],["pub(super) fn","pub fn"]
      ])expect(()=>render(source.replace(before,after))).toThrow();
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},240000);

const current={lo:4,hi:8} as Span & {lo:number;hi:number};
const old={lo:0,hi:4} as Span & {lo:number;hi:number};
const sig_id={krate:2,index:7};
type Attrs=readonly ir.Attribute[];
function apply(existing:Attrs|null,source:Attrs){
  const trace:string[]=[];
  const attrs={
    get(key:hir.ItemLocalId){trace.push("get "+key.index());return existing;},
    insert(key:hir.ItemLocalId,value:Attrs){trace.push("insert "+key.index());const prev=existing;existing=value;return prev;}
  };
  add_attrs_if_needed({
    curr_owner:{attrs},
    tcx:{get_all_attrs(id:DefId){expect(id).toBe(sig_id);trace.push("source");return source;}},
    arena:{alloc_from_iter(items:ir.Attribute[]){trace.push("arena");return items;}}
  },{span:current,sig_id});
  return {trace,existing};
}
test("inherit the first matching reason, preserve existing entries, skip unnecessary queries",()=>{
  const inline=ir.Attribute.Parsed(A.Inline(InlineAttr.Hint,current));
  const must=(span:Span,reason:string|null)=>ir.Attribute.Parsed(A.MustUse({span,reason}));
  const got=apply(null,[must(old,"保留文字🦀"),must(old,"second")]);
  expect(got.trace).toEqual(["get 0","source","get 0","arena","insert 0"]);
  expect(got.existing).toEqual([must(current,"保留文字🦀"),inline]);
  expect(apply([],[]).existing).toEqual([inline]);
  expect(apply([must(old,null)],[])).toEqual({trace:["get 0","get 0","arena","insert 0"],existing:[must(old,null),inline]});
  expect(apply(got.existing,[])).toEqual({trace:["get 0"],existing:got.existing});
  const fields={attr_span:old,reason:"😃"};
  const forced=ir.Attribute.Parsed(A.Inline(InlineAttr.Force(fields),old));
  fields.reason="changed";
  expect(forced.v0.v0).toEqual(InlineAttr.Force({attr_span:old,reason:"😃"}));
  const result=apply([forced],[must(old,null)]);
  expect(result.existing).toEqual([forced,must(current,null)]);
  expect(result.existing?.[0]).not.toBe(forced);
  class Tool {
    readonly tag=1;
    clone(){return new Tool();}
  }
  const tool=new Tool();
  const saved=apply([tool],[]).existing;
  expect(saved).toEqual([tool,inline]);
  expect(saved?.[0]).not.toBe(tool);
});

function negative(){
  // @ts-expect-error reason is a symbol or None
  A.MustUse({span:old,reason:42});
  // @ts-expect-error Span and DefId have different representations
  A.Inline(InlineAttr.Hint,sig_id);
}

test("inline modes and MustUse records share the translated caller on JIT and Native",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-attrs-"));
  try{
    const entry=join(import.meta.dir,"delegation-aot.ts"),native=buildProbe(dir,entry);
    expect(native.causes,native.log).toBe(0);
    const run=(cmd:string[])=>{
      const result=Bun.spawnSync(cmd,{cwd:dir});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      return result.stdout.toString().trim().split("\n");
    };
    const actual=run([process.execPath,entry]);
    expect(run([native.probe])).toEqual(actual);
    expect(actual).toEqual(["true 想法 🦀","true true","true 想法 🦀","true true","false false","true 想法 🦀","false false","true 想法 🦀"]);
  }finally{rmSync(dir,{recursive:true,force:true});}
},240000);
