import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {IndexedRows,U32,ThinVec,zip_labels,type debug_fmt} from "../src/collections";
import {mir_fn_to_generic_graph,graphviz_safe_def_name} from "../output/rustc_middle/src/mir/generic_graph";
import {auditProbe,buildProbe} from "./native-audit";

const compiler=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output"),rel="rustc_middle/src/mir/generic_graph";
test("check drawing constructors, iterator types, local functions and session options",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-drawing-"));
  try{
    const index=moduleIndex(compiler,dir,hostCfg());
    const file=join(compiler,rel+".rs"),dest=index.target(file);
    const source=readFileSync(file,"utf8"),r=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,r);
    const ts=run(source);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(run(source.replaceAll("bb_to_graph_node","make_node").replaceAll("graphviz_safe_def_name","safe_id")))
      .toContain("make_node(block, body, dark_mode)");
    expect(run(source.replace("royalblue","深藍").replace("src, trg","trg, src"))).toContain("Edge.new(trg, src");
    expect(run(source.replace("royalblue","深藍"))).toContain("深藍");
    for(const [from,to] of [
      ["gsgdt::","other::"],["graphviz_dark_mode","no_such_flag"],["is_cleanup","terminator"],
      ["source.def_id()","source.missing()"],["fn node(","fn other("],["def_id.krate.index()","def_id.index"],
      ["fmt_successor_labels()","fmt_head()"],["fmt_head(&mut","fmt_head(&"],[".zip(labels)",".zip(edges)"],
      ["body[source]","body[def_id]"],["mut edges","edges"],
    ]){
      expect(source).toContain(from);
      expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("graph labels, shortened zip and formatter failures",()=>{
  expect(graphviz_safe_def_name({krate:201,index:42})).toBe("201_42");
  const settings={sess:{opts:{unstable_opts:{graphviz_dark_mode:false}}}};
  const source={def_id:()=>({krate:0,index:2})};
  const statements=ThinVec.new<debug_fmt.Debug>();
  let fail=false;
  const kind={
    fmt_successor_labels:()=>["🦀"],
    fmt_head(out:debug_fmt.Formatter):debug_fmt.Result{
      if(fail)return {ok:false,error:Error("failed head")};
      return out.write_str("drop");
    },
  };
  const terminator={kind,successors:()=>[1,0]};
  const body={source,basic_blocks:new IndexedRows([{is_cleanup:false,statements,terminator},
    {is_cleanup:true,statements,terminator}],U32)};
  const g=mir_fn_to_generic_graph(settings,body);
  expect(g.nodes.map(n=>({title_bg:n.style.title_bg,last_stmt_sep:n.style.last_stmt_sep}))).toEqual([{title_bg:"gray",last_stmt_sep:false},{title_bg:"lightblue",last_stmt_sep:false}]);
  expect(g.edges.map(e=>[e.from,e.to,e.label])).toEqual([["bb0__0_2","bb1__0_2","🦀"],["bb1__0_2","bb1__0_2","🦀"]]);
  expect([...zip_labels([0],["first","second"])]).toEqual([{target:0,label:"first"}]);
  fail=true;
  expect(()=>mir_fn_to_generic_graph(settings,body)).toThrow("failed head");
  statements.push({debug:()=>({ok:false,error:Error("failed statement")})});
  expect(()=>mir_fn_to_generic_graph(settings,body)).toThrow("failed statement");
});

test("draw multi-edge MIR with statement text in JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-drawing-"));
  try{
    const audit=auditProbe(dir,join(out,rel+".ts"));
    expect(audit.causes,audit.log).toBe(0);
    const entry=join(import.meta.dir,"drawing-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual(["Mir_2_11 2 2","bb0__2_11 0 dimgray 動作 🦀; branch",
        "bb1__2_11 1 (cleanup) royalblue ret","bb0__2_11 bb0__2_11 ok","bb0__2_11 bb1__2_11 unwind"]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
