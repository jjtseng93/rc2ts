// An executable that uses only typed record operations shares all
// signatures, local scopes and call checks with record library modules.
import {checkedPrelude} from "./argument-prelude";
import type {Row} from "./item-syntax";
import {recordDeclarations,type RecordIndex,type RecordScope} from "./record-index";
import {RecordFunctions,recordItems,signature} from "./record-functions";
import {RecordSchema,builtin} from "./record-schema";
import {renderImports} from "./record-projection";
import type {Use} from "./use";
import {groupEnd} from "./rust";

const numeric=/^(?:std|core)::(?:hint::black_box|num::NonZero)$/;

// An independent binary can only use the standard extern prelude here.
// There are no submodules, local type definitions or crate dependencies
// in this grammar. A real crate always uses its original module index.
function standalone(tokens:Row,uses:Use[]){
  const declarations=recordDeclarations(tokens.filter(t=>!t.startsWith("//")));
  const aliases=new Map(uses.map(u=>[u.local,u.path.join("::")]));
  if(aliases.size!==uses.length||[...aliases.values()].some(s=>!numeric.test(s)))return;
  const local=(key:string)=>aliases.has(key)||declarations.items.has(key);
  if(local("std")||local("core"))return;
  const scope:RecordScope={
    id:"crate",file:"",local:true,directory:()=>false,source:()=>declarations,
    find(path){
      const key=path.join("::");
      if(declarations.items.has(key))return {name:key,kind:"fn",owner:scope,via:scope};
      const external=aliases.get(key)??key;
      if(!numeric.test(external))return;
      const name=external.slice(external.lastIndexOf("::")+2);
      return {name,kind:name==="NonZero"?"struct":"fn",external,owner:scope,via:scope};
    },
    primitive:id=>!local(id),prelude:id=>!local(id),accessible:owner=>owner===scope,
    child:()=>undefined,children:()=>[],inlineParent:()=>undefined,variant:()=>undefined,
    implementations:()=>[],expandedImpls:()=>[],derivedBounds:()=>[],generatedMethod:()=>undefined,
    expand:()=>undefined,macro:()=>undefined
  };
  return scope;
}

function standaloneBindings(code:RecordFunctions){
  const helpers=new Set(["Option","OptionMethods","NonZero","black_box","assert_eq","unwrapOption","None","Some"]);
  const bindings:string[]=[];
  for(const name of code.functions.keys())if(helpers.has(name))throw SyntaxError("conflicting standard name "+name);
  for(const [local,{scope,id,value}] of code.imports){
    if(scope)throw SyntaxError("external record dependency");
    if(helpers.has(id)&&id!=="OptionMethods"){
      if(id!==local){
        if(helpers.has(local))throw SyntaxError("shadowed standard name "+local);
        if(value)bindings.push("const "+local+" = "+id+";");
        if(id==="NonZero")bindings.push("type "+local+"<T extends number|bigint> = NonZero<T>;");
      }
    }else if(!value&&/^(?:[iu](?:8|16|32|64|size)|str|bool)$/.test(id)){
      const t=id==="str"?"string":id==="bool"?"boolean":id.endsWith("64")?"bigint":"number";
      bindings.push("type "+local+" = "+t+";");
    }else throw SyntaxError("unsupported standalone binding "+local);
  }
  return [checkedPrelude,"",...bindings];
}

export function recordProgram(tokens:Row,index?:()=>RecordIndex){
  const plan=recordItems(tokens);
  if(!plan?.items.length||plan.items.some(({row,start})=>row[start]!=="fn"))return;
  if(!plan.uses.length&&!tokens.some((t,i)=>t==="for"&&tokens[i+1]==="(")&&
      !tokens.some((t,i)=>(t==="std"||t==="core")&&tokens[i+1]==="::"))return;
  const ctx=index?.(),scope=ctx?.scope??standalone(tokens,plan.uses);
  if(!scope)return;
  const code=new RecordFunctions(new RecordSchema(),scope,ctx?.env??new Map());
  const inputs=new Map<string,string>();
  for(const u of plan.uses){
    const b=scope.find(u.path),alias=scope.find([u.local]);
    const id=b&&(/^(?:std|core)::hint::black_box$/.test(b.external??"")?"black_box":builtin(b));
    if(!b||!id||inputs.has(u.local)||!b.external||alias?.external!==b.external||u.selfImport)return;
    inputs.set(u.local,id);
  }
  for(const {row,start,vis} of plan.items){
    const fn=signature(code.schema,scope,row,start,vis);
    if(code.functions.has(fn.name)||inputs.has(fn.name))throw SyntaxError("duplicate function "+fn.name);
    code.functions.set(fn.name,fn);
  }
  const main=code.functions.get("main");
  if(!main||main.params.length||main.result.name!=="void")return;
  const lines=plan.items.flatMap(({row,start,comments})=>[...comments,code.emit(code.functions.get(row[start+1])!),""]);
  for(const [local,id] of inputs)if(code.imports.get(local)?.id!==id)return;
  const bound=new Set(code.functions.keys());
  // A let hides an import for the entire JS block, including its RHS.
  // Collect just the binding positions, never an argument to a call.
  for(const {params,body} of code.functions.values()){
    for(const param of params)bound.add(param.name);
    for(let i=0;i<body.length;i++)if(body[i]==="let"||body[i]==="for"){
      const at=i+(body[i+1]==="mut"?2:1);
      if(body[at]==="("){
        const end=groupEnd(body,at);
        for(const key of body.slice(at+1,end-1))if(key!==","&&key!=="mut")bound.add(key);
      }else bound.add(body[at]);
    }
  }
  for(const local of code.imports.keys())if(bound.has(local))throw SyntaxError("shadowed standard binding "+local);
  const imports=ctx?renderImports(code.imports,()=>{throw SyntaxError("external record dependency");},[...inputs.keys()])
    :standaloneBindings(code);
  return [...plan.header,...imports,"",...lines,...plan.footer,"main();"].join("\n").trim()+"\n";
}
