// Infer an unannotated predicate parameter from the first constructor.
// The same pattern visitor checks every alternative and exhaustiveness.
import {parts,type Row} from "./item-syntax";
import {pathAt,typeName} from "./record-fields";
import {matchRows} from "./record-repetitions";
import {indent,stringToken} from "./record-code";
import {groupEnd} from "./rust";
import {id} from "./receiver-inputs";
import {decl,method,ty} from "./receiver-types";
import type {Calls} from "./receiver-calls";
import {receiverMatch} from "./payload-receiver";

export function predicate(c:Calls,name:string,row:Row,docs:Map<number,Row>,offset:number){
  const param=typeName(row[1]),expr=row.slice(3);
  if(row[0]!=="|"||row[2]!=="|"||expr[0]!=="match"||expr[1]!==param||expr[2]!=="{"||
     groupEnd(expr,2)!==expr.length||param===name||c.locals.has(param)||c.functions.has(param)||
     c.state?.constants.has(param))throw SyntaxError("unsupported match closure");
  const arms=matchRows(expr,2,true);
  if(!arms?.length||!arms.some(a=>a.expr.length===1&&["true","false"].includes(a.expr[0]))||
     arms.some(a=>a.expr.length===1?!["true","false"].includes(a.expr[0]):a.expr[1]!=="!"))
    throw SyntaxError("expected boolean match arms");
  const {path}=pathAt(arms[0].pattern,0),owner=path.slice(0,-1),b=c.graph.ctx.scope.find(owner);
  if(!b||!c.graph.payloads.tables.has(id(b)))throw SyntaxError("missing predicate input");
  const input=ty(owner.at(-1)!,[],b);
  if(!c.copy(input))throw SyntaxError("expected a copied predicate input");
  c.locals.set(param,{text:param,type:input});
  const result=receiverMatch(c,expr,0,docs,offset+3,true,ty("bool"));
  c.locals.delete(param);
  const arg=param+": "+c.graph.text(c.graph.caller,input);
  const head="const "+name+" = ("+arg+") => {";
  return {input,text:head+"\n"+indent(result.text)+"\n};"};
}

// Use the existing diverging diagnostic operation only after resolving
// the macro expansion, its callee and the default formatter panic path.
export function diagnostic(c:Calls,row:Row){
  const [name,bang,open,literal]=row;
  if(bang!=="!"||open!=="("||row.length<5||groupEnd(row,2)!==row.length)return;
  const caller=c.graph.caller,scope=c.graph.ctx.scope,b=scope.find([name]);
  const actual=row.slice(3,-1);
  let text=stringToken(literal);
  if(!b||b.kind!=="macro"||text===undefined||c.locals.has(name)||c.functions.has(name))return;
  const macro=scope.macro([name]),expanded=scope.expand([name],actual);
  if(!macro||macro.owner!==b.owner||macro.name!==b.name||!expanded)return;
  const owner=macro.owner,root=owner.id.split("::"),path=pathAt(expanded,2);
  const call=path.path.at(-1)!,fn=owner.source().items.get(call);
  if(expanded[0]!=="$crate:"+root[0]||expanded[1]!=="::"||
     path.path.slice(0,-1).join("::")!==root.slice(1).join("::")||!fn||fn.vis!=="pub")return;
  const args=parts(expanded.slice(path.end+1,-1),true);
  if(expanded[path.end]!=="("||groupEnd(expanded,path.end)!==expanded.length||args.length!==3||
     args[0].join("")!=="None"||args[1].join("")!=="std::format_args!("+actual.join("")+")"||
     args[2].join("")!=="Location::caller()"||!owner.prelude("None")||
     !/^(?:std|core)::panic::(?:location::)?Location$/.test(owner.find(["Location"])?.external??""))return;
  const sig=method(fn),body=sig?.body;
  if(!sig||sig.result.join("")!=="!"||!body||sig.params.length!==3||sig.generics.length||sig.predicates.length)return;
  const [span,fmt,location]=sig.params.map(p=>p.name),flag=body[1],hook=body[5],panic=body[18],marker=body[20];
  const expected="let "+flag+" = ( * "+hook+" ) ( "+span+" , "+fmt+" , "+location+" ) ; if "+flag+
    " { "+panic+" ( "+marker+" ) ; } else { "+panic+' ( format ! ( "{'+fmt+'}" ) ) ; }';
  if(body.join(" ")!==expected||owner.find([panic])?.external!=="std::panic::panic_any")return;
  const src=owner.source().tokens;
  const start=src.findIndex((t,i)=>t==="static"&&src[i+1]===hook);
  const eq=src.indexOf("=",start),end=src.indexOf(";",eq),init=src.slice(eq+1,end);
  const fallback=init[6],defaultFn=owner.source().items.get(fallback);
  if(start<0||src[start+2]!==":"||init.join(" ")!==src[start+3]+" :: new ( & ( "+fallback+" as _ ) )"||
     !defaultFn||method(defaultFn,true)?.body?.join("")!=="false")return;
  let debug="";
  if(actual.length>1||/[{}]/.test(text)){
    const match=/^([^{}]*)\{([_a-zA-Z]\w*)?:\?\}([^{}]*)$/u.exec(text);
    if(!match||!safelyBound(actual,match[2]))return;
    const v=c.expr(match[2]?[match[2]]:actual.slice(2)),binding=v.type.binding;
    if(!binding||binding.kind!=="enum"||!binding.owner.local||!binding.owner.prelude("Debug")||
       !decl(binding).attrs.some(a=>a[0]==="derive"&&parts(a.slice(2,-1)).some(p=>p.join("")==="Debug")))return;
    const label=c.graph.text(caller,{...v.type,borrow:undefined},true);
    const helper=c.graph.factories.enums.tables.get(id(binding))?.mode==="unit"?"debugUnit":
      c.graph.payloads.tables.has(id(binding))&&!c.graph.payloads.keyed.has(id(binding))?"debugPayload":undefined;
    if(!helper||c.locals.has(helper)||c.functions.has(helper)||c.state?.constants.has(helper))return;
    caller.compat.add(helper);
    debug=", "+helper+"("+label+", "+v.text+")";
    text=match[1]+"{:?}"+match[3];
  }
  caller.nativeUses.set(name,b);
  caller.compat.add(name);
  if(name!=="bug")caller.aliases.set(name,"bug");
  return name+"("+JSON.stringify(text)+debug+")";
}

function safelyBound(actual:Row,capture?:string){
  return capture?actual.length===1:actual[1]===","&&actual.length>=3;
}
