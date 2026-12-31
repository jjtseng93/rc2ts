// Resolve the boxed hook in a binary root, and link each unboxed closure
// adapter to its tuple declaration. Only noncapturing closures may cross
// the unwind boundary. Ordinary JS exceptions must continue to propagate.
import {bodyDeclarations,type ImplItem} from "./body-declarations";
import {parseArg} from "./body-expressions";
import type {Expr,Path,Statement} from "./body-syntax";
import {bind,braces,print,read} from "./choice-head";
import {parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {ensure} from "./sequence-expr";
import type {ResolveUse} from "./use";

function library(s:RecordScope,path:string,target=path,kind="fn"){
  const b=s.find(path.split("::"));
  ensure(b?.external===target&&b.kind===kind&&!b.owner.local&&b.owner.id+"::"+b.name===target);
}

function adapter(scope:RecordScope,d:ImplItem,calls:ReadonlyMap<string,number>){
  ensure(scope.prelude("FnOnce"));
  library(scope,"std::ops::FnOnce","core::ops::function::FnOnce","trait");
  const head=bind(d.row,"impl<@R,@F:FnOnce()->@R> FnOnce<()> for @name<@F> @@body")??
    read(d.row,"impl<@F:FnOnce()->@R,@R> FnOnce<()> for @name<@F> @@body");
  const name=typeName(head.name[0]),f=typeName(head.F[0]),r=typeName(head.R[0]);
  ensure(new Set([name,f,r,"Output","std"]).size===5&&d.items.length===2);
  const output=d.items.find(i=>i.kind==="type"),method=d.items.find(i=>i.kind==="fn");
  ensure(output&&method);
  read(output.row,"type Output=@R;",head);
  const sig='extern "rust-call" fn call_once(self,@args:())->@R{(self.0)()}';
  const a=bind(method.row,"#[inline]"+sig,head)??read(method.row,sig,head);
  ensure(!["self","call_once"].includes(typeName(a.args[0])));
  const code=print(a,`function @name<@R, @F extends () => @R>(...self: @name<@F>) {
    type Output = @R;
    return {
        "rust-call": function call_once(...@args: []): Output {
            return ${(calls.get(name)??0)>1?"std.invoke(self[0])":"(self[0])()"}
        }
    }
}`);
  return {name,code};
}

function path(p:Path){
  ensure(!p.qualifier&&p.args.every(t=>!t.length));
  return p.segments.join("::");
}

type Kind="unit"|"never"|"bool"|"usize"|"isize"|"args"|"result"|"hook"|"box"|"once";
function val(kind:Kind,code:string){return {kind,code};}
type Value=ReturnType<typeof val>;
function typed(v:Value,kind:Kind){ensure(v.kind===kind);return v.code;}
function literal(row:Row){
  const t=stringToken(row[0]);ensure(row.length===1&&t!==undefined&&!/[{}]/.test(t));return JSON.stringify(t);
}

class Statements{
  constructor(readonly scope:RecordScope,readonly adapters:Set<string>,readonly signed:boolean,
    readonly checked:boolean,readonly locals=new Map<string,Kind>(),readonly calls=new Map<string,number>()){}
  private used=new Set<string>();
  private qualified(name:string){return this.signed?name:"std."+name;}
  private prelude(id:string){ensure(this.scope.prelude(id)&&!this.scope.macro([id]));}
  private expr(e:Expr):Value{
    const get=(x:Expr,k:Kind)=>typed(this.expr(x),k);
    if(e.kind==="group"){
      const v=this.expr(e.inner);return val(v.kind,"("+v.code+")");
    }
    if(e.kind==="path"){
      const id=path(e.path);
      if(this.signed&&(id==="isize::MAX"||id==="isize::MIN")){
        ensure(this.scope.primitive("isize"));return val("isize",id.replace("::","."));
      }
      const k=this.locals.get(id);ensure(k&&!this.used.has(id));
      if(k==="once"||k==="hook"||k==="box"||k==="args")this.used.add(id);
      return val(k,id);
    }
    if(e.kind==="literal"&&(e.token==="true"||e.token==="false"))return val("bool",e.token);
    if(e.kind==="unary"&&e.op==="!")return val("bool","!"+get(e.value,"bool"));
    if(e.kind==="cast"){
      ensure(this.signed&&e.target.join("")==="isize"&&this.scope.primitive("isize"));
      return val("isize","isize.cast("+get(e.value,"usize")+")");
    }
    if(e.kind==="binary"&&e.op==="+"){
      ensure(this.signed);
      const l=get(e.lhs,"isize"),r=get(e.rhs,"isize");
      return val("isize",this.checked?"isize.add("+l+", "+r+")":"isize.cast("+l+" + "+r+")");
    }
    if(e.kind==="macro"){
      const id=path(e.path),args=parts(e.input);
      this.prelude(id);
      if(id==="println"){
        ensure(args.length<=1);
        return val("unit",this.qualified("println")+"("+(args.length?literal(args[0]):'""')+")");
      }
      if(id==="panic"){
        ensure(!this.signed&&args.length<=1);
        return val("never","std.panic_("+(args.length?literal(args[0]):"")+")");
      }
      if(id==="assert"){
        ensure(!this.signed&&(args.length===1||args.length===2));
        return val("unit","std.assert("+get(parseArg(args[0]),"bool")+(args.length===2?", "+literal(args[1]):"")+")");
      }
      throw SyntaxError("unsupported hook macro "+id);
    }
    if(e.kind==="closure"){
      ensure(!e.result&&e.params.length<=1);
      const nested=new Statements(this.scope,this.adapters,this.signed,this.checked,new Map(),this.calls);
      const inner=nested.expr(e.body);
      ensure(inner.kind==="unit"||inner.kind==="never");
      if(e.params.length===0)return val("once","() => "+inner.code);
      ensure(e.params[0].length===1);
      const name=e.params[0][0]==="_"?"_":typeName(e.params[0][0]);
      ensure(!["std","Box","println","isize"].includes(name)&&!this.adapters.has(name));
      return val("hook",name+" => "+inner.code);
    }
    if(e.kind==="block"){
      ensure(!e.label&&(!e.modifier||e.modifier==="unsafe"));
      const inner=new Statements(this.scope,this.adapters,this.signed,this.checked,new Map(this.locals),this.calls);
      const body=inner.render(e.statements);
      for(const id of inner.used)if(this.locals.has(id))this.used.add(id);
      return val("unit",(e.modifier?"unsafe: ":"")+(body?braces(body):"{}"));
    }
    if(e.kind==="call"){
      const f=e.callee;
      if(f.kind==="field"){
        ensure(!e.args.length&&!f.types.length);
        if(f.key==="count")return val("usize",get(f.base,"args")+".count()");
        ensure(f.key==="is_err"||f.key==="is_ok");
        return val("bool",get(f.base,"result")+"."+f.key+"()");
      }
      ensure(f.kind==="path");const id=path(f.path);
      const arg=(kind:Kind)=>{ensure(e.args.length===1);return get(e.args[0],kind);};
      if(id==="Box::new"){
        this.prelude("Box");return val("box",this.qualified("Box")+".new("+arg("hook")+")");
      }
      if(id==="std::panic::set_hook"){
        library(this.scope,id,"std::panicking::set_hook");
        return val("unit","std.panic.set_hook("+arg("box")+")");
      }
      if(id==="std::panic::catch_unwind"){
        ensure(!this.signed);library(this.scope,id);
        return val("result","std.panic.catch_unwind("+arg("once")+")");
      }
      if(id==="std::env::args"||id==="std::process::abort"){
        ensure(this.signed&&!e.args.length);library(this.scope,id);
        return val(id==="std::env::args"?"args":"never",id.replaceAll("::",".")+"()");
      }
      ensure(this.adapters.has(id)&&e.args.length===1&&e.args[0].kind==="closure");
      // Every closure expression has a distinct Rust type. Keep direct
      // dispatch when the tuple is instantiated with just one closure.
      this.calls.set(id,(this.calls.get(id)??0)+1);
      return val("once",id+"("+arg("once")+")");
    }
    throw SyntaxError("unsupported panic expression "+e.kind);
  }
  render(body:Statement[]){
    const lines:Row=[];
    for(const s of body){
      ensure(!s.attrs.length&&s.kind!=="item"&&s.value);
      const v=this.expr(s.value);
      if(s.kind==="let"){
        ensure(!s.annotation&&!s.otherwise&&s.pattern.length===1&&v.kind!=="unit"&&v.kind!=="never");
        const id=typeName(s.pattern[0]);
        ensure(!this.locals.has(id)&&!this.adapters.has(id)&&!["std","Box","println","isize","main"].includes(id));
        this.locals.set(id,v.kind);
        lines.push("let "+id+" = "+v.code+";");
      }else{
        ensure(s.semi||v.kind==="unit"||v.kind==="never");
        lines.push(v.code+(s.semi?";":""));
      }
    }
    return lines.join("\n");
  }
}

export function panicProgram(tokens:Row,r:ResolveUse){
  if(!r.binaryRoot||!r.recordIndex||!r.cfg?.has("panic=unwind")||r.cfg.has("test")||
    !["main","std","panic","set_hook","Box"].every(t=>tokens.includes(t)))return;
  const items=bodyDeclarations(tokens),scope=r.recordIndex().scope;
  const entries=items.filter(d=>d.kind==="fn"),entry=entries[0];
  ensure(entries.length===1&&entry.name==="main"&&entry.body&&bind(entry.row,"fn main() @@block"));
  const signed=tokens.includes("isize");
  const sizes=[32,64].filter(w=>r.cfg!.has("target_pointer_width="+w));
  ensure(!signed||sizes.length===1);
  const checked=r.cfg.has("overflow_checks")||r.cfg.has("debug_assertions")&&!r.cfg.has("overflow_checks=false");
  const decls=new Set<string>(),impls=new Set<string>(),codes=new Map<ImplItem,string>();
  for(const d of items){
    if(d.kind==="struct"){
      const id=typeName(d.name);
      ensure(!["std","main","Output","self"].includes(id)&&!decls.has(id));decls.add(id);
    }else ensure(d===entry||d.kind==="impl");
  }
  const statements=new Statements(scope,decls,signed,checked),body=statements.render(entry.body);
  for(const d of items)if(d.kind==="impl"){
    const {name,code}=adapter(scope,d,statements.calls);ensure(!impls.has(name));impls.add(name);codes.set(d,code);
  }
  ensure(decls.size===impls.size&&[...decls].every(n=>impls.has(n)));
  const lines=[signed?'import { std, Box, println, '+(sizes[0]===64?"isize":"isize32 as isize")+' } from "@rc2ts/events";':
    'import std from "@rc2ts/events";',""];
  for(const d of items){
    lines.push(...d.notes.map(s=>s.replace(/\r$/,"").replace(/[\r\u2028\u2029]/g,"$&//")));
    if(d.kind==="struct"){
      const a=read(d.row,"struct @name<@A>(@A);");
      typeName(a.A[0]);lines.push(print(a,"type @name<@A> = [@A];"));
    }else if(d.kind==="impl")lines.push(codes.get(d)!);
    else lines.push("(function main() {",indent(body),"})();");
    lines.push("");
  }
  return lines.join("\n");
}
