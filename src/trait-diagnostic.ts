// Lint callbacks on borrowed parser contexts. Keep the diagnostic inert
// until the owner receives the lint, the rendered text and the source span.
import {readDirective,type Directives} from "./use";
import {parametersAt,parts,type Row} from "./item-syntax";
import {groupEnd} from "./rust";
import {stringToken} from "./record-code";
import {pathAt,typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {decl,members,method,ty,type Type} from "./receiver-types";
import {choices} from "./trait-variants";
import {importedStatic} from "./trait-static";
import type {Context} from "./trait-control";
import type {Value} from "./trait-match";

export function unitTest(ctx:Context,row:Row):Value{
  const neg=row[0]==="!",at=Number(neg),scope=ctx.v.ctx.scope;
  if(row[at]!=="matches"||!scope.prelude("matches")||row[at+1]!=="!"||row[at+2]!=="("||
      groupEnd(row,at+2)!==row.length)throw SyntaxError("invalid matches invocation");
  const items=parts(row.slice(at+3,-1),true);
  if(items.length!==2||items[0].length!==1)throw SyntaxError("expected borrowed unit test");
  const value=ctx.value(items[0]),t=value.type,b=t.binding;
  const {path,end}=pathAt(items[1]),ref=scope.variant(path);
  if(t.borrow!=="shared"||!b||t.args.length||end!==items[1].length||path.length!==2||ctx.locals.has(path[0])||
      !ref||ref.owner!==b.owner||ref.name!==b.name)throw SyntaxError("unknown unit pattern");
  const model=choices(b),types=new Map<string,Type|undefined>();
  for(const c of model.members.values()){
    const [arg]=c.args;
    if(c.fields||c.args.length>1||arg&&(!arg.binding||arg.args.length))throw SyntaxError("unsupported borrowed variant");
    types.set(c.name,arg);
  }
  if(!types.has(ref.variant)||types.get(ref.variant))throw SyntaxError("expected a unit pattern");
  ctx.v.inputs.variants(b,types);
  const tag=ctx.v.crate.has(path[0])?ctx.v.crate.discriminant(path[0],path[1],ref.variant):JSON.stringify(ref.variant);
  return {type:ty("bool"),text:value.text+".tag "+(neg?"!==":"===")+" "+tag};
}

export function diagnosticCall(ctx:Context,base:Value,name:string,items:Row[]):Value{
  const {v,locals}=ctx,scope=v.ctx.scope,b=base.type.binding;

  if(!b||base.type.borrow!=="mut"||!b.owner.local||items.length!==3||items[0].length!==1||
    locals.has(items[0][0])||locals.has(items[1][0]))
    throw SyntaxError("expected a mutable diagnostic receiver");
  const lint=importedStatic(v,items[0][0]),span=ctx.value(items[2]),{path,end}=pathAt(items[1]);
  const diag=scope.find(path);
  if(!diag||diag.kind!=="struct"||end!==items[1].length||!diag.owner.local||
      !diag.owner.source().uses.some(r=>{
        const imports:Directives={uses:[],modules:[]};
        return readDirective(r,0,imports)===r.length&&imports.uses.some(u=>
          u.local==="Diagnostic"&&u.path.join("::")==="rustc_macros::Diagnostic");
      }))
    throw SyntaxError("unknown diagnostic");
  const d=decl(diag),message=d.attrs.find(a=>a[0]==="diag");
  if(d.row.slice(d.start).join(" ")!=="struct "+diag.name+" ;"||d.attrs.length!==2||
      !d.attrs.some(a=>a.join("")==="derive(Diagnostic)")||!message||message.length!==4||
      message[1]!=="("||message[3]!==")")throw SyntaxError("expected a unit diagnostic");
  const text=stringToken(message[2]),id=typeName(path.at(-1)!);
  if(text===undefined||/[{}]/.test(text)||locals.has(id)||v.imports.has(id))throw SyntaxError("unsupported diagnostic text");
  const owner=b.owner;
  const impls=owner.source().implementations.map(d=>d.row.slice(d.start));
  const deref=impls.find(r=>r.includes("Deref")&&r[r.indexOf("for")+1]===b.name);
  const mutable=impls.find(r=>r.includes("DerefMut")&&r[r.indexOf("for")+1]===b.name);
  const type=deref?.[deref.indexOf("{")+4];
  if(!deref||!mutable||!type||!shape(deref.slice(deref.indexOf("{")),"{ type Target = @target<'@a,'@b>; fn deref(&self)->&Self::Target { &self.@key } }")||
      !shape(mutable.slice(mutable.indexOf("{")),"{ fn deref_mut(&mut self)->&mut Self::Target { &mut self.@key } }")||
      deref.at(-3)!==mutable.at(-3))throw SyntaxError("invalid mutable context dereference");
  const methods=impls.flatMap(r=>{
    const open=r.indexOf("{");
    if(!r.includes(name)||r.slice(0,open).includes("for")||r[parametersAt(r,1).end]!==type)return [];
    return [...members(r,open)].filter(item=>item.row[item.start+1]===name);
  });
  const fn=methods.length===1&&method(methods[0]);
  if(!fn||!fn.body||fn.receiver!=="mut"||fn.params.length!==3||fn.result.length||fn.generics.length||fn.predicates.length||
      !scope.accessible(owner,fn.decl.vis)||
      owner.find(["Lint"])?.owner!==lint.type.binding?.owner||
      owner.find(["Diagnostic"])?.owner.id.split("::")[0]!=="rustc_errors"||
      fn.params[0].type.join("")!=="&'staticLint"||fn.params[1].type.join("")!=="implfor<'x>Diagnostic<'x>+DynSend+DynSync+'static"||
      fn.params[2].type.join("")!=="implInto<MultiSpan>"||!lint.type.binding||lint.type.binding.owner.id!=="rustc_lint_defs"||
      lint.type.binding.name!=="Lint"||!span.type.binding||span.type.borrow||span.type.binding.name!=="Span"||
      span.type.binding.owner!==owner.find(["Span"])?.owner||span.type.binding.owner.id.split("::")[0]!=="rustc_span")
    throw SyntaxError("invalid diagnostic method");
  if(path.length===1)v.used.add(path[0]);
  const init=JSON.stringify(text);
  if(v.diagnostics.has(id)&&v.diagnostics.get(id)!==init)throw SyntaxError("ambiguous diagnostic");
  const routed=v.crate.diagnostic(path,init);
  if(!routed)v.diagnostics.set(id,init);
  const args=[lint.type,ty("string"),span.type],result=ty("()");
  v.inputs.operation({b,fn,params:[],args,result,formal:fn.params.map((p,i)=>({name:p.name,type:args[i]})),returns:result});
  return {text:base.text+"."+name+"("+lint.text+", "+(routed??id)+", "+span.text+")",type:result};
}
