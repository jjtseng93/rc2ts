// Both tracing and deferred diagnostics require a source-checked standard
// formatting trait on the exact receiver, including its impl constraints.
import {BodyObligations} from "./body-obligations";
import {bodyDeclaration} from "./body-declarations";
import {plain,type Term} from "./body-values";
import type {BodyType} from "./body-type";
import type {BodyInference} from "./body-inference";
import {metadataAttribute} from "./item-attributes";
import type {RecordScope} from "./record-index";

function fmtType(owner:RecordScope,t:BodyType|undefined,name:"Formatter"|"Result"){
  if(t?.kind!=="path"||t.path.qualifier||t.path.call||t.path.args.slice(0,-1).some(a=>a.length))return false;
  const args=t.path.args.at(-1)!,b=owner.find(t.path.segments);
  return b?.external==="core::fmt::"+name&&b.owner.id==="core::fmt"&&!b.owner.local&&
    (name==="Formatter"?b.kind==="struct"&&(!args.length||args.length===1&&args[0].kind==="lifetime"&&
      args[0].name==="_"):b.kind==="type"&&!args.length);
}
export function inputFormatter(input:Term,name:"Display"|"Debug",infer:BodyInference){
  const t=plain(input);
  const hit=infer.externalImplementation(t,b=>b.kind==="trait"&&!b.owner.local&&
    b.owner.id==="core::fmt"&&b.external==="core::fmt::"+name);
  if(!hit)return false;
  new BodyObligations(infer).checkImplementation(t,hit);
  const impl=bodyDeclaration(hit.impl,{signaturesOnly:true});
  if(impl.kind!=="impl"||impl.modifiers.length||impl.vis||impl.items.length!==1||
     !impl.attrs.every(a=>metadataAttribute(a)))return false;
  const fn=impl.items[0];
  if(fn.kind!=="fn"||fn.name!=="fmt"||fn.vis||fn.row.at(-1)!=="}"||fn.params.length||fn.predicates.length||
     fn.modifiers.length||fn.variadic||fn.receiver?.kind!=="shared"||fn.receiver.type||fn.receiver.lifetime||
     fn.args.length!==1||fn.args[0].attrs.length||!fn.attrs.every(a=>metadataAttribute(a)))return false;
  const arg=fn.args[0].type;
  return arg.kind==="reference"&&arg.mutable&&!arg.lifetime&&fmtType(hit.owner,arg.target,"Formatter")&&
    fmtType(hit.owner,fn.result,"Result");
}
