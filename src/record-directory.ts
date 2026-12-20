import {dirname,join} from "node:path";
import {functionHeader,type Row} from "./item-syntax";
import {hasDefaults} from "./record-code";
import {pathAt} from "./record-fields";
import {recordItems} from "./record-functions";
import type {Declaration,RecordScope} from "./record-index";
import type {Definition} from "./record-schema";
import {recordInitializer} from "./record-syntax";
import {groupEnd,tsName} from "./rust";

type Member={scope:RecordScope;name:string;fn:string};
type Branch={scope:RecordScope;declaration:Declaration;members:Map<string,Member>};
export type RecordDirectory={
  owner:RecordScope;record:Definition;branches:Map<string,Branch>;
};

// A named import can refer to the module the importing file itself belongs
// to. Only expose siblings reached through a resolved Rust module path.
// Work from the configured declarations, not from the order files are built.
export function updateFactory(body:Row,record:Definition){
  if(body[1]!=="{"||groupEnd(body,1)!==body.length||body.some(t=>t.startsWith("//")))return;
  const fields=record.fields!;
  const {base}=recordInitializer(body.slice(2,-1),fields.keys(),new Set(fields.keys()));
  if(!base?.length||base.at(-2)!=="("||base.at(-1)!==")")return;
  const {path,end}=pathAt(base);
  if(path.length===3&&end===base.length-2)return {branch:path[0],leaf:path[1],fn:path[2]};
}

function sibling(parent:RecordScope,branch:RecordScope,name:string,caller:RecordScope,record:Definition){
  const plan=recordItems(caller.source().tokens);
  if(!plan?.uses.some(u=>!u.glob&&u.local===name&&u.path.at(-1)===name))return;
  for(const {start,row} of plan.items){
    if(row[start]!=="fn")continue;
    const h=functionHeader(row,start);
    if(!h||h.params.length||h.result.length!==1||row[h.body+1]!==h.result[0])continue;
    const result=caller.find(h.result);
    if(result?.owner!==parent||result.name!==record.name)continue;
    const init=updateFactory(row.slice(h.body+1,-1),record);
    if(!init||init.branch!==name)continue;
    const binding=caller.find([name,init.leaf,init.fn]);
    if(binding?.kind!=="fn"||binding.name!==init.fn||binding.owner===caller||
        binding.owner!==branch.child(init.leaf))continue;
    const leaf=binding.owner,decl=leaf.source().items.get(init.fn);
    if(!decl||!parent.accessible(leaf,decl.vis)||tsName(init.leaf)!==init.leaf||
        ["__proto__","prototype","name","length","caller","arguments"].includes(tsName(init.fn))||
        init.leaf==="__proto__"||
        leaf.file!==join(dirname(branch.file),init.leaf+".rs"))continue;
    // Importing the parent from a leaf is safe for functions. Never read a
    // value at module initialization, or pull another update into the cycle.
    const callee=functionHeader(decl.row,decl.start);
    if(!callee||callee.params.length||callee.result.length!==1||callee.generics.length||callee.predicates.length)continue;
    const body=decl.row.slice(callee.body+1,-1);
    const ty=leaf.find(callee.result);
    if(ty?.owner!==parent||ty.name!==record.name||body[0]!==callee.result[0]||
        body[1]!=="{"||body.at(-2)!==".."||body.at(-1)!=="}"||
        groupEnd(body,1)!==body.length||leaf.source().items.size!==1)continue;
    return {scope:leaf,name:init.leaf,fn:init.fn};
  }
}

export function recordDirectory(owner:RecordScope,defs:Map<string,Definition>,
    closed:(member:Member,record:Definition)=>boolean):RecordDirectory|undefined{
  const defaults=[...defs.values()].filter(hasDefaults);
  if(defaults.length!==1||!owner.directory())return;
  const record=defaults[0],source=owner.source();
  if(source.items.has(record.name+"Class")||source.items.has("make"+record.name))return;
  const branches=new Map<string,Branch>();
  for(const [name,declaration] of source.modules){
    if(declaration.attrs.length||tsName(name)!==name||source.items.has(name))continue;
    const scope=owner.child(name);
    if(!scope||scope.file!==join(dirname(owner.file),name,"mod.rs"))continue;
    const members=new Map<string,Member>();
    for(const child of scope.source().modules.keys()){
      try{
        const client=scope.child(child);
        if(!client?.local)continue;
        const member=sibling(owner,scope,name,client,record);
        if(member&&!members.has(member.name)&&closed(member,record))members.set(member.name,member);
      }catch(error){
        if(!(error instanceof SyntaxError))throw error;
      }
    }
    if(members.size)branches.set(name,{scope,declaration,members});
  }
  if(branches.size)return {owner,record,branches};
}

export function directoryExports(dir:RecordDirectory){
  // Keep a real class for static methods and a direct function for
  // struct expressions. Mutating function properties deoptimizes AOT.
  const name=dir.record.name,fn="make"+name;
  const ts=["type "+fn+" = "+name+";",
      "function "+fn+"(fields: Partial<"+name+">, base?: "+name+"): "+name+" {",
      "    return "+name+".with(fields, base);","}",
      "export { "+name+" as "+name+"Class, "+fn+" as "+name+" };",""],source:string[]=[];
  for(const [name,branch] of dir.branches){
    source.push(branch.declaration.row.join(" "));
    const fields:string[]=[];
    for(const [member,{fn}] of branch.members){
      const local="$"+name+"$"+member;
      // Import just the verified function. A module object exposes the
      // whole cyclic graph when Bun compiles the leaf as an entry point.
      // A static method also gives identical method names distinct owners.
      const method=tsName(fn);
      ts.push("import { "+method+" as "+local+" } from "+JSON.stringify("./"+name+"/"+member)+";");
      fields.push(member+": class { static "+method+"() { return "+local+"(); } },");
    }
    ts.push("export const "+name+" = {\n    "+fields.join("\n    ")+"\n};");
  }
  return {ts:ts.join("\n"),source:source.join("\n")};
}
