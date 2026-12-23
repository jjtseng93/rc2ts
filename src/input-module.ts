// Inherent methods defined outside their receiver's module. A factory
// binds self once and returns methods under their original names. This
// avoids mutating an imported prototype and preserves receiver identity.
import {readDirective,visibility,type Use,type Directives} from "./use";
import {attributes,declaration,type RecordIndex,type Declaration} from "./record-index";
import {metadataAttribute} from "./item-attributes";
import {itemEnd} from "./rust";
import type {Row} from "./item-syntax";
import {members,method,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {constrain,inputType} from "./input-shapes";
import {implementation} from "./input-operations";
import {InputCalls} from "./input-calls";
import {InputPaths} from "./input-paths";
import {InputContracts} from "./input-contracts";
import {iterType} from "./host-inputs";
import {InputLoops} from "./host-iterator";

type Decl={d:Declaration;offset:number};
function parse(tokens:Row){
  const row:Row=[],comments=new Map<number,Row>();
  const groups:Use[][]=[],header:Row=[],items:Decl[]=[];
  let kind:string|undefined;
  for(const t of tokens){
    if(t.startsWith("//"))comments.set(row.length,[...comments.get(row.length)??[],t]);
    else row.push(t);
  }
  for(let i=0;i<row.length;){
    const j=visibility(row,attributes(row,i).end).end,end=itemEnd(row,j);
    if(end<=i)return;
    if(row[j]==="use"&&i===j&&!kind){
      const dir:Directives={uses:[],modules:[]};
      if(readDirective(row,i,dir)!==end||!dir.uses.length)return;
      groups.push(dir.uses);
      for(const [at,lines] of comments)if(at>=i&&at<end)header.push(...lines);
    }else{
      if(!["impl","fn"].includes(row[j])||kind&&kind!==row[j])return;
      kind=row[j];
      items.push({d:declaration(row.slice(i,end)),offset:i});
    }
    i=end;
  }
  if(!groups.length||!items.length||kind==="impl"&&items.length!==1)return;
  // Preserve comment order at the enclosing declaration or statement.
  const pending=[...comments].filter(([at])=>at>=items[0].offset);
  let cursor=0;
  function notes(end:number){
    const lines:Row=[];
    while(cursor<pending.length&&pending[cursor][0]<end)lines.push(...pending[cursor++][1]);
    return lines;
  }
  return {groups,header,items,kind,notes};
}

function attribute(fn:Method,paths:InputPaths){
  let trace:string|undefined;
  for(const a of fn.decl.attrs){
    if(metadataAttribute(a))continue;
    if(trace||!fn.receiver||fn.params.length!==1||a.slice(1).join(" ")!=='( level = "trace" , skip ( self ) , ret )')
      throw SyntaxError("unhandled method attribute "+a[0]);
    trace=paths.instrument(a[0]);
  }
  return trace;
}

function translate(parsed:NonNullable<ReturnType<typeof parse>>,ctx:RecordIndex,debugAssertions:boolean){
  const scope=ctx.scope,paths=new InputPaths(ctx,parsed.groups),contracts=new InputContracts(ctx);
  const result:Row=[],bound=new Set<string>();
  let reads=false;
  const receiver=parsed.kind==="impl"?implementation(scope,parsed.items[0].d):undefined;
  if(receiver){
    if(receiver.b.owner===scope||receiver.b.owner.id.split("::")[0]!==scope.id.split("::")[0]||
       parsed.items[0].d.attrs.some(a=>!metadataAttribute(a)))
      throw SyntaxError("expected an external inherent implementation in the same crate");
    contracts.bounds(receiver.vars);
    contracts.observe(receiver.self,receiver.vars);
  }
  function render(d:Declaration,offset:number){
    const fn=method(d,false,true);
    if(!fn?.body||!d.vis||d.row[d.start]!=="fn"||!!fn.receiver!==!!receiver||fn.receiver==="value"||
       bound.has(fn.name)||fn.name==="constructor"||fn.name==="__proto__")throw SyntaxError("unsupported input method");
    const name=typeName(fn.name),trace=attribute(fn,paths);
    bound.add(name);
    const vars=constrain(scope,fn.generics,fn.predicates,receiver?.vars);
    if(fn.receiverLifetime)inputType(scope,["'",fn.receiverLifetime],vars);
    contracts.bounds(vars);
    const loops=iterType(fn.body)?new InputLoops(scope,vars,contracts,paths):undefined;
    const call=new InputCalls(scope,vars,contracts,paths.runtime,debugAssertions,undefined,loops);
    if(receiver)call.bind("self",receiver.self,fn.receiver==="mut");
    const args=fn.params.map(p=>{
      const t=inputType(scope,p.type,vars);
      contracts.observe(t,vars);
      call.bind(p.name,t,p.mutable);
      return typeName(p.name)+": "+paths.type(p.type,t);
    });
    const type=inputType(scope,fn.result,vars);
    contracts.observe(type,vars);
    const suffix=type.name==="()"?"":": "+paths.type(fn.result,type);
    const start=offset+d.row.length-fn.body.length-1;
    const docs=parsed.notes(start).map(t=>t+"\n").join("");
    const body=call.body(fn.body,type,end=>parsed.notes(start+end));
    reads||=fn.body.includes(".");
    const generics=contracts.generics({...vars,types:new Map([...vars.types].filter(([k])=>!receiver?.vars.types.has(k)))},paths.bound);
    if(trace){
      if(generics||!receiver)throw SyntaxError("unsupported instrumented function");
      const field=typeName(fn.params[0].name);
      return docs+`${name}: ${trace}("${name}", "${field}", (
    ${args[0]},
)${suffix} => {
${indent(body)}
})`;
    }
    const head=(receiver?"":"export function ")+name+generics+"("+args.join(", ")+")"+suffix;
    return docs+head+" {\n"+indent(body)+"\n}";
  }
  if(receiver){
    const {d,offset}=parsed.items[0];
    const g=contracts.generics(receiver.vars,paths.bound),target=paths.type(receiver.receiver,receiver.self);
    let at=offset+receiver.open+1;
    const docs=parsed.notes(at);
    const lines=[...members(d.row,receiver.open)].map(item=>{
      const result=render(item,at);
      at+=item.row.length;
      return result;
    });
    if(!lines.length)throw SyntaxError("empty implementation");
    result.push(...docs,`export function impl${g}(self: ${target}) {
    return {
${indent(indent(lines.join(",\n")))}
    };
}`);
  }else{
    for(const {d,offset} of parsed.items)result.push(render(d,offset),"");
  }
  if(!reads)throw SyntaxError("no supplied method or field");
  const imports=paths.render(contracts);
  contracts.publish(paths.exclude);
  return [...parsed.header,...imports,"",...result,...parsed.notes(Infinity)].join("\n").trimEnd()+"\n";
}

export function inputModule(tokens:Row,index:()=>RecordIndex,debugAssertions=true){
  // Pure field access already uses the type-only facade resolver, which
  // checks the exports of the translated provider. Only claim actual calls.
  if(!tokens.includes("fn")||!tokens.includes("use")||!tokens.some((t,i)=>t==="."&&tokens[i+2]==="("))return;
  try{
    const parsed=parse(tokens);
    if(parsed)return translate(parsed,index(),debugAssertions);
  }catch(e){
    // More general expressions, data types and local functions are
    // handled by the ordinary item translator.
    if(!(e instanceof SyntaxError))throw e;
  }
}
