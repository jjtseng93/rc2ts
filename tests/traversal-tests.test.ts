import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";
import {traversalTests} from "../src/traversal-tests";
const client=`
import {TestGraph} from "./tests";
import * as graph from "./mod.traversal";
const sample=TestGraph.new(6,[[0,1],[1,2],[1,3],[3,4],[5,1]]);
const dfs=graph.depth_first_search(sample,0).collect();
if(!Bun.deepEquals(dfs,[0,1,3,4,2]))throw Error("DFS order");
if(graph.is_cyclic(sample))throw Error("unexpected cycle");
`;
test("traversal tests consume real graph, DFS, cycle detection and Debug providers",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-traversal-tests-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const graph=join(root,"rustc_data_structures/src/graph"),file=join(graph,"iterate/tests.rs");
    const parent=readFileSync(join(graph,"mod.rs"),"utf8");
    const adapters="pub mod iterate;"+parent.slice(parent.indexOf("pub fn is_cyclic"),parent.indexOf("pub fn depth_first_search_as_undirected"));
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch);
      const index=moduleIndex(root,out,cfg,undefined,"../rust/library",undefined,undefined,undefined,undefined,targets);
      const seen=new Map<string,string>();
      for(const name of ["tests","iterate/mod","iterate/tests"]){
        const input=join(graph,name+".rs"),target=index.target(input),source=readFileSync(input,"utf8");
        const ts=translate(source,target,index.resolver(input,target,dep=>seen.get(dep),true));
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
        await Bun.write(target,ts);
        seen.set(input,ts);
      }
      await index.writePaths(seen);
      const source=readFileSync(file,"utf8"),target=index.target(file),base=join(target,"../../");
      const projected=join(base,"mod.traversal.ts"),other=join(base,"client.ts");
      const module=readFileSync(projected,"utf8"),ts=seen.get(file)!;
      expect(similarity(adapters,module)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("dfs.complete_search();");
      expect(ts).toContain("assert(is_cyclic(diamond_cyclic));");
      expect(ts).toContain('format("{:?}", dfs)');
      if(previous)expect(module+ts).toBe(previous);
      previous=module+ts;
      await Bun.write(other,client);
      for(const entry of [target,projected,other]){
        const {causes,probe,log}=buildProbe(dir,entry,join(out,"tsconfig.json"));
        expect(causes,log).toBe(0);
        for(const command of [[process.execPath,entry],[probe]]){
          const run=Bun.spawnSync(command,{cwd:out});
          expect(run.exitCode,run.stderr.toString()).toBe(0);
        }
      }
      const resolver=index.resolver(file,target,dep=>seen.get(dep),true);
      const render=(text:string)=>traversalTests(configuredItems(rustTokens(text,"docs"),cfg).tokens,resolver);
      expect(render(source.replaceAll("dfs_debug","除錯").replace("let mut dfs","// 🧪\n    let mut dfs"))).toContain("// 🧪");
      for(const [a,b]of [["let mut dfs","let dfs"],["TestGraph::new","TestGraph::missing"],
        [".collect()",".count()"],["dfs.complete_search()","dfs.missing()"],["&diamond_acyclic","&unknown"],
        ["use super::super::is_cyclic","use super::super::missing"],["{:?}","{}"]]){
        expect(source).toContain(a);
        expect(render(source.replace(a,b)),b).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);
