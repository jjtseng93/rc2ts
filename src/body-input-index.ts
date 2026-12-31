// An overloaded read of an input resolves to Index::index, not to the
// host object's numeric properties. Verify both the concrete call and the
// generic signature that the defining crate would publish.
import {bodyDeclaration} from "./body-declarations";
import type {BodyInference} from "./body-inference";
import {sameProjectedType,sameRow,type BodyObligations} from "./body-obligations";
import {ensure} from "./body-inputs";
import {metadataAttribute} from "./item-attributes";
import {plain,type Term} from "./body-values";
import {groupEnd,identifierToken} from "./rust-tokens";
import {sameBinding} from "./input-shapes";
import type {RecordBinding,RecordScope} from "./record-index";

const isIndex=(b:RecordBinding)=>b.kind==="trait"&&!b.owner.local&&b.name==="Index"&&
  /^(?:core|std)::ops::(?:index::)?Index$/.test(b.external??"");
const verified=new WeakSet<RecordScope>();
function verify(b:RecordBinding){
  if(verified.has(b.owner))return;
  const input=b.owner.libraryTokens?.();
  ensure(input&&sameBinding(b.owner.find(["Index"]),b),"missing Index declaration");
  let count=0;
  for(let i=0;i<input.length;i++){
    if(["(","[","{"].includes(input[i])){i=groupEnd(input,i)-1;continue;}
    if(input[i]!=="trait"||input[i+1]!=="Index")continue;
    const key=input[i+3];
    ensure(identifierToken(key)&&key!=="_"&&(input[i-1]==="pub"||input[i-1]==="const"&&input[i-2]==="pub")&&
      input.slice(i+2,i+9).join(" ")==="< "+key+" : ? Sized > {","invalid Index parameter");
    const end=groupEnd(input,i+8)-1,members:string[]=[];
    for(let j=i+9;j<end;j++){
      if(input[j]==="#"&&input[j+1]==="["&&["stable","rustc_diagnostic_item","lint","track_caller"].includes(input[j+2]))
        j=groupEnd(input,j+1)-1;
      else members.push(input[j]);
    }
    ensure(identifierToken(members[12])&&members.join(" ")==="type Output : ? Sized ; fn index ( & self , "+members[12]+" : "+key+" ) -> & Self :: Output ;",
      "invalid Index interface");
    i=end;count++;
  }
  ensure(count===1,"missing or duplicate Index definition");
  verified.add(b.owner);
}
function signature(reader:BodyInference,proof:BodyObligations,on:Term){
  const hit=reader.externalImplementation(on,isIndex,1);
  if(!hit)return;
  const {owner,vars}=hit,impl=bodyDeclaration(hit.impl,{signaturesOnly:true});
  ensure(impl.kind==="impl"&&impl.trait?.kind==="path"&&!impl.negative&&!impl.modifiers.length&&
    impl.attrs.every(a=>metadataAttribute(a))&&impl.items.length===2,"unverified Index impl");
  const path=impl.trait.path,binding=owner.find(path.segments),argument=path.args.at(-1)![0];
  ensure(binding&&isIndex(binding)&&argument.kind==="type","unverified Index argument");
  verify(binding);
  proof.checkImplementation(on,hit);
  const key=reader.resolve(argument.type,vars,owner);
  const output=impl.items.find(d=>d.kind==="type");
  const fn=impl.items.find(d=>d.kind==="fn");
  ensure(output?.name==="Output"&&!output.vis&&output.target&&!output.params.length&&!output.bounds.length&&
    !output.predicates.length&&output.attrs.every(a=>metadataAttribute(a)),"unverified Index::Output");
  const result=reader.resolve(output.target,vars,owner);
  ensure(fn?.name==="index"&&fn.receiver?.kind==="shared"&&!fn.receiver.lifetime&&!fn.receiver.type&&
    !fn.params.length&&!fn.predicates.length&&!fn.vis&&!fn.modifiers.length&&!fn.variadic&&fn.row.at(-1)==="}"&&
    fn.attrs.every(a=>metadataAttribute(a))&&fn.args.length===1&&!fn.args[0].attrs.length&&
    sameProjectedType(key,reader.resolve(fn.args[0].type,vars,owner))&&
    fn.result?.kind==="reference"&&!fn.result.lifetime&&!fn.result.mutable,"invalid index method signature");
  const target=fn.result.target;
  ensure(target.row.join(" ")==="Self :: Output"||sameProjectedType(result,reader.resolve(target,vars,owner)),
    "index method does not return &Self::Output");
  ensure(!result.borrow&&!key.borrow&&!reader.method(on,"index",{from:owner,strict:true}),"conflicting Index projection");
  return {owner,impl,key,result};
}
export function readIndex(reader:BodyInference,proof:BodyObligations,t:Term){
  let on=t;
  while(on.borrow)on=plain(on);
  if(!on.binding?.owner.local||on.def?.kind!=="struct"||on.binding.indexType||on.indexed)return;
  const concrete=signature(reader,proof,on);
  if(!concrete)return;
  const formal=signature(reader,proof,reader.generic(on));
  ensure(formal&&formal.owner===concrete.owner&&sameRow(formal.impl.row,concrete.impl.row),"specialized Index receiver");
  return {concrete,formal};
}
