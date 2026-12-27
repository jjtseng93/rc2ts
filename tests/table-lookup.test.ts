import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {deriveRegistration} from "./derivation";
import {auditProbe,buildProbe} from "./native-audit";
import {item,parts} from "../src/fragment";
import {moduleIndex} from "../src/modules";
import type {RecordScope} from "../src/record-index";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {tableLookup} from "../src/table-lookup";
import {translate} from "../src/translate";

const root=join(import.meta.dir,"../compiler"),dir="rustc_attr_ir/src";
const file=join(root,dir,"lang_items.rs"),source=readFileSync(file,"utf8");

// Independent oracle from the two original Rust tables, including
// non-identity symbol spellings, payload tags, methods and row order.
function expected(scope:RecordScope){
  const body=item(rustTokens(readFileSync(join(root,dir,"target.rs"),"utf8")),"enum","Target").body;
  const tags=parts(body).map(p=>p[0]);
  const rows=parts(item(rustTokens(source),"language_item_table","!").body,";");
  const expected:string[]=[],checks:string[]=[];
  for(const [i,row] of rows.entries()){
    const [[variant],[ns,,key],[method],target,requirement]=parts(row);
    const name=scope.find([ns,key])?.symbolValue;
    expect(name).toBeDefined();
    const tag=tags.indexOf(target[2]);
    expect(tag).toBeGreaterThanOrEqual(0);
    const payload=target.length===3?tag:{tag,v0:target.includes("{")?
        {[target[6]]:{[target[8]]:target[10]==="true"}}:target[6]};
    const bound=requirement.length===3?0:{[requirement[2]]:Number(requirement[4])};
    expected.push([i,name,variant,JSON.stringify(payload),JSON.stringify(bound)].join(" "));
    checks.push("if (Kind."+variant+" !== "+i+" || data."+method+"()?.index !== "+(i+257)+") throw Error("+JSON.stringify(method)+");");
  }
  return {expected,checks};
}

function stress(size:number,checks:string[]){
  return `import {LangItem as L,LanguageItems,OPERATORS,BINARY_OPERATORS,FN_TRAITS} from "./rustc_attr_ir/src/lang_items";
import {LangItem as Kind} from "rustc_attr_ir/lang_items/@LangItem";
const empty=LanguageItems.new(),data=LanguageItems.new();
const printer={word(name:string){console.log("printed",name)}};
for(let i=0;i<${size};i++){
    const item=L.from_u32(i);
    if(item===null)throw Error("missing variant");
    const name=L.name(item),def={index:257+i,krate:23};
    if(L.from_name(name)!==i)throw Error(name);
    data.set(item,def);
    def.index=0;
    if(data.from_def_id({index:257+i,krate:23})!==i)throw Error("wrong reverse index");
    console.log(i,name,L.variant_name(item),JSON.stringify(L.target(item)),JSON.stringify(L.required_generics(item)));
}
${checks.join("\n")}
if(L.from_u32(${size})!==null||L.from_name("unknown🍐")!==null)throw Error("unknown variant");
console.log(OPERATORS.length,BINARY_OPERATORS.length,FN_TRAITS.length);
L.print_attribute(L.MetaSized,printer);
empty.missing.push(L.MetaSized,L.Sized,L.PointeeSized,L.Sized);
empty.set(L.MetaSized,{krate:1,index:7});
empty.trim_missing();
console.log(empty.missing.join(","),empty.sized_trait(),data.sized_trait()?.index);
const it=data.iter();let n=0;
while(true){
    const entry=it.next();
    if(entry===null)break;
    if(entry[0]!==n||entry[1].index!==257+n)throw Error("wrong order");
    n++;
}
if(n!==${size})throw Error("missing entry");
try{data.set(L.MetaSized,{index:257,krate:23})}catch(e){console.log(String(e))}
console.log(data.from_def_id({index:257,krate:23}),data.meta_sized_trait()?.index);
`;
}

test("repeated lookups retain the shared numeric enum, typed metadata and every named getter",async()=>{
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-getters-"));
  try{
    for(const arch of ["arm64","x64"]){
      const out=join(temp,arch);
      const index=moduleIndex(root,out,hostCfg(arch),await deriveRegistration(temp),undefined,[],undefined,undefined,new Map([["CFG_RELEASE","test"]]));
      const target=index.target(file),r=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,r);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      const {expected:rows,checks}=expected(r.recordIndex!().scope);
      expect(rows.length).toBeGreaterThan(240);
      const caller=join(out,"client.ts"),config=join(out,"tsconfig.json");
      await Bun.write(target,ts);await Bun.write(caller,stress(rows.length,checks));
      await index.writePaths(new Map([[file,ts]]),true);
      const expectedText=[...rows,"26 24 3","printed MetaSized","0,2,0 null 257",
        "Error: For the bijection of LangItem <=> DefId to work,one item DefId may only be assigned one LangItem. Separate the LangItem definitions for MetaSized and Sized.",
        "1 257",""].join("\n");
      for(const part of [target,join(out,dir,"lang_items.LangItem.ts"),join(out,dir,"target.Target.ts")]){
        const {causes,log}=auditProbe(temp,part,config);expect(causes,log).toBe(0);
      }
      const {causes,probe,log}=buildProbe(temp,caller,config);expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,caller],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe(expectedText);
      }
      const render=(rs:string)=>tableLookup(rustTokens(rs,true),index.resolver(file,target,()=>undefined,true),"@rc2ts/compat");
      for(const [a,b] of [["Target::Trait,","Target::Nonexistent,"],["sym::sized","sym::bogus_name"],
        ["sized_trait,","sized_trait_extra,extra,"],[".is_none()",".is_some()"],
        ["self.items[LangItem::$variant as usize]","None"],["GenericRequirement::Exact(0)","GenericRequirement::Exact(-1)"],
        ["$module::$name => Some(LangItem::$variant)","$module::$name => None"],
        ["LangItem::Add,","LangItem::Bogus,"]]){
        expect(source).toContain(a);
        expect(()=>render(source.replace(a,b))).toThrow();
      }
      const changed=render(source.replaceAll("language_item_table","capability_table")
          .replaceAll("GenericRequirement","Constraint").replaceAll("LanguageItems","Registry")
          .replace("sized_trait,","規模,").replace("Constraint::Exact(0)","Constraint::Exact(3)"));
      expect(changed).toContain("class Registry");
      expect(changed).toContain("const capability_table");
      expect(changed).toContain("規模: get(");
    }
  }finally{rmSync(temp,{recursive:true,force:true});}
},180_000);
