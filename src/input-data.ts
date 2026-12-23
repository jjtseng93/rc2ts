// Methods on an imported receiver can share their module with data
// returned by the receiver. Model data consumed exclusively by value
// as named tagged unions and records, and reuse the checked call reader.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {attributeComment,metadataAttribute} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {type Declaration,type RecordBinding,type RecordScope} from "./record-index";
import {type ResolveUse,type Use} from "./use";
import {groupEnd} from "./rust";
import {decl,members,method,scalar,type Type} from "./receiver-types";
import {structure,typeName,variants} from "./record-fields";
import {indent} from "./record-code";
import {id} from "./receiver-inputs";
import {inputType,parameters,sameBinding} from "./input-shapes";
import {implementation} from "./input-operations";
import {copied} from "./input-traits";
import {InputCalls} from "./input-calls";
import {InputContracts} from "./input-contracts";

type Plan=NonNullable<ReturnType<typeof implementationItems>>;
export function inputAttributes(scope:RecordScope,macros:Use[],derived:Set<string>,defaulted=false){
  return function attributes(d:Declaration,data=false){
    const own=new Set<string>();
    return d.attrs.map(a=>{
      if(data&&a[0]==="derive"&&a[1]==="("&&groupEnd(a,1)===a.length){
        for(const p of parts(a.slice(2,-1))){
          const name=typeName(p[0]);
          if(p.length!==1||own.has(name))throw SyntaxError("invalid derive");
          if(defaulted&&name==="Default"||["Debug","Copy","Clone","Hash","Eq","PartialEq","PartialOrd","Ord"].includes(name)){
            if(!scope.prelude(name)||scope.macro([name]))throw SyntaxError("shadowed derive "+name);
          }else if(!macros.some(m=>m.local===name))throw SyntaxError("unknown derive "+name);
          derived.add(name);
          own.add(name);
        }
      }else if(!metadataAttribute(a))throw SyntaxError("unsupported input attribute");
      return attributeComment(["#","[",...a,"]"]);
    });
  };
}

