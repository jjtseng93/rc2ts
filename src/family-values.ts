import type {FnItem} from "./body-declarations";
import {ensure} from "./body-inputs";
import {sameRow} from "./body-obligations";
import {readPattern} from "./body-pattern";
import {BodyReader,type Expr,type Statement} from "./body-syntax";
import {FamilyData} from "./family-data";
import {FamilyFactories} from "./family-factories";
import {FamilyPatterns,path,type Locals,type Value} from "./family-patterns";
import {tail} from "./family-slice";
import {type Family,FamilyTypes,safe} from "./family-types";
import {parts,type Row} from "./item-syntax";
import {typeList,type Signature} from "./protocol-types";
import {stringToken} from "./record-code";

function single(rows:Statement[]){
  const m=rows[0];
  ensure(rows.length===1&&m.kind==="expr"&&!m.semi&&!m.attrs.length,"expected a tail expression");
  return m.value;
}
function block(e:Expr){
  if(e.kind!=="block")return e;
  ensure(!e.label&&!e.modifier,"unsupported family block");
  return single(e.statements);
}
function parse(row:Row){return single(new BodyReader(row).read());}
function compatible(v:Value,want?:string){
  ensure(!want||v.type===want,"family expression expected "+want+", received "+v.type);
  return v;
}
export class FamilyValues{
  private readonly data:FamilyData;
  private readonly patterns:FamilyPatterns;
  private readonly factories:FamilyFactories;
  private readonly slots=new Map<string,Family>();
  constructor(readonly types:FamilyTypes){
    this.data=new FamilyData(types);
    this.patterns=new FamilyPatterns(this.data);
    this.factories=new FamilyFactories(this.data);
    for(const u of types.units.values())if(u.slot){
      ensure(!this.slots.has(u.self),"overlapping family self types");
      this.slots.set(u.self,u);
    }
  }
  finish(){
    this.data.finish();
    return this.factories.finish();
  }
  private install(u:Family){
    ensure(u.slot,"unverified dynamic family method");
    const id=safe(u.trait.name);
    this.types.input.imports.add("import type { "+id+" } from "+JSON.stringify(this.types.input.ctx.relative(this.types.scope))+";");
    this.types.input.extras.set(u.slot,"readonly "+u.slot+": "+id+typeList(u.args)+";");
  }
  private signature(v:Value,name:string){
    ensure(v.dynamic,"missing external receiver for "+name);
    const u=this.slots.get(v.type);
    if(!u)return this.data.method(v.type,name);
    this.install(u);
    const own=u.methods.get(name);
    if(own)return own;
    const found:Signature[]=[];
    for(const b of u.trait.bounds){
      if(b.kind!=="trait"||b.path.segments.length!==1)continue;
      const parent=this.types.locals.get(b.path.segments[0]);
      const m=parent?.items.find(m=>m.kind==="fn"&&m.name===name);
      if(!parent||m?.kind!=="fn")continue;
      const e={...u.env,projections:new Map(u.env.projections)};
      for(const a of b.path.args[0]){
        ensure(a.kind==="binding"&&!a.args.length,"unsupported inherited member");
        e.projections.set(u.self+"::"+a.name,this.types.type(a.type,u.env));
      }
      found.push(this.types.familyMethod(m,e));
    }
    ensure(found.length===1,"unresolved inherited method "+name);
    return found[0];
  }
  private call(sig:Signature,args:Expr[],vars:Locals,receiver="this"):Value{
    ensure(sig.args.length===args.length&&!sig.params.length,"wrong family arguments "+sig.name);
    const values=args.map((a,i)=>this.direct(a,vars,sig.args[i]));
    return {type:sig.result,code:receiver+"."+sig.name+"("+values.join(", ")+")",dynamic:true};
  }
  private invoke(e:Expr&{kind:"call"},vars:Locals,prefix:string[],want?:string):Value{
    const {args,callee:f}=e;
    if(f.kind==="field"){
      ensure(!f.types.length,"unsupported specialized family method");
      if(f.base.kind==="call"&&f.base.callee.kind==="field"&&f.base.args.length===1&&
        f.base.args[0].kind==="closure"&&!args.length&&want){
        const g=f.base.callee,closure=f.base.args[0];
        ensure(!g.types.length&&!closure.move&&!closure.result&&closure.params.length===1&&
          closure.params[0].length===1,"invalid mapping closure");
        const x=this.expression(g.base,vars,prefix);
        ensure(x.dynamic,"unverified mapping input");
        const pair=this.data.mapping(x.type,g.key,f.key,want);
        const key=safe(closure.params[0][0]),inside=new Map(vars);
        inside.set(key,{code:key,type:pair.input,dynamic:true});
        const body:string[]=[],v=this.expression(block(closure.body),inside,body,pair.output);
        ensure(!body.length,"nonlocal map expression");
        return {type:want,code:x.code+"."+g.key+"("+key+" => "+v.code+")."+f.key+"()"};
      }
      const x=this.expression(f.base,vars,prefix);
      if(f.key==="expect"&&this.types.options.has(x.type)){
        const a=args[0],message=a?.kind==="literal"?stringToken(a.token):undefined;
        ensure(message!==undefined&&args.length===1,"invalid option expectation");
        const type=this.types.options.get(x.type)!;
        const object=!!this.slots.get(type)?.methods.size||this.types.external.get(type)?.binding.kind==="struct";
        const unwrap=object?"unwrapRef":"expect";
        this.types.imports.add(unwrap);
        return {type,code:unwrap+"("+x.code+", "+JSON.stringify(message)+")",dynamic:x.dynamic};
      }
      if(f.key==="into"&&!args.length&&want){
        const parent=this.slots.get(x.type),result=this.slots.get(want);
        if(result?.parents.includes("From<"+x.type+">")||parent?.parents.includes("Into<"+want+">")){
          ensure(x.dynamic&&this.types.scope.prelude("Into"),"invalid family conversion");
          if(parent)this.install(parent);
          else this.data.view(x.type).methods.set(f.key,"into(): "+want+";");
          return {type:want,code:x.code+".into()",dynamic:true};
        }
        return this.factories.convert(x,want);
      }
      const m=this.signature(x,f.key);
      ensure(m.receiver,"associated function called as a method");
      if(x.shared&&m.receiver==="owned")ensure(this.slots.get(x.type)?.parents.includes("Copy"),
        "cannot move an owned method receiver through a shared borrow");
      return this.call(m,args,vars,x.code);
    }
    ensure(f.kind==="path"&&want,"missing expected family call type");
    const p=path(f.path),n=p.at(-1)!;
    if(sameRow(p,["Some"])){
      ensure(args.length===1&&this.types.options.has(want)&&this.types.scope.prelude("Some"),"invalid option constructor");
      const x=this.expression(args[0],vars,prefix,this.types.options.get(want));
      const wrap=x.payload==="named"?"Option.Some":x.payload==="indexed"?"SomeAt":"Some";
      if(x.payload==="named")this.types.runtime.add("Option");
      else this.types.imports.add(wrap);
      return {type:want,code:wrap+"("+x.code+")",dynamic:x.dynamic};
    }
    if(p.length===2&&p[0]==="Self"){
      const owner=vars.get("Self"),u=owner&&this.slots.get(owner.type),m=u?.methods.get(n);
      ensure(m&&!m.receiver,"missing family static method");
      return this.call(m,args,vars);
    }
    return this.factories.call(p,args,want,a=>this.expression(a,vars,prefix));
  }
  private id=0;
  private temp(v:Value,prefix:string[]){
    if(/^[A-Za-z_]\w*$/.test(v.code))return v;
    const code="$"+(this.id++||"");
    prefix.push("const "+code+" = "+v.code+";");
    return {...v,code};
  }
  private direct(e:Expr,vars:Locals,want:string){
    const prefix:string[]=[],x=this.expression(e,vars,prefix,want);
    ensure(!prefix.length,"nonlocal conditional expression");
    return x.code;
  }
  private expression(e:Expr,vars:Locals,prefix:string[],want?:string):Value{
    const accept=(v:Value)=>compatible(v,want);
    if(e.kind==="path"){
      const p=path(e.path);
      if(p.length===1&&vars.has(p[0]))return accept(vars.get(p[0])!);
      if(sameRow(p,["None"])&&want&&this.types.options.has(want)&&this.types.scope.prelude("None")){
        this.types.imports.add("None");
        return {code:"None",type:want};
      }
    }
    if(e.kind==="literal"&&["true","false"].includes(e.token))return accept({type:"bool",code:e.token});
    if(e.kind==="call")return accept(this.invoke(e,vars,prefix,want));
    if(e.kind==="struct"&&want&&!e.defaults&&!e.base){
      const r=this.data.record(want,path(e.path)),fields:string[]=[];
      for(const f of e.fields){
        ensure(f.value&&r.has(f.name)&&!f.attrs.length,"invalid struct field "+f.name);
        fields.push(safe(f.name)+": "+this.direct(f.value,vars,r.get(f.name)!));
        r.delete(f.name);
      }
      ensure(!r.size,"incomplete struct literal");
      return {type:want,code:"{ "+fields.join(", ")+" }"};
    }
    if(e.kind==="binary"&&e.op==="=="&&e.rhs.kind==="path"){
      const x=this.expression(e.lhs,vars,prefix),v=this.data.variant(x.type,path(e.rhs.path));
      const tags=this.data.variants(x.type);
      ensure(tags.every(c=>c.form==="unit"),"invalid family discriminant");
      return accept({type:"bool",code:x.code+" === "+tags.findIndex(c=>c.name===v.name)});
    }
    if(e.kind==="if"&&e.test.kind==="bind"&&e.no&&want){
      const x=this.expression(e.test.value,vars,prefix);
      const code=this.patterns.condition(readPattern(e.test.pattern),x,vars,
        bindings=>this.direct(block(e.yes),bindings,want),this.direct(block(e.no),vars,want));
      return {type:want,code};
    }
    if(e.kind==="macro"){
      const p=path(e.path),name=p[0];
      ensure(p.length===1&&this.types.scope.prelude(name)&&!this.types.scope.macro(p),"unresolved family macro "+name);
      if((name==="unimplemented"||name==="unreachable")&&want&&!e.input.length){
        this.types.imports.add(name+"@compat");
        return {type:want,code:name+"()"};
      }
      ensure(name==="matches","unsupported family macro "+name);
      const a=parts(e.input,true);
      ensure(a.length===2,"invalid matches! input");
      const x=this.expression(parse(a[0]),vars,prefix),i=a[1].indexOf("if");
      const ptn=readPattern(i===-1?a[1]:a[1].slice(0,i));
      const value=i===-1&&ptn.kind!=='or'?x:this.temp(x,prefix);
      const code=this.patterns.condition(ptn,value,vars,i===-1?undefined:
        capture=>this.direct(parse(a[1].slice(i+1)),capture,"bool"));
      return accept({type:"bool",code});
    }
    throw SyntaxError("unsupported family expression "+e.kind);
  }
  private result(e:Expr,want:string,vars:Locals):string{
    const prefix:string[]=[];
    if(e.kind==="match"){
      const x=this.temp(this.expression(e.value,vars,prefix),prefix);
      const text=this.patterns.match(x,e.arms,vars,(body,args)=>this.result(block(body),want,args));
      return [...prefix,text].join('\n');
    }
    const v=this.expression(e,vars,prefix,want);
    return [...prefix,'return '+v.code+';'].join('\n');
  }
  render(u:Family,m:FnItem,s:Signature){
    const vars:Locals=new Map();
    for(const [i,a] of m.args.entries()){
      ensure(a.pattern.kind==="binding","unsupported family binding");
      vars.set(a.pattern.name,{code:s.labels[i],type:s.args[i],dynamic:true});
    }
    this.install(u);
    if(m.receiver)vars.set("self",{code:"this",type:u.self,dynamic:true,shared:m.receiver.kind==="shared"});
    vars.set("Self",{code:"this",type:u.self});
    this.id=0;
    return this.result(tail(m),s.result,vars);
  }
}
