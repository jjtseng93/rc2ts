import {dirname,join} from "node:path";
import {parts,type Row} from "./item-syntax";
import {expandImports,importRules} from "./macro-imports";
import {stringToken} from "./record-code";
import {recordItems} from "./record-functions";
import {recordDeclarations,type RecordBinding,type RecordIndex,type RecordScope} from "./record-index";
import {groupEnd,identifierToken,tsName} from "./rust";
import {similarity} from "./similarity";

// A macro can give a collection of modules two names each: a Rust
// identifier and the string used by a dispatch table. Keep both in the ES
// module re-export. No conversion between underscores and hyphens is safe.
type Entry={label:string;module:string;method:string;source:Row};
type Group=NonNullable<ReturnType<RecordScope["inlineParent"]>>;
type Table={
  spec:string;source:string;ts:string;
  entries:Map<RecordScope,Entry>;
};
const tables=new WeakMap<RecordScope,Table|null>();

// Verify the local rule, each actual module declaration and each arm of
// the expanded match. Neither a list of tuples nor a directory alone
// establishes the relation between a string and a constructor.
function dispatchRows(name:string,row:Row,definition:Row){
  if(row.at(-1)!=="}")return;
  const input=row.slice(3,-1);
  const rows=parts(input,true);
  if(!rows.length||rows.some(r=>r.length!==5||r[0]!=="("||r[2]!==","||
    !identifierToken(r[3])||r[4]!==")"||stringToken(r[1])===undefined))return;
  const expanded=expandImports(importRules(definition.slice(4,-1),true),input);
  if(!expanded||expanded[0]!=="mod"||expanded[1]!==name||expanded[2]!=="{")return;
  const end=groupEnd(expanded,2);
  const body=expanded.slice(3,end-1),{modules}=recordDeclarations(body);
  if(modules.size!==rows.length||[...modules.values()].flatMap(d=>d.row).length!==body.length)return;
  const names=new Set<string>(),labels=new Set<string>();
  for(const r of rows){
    const label=stringToken(r[1])!,id=r[3],decl=modules.get(id);
    if(!decl||decl.attrs.length||!decl.vis||decl.vis==="self"||names.has(id)||labels.has(label)||
        ["default","__esModule","then","__proto__"].includes(label))return;
    names.add(id);labels.add(label);
  }
  for(let i=end;i<expanded.length;i++){
    if(expanded[i]!=="match"||!identifierToken(expanded[i+1])||expanded[i+2]!=="{")continue;
    const arms=parts(expanded.slice(i+3,groupEnd(expanded,i+2)-1),true);
    if(arms.length!==rows.length+1||arms.at(-1)![0]!=="_")continue;
    const entries=new Map<string,Entry>();
    for(const [j,source] of rows.entries()){
      const arm=arms[j],method=arm[6];
      if(arm.length!==9||arm[0]!==source[1]||arm[1]!=="=>"||arm[2]!==name||arm[3]!=="::"||
          arm[4]!==source[3]||arm[5]!=="::"||!identifierToken(method)||arm[7]!=="("||arm[8]!==")")break;
      entries.set(source[3],{module:source[3],label:stringToken(source[1])!,method,source});
    }
    if(entries.size===rows.length)return entries;
  }
}

// Only project the members called by siblings. Re-exporting every
// constructor would also re-export the consumers of this very namespace.
function select({group,owner,name}:Group){
  const calls=owner.source().calls;
  for(const {row,definition} of calls){
    const entries=dispatchRows(name,row,definition);
    if(!entries)continue;
    const referenced=new Map<string,RecordScope>();
    for(const id of entries.keys()){
      try{
        const caller=group.child(id);
        if(!caller?.local)continue;
        const tokens=caller.source().tokens;
        if(!tokens.includes("super")&&!tokens.includes(name))continue;
        const plan=recordItems(tokens);
        if(!plan)continue;
        for(const {row,start} of plan.items){
          if(row[start]!=="fn")continue;
          for(let i=start;i+6<row.length;i++){
            if(row[i]!=="super"&&row[i]!==name||row[i+1]!=="::"||row[i+3]!=="::"||
                row[i+5]!=="("||row[i+6]!==")")continue;
            const entry=entries.get(row[i+2]);
            if(!entry||entry.method!==row[i+4])continue;
            const binding:RecordBinding|undefined=caller.find([row[i],entry.module,entry.method]);
            if(binding?.kind==="fn"&&binding.owner!==caller&&binding.name===entry.method&&
                binding.owner===group.child(entry.module))referenced.set(entry.module,binding.owner);
          }
        }
      }catch(error){
        if(!(error instanceof SyntaxError))throw error;
      }
    }
    const selected=new Map<RecordScope,Entry>();
    for(const [id,entry] of entries){
      const scope=referenced.get(id);
      if(scope&&scope.file===join(dirname(owner.file),name,id+".rs"))
        selected.set(scope,entry);
    }
    if(!selected.size)continue;
    const list=[...selected.values()];
    const source=row[0]+"! {\n"+list.map(e=>e.source.join(" ")+",").join("\n")+"\n}";
    const ts=list.map(e=>"export * as "+JSON.stringify(e.label)+" from "+JSON.stringify("./"+e.module)+";\n").join("");
    const spec=group.id.replaceAll("::","/")+"/@"+row[0];
    if(similarity(source,ts)>=0.6)return {spec,source,ts,entries:selected};
  }
}

export function dispatchTable(scope:RecordScope){
  const parent=scope.inlineParent();
  if(!parent)return;
  if(!tables.has(parent.group)){
    try{tables.set(parent.group,select(parent)??null);}
    catch(error){
      if(!(error instanceof SyntaxError))throw error;
      tables.set(parent.group,null);
    }
  }
  return tables.get(parent.group)??undefined;
}

export function siblingDispatch(ctx:RecordIndex,path:Row,owner:RecordScope,method:string){
  const parent=ctx.scope.inlineParent();
  if(!parent||path.length!==3||path[0]!=="super"&&path[0]!==parent.name||
      path[2]!==method||dirname(owner.file)!==dirname(ctx.scope.file))return;
  const table=dispatchTable(ctx.scope);
  const entry=table?.entries.get(owner);
  if(!table||!entry||entry.module!==path[1]||entry.method!==method||table.entries.has(ctx.scope))return;
  for(const [scope,e] of table.entries){
    const ts=ctx.load(scope),name=tsName(e.method);
    if(!ts||!ts.includes("export function "+name+"(")&&!ts.includes("export const "+name+" = (): "))return;
  }
  return {table,entry,local:path[0]==="super"?"$super":tsName(path[0])};
}
