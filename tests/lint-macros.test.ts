import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,realpathSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {sections} from "../src/expansion-bridge";
import {LintMacros} from "../src/lint-macros";
import {moduleIndex} from "../src/modules";
import {declaration,type RecordIndex} from "../src/record-index";
import {configure,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const root=realpathSync(resolve(import.meta.dir,"../compiler"));
const path=(name:string)=>join(root,"rustc_lint/src/"+name+".rs");
const read=(file:string)=>readFileSync(file,"utf8");
function collect(index:RecordIndex,flags:ReadonlySet<string>,source:string){
  const group=new LintMacros(index,"@rc2ts/compat",flags);
  for(const {body,docs,comments} of sections(configure(rustTokens(source,true),flags)).items){
    const d=declaration(body),name=body[d.start];
    if(["declare_lint","declare_tool_lint","declare_lint_pass","impl_lint_pass"].includes(name))
      group.add({...d,name,kind:"macro",notes:[...docs,...comments]});
  }
  group.verify();
  return group;
}

test("collect lint declarations across impls and bind the pass to the selected lint vector",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-lint-macros-"));
  try{
    for(const arch of ["arm64","x64"]){
      const flags=hostCfg(arch,"linux"),out=join(dir,arch);
      const idx=moduleIndex(root,out,flags);
      const done=new Map<string,string>();
      const resolver=(file:string)=>idx.resolver(file,idx.target(file),dep=>done.get(dep),true);
      function group(name:string,source=read(path(name))){
        return collect(resolver(path(name)).recordIndex!(),flags,source);
      }
      // Check the actual exported objects in the defining module. A public
      // glob alone cannot validate that an imported name denotes a static.
      const builtin=join(root,"rustc_lint_defs/src/builtin.rs");
      const caller=path("function_cast_as_integer");
      for(const file of [builtin,caller]){
        const source=read(file),target=idx.target(file),ts=translate(source,target,resolver(file));
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
        await Bun.write(target,ts);
        done.set(file,ts);
      }
      const active=group("builtin"),external=active.publish();
      expect(external.imports.some(s=>s.includes("UNSAFE_CODE")&&s.includes("rustc_lint_defs/builtin"))).toBe(true);
      expect(active.statics.some(item=>item.key==="DUPLICATE_PARAMETER_NAMES")).toBe(true);
      const features=group("non_fmt_panic").publish(),edition=group("static_mut_refs").publish();
      expect(features.spec).not.toBe(edition.spec);
      const direct=group("dangling");
      expect(direct.passes[0].decl).toBeUndefined();
      expect(direct.passes[0].impls).toHaveLength(2);
      expect(direct.passes[0].members.join("\n")).toContain("static lint_vec()");
      const tools=group("internal");
      expect(tools.statics.length).toBeGreaterThan(2);
      expect(tools.passes.length).toBeGreaterThan(1);
      const pass=tools.passes.find(p=>p.name==="QueryStability")!;
      expect(pass.keys).toEqual(["POTENTIAL_QUERY_INSTABILITY","UNTRACKED_QUERY_INFORMATION"]);
      expect(pass.decl?.vis).toBe("pub");
      const declarations=tools.publish();
      const fixture=[...declarations.imports,...tools.statics.map(s=>s.def),...tools.passes.map(p=>
        p.header+" { "+p.members.join("\n")+" }"),`
const query=new QueryStability();
const a=query.get_lints(),b=QueryStability.lint_vec();
if(a===b||a[0]!==POTENTIAL_QUERY_INSTABILITY||b[1]!==UNTRACKED_QUERY_INFORMATION||
    a[1]!==b[1]||!a[0].is_externally_loaded||!a[1].report_in_external_macro)throw Error("selection");
a.pop();
console.log(query.name(),query.get_lints().length,b[0].name,b[1].name);
`].join("\n");
      const entry=join(out,"macro-caller.ts"),config=join(out,"tsconfig.json");
      await Bun.write(entry,fixture);
      await idx.writePaths(done);
      expect(auditProbe(dir,idx.target(caller),config).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,"--tsconfig-override="+config,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("QueryStability 2 rustc::POTENTIAL_QUERY_INSTABILITY rustc::UNTRACKED_QUERY_INFORMATION\n");
      }
      const alias=`declare_lint_pass!(Bundle => [B, A, B]);
declare_tool_lint! { pub tool::A, Warn, "one" }
declare_tool_lint! { pub tool::B, Allow, "two" }`;
      const renamed=group("internal",alias);
      expect(renamed.passes[0].members).toEqual(['constructor() { super("Bundle", [B, A, B]); }']);
      for(const [a,b] of [["B, A, B","C, A"],["B, A, B","A, foo()"],["tool::B","tool::A"],
        ["tool::B","tool::Bundle"],["pub tool::A","#[test] pub tool::A"],["Warn,","UnknownLevel,"]])
        expect(()=>group("internal",alias.replace(a,b)),b).toThrow();
      const broken=read(path("dangling")).replace("impl_lint_pass!(DanglingPointers","impl_lint_pass!(Unknown");
      expect(()=>group("dangling",broken)).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