function emit(plan:Plan,resolve:ResolveUse,compat:string){
  const ctx=resolve.recordIndex!(),{scope}=ctx,contracts=new InputContracts(ctx);
  const uses=plan.groups.flat(),imports=new Map<string,RecordBinding>();
  const macros:Use[]=[],derived=new Set<string>(),local=new Set<string>();
  const used=new Set<string>(),builtins=new Set<string>(),names=new Set<string>();
  const layouts=new Map<string,Map<string,Type>>(),env=parameters([]);
  const output:string[]=[],runtime=new Set<string>();
  for(const u of uses){
    const key=typeName(u.local);
    if(u.selfImport||u.glob||names.has(key))throw SyntaxError("unsupported data import "+key);
    names.add(key);
    if(resolve.isDerive?.(key,[])){macros.push(u);continue;}
    const b=scope.find(u.path);
    if(!b?.owner.local||!sameBinding(scope.find([key]),b))throw SyntaxError("unknown input type "+key);
    imports.set(key,b);
  }
  for(const {kind,d} of plan.items)if(kind!=="impl"){
    const {row,start}=d,name=typeName(row[start+1]),b=scope.find([name]);
    if(!b||b.owner!==scope||b.kind!==kind||name!==row[start+1]||names.has(name)||d.vis!=="pub"||
       row[start+2]!=="{"||groupEnd(row,start+2)!==row.length||decl(b).row.join(" ")!==row.join(" "))
      throw SyntaxError("invalid local input "+name);
    names.add(name);
    local.add(name);
  }
  const attributes=inputAttributes(scope,macros,derived);
  function display(row:Row){
    const type=inputType(scope,row,env),name=typeName(row[0]),b=type.binding;
    if(row.length!==1||type.args.length||type.borrow)throw SyntaxError("unsupported input field");
    if(b){
      if(b.owner===scope&&local.has(name))return {name,type};
      if(!sameBinding(imports.get(name),b))throw SyntaxError("unmapped input "+name);
      contracts.observe(type,env);
      used.add(name);
    }else{
      if(!scalar(name)||names.has(name))throw SyntaxError("unsupported input scalar "+name);
      builtins.add(name);
    }
    return {name,type};
  }
  function data({d,kind,at}:Entry){
    const {row,start}=d,name=row[start+1],prefix="export type "+name+" = ";
    let cursor=at+start+3;
    const entries=parts(row.slice(start+3,-1));
    let i=0;
    function notes(){
      const group=plan.notes(cursor+1);
      cursor+=entries[i++].length+1;
      return group;
    }
    if(kind==="struct"){
      const fields=structure(d)!;
      if(!fields.size)throw SyntaxError("empty record");
      const lines:string[]=[];
      for(const [key,f] of fields){
        if(f.vis!=="pub"||f.initial||key==="constructor")throw SyntaxError("expected public input fields");
        lines.push(...notes(),key+": "+display(f.type).name+",");
      }
      return prefix+"{\n"+indent(lines.join("\n"))+"\n}";
    }
    const variantsByName=variants(row.slice(start+3,-1)),payloads=new Map<string,Type>();
    layouts.set(name,payloads);
    const lines:string[]=[];
    for(const [key,v] of variantsByName){
      let value:string;
      if(key in Object.prototype)throw SyntaxError("inherited variant name");
      if(v.tuple?.length===1){
        const arg=display(v.tuple[0]);
        value=arg.name;
        payloads.set(key,arg.type);
      }else if(v.fields?.size){
        value="{ "+[...v.fields].map(([k,f])=>{
          if(f.initial||f.vis)throw SyntaxError("unsupported variant fields");
          return k+": "+display(f.type).name;
        }).join(", ")+" }";
      }else throw SyntaxError("expected a single or named payload");
      lines.push(...notes(),(i>1?"| ":"")+"{ "+key+": "+value+" }");
    }
    return prefix.trimEnd()+"\n"+indent(lines.join("\n"));
  }
const impls=plan.items.filter(entry=>entry.kind==="impl");
  if(impls.length!==1||!local.size)return;
  const {d,at}=impls[0],model=implementation(scope,d);
  const name=typeName(model.receiver[0]);
  if(!sameBinding(imports.get(name),model.b)||model.b.owner===scope||
    model.b.owner.id.split("::")[0]!==scope.id.split("::")[0]||
    model.vars.types.size||model.self.args.some(t=>t.name!=="$_"))return;
  used.add(name);
  for(const item of plan.items){
    output.push(...plan.notes(item.at+1),...attributes(item.d,item.kind!=="impl"));
    if(item.kind!=="impl"){
      output.push(data(item),"");
      continue;
    }
    let cursor=at+model.open+1;
    for(const entry of members(d.row,model.open)){
      const fn=method(entry,false,true);
      if(!fn?.receiver||!fn.body||!entry.vis||entry.row[entry.start]!=="fn"||
         fn.generics.length||fn.predicates.length||fn.receiverLifetime||
         fn.receiver==="value"&&!copied(model.self)||names.has(fn.name)||builtins.has(fn.name))
        throw SyntaxError("unsupported data method");
      const methodName=typeName(fn.name);
      names.add(methodName);
      const calls=new InputCalls(scope,model.vars,contracts,runtime,!!resolve.cfg?.has("debug_assertions"),layouts);
      calls.bind("self",model.self,fn.receiver==="mut");
      const args=["self: "+name,...fn.params.map(p=>{
        const value=display(p.type);
        calls.bind(p.name,value.type,p.mutable);
        return typeName(p.name)+": "+value.name;
      })];
      const result=display(fn.result),bodyAt=cursor+entry.row.length-fn.body.length-1;
      output.push(...plan.notes(bodyAt),...attributes(entry));
      const body=calls.body(fn.body,result.type,end=>plan.notes(bodyAt+end),"");
      output.push("export function "+methodName+"("+args.join(", ")+"): "+result.name+" {",
        indent(body),"}","");
      cursor+=entry.row.length;
    }
  }
  output.push(...plan.notes(Infinity));
  if(used.size!==imports.size||runtime.size||macros.some(u=>!derived.has(u.local)))throw SyntaxError("incomplete input imports");
  const sources:string[]=[];
  if(builtins.size)sources.push("export type { "+[...builtins].join(", ")+" } from "+JSON.stringify(compat)+";");
  if(macros.length){
    const imports=resolve({uses:macros,modules:[],derives:derived},[]);
    for(const line of imports){
      if(!line.startsWith("import type { "))throw SyntaxError("expected a derive import");
      sources.push(line.replace(/^import /,"export "));
    }
  }
  for(const [key,b] of imports){
    if(key===name)continue;
    sources.push("export type { "+b.name+(b.name===key?"":" as "+key)+' } from "type:'+id(b)+'::@input";');
  }
  sources.push(contracts.localInput(model.b,local,name));
  const spec=ctx.inputs(scope,sources.join("\n")+"\n");
  const items=[...builtins,...uses.map(u=>u.local)];
  return ["import type { "+items.join(", ")+" } from "+JSON.stringify(spec),"",...output].join("\n").trimEnd()+"\n";
}

export function localInputModule(tokens:Row,resolve:ResolveUse,compat:string){
  if(!tokens.includes("impl")||!tokens.includes("fn")||!tokens.includes("use")||
    !tokens.includes("struct")&&!tokens.includes("enum"))return;
  try{
    const plan=implementationItems(tokens,["impl","struct","enum"]);
    if(plan)return emit(plan,resolve,compat);
  }catch(e){
    if(!(e instanceof SyntaxError))throw e;
  }
}
