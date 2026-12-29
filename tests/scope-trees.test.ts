import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {configuredItems,rustTokens,hostCfg} from "../src/rust";
import {scopeSyntax} from "../src/scope-trees";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {ItemLocalId} from "../src/hir-id";
import {onTrace} from "../src/flow";
import {Err,Ok} from "../src/compat";
import {ScopeTree,methods,Scope,ScopeData,FirstStatementIndex} from "../output/rustc_middle/src/middle/region";
import {Statements,Node,TyCtxt} from "../output/rustc_middle/src/middle/region.api";
import {Span} from "../output/rustc_span/src/lib.trim";
import {CompilerInput,Session} from "../src/interface";
import {ImplicitCtxt,tls} from "../output/rustc_middle/src/ty/context/tls";

const root=resolve(import.meta.dir,".."),path="rustc_middle/src/middle/region";
const rs=readFileSync(join(root,"compiler",path+".rs"),"utf8");
const gen=(source:string,arch="arm64")=>scopeSyntax(configuredItems(rustTokens(source,true),hostCfg(arch)).tokens)
    .render({api:"./region.api",indices:"./region.rustc_index"});

test("checked scope methods, formatter arms, index attributes and labels",()=>{
  const target=readFileSync(join(root,"output",path+".ts"),"utf8");
  for(const arch of ["arm64","x64"]){
    const ts=gen(rs,arch);
    expect(target).toEndWith(ts);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of rs.match(/\/\/[^\n]+/g)??[])expect(ts).toContain(line.trimEnd());
    const changed=gen(rs.replace(/\bsubscope\b/g,"子範圍").replace(/\bfsi\b/g,"索引").replace("Node({:?})","節點🦀({:?})"),arch);
    expect(changed).toContain("let s=子範圍");
    expect(changed).toContain("FirstStatementIndex.as_u32(索引)");
    expect(changed).toContain("節點🦀({:?})");
  }
  for(const [a,b] of [
    ["match self.data","match self.other"],["ScopeData::Node =>","ScopeData::MatchGuard =>"],
    ["ScopeData, 4","ScopeData, 8"],["#[orderable]","#[default]"],["var != lifetime","var == lifetime"],
    ["span.lo() <=","span.lo() <"],["rustc_span::","another::"],["p.local_id","id.local_id"],
    ["Node({:?})","Node({})"],["first_statement_index.index()","first_statement_index.index()+1"]
  ] as const){
    expect(rs).toContain(a);
    expect(()=>gen(rs.replace(a,b))).toThrow();
  }
});

const id=(n:number)=>new ItemLocalId(n);
test("tree keys are structural and the first enclosing compatibility scope wins",()=>{
  const tree=ScopeTree.default(),events:string[]=[];
  const stop=onTrace(e=>events.push(e.pattern));
  try{
    const inner=new Scope(id(2),ScopeData.Node);
    const first=new Scope(id(3),ScopeData.Arguments);
    const second=new Scope(id(4),ScopeData.CallSite);
    const end=new Scope(id(1),ScopeData.IfThenRescope);
    tree.record_scope_parent(inner,first);
    tree.record_scope_parent(first,second);
    tree.record_scope_parent(second,end);
    tree.backwards_incompatible_scope.insert(id(3),first);
    tree.backwards_incompatible_scope.insert(id(4),second);
    const t=tree.temporary_scope(id(2));
    expect(t.temp_lifetime).toBe(end);
    expect(t.backwards_incompatible).toBe(first);
    expect(events.at(-1)).toContain("[enclosing]");
    expect(()=>tree.record_scope_parent(new Scope(id(2),ScopeData.Node),first)).toThrow();
    expect(()=>tree.record_var_scope(id(2),inner)).toThrow();
    expect(()=>tree.record_extended_temp_scope(id(2),inner)).toThrow();
    tree.record_extended_temp_scope(id(2),null);
    expect(tree.temporary_scope(id(2)).temp_lifetime).toBeNull();
    expect(events.at(-1)).toContain("[custom]");
  }finally{stop()}
});

test("index bounds, typed formatting and fallible writer",()=>{
  const index=FirstStatementIndex.MAX;
  const scope=new Scope(id(7),ScopeData.Remainder(index));
  expect(scope.data).toBe(index+1);
  expect(()=>new Scope(id(7),index+2)).toThrow();
  expect(()=>FirstStatementIndex.from_usize(index+1)).toThrow();
  const formatter={write_str(value:string){expect(value).toBe("IfThen[edition2024](7)");return Ok(undefined)}};
  expect(new Scope(id(7),ScopeData.IfThenRescope).fmt(formatter).ok).toBe(true);
  expect(scope.fmt({write_str(){return Err(Error("stop"))}}).ok).toBe(false);
});

test("out-of-range HIR spans, missing statements and TLS cleanup",()=>{
  const tree=ScopeTree.default();
  tree.root_body={owner:{def_id:{local_def_index:2}},local_id:id(0)};
  const gcx={sess:new Session({input:CompilerInput.Str("🦀.rs","fn main(){}")})};
  const span=Span.with_root_ctxt(10,25);
  let next=Span.with_root_ctxt(9,12);
  const tcx=new TyCtxt(gcx,{hir_span(){return span},hir_node(){return {tag:Node.Block,value:{stmts:new Statements([{span:next}])}}}});
  const first=new Scope(id(1),ScopeData.Remainder(FirstStatementIndex.ZERO));
  expect(methods.span(first,tcx,tree)).toBe(span);
  next=Span.with_root_ctxt(25,26);
  expect(methods.span(first,tcx,tree).lo()).toBe(25);
  expect(()=>methods.span(new Scope(id(1),ScopeData.Remainder(FirstStatementIndex.MAX)),tcx,tree)).toThrow();
  const context=ImplicitCtxt.new(gcx);
  context.tcx=tcx;
  expect(()=>tls.enter_context(context,()=>tree.default_temporary_scope(first))).toThrow("at byte 25..25");
  expect(()=>tree.default_temporary_scope(first)).toThrow("no ImplicitCtxt");
});
test("scope resolution, TLS and spans compile and run together",()=>{
    const dir=mkdtempSync(join(tmpdir(),"scope-tree-native-"));
    try{
        for(const f of [path,path+".api",path+".rustc_index"])expect(auditProbe(dir,join(root,"output",f+".ts")).causes).toBe(0);
        const caller="tests/scope-trees-aot.ts";
        const {causes,probe,log}=buildProbe(dir,caller);
        expect(causes,log).toBe(0);
        for(const command of [[process.execPath,caller],[probe]]){
            const r=Bun.spawnSync(command,{cwd:root});
            expect(r.exitCode,r.stderr.toString()).toBe(0);
            expect(r.stdout.toString().trim()).toBe("scope tree OK");
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
