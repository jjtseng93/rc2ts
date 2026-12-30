import {ref,type Ref} from "./record-schema";
import {orderedArgument} from "./ordered-slices";
import {requireType,type FunctionInfo} from "./text-items";
import type {TextValue} from "./text-expressions";

// The view type keeps a mutable borrow separate from a mutable binding.
// An ordinary Vec cannot satisfy &mut [T] until explicitly borrowed.
export function sliceCall(fn:FunctionInfo,args:TextValue[],caller?:string){
  let concrete="";
  const expected:Ref[]=[];
  for(let i=0;i<args.length;i++){
    const param=fn.params[i],ty=param.type;
    let arg=args[i];
    if(ty.name==="$Slice"){
      if(param.mutable&&(!arg.mutable||arg.type.name!=="$Slice"))
        throw SyntaxError("E0308 expected a mutable slice for "+param.name);
      if(arg.type.name==="Vec"||arg.type.name==="[]"){
        args[i]=arg={code:"new $Slice("+arg.code+")",type:ref("$Slice",arg.type.args)};
      }
      if(arg.type.name!=="$Slice")throw SyntaxError("E0308 expected slice for "+param.name);
    }
    if(fn.bound&&(ty.name===fn.bound||ty.name==="$Slice"&&ty.args[0].name===fn.bound)){
      const actual=ty.name==="$Slice"?arg.type.args[0]:arg.type;
      if(actual.name===caller&&(!concrete||concrete===caller))concrete=caller;
      else concrete=orderedArgument(concrete,actual.name);
    }
    expected.push(ty);
  }
  if(fn.bound&&!concrete)throw SyntaxError("E0282 cannot infer "+fn.bound);
  const resolve=(t:Ref)=>t.name===fn.bound?ref(concrete):t;
  expected.forEach((t,i)=>requireType(args[i].type,t.name==="$Slice"?ref("$Slice",[resolve(t.args[0])]):resolve(t)));
  return resolve(fn.result);
}
