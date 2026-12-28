// Binary32 expression programs reuse the numeric source resolver and literal
// parser. Only evaluate a macro operand as a TS argument when the selected
// arm reads it exactly once, in argument order.
import {ensure} from "./body-inputs";
import {bodyItems} from "./body-module";
import {BodyReader,type Expr,type Path,type Statement} from "./body-syntax";
import {floatLiteral,VectorImports} from "./host-vector-syntax";
import {functionHeader,parts,type Row} from "./item-syntax";
import {importRules} from "./macro-imports";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";

type Fn={params:Map<string,string>;result:string;body:Row};
function path(p:Path){
  ensure(!p.qualifier&&p.args.every(a=>!a.length),"float path arguments");
  return p.segments;
}
function only(statements:Statement[]){
  const s=statements[0];
  ensure(statements.length===1&&s.kind==="expr"&&!s.attrs.length&&!s.semi,"expected scalar expression");
  return s.value;
}
function distinct(ids:string[]){
  ensure(new Set(ids).size===ids.length&&ids.every(v=>typeName(v)===v),"ambiguous float binding");
}
class Program {
  readonly constants=new Set<string>();
  readonly checks=new Map<string,number>();
  readonly functions=new Map<string,Fn>();
  readonly names=new Set<string>();
  alias="";
  constructor(readonly env:VectorImports){}
  reserve(name:string){
    ensure(!this.names.has(name)&&this.env.bind(name)===name,"float name collision");
    this.names.add(name);
  }
  accepts(t:string){return t==="f32"||!!t&&t===this.alias;}
  declare(row:Row){
    const h=functionHeader(row,Number(row[0]==="const"));
    ensure(h&&!h.generics.length&&!h.predicates.length&&row[h.body]==="{"&&row.at(-1)==="}","unsupported float function");
    this.reserve(h.name);
    const params=new Map<string,string>();
    for(const p of h.params){
      const arg=shape(p,"@id:@type");
      ensure(arg&&this.accepts(arg.type)&&!params.has(arg.id),"invalid float parameter");
      params.set(this.env.bind(arg.id),arg.type);
    }
    const result=h.result[0]??"";
    ensure(!h.result.length||h.result.length===1&&this.accepts(result),"invalid float output");
    this.functions.set(h.name,{params,result,body:row.slice(h.body+1,-1)});
    this.env.functions.set(h.name,row);
  }
  define(row:Row){
    const name=row[2],arms=importRules(row.slice(4,-1),true);
    ensure(row[1]==="!"&&row[3]==="{"&&row.at(-1)==="}"&&arms.length,"invalid float macro");
    this.reserve(name);
    const t=this.alias||"f32";
    const pair=shape(arms[0].pattern,"$@a:expr,$@b:expr $(,)?");
    if(arms.length===1&&pair){
      ensure(shape(arms[0].expansion,`{
        let @l=$@a; let @r=$@b;
        let mut @check=@l; @check=@r;
        assert!(@l.to_bits()==@r.to_bits());
      }`,pair),"unsupported bit comparison");
      const {l,r,check}=pair,a="$"+pair.a,b="$"+pair.b;
      distinct([l,r,check,"to_bits","assert"]);distinct([pair.a,pair.b]);
      this.checks.set(name,2);
      return `function ${name}(${a}: ${t}, ${b}: ${t}) {
    let ${l} = ${a};
    let ${r} = ${b};
    let ${check} = ${l};
    ${check} = ${r};
    assert(to_bits(${l}) === to_bits(${r}));
}`;
    }
    // An unselected forwarding arm does not expand its $crate path. Do not
    // silently choose a default tolerance when that arm is actually invoked.
    if(arms.length===2){
      ensure(pair&&pair.a!==pair.b&&shape(arms[0].expansion,
        "{@name!($@a,$@b,$crate::@mod::@child::@fn($@a))}",{...pair,name}),"unsupported macro fallback");
    }else ensure(arms.length===1,"unsupported float overload");
    const last=arms.at(-1)!,p=shape(last.pattern,"$@a:expr,$@b:expr,$@lim:expr");
    ensure(p&&shape(last.expansion,`{
      let (@x,@y)=(&$@a,&$@b);
      let @diff=(*@x-*@y).abs();
      assert!(@diff<=$@lim,);
    }`,p),"unsupported tolerance comparison");
    distinct([p.a,p.b,p.lim]);
    distinct([p.x,p.y,p.diff,"assert","abs","round"]);
    this.checks.set(name,3);
    return `function ${name}($${p.a}: ${t}, $${p.b}: ${t}, $${p.lim}: ${t}) {
    let [${p.x}, ${p.y}] = [$${p.a}, $${p.b}];
    let ${p.diff} = abs(round(${p.x} - ${p.y}));
    assert(${p.diff} <= $${p.lim});
}`;
  }
  scalar(e:Expr,scope:Set<string>):string{
    const get=(x:Expr)=>this.scalar(x,scope);
    if(e.kind==="literal")return floatLiteral([e.token],"f32").replace("Math.fround(","round(");
    if(e.kind==="path"){
      const [name,key,...extra]=path(e.path);
      if(!key&&(scope.has(name)||this.constants.has(name)))return name;
      if(!extra.length&&this.accepts(name)&&["NAN","INFINITY","NEG_INFINITY","MAX","MIN"].includes(key))return name+"."+key;
      if(!extra.length&&["PI","E"].includes(key)&&this.env.imported(name)==="f32::consts"&&
        this.env.external([name,key])==="f32::consts::"+key)return name+"."+key;
    }
    if(e.kind==="group")return "("+get(e.inner)+")";
    if(e.kind==="unary"&&e.op==="-")return "-"+get(e.value);
    if(e.kind==="binary"&&["+","-","*","/"].includes(e.op))
      return "round("+get(e.lhs)+" "+e.op+" "+get(e.rhs)+")";
    if(e.kind==="call"&&e.callee.kind==="field"){
      const f=e.callee;
      ensure(!f.types.length&&!e.args.length&&["exp","abs"].includes(f.key),"unknown float method");
      return f.key+"("+get(f.base)+")";
    }
    if(e.kind==="call"&&e.callee.kind==="path"){
      const p=path(e.callee.path),fn=this.functions.get(p[0]);
      if(p.length===1&&fn?.result&&fn.params.size===e.args.length)return p[0]+"("+e.args.map(get).join(", ")+")";
      if(p.length===2&&p[1]==="fabs"&&e.args.length===1&&this.env.imported(p[0])==="intrinsics"&&
        this.env.external(p)==="intrinsics::fabs")return p.join(".")+"("+get(e.args[0])+")";
    }
    throw SyntaxError("unsupported float expression "+e.kind);
  }
  statement(e:Expr,scope:Set<string>){
    if(e.kind==="macro"){
      const name=path(e.path).join("::");
      const args=parts(e.input,true).map(row=>only(new BodyReader(row).read()));
      if(name==="assert"){
        const v=args[0];
        ensure(args.length===1&&v.kind==="call"&&!v.args.length&&v.callee.kind==="field"&&v.callee.key==="is_nan"&&
          !v.callee.types.length,"unsupported float assertion");
        return "assert(is_nan("+this.scalar(v.callee.base,scope)+"));";
      }
      ensure(this.checks.get(name)===args.length,"unresolved float macro or arity");
      return name+"("+args.map(a=>this.scalar(a,scope)).join(", ")+");";
    }
    ensure(e.kind==="call"&&e.callee.kind==="path","expected float call");
    const name=path(e.callee.path).join("::"),fn=this.functions.get(name);
    ensure(fn&&!fn.result&&fn.params.size===e.args.length,"unexpected float call");
    return name+"("+e.args.map(a=>this.scalar(a,scope)).join(", ")+");";
  }
  emit(name:string){
    const {params,result,body}=this.functions.get(name)!;
    const signature=[...params].map(([k,t])=>k+": "+t);
    const head="function "+name+"("+signature.join(", ")+")"+(result?": "+result:"");
    const seq=new BodyReader(body).read(),block:Row=[],scope=new Set(params.keys());
    for(const key of scope)ensure(!this.names.has(key),"shadowed argument");
    if(result){
      const v=only(seq);
      if(v.kind==="block"&&v.modifier==="unsafe"&&!v.label)
        block.push("unsafe: { return "+this.scalar(only(v.statements),scope)+"; }");
      else block.push("return "+this.scalar(v,scope)+";");
    }else for(const s of seq){
      ensure(!s.attrs.length,"unexpected float attribute");
      if(s.kind==="let"){
        const id=s.pattern[0],t=s.annotation?.[0];
        ensure(s.pattern.length===1&&!scope.has(id)&&!this.names.has(id)&&s.value&&!s.otherwise&&
          t&&s.annotation!.length===1&&this.accepts(t),"unexpected float binding");
        block.push("let "+this.env.bind(id)+": "+t+" = "+this.scalar(s.value,scope)+";");
        scope.add(id);
      }else{
        ensure(s.kind==="expr","unsupported float item");block.push(this.statement(s.value,scope));
      }
    }
    return head+" {\n"+indent(block.join("\n"))+"\n}";
  }
}
export function floatProgram(tokens:Row,scope:RecordScope){
  const m=bodyItems(tokens),env=new VectorImports(scope,m.uses),p=new Program(env);
  ensure(scope.primitive("f32")&&scope.prelude("assert")&&!scope.macro(["assert"]),"unverified primitive");
  for(const u of m.uses){
    const path=env.external(u.path);
    ensure(path==="intrinsics"||path==="f32::consts","unknown numeric import");
    env.use(path.split("::").at(-1)!,u.local);
  }
  for(const key of ["f32","assert","exp","abs","is_nan","to_bits","round"])env.use(key);
  const rows=m.items.map(item=>{
    ensure(!item.vis,"unexpected export");
    const row=item.row.slice(item.start),a=shape(row,"type @name=f32;");
    if(a){ensure(!p.alias,"multiple aliases");p.reserve(a.name);p.alias=a.name;}
    return row;
  });
  for(const row of rows)if(row[0]==="fn"||row[0]==="const"&&row[1]==="fn")p.declare(row);
  const lines:Row=[];
  for(const [i,row] of rows.entries()){
    lines.push(...m.items[i].notes);
    if(row[0]==="type"&&row[1]===p.alias)lines.push("type "+p.alias+" = f32;","const "+p.alias+" = f32;");
    else if(row[0]==="macro_rules")lines.push(p.define(row));
    else if(row[0]==="fn"||row[0]==="const"&&row[1]==="fn")lines.push(p.emit(row[row.indexOf("fn")+1]),"");
    else{
      ensure(row[0]==="const"&&row[2]===":"&&p.accepts(row[3])&&row[4]==="="&&row.at(-1)===";","unsupported scalar declaration");
      p.reserve(row[1]);p.constants.add(row[1]);
      lines.push("const "+row[1]+": "+row[3]+" = "+floatLiteral(row.slice(5,-1),"f32").replace("Math.fround(","round(")+";");
    }
  }
  const main=p.functions.get("main");
  ensure(main&&!main.params.size&&!main.result,"expected scalar entry");
  return [...m.header,env.render(),"",...lines,...m.footer,"if (import.meta.main) main();",""].join("\n");
}
