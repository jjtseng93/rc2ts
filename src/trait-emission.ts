// DiagCtxtHandle::emit_err with a derived diagnostic. The method on the
// borrowed context remains in charge of emitting, suppressing or recording
// the error. Derive the payload, primary field and interpolation from Rust.
import type {Context} from "./trait-control";
import {type Row,parametersAt,parts} from "./item-syntax";
import {decl,members,method,equal} from "./receiver-types";
import {typeName,recordFields} from "./record-fields";
import {readDirective,type Directives} from "./use";
import {inputType,parameters} from "./input-shapes";
import {lookupOperation} from "./input-operations";
import {sharedCall} from "./input-deref";
import {groupEnd} from "./rust";
import {shape} from "./record-repetitions";
import {recordInitializer} from "./record-syntax";
import {stringToken} from "./record-code";
import {ensure} from "./sequence-expr";

export function emitRecord(ctx:Context,r:Row){
  const {v,locals}=ctx,scope=v.ctx.scope;
  const base=ctx.value([r[0]]),access=typeName(r[2]),emit=typeName(r[6]),module=typeName(r[8]),name=typeName(r[10]);
  ensure(base.type.borrow&&groupEnd(r,7)===r.length&&groupEnd(r,11)===r.length-1);
  const handle=sharedCall(scope,base.type,access,[],v.inputs),b=handle.binding;
  ensure(b&&b.owner.id==="rustc_errors"&&b.name==="DiagCtxtHandle"&&!handle.borrow);
  const methods=b.owner.source().implementations.flatMap(d=>{
    const open=d.row.indexOf("{"),prefix=d.row.slice(d.start,open);
    if(prefix.includes("for")||!prefix.includes(b.name)||!d.row.includes(emit))return [];
    return [...members(d.row,open)].filter(m=>m.row[m.start+1]===emit);
  });
  const fn=methods.length===1&&method(methods[0]);
  ensure(fn&&scope.accessible(b.owner,fn.decl.vis)&&fn.receiver==="value"&&fn.params.length===1&&
    shape(fn.params[0].type,"impl Diagnostic<'@lt>")&&fn.body&&fn.name==="emit_err"&&
    shape(fn.body,"self.create_err(@arg).emit_err()")?.arg===fn.params[0].name);
  const mod=scope.find([module]),diag=scope.find([module,name]);
  ensure(!locals.has(module)&&!v.imports.has(module)&&mod?.kind==="mod"&&diag?.kind==="struct"&&
    diag.owner.local&&mod.owner.child(mod.name)===diag.owner&&diag.owner.source().uses.some(r=>{
      const d:Directives={uses:[],modules:[]};
      return readDirective(r,0,d)===r.length&&d.uses.some(u=>u.local==="Diagnostic"&&u.path.join("::")==="rustc_macros::Diagnostic");
    }));
  const definition=decl(diag),meta=definition.attrs.find(a=>a[0]==="diag");
  const text=meta?.length===4&&stringToken(meta[2]);
  ensure(definition.attrs.length===2&&definition.attrs.some(a=>a.join("")==="derive(Diagnostic)")&&typeof text==="string");
  const g=parametersAt(definition.row,definition.start+2),vars=parameters(g.params),body=definition.row.slice(g.end+1,-1);
  ensure(g.params.every(p=>p[0]==="'"&&p.length===2)&&definition.row[g.end]==="{");
  const fields=recordFields(body,a=>a.join("")==="primary_span"),data=recordInitializer(r.slice(12,-2),fields.keys());
  const marks=parts(body).filter(p=>p[0]==="#");
  ensure(!data.base&&marks[0]?.slice(0,4).join('')==='#[primary_span]'&&marks.length===1&&marks[0].filter(t=>t==="#").length===1);
  const primary=typeName(marks[0][marks[0].indexOf(":")-1]);
  const shapeTS:Row=[],expr:Row=[],args=new Map<string,string>();
  for(const {key,value,shorthand} of data.fields){
    const field=fields.get(key)!,t=inputType(diag.owner,field.type,vars),ref=t.binding;
    const borrow=value[0]==="&",arg=ctx.value(value.slice(Number(borrow)));
    ensure(scope.accessible(diag.owner,field.vis)&&ref&&!t.args.length&&
      (!borrow||!arg.type.borrow)&&equal(t,borrow?{...arg.type,borrow:"shared"}:arg.type));
    expr.push(shorthand&&arg.text===key?key:key+": "+arg.text);
    if(key===primary){
      ensure(!t.borrow&&ref.name==="Span"&&ref.owner.id.split("::")[0]==="rustc_span");
      shapeTS.push(key+": T");
    }else if(ref.symbolType&&!t.borrow){
      args.set(key,"fields."+key);
      shapeTS.push(key+": string");
    }else{
      // Display delegates to a zero-argument shared accessor. Verify
      // the implementation, including its format string, before calling.
      const display=ref.owner.source().implementations.map(d=>shape(d.row.slice(d.start),
        'impl fmt::Display for @name { fn fmt(&self,@f:&mut fmt::Formatter<\'_>)->fmt::Result { write!(@f,"{}",self.@call()) } }')).find(m=>m?.name===ref.name);
      ensure(display&&t.borrow==="shared");
      const accessor=typeName(display.call);
      const call=lookupOperation(scope,t,accessor,parameters([]),[],v.inputs.view);
      ensure(call.fn.receiver==="shared"&&call.result.name==="string"&&!call.result.binding);
      v.inputs.operation(call,true);
      args.set(key,"fields."+key+"."+accessor+"()");
      shapeTS.push(key+": { "+accessor+"(): string }");
    }
  }
  const pieces=text.split(/(\{\$\w+\})/);
  const message=pieces.map((part,i)=>{
    if(!(i%2)){ensure(!/[{}]/.test(part));return JSON.stringify(part);}
    const expr=args.get(part.slice(2,-1));ensure(expr);return expr;
  }).join(" + ");
  const spec=v.ctx.relative(scope,"diagnostics");
  v.imports.set(module,{id:mod.name,owner:mod.owner,value:true,spec});
  v.ctx.provide(scope,"diagnostics","export const "+mod.name+" = {\n    "+name+"<T>(fields: { "+shapeTS.join("; ")+" }) {\n"+
    "        return { fields, message: "+message+", primary: "+JSON.stringify(primary)+", labels: {} } as const;\n    }\n};\n");
  v.inputs.requirements(b,[emit+"(diag: ReturnType<typeof import("+JSON.stringify(spec)+")."+mod.name+"."+name+">): void;"]);
  return base.text+"."+access+"()."+emit+"("+module+"."+name+"({ "+expr.join(", ")+" }));";
}
