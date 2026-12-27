// Typed, side-effect-free iterator closures. An if-let evaluates its
// scrutinee exactly once, then introduces new bindings in its own arm.
import {BodyReader,type Expr,type Statement} from "./body-syntax";
import {ensure} from "./body-inputs";
import type {HostTypes} from "./host-types";
import {parts,type Row} from "./item-syntax";
import {indent,type Expression} from "./record-code";
import {typeName} from "./record-fields";
import {ref,sameType,type Ref} from "./record-schema";
import {groupEnd} from "./rust";
import {decodeRustString} from "./unescape";

function result(type:string|Ref,code:string):Expression{return {type:typeof type==="string"?ref(type):type,code};}
function tail(ss:Statement[]){
  const [s,more]=ss;
  ensure(!more&&s?.kind==="expr"&&!s.semi&&!s.attrs.length,"invalid adapter tail");
  return s.value;
}
function inner(x:Expr){
  if(x.kind!=="block")return x;
  ensure(!x.modifier&&!x.label,"unexpected modifier");
  return tail(x.statements);
}
function unify(a:Ref,b:Ref):Ref{
  if(a.name==="None"&&b.name==="Option")return b;
  if(a.name==="Option"&&b.name==="None")return a;
  if(a.name==="()"&&b.name==="()"&&a.args.length===b.args.length)
    return ref("()",a.args.map((t,i)=>unify(t,b.args[i])));
  ensure(sameType(a,b),"incompatible branch types");
  return a;
}
type Vars=Map<string,Expression>;
class Adapter {
  constructor(readonly ctx:HostTypes){}
  bind(p:Row,t:Ref,vars:Vars){
    const tuple=p[0]==="("&&groupEnd(p,0)===p.length;
    const fields=tuple?parts(p.slice(1,-1)):[p],args=tuple?t.args:[t];
    ensure(!tuple||t.name==="()"&&args.length===fields.length,"unexpected tuple pattern");
    const seen=new Set<string>();
    const names=fields.map((r,i)=>{
      ensure(r.length===1,"expected identifier");
      if(r[0]==="_"){
        const omit=seen.has("_")?"_"+i:"_";
        seen.add(omit);
        return omit;
      }
      const key=this.ctx.binding(r[0]);
      ensure(!seen.has(key)&&!/^_\d+$/.test(key),"duplicate binding");
      seen.add(key);vars.set(key,result(args[i],key));
      return key;
    });
    return tuple?"["+names.join(", ")+"]":names[0];
  }
  value(x:Expr,vars:Vars):Expression{
    if(x.kind==="path"&&!x.path.qualifier&&x.path.segments.length===1&&!x.path.args[0].length){
      const key=typeName(x.path.segments[0]);
      const local=vars.get(key);
      if(local)return local;
      if(key==="None")return result("None",this.ctx.prelude(key));
    }
    if(x.kind==="call"){
      const f=x.callee;
      if(f.kind==="path"&&!f.path.qualifier&&f.path.segments.join("::")==="Some"&&!f.path.args[0].length&&x.args.length===1){
        const a=this.value(x.args[0],vars);
        ensure(a.type.name==="String","expected owned text");
        return result(ref("Option",[a.type]),this.ctx.prelude("Some")+"("+a.code+")");
      }
      ensure(f.kind==="field"&&!f.types.length,"only pure methods in a file iterator");
      const v=this.value(f.base,vars),key=f.key;
      if(v.type.name==="Line"&&!x.args.length&&["is_empty","to_owned","trim"].includes(key))
        return result(key==="is_empty"?"bool":key==="to_owned"?"String":"Line",v.code+"."+key+"()");
      if(v.type.name==="Line"&&key==="split_once"&&x.args.length===1){
        const c=x.args[0];
        ensure(c.kind==="literal"&&/^'.*'$/u.test(c.token),"expected character separator");
        const text=decodeRustString(c.token.slice(1,-1));
        ensure(text.isWellFormed()&&[...text].length===1,"expected one Unicode scalar");
        const literal=/^'[^\\]'$/u.test(c.token)?c.token:JSON.stringify(text);
        return result(ref("Option",[ref("()",[ref("Line"),ref("Line")])]),v.code+".split_once("+literal+")");
      }
      if(v.type.name==="Option"&&!x.args.length&&(key==="is_some"||key==="is_none"))
        return result("bool",v.code+(key==="is_some"?" !== null":" === null"));
    }
    if(x.kind==="tuple"&&x.items.length===2){
      const args=x.items.map(a=>this.value(a,vars));
      return result(ref("()",args.map(a=>a.type)),this.ctx.use("pair")+"("+args.map(a=>a.code).join(", ")+")");
    }
    if(x.kind==="unary"&&x.op==="!"){
      const v=this.value(x.value,vars);
      ensure(v.type.name==="bool","non-boolean negation");
      return result("bool","!("+v.code+")");
    }
    if(x.kind==="binary"&&["==","!="].includes(x.op)){
      const a=this.value(x.lhs,vars),b=this.value(x.rhs,vars);
      ensure([a,b].every(v=>["String","str"].includes(v.type.name)),"unsupported file comparison");
      return result("bool",a.code+" "+x.op+"= "+b.code);
    }
    throw SyntaxError("unsupported iterator expression "+x.kind);
  }
  closure(x:Expr,t:Ref,orig:Vars){
    ensure(x.kind==="closure"&&!x.result&&!x.move&&x.params.length===1,"expected a closure");
    const vars=new Map(orig),param=this.bind(x.params[0],t,vars);
    const head=(param.startsWith("[")?"("+param+")":param)+" => ";
    const body=inner(x.body);
    if(body.kind!=="if"){
      const r=this.value(body,vars);
      return result(r.type,head+r.code);
    }
    ensure(body.test.kind==="bind"&&body.no,"expected if let");
    const p=body.test.pattern;
    ensure(p[0]==="Some"&&p[1]==="("&&groupEnd(p,1)===p.length&&this.ctx.scope.prelude("Some"),"expected Some");
    const arg=this.value(body.test.value,vars),nested=new Map(vars);
    ensure(arg.type.name==="Option","expected optional value");
    const fields=this.bind(p.slice(2,-1),arg.type.args[0],nested);
    const a=this.value(inner(body.yes),nested),b=this.value(inner(body.no),vars);
    const lines=["let $part = "+arg.code+";","if ($part !== null) {","    let "+fields+" = $part;",
      "    return "+a.code+";","} else {","    return "+b.code+";","}"];
    return result(unify(a.type,b.type),head+"{\n"+indent(lines.join("\n"))+"\n}");
  }
}
export function rowMethod(ctx:HostTypes,locals:Vars,v:Expression,name:string,args:Row[]):Expression{
  const t=v.type,code=v.code+"."+name+"(";
  if(!args.length){
    if(t.name==="Read"&&name==="unwrap")return result("Text",code+")");
    if(t.name==="Text"&&name==="lines")return result(ref("Rows",[ref("Line")]),code+")");
    if(t.name==="Rows"&&name==="collect")return result(ref("RowVec",t.args),code+")");
    if(t.name==="RowVec"&&name==="is_empty")return result("bool",code+")");
    if(t.name==="RowVec"&&["iter","into_iter"].includes(name))return result(ref("Rows",t.args),code+")");
  }
  ensure(t.name==="Rows"&&args.length===1&&["map","filter","any"].includes(name),"unexpected file operation");
  const f=new Adapter(ctx).closure(tail(new BodyReader(args[0]).read()),t.args[0],locals);
  ensure(name==="map"||f.type.name==="bool","expected boolean predicate");
  return result(name==="any"?"bool":name==="map"?ref("Rows",[f.type]):t,code+f.code+")");
}
