import {pairedMethods,constructors} from "./enum-paired";
import {enumDisplay} from "./enum-display";
import {enumConversion} from "./enum-conversion";
import {catalogRules,pairedSlice} from "./record-catalog";
import {classRule,entryRule,sliceRule,conversionRules} from "./record-catalog-code";
import {type Imports,indent} from "./record-code";
import {dispatch,enumBody} from "./record-delegates";
import {structure,typeName,variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {recordFamily} from "./record-modules";
import {projectionUses} from "./record-projection";
import {metadata,shape,type Capture,type Macro} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {unitEnum} from "./unit-enum";

function pairedType(scope:RecordScope,name:string){
  const {body,source}=enumBody(scope,name);
  const cases=variants(body);
  const rows=[...cases.values()].map(v=>{
    const tag=JSON.stringify(v.name);
    if(!v.fields&&!v.tuple)return tag;
    if(v.tuple?.length!==1||v.tuple[0].join("")!=="u64")
      throw SyntaxError("unsupported catalogue value type "+name);
    return "["+tag+", u64]";
  });
  const ts="export type "+name+" =\n    "+rows.join(" |\n    ")+";";
  const partialEq=scope.source().items.get(name)!.attrs.some(a=>a[0]==="derive"&&a.includes("PartialEq"));
  return {name,source,ts,cases,partialEq};
}

function information(scope:RecordScope,n:Capture){
  const decl=scope.source().items.get(n.Info);
  const fields=decl&&structure(decl);
  if(!decl||!fields||!metadata(decl.attrs)||decl.vis!=="pub")throw SyntaxError("missing description "+n.Info);
  const sizes:string[]=[];
  const rows=[...fields.values()].map(({name,type,vis,initial})=>{
    if(initial||vis!=="pub")throw SyntaxError("invalid description field "+name);
    const t=type.join("");
    if(t==="char")return name+": char";
    if(t==="&'staticstr")return name+": $static<str>";
    if(type.length!==1||sizes.length)throw SyntaxError("unknown description type "+t);
    sizes.push(typeName(t));
    return name+": "+sizes[0];
  });
  const [size]=sizes;
  if(!size)throw SyntaxError("missing description unit");
  const source=[decl.row.join(" ")],ts=["export interface "+n.Info+" {\n"+indent(rows.join(",\n"))+"\n}"];
  const [a,b,c]=fields.keys();
  const conversions=scope.source().implementations.filter(d=>metadata(d.attrs)&&shape(d.row.slice(d.start),`
    impl From<(char, &'static str, @size)> for @type {
      fn from((@a, @b, @c): (char, &'static str, @size)) -> Self {
        Self { @a, @b, @c }
      }
    }`,{size,type:n.Info,a,b,c}));
  const convertible=conversions.length===1&&fields.size===3&&scope.prelude("From")&&
    fields.get(a)?.type.join("")==="char"&&fields.get(b)?.type.join("")==="&'staticstr"&&fields.get(c)?.type.join("")===size;
  if(convertible){
    const tuple=[a,b,c].join(", ");
    source.push(conversions[0].row.join(" "));
    ts.push("export const "+n.Info+" = {\n"+
      "    from(["+tuple+"]: [char, $static<str>, "+size+"]): "+n.Info+" {\n"+
      "        return { "+tuple+" };\n    }\n};");
  }
  return {source:source.join("\n"),ts:ts.join("\n\n"),size,fields,convertible};
}

function dependencies(ctx:RecordIndex,scope:RecordScope,n:Capture){
  const target=scope.find([n.Target]),model=scope.find([n.Model]);
  if(!target?.owner.local||target.kind!=="struct"||target.owner!==model?.owner||model.kind!=="enum"||
      target.name!==n.Target||model.name!==n.Model||target.owner===scope||
      scope.find(["crate",n.module,n.Target])?.owner!==target.owner||
      scope.find(["crate",n.module,n.Model])?.owner!==model.owner)
    throw SyntaxError("unverified input types for "+n.validate);
  const family=recordFamily(ctx,target);
  const main=family.groups.get(target.owner);
  if(!main||!family.schema.modules.get(target.owner)?.has(n.Model))
    throw SyntaxError("missing record group "+n.Target);
  const path=ctx.relative(target.owner,main.key,!!main.directory);
  return {
    schema:family.schema,
    definitions:family.schema.modules.get(target.owner)!,
    spec:path.length<main.spec.length?path:main.spec,
    publish(){
      for(const s of family.full.keys())ctx.link(s);
      for(const g of family.groups.values())ctx.provide(g.scope,g.key,g.ts,undefined,!!g.directory);
    }
  };
}

function abi(scope:RecordScope,parent:RecordScope){
  for(const site of [scope,parent]){
    if(!site.find(["Symbol"])?.symbolType||!site.find(["rustc_span","Symbol"])?.symbolType||
       !["char","bool","str","u64"].every(n=>site.primitive(n))||
       !["Option","Result","None","Some","Ok","Err","unreachable","FnMut"].every(n=>site.prelude(n)))
      throw SyntaxError("unexpected symbol, scalar or prelude binding in "+site.id);
    const table=site.find(["rustc_data_structures","fx","FxHashMap"]);
    const order=site.find(["rustc_data_structures","fx","FxIndexSet"]);
    const local=parent.find(["FxIndexSet"]);
    if(table?.kind!=="type"||table.name!=="FxHashMap"||!table.owner.find(["FxHashSet"])?.hashSet||
       order?.kind!=="type"||order.name!=="FxIndexSet"||order.owner.id!=="rustc_data_structures::fx"||
       local?.owner!==order.owner||local.name!==order.name)
      throw SyntaxError("unverified hash table or ordered set in "+site.id);
    const alias=order.owner.source().items.get(order.name);
    const set=order.owner.find(["indexmap","IndexSet"]),hasher=order.owner.find(["FxBuildHasher"]);
    if(!alias||!shape(alias.row,"pub type FxIndexSet<@v> = indexmap::IndexSet<@v,FxBuildHasher>;")||
       set?.kind!=="struct"||set.name!=="IndexSet"||set.owner.local||set.owner.id!=="indexmap::set"||
       hasher?.owner!==table.owner||hasher.kind!=="struct"||hasher.name!=="FxBuildHasher")
      throw SyntaxError("unverified ordered set alias in "+site.id);
  }
  if(parent.find(["Cow"])?.external!=="alloc::borrow::Cow"||
      parent.find(["fmt","Write"])?.external!=="core::fmt::Write"||
      parent.find(["fmt","Result"])?.external!=="core::fmt::Result")
    throw SyntaxError("unresolved ownership or format API in "+parent.id);
}

function projection(ctx:RecordIndex,first:Macro,second:Macro,slice:Macro){
  const parent=first.owner;
  const {entry:n,category:g}=catalogRules(first,second);
  n.Value=pairedSlice(slice);
  n.label=g.name;
  const bucket=dispatch(parent,n,true),item=dispatch(parent,n,false);
  const allNames=[n.name,n.category,n.validate,item.methods.get("write")!.id,item.methods.get("visit")!.id,
    "classes","variant","row","peers","tag"];
  if(new Set(allNames).size!==allNames.length||[...bucket.methods.values()].some(d=>d.id==="variant")||
     new Set([g.parse,g.create,"values"]).size!==3||new Set([n.parse,n.fill,"values"]).size!==3)
    throw SyntaxError("conflicting catalogue members");
  if(bucket.routes.size!==item.routes.size||[...bucket.routes].some(([k,r])=>{
    const dest=item.routes.get(k);
    return !dest||dest.binding?.owner!==r.binding?.owner||r.empty;
  }))throw SyntaxError("inconsistent enum families");
  const info=information(parent,n),value=pairedType(parent,n.Value),size=pairedType(parent,info.size);
  const display=enumDisplay(parent,n.Value,value.cases);
  const valueMethods=pairedMethods(parent,value,size),sizeMethods=pairedMethods(parent,size);
  if(display&&valueMethods?.members.has("fmt"))throw SyntaxError("ambiguous fmt method");
  const methods=(name:string,rows:string[])=>rows.length?["export const "+name+" = {\n"+indent(rows.join(",\n"))+"\n};"]:[];
  const sizeTS=methods(size.name,[...(valueMethods?constructors(size):[]),...(sizeMethods?.ts??[])]);
  const valueTS=methods(value.name,[...(valueMethods?.ts??[]),...(display?[display.ts]:[])]);
  const arch=enumBody(parent,n.Arch);
  const choices=[...variants(arch.body).values()].map(v=>{
    if(v.fields||v.tuple)throw SyntaxError("expected scalar discriminator");
    return {name:typeName(v.name),docs:[]};
  });
  const helpers=["Reg","Unit","Item","Self","Kind","Row","Classes","from","map","Variant","table","write",
    "Make","Methods","cases","fixed","keyed","opt","write_name","Emit","filter","Filter","Run","Impl","Parameters","item","tag","Tag","FxIndexSet",
    "Map","Set","Object","Array","Record","Pick","BigInt","Error","ReturnType","unreachable","rustc_span","rustc_data_structures",
    "str","bool","char","u64","Result","Option","None","Some","Symbol","Ok","OkValue","Err","fmt","Cow"];
  const ids=[first.name,second.name,slice.name,n.Value,n.Outer,n.OuterClass,n.Info,info.size,n.Arch,n.Model,n.Target];
  if(new Set([...ids,...helpers]).size!==ids.length+helpers.length)
    throw SyntaxError("conflicting names in catalogue");
  const deps=dependencies(ctx,parent,n);
  const imports:Imports=new Map(["fmt","Cow","FxIndexSet","Symbol",n.Model,n.Target].map(id=>[id,{id,value:false}]));
  const conversion=enumConversion(parent,n.Arch,new Set(choices.map(v=>v.name)),deps.definitions);
  if(conversion){
    if(helpers.includes(conversion.from)||ids.includes(conversion.from))
      throw SyntaxError("conflicting enum conversion type "+conversion.from);
    imports.set(conversion.from,{id:conversion.from,value:true});
  }
  const uses=projectionUses(parent,imports);
  if(uses.order.length!==imports.size||uses.reexports.size)throw SyntaxError("missing catalogue imports");
  const macros=[first,second,slice].map(m=>{
    const row=parent.source().macros.get(m.name);
    if(!row)throw SyntaxError("missing catalogue macro "+m.name);
    return row.join(" ");
  });
  const source=[...uses.lines,info.source,...macros,arch.source,...(conversion?[conversion.source]:[]),
    item.source,bucket.source,value.source,size.source,...(sizeMethods?[sizeMethods.source]:[]),
    ...(valueMethods?[valueMethods.source]:[]),...(display?[display.source]:[])].join("\n");
  const targetTypes=conversion?"{ "+conversion.from+", type "+n.Model+", type "+n.Target+" }":
    "type { "+n.Model+", "+n.Target+" }";
  const ts=[
    'import { fmt, '+(display?'write, ':'')+(conversion?'type Variant, ':'')+'Cow, $static, rustc_data_structures, FxIndexSet, Symbol, rustc_span, char, bool, str, u64, Result, Option, Ok, OkValue, Err, None, Some, unreachable } from "@rc2ts/compat";\n'+
      'import '+targetTypes+' from '+JSON.stringify(deps.spec)+';',
    info.ts,classRule(first.name,n,g,bucket),entryRule(second.name,first.name,n,item),
    sliceRule(slice.name,n.Value),conversionRules(item),conversion?.ts??unitEnum(n.Arch,choices),
    item.ts,bucket.ts,value.ts,size.ts,...sizeTS,...valueTS
  ].join("\n\n")+"\n";
  const key="catalog."+n.Outer;
  checkSimilarity(parent.id+"::@"+key,source,ts);
  return {source,ts,n,g,info,item,bucket,value,size,key,arches:new Set(choices.map(c=>c.name)),target:deps.spec,schema:deps.schema,valueMethods,sizeMethods};
}

const groups=new WeakMap<RecordScope,Map<string,ReturnType<typeof projection>>>();

// Validate the index and resolve the real dependencies for *every* client,
// including the ones visiting an already projected parent.
export function catalogProjection(ctx:RecordIndex,first:Macro,second:Macro,slice:Macro){
  const parent=first.owner;
  if(!parent.directory()||second.owner!==parent||slice.owner!==parent||ctx.relative(parent,"",true)!==".")
    throw SyntaxError("expected inherited catalogue rules in the parent module");
  abi(ctx.scope,parent);
  let cache=groups.get(parent);
  if(!cache)groups.set(parent,cache=new Map());
  const key=[first.name,second.name,slice.name].map(typeName).join("!");
  let group=cache.get(key);
  if(!group){
    group=projection(ctx,first,second,slice);
    cache.set(key,group);
  }
  const {ts,n}=group;
  for(const id of [n.Arch,n.Info,n.Value]){
    const b=ctx.scope.find([id]);
    if(b?.name!==id||b.owner!==parent)throw SyntaxError("unverified parent declaration "+id);
  }
  return {...group,publish(){
    const deps=dependencies(ctx,parent,n);
    if(deps.spec!==group.target)throw SyntaxError("inconsistent catalogue provider");
    deps.publish();
    ctx.provide(parent,group.key,ts,undefined,true);
  }};
}

export type CatalogProjection=ReturnType<typeof catalogProjection>;
