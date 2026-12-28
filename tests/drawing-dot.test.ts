import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {write_mir_graphviz,write_mir_fn_graphviz} from "../output/rustc_middle/src/mir/graphviz";
import {escape_html} from "../output/rustc_graphviz/src/lib.string.escape_html";
import {Context,Mir,Sink} from "./drawing-dot-aot";

const compiler=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_middle/src/mir/graphviz",builder="rustc_middle/src/mir/generic_graph",html="rustc_graphviz/src/lib.string.escape_html";
test("source dependencies, empty place projections and Debug must agree",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-dot-"));
  try{
    const index=moduleIndex(compiler,dir,hostCfg()),file=join(compiler,rel+".rs"),dest=index.target(file);
    const source=readFileSync(file,"utf8");
    const r=index.resolver(file,dest,s=>s===join(compiler,builder+".rs")?readFileSync(join(out,builder+".ts"),"utf8"):undefined,true);
    const run=(s:string)=>translate(s,dest,r);
    const ts=run(source);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    const ctx=r.recordIndex!(),scope=ctx.scope,root=scope.find(["Body"])!.owner;
    const dot=scope.find(["dot","escape_html"])!.owner;
    expect(dot.prelude("String")).toBe(true);
    for(const name of ["BufRead","Read","Seek","Write"])expect(dot.prelude(name)).toBe(false);
    const escaped=readFileSync(join(out,html+".ts"),"utf8");
    expect(similarity(dot.source().items.get("escape_html")!.row.join(" "),escaped)).toBeGreaterThanOrEqual(.6);
    expect(run(source.replaceAll("write_graph_label","describe_graph").replace("white","green"))).toContain("describe_graph(tcx, body, label)");
    expect(run(source.replace("white","green"))).toContain("green");
    for(const [from,to] of [
      ["write!(w, \"let \")?","write!(w, \"let \")"],["Place::from(local)","Place::from(arg)"],
      ["mir_keys(())","other_keys(())"],["escape_html","escape_char"],["graphviz_font","graphviz_dark_mode"],
      ["is_mut()","is_const()"],["arg].ty","arg].kind"],["{t:?}","{t}"],
    ]){
      expect(source).toContain(from);
      expect(()=>run(source.replace(from,to)),to).toThrow();
    }
    for(const [owner,needle,replacement] of [
      [root,'"_{}"','"local{}"'],[root.child("pretty")!,"pre_fmt_projection","other_projection"],
    ] as const){
      const tokens=owner.source().tokens,i=tokens.findIndex((t,j)=>t===needle&&(owner===root||tokens[j+2]==="self"));
      expect(i).toBeGreaterThan(0);
      try{tokens[i]=replacement;expect(()=>run(source)).toThrow();}
      finally{tokens[i]=needle;}
    }
    const decl=root.child("pretty")!.source().items.get("post_fmt_projection")!;
    const i=decl.row.indexOf("iter");
    expect(i).toBeGreaterThan(0);
    try{decl.row[i]="unconditional_write";expect(()=>run(source)).toThrow();}
    finally{decl.row[i]="iter";}
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("graph labels, writer failures and empty input",()=>{
  expect(escape_html('&"<>🦀\n')).toBe('&amp;&quot;&lt;&gt;🦀<br align="left"/>');
  const cx=new Context(),mir=new Mir(2),out=new Sink();
  cx.sess.opts.unstable_opts.graphviz_dark_mode=false;
  expect(write_mir_fn_graphviz(cx,mir,false,out).ok).toBe(true);
  expect(out.text).toStartWith('digraph Mir_0_2 {\n    graph [fontname="mono"];');
  expect(out.text).toContain("x &lt; y<br/>");
  const error=new Error("interrupted");
  let calls=0;
  const writer={write_str(){if(++calls===4)return {ok:false as const,error};return {ok:true as const,value:undefined};}};
  expect(write_mir_graphviz(cx,writer)).toEqual({ok:false,error});
  expect(calls).toBe(4);
  const empty=new Sink();
  cx.mir_keys=()=>[];
  expect(write_mir_graphviz(cx,empty).ok).toBe(true);
  expect(empty.text).toBe("");
});

test("constant, ordinary and filtered MIR queries produce the same UTF-8 DOT in JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-dot-"));
  try{
    for(const key of [rel,html]){
      const audit=auditProbe(dir,join(out,key+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"drawing-dot-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    let first="";
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command),s=result.stdout.toString();
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(s.match(/subgraph cluster_Mir_0_\d+/g)).toEqual(["subgraph cluster_Mir_0_1","subgraph cluster_Mir_0_11","subgraph cluster_Mir_0_2"]);
      expect(s).toContain("fn say&quot;1(_1: T1&lt;&amp;&gt;, _2: T2&lt;&amp;&gt;)");
      expect(s).toContain('let mut _3: T3&lt;&amp;&gt;;<br align="left"/>debug x =&gt; 🦀<br align="left"/>中;');
      if(first)expect(s).toBe(first);
      first=s;
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
