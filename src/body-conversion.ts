// A destination accepted via a proven blanket identity impl can also
// have explicit implementations for other inputs. Retain only exact,
// single-step forwarding bodies. The caller still invokes the original
// method (or reads the original field) on the supplied value once.
import type {BodyBindings} from "./body-bindings";
import {bodyDeclaration} from "./body-declarations";
import {ensure} from "./body-inputs";
import {ident,same,value,type Term,type Value} from "./body-values";
import {metadataAttribute} from "./item-attributes";
import type {RecordBinding} from "./record-index";

export function convertArgument(space:BodyBindings,v:Value,target:Term,trait:RecordBinding):Value{
  const input=v.type,decl=space.infer.catalog.declaration(trait);
  ensure(!input.borrow&&!v.handle&&!v.lease&&!v.write&&input.binding?.owner.local&&
    decl.kind==="trait"&&decl.items.length===1&&decl.items[0].kind==="fn","unverified conversion input "+input.name);
  const key=decl.items[0].name;
  const m=space.infer.method(input,key,{trait,traitArgs:[target],static:false,strict:true});
  ensure(m&&m.signatureOwner===m.owner&&!m.result.borrow&&same(m.result,target),
    "missing conversion from "+input.name+" to "+target.name);
  const impl=bodyDeclaration(m.impl);
  ensure(impl.kind==="impl"&&impl.trait&&!impl.negative&&!impl.vis&&!impl.modifiers.length&&
    !impl.params.length&&!impl.predicates.length&&impl.items.length===1&&impl.attrs.every(a=>metadataAttribute(a)),
    "unverified conversion impl "+key);
  const fn=impl.items[0];
  ensure(fn.kind==="fn"&&fn.name===key&&!fn.vis&&!fn.modifiers.length&&!fn.params.length&&
    !fn.predicates.length&&!fn.args.length&&!fn.variadic&&fn.attrs.every(a=>metadataAttribute(a))&&
    fn.receiver?.kind==="owned"&&!fn.receiver.mutable&&!fn.receiver.type&&fn.body?.length===1,
    "unsupported conversion signature "+key);
  const tail=fn.body[0];
  ensure(tail.kind==="expr"&&!tail.semi,"missing conversion value");
  const expr=tail.value,field=expr.kind==="call"?expr.callee:expr;
  ensure(field.kind==="field"&&!field.types.length&&field.base.kind==="path"&&
    !field.base.path.qualifier&&field.base.path.segments.length===1&&field.base.path.segments[0]==="self"&&
    !field.base.path.args[0].length,"conversion does not forward self");
  if(expr.kind==="call"){
    ensure(!expr.args.length,"extra conversion arguments");
    const method=space.inputMethod(input,field.key,false);
    ensure(method&&!method.path&&!method.traitGuard&&!method.args.length&&!method.fn.params.length&&
      method.fn.receiver?.kind==="owned"&&!method.result.borrow&&same(method.result,target),
      "unverified conversion method "+field.key);
    method.verify?.(new Map(),[]);
    return value(target,v.ts+"."+ident(field.key)+"()");
  }
  const access=space.field(input,field.key);
  ensure(!access.path&&!access.type.borrow&&same(access.type,target),"unverified conversion field "+field.key);
  return value(target,v.ts+"."+(access.name??ident(field.key)));
}
