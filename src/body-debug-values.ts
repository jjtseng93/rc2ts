// Keep native Debug values separate from handwritten fmt implementations.
// A debug-bound parameter needs both a checked TypeScript constraint and
// a proof at each Rust call. Characters cannot share string Debug syntax.
import {ensure} from "./body-inputs";
import {term,integer,ident,parameterId,type Term,type Signature,type Value} from "./body-values";
import {derivedEnumInput} from "./body-enum-input";
import {sameBinding} from "./input-shapes";
import type {BodyType} from "./body-type";
import type {RecordScope} from "./record-index";
import type {StandardBindings} from "./body-standard-bindings";
import {formatLayout} from "./std-format-str";
import {interpolate} from "./body-template";

const bound=Symbol("native Debug bound");
type Parameter=Term&{[bound]?:true};
function native(t:Term){
  return !t.binding&&!t.def&&!t.container&&!t.region&&!t.parameter&&!t.pointee&&t.borrow!=="mut";
}
function object(t:Term){
  return native(t)&&t.borrow==="shared"&&t.name==="std.fmt.Debug";
}
function scalar(t:Term){
  if(object(t))return true;
  return t.parameter?!t.pointee&&t.borrow!=="mut"&&!!(t as Parameter)[bound]:native(t)&&(integer(t.name)||
    ["bool","str","String","std.io.Error","std.ffi.OsStr","std.ffi.OsString","std.path.Path","std.path.PathBuf"].includes(t.name));
}
function debug(t:Term){
  if(scalar(t))return "value";
  if(derivedEnumInput(t,"Debug")?.cases.every(c=>c.form==="unit"&&!c.discriminant))return "enum";
  if(native(t)&&t.name==="Option"&&t.args.length===1&&
    derivedEnumInput(t.args[0],"Debug")?.cases.every(c=>c.form==="unit"&&!c.discriminant))return "enumOption";
  if(native(t)&&t.args.length===1&&scalar(t.args[0])){
    if(t.name==="Option")return "option";
    if(["Vec","array","slice"].includes(t.name))return "list";
  }
}
function display(t:Term){
  return native(t)&&(integer(t.name)||["bool","char","str","String","std.path.Display"].includes(t.name));
}
export class DebugValues{
  private name?:string;
  private usedAsValue=false;
  constructor(private readonly space:StandardBindings){}
  private use(method?:string){
    if(!this.name){
      const {used,fmtImports}=this.space;
      this.name=fmtImports.get("Debug")??(used.has("Debug")?"$Debug":"Debug");
      ensure(!used.has(this.name)||this.name===fmtImports.get("Debug"),"shadowed native Debug helper");
      used.add(this.name);
    }
    if(method){
      this.usedAsValue=true;
      return this.name+"."+method;
    }
    return this.name;
  }
  dynamic(t:Extract<BodyType,{kind:"reference"}>,scope:RecordScope):Term|undefined{
    if(t.mutable||t.target.kind!=="dyn"||t.target.bounds.length!==1)return;
    const b=t.target.bounds[0];
    if(b.kind!=="trait"||b.negative||b.constant||b.optional||b.async||b.binders.length)return;
    const p=b.path;
    if(p.call||p.qualifier||p.args.some(a=>a.length)||this.space.runtime(p.segments,scope)!=="std::fmt::Debug")return;
    return {...term("std.fmt.Debug"),borrow:"shared"};
  }
  spelling(t:Term){if(object(t))return this.use();}
  get imported(){return !!this.name;}
  publish(){
    if(!this.name)return;
    const {native,fmtImports,formatFns,debugging}=this.space;
    ensure(native.get("Debug")!==this.name&&
      (fmtImports.get("Debug")!==this.name||!formatFns.size&&!debugging.size),"conflicting native and handwritten Debug");
    const local=this.name==="Debug"?"":" as "+this.name;
    return 'import { '+(this.usedAsValue?"":"type ")+'Debug'+local+' } from "@rc2ts/debug-values";';
  }
  constrain(sig:Signature){
    const names:string[]=[];
    for(const p of sig.fn.params){
      if(p.kind!=="type"||p.bounds.length!==1)continue;
      const b=p.bounds[0];
      if(b.kind!=="trait"||b.negative||b.constant||b.optional||b.async||b.binders.length)continue;
      const path=b.path;
      if(path.call||path.qualifier||path.args.some(a=>a.length)||this.space.runtime(path.segments)!=="std::fmt::Debug")continue;
      const id=parameterId(p),param:Parameter=sig.vars.get(id)!;
      ensure(param.parameter&&!sig.constraints?.has(id),"invalid Debug parameter "+id);
      param[bound]=true;
      names.push(id);
      const alias=this.use();
      ensure(!sig.vars.has(alias),"shadowed Debug bound "+alias);
      (sig.constraints??=new Map()).set(id,alias);
    }
    if(!names.length)return;
    const previous=sig.verify;
    sig.verify=(actual,args)=>{
      previous?.(actual,args);
      for(const name of names){
        const t=actual.get(name);
        ensure(t&&scalar(t),"unsupported native Debug argument "+name);
      }
    };
  }
  // Deferred messages keep the slot order in their format string. Supply
  // every named capture once, even when the message repeats a placeholder.
  captures(pattern:string,locals:ReadonlyMap<string,Value>,explicit:Value[]=[]){
    const {slots,captures,specs,positional}=formatLayout(pattern);
    ensure(positional===explicit.length&&explicit.every((_,i)=>slots.includes(i)),"invalid positional diagnostic arguments");
    const args=explicit.concat(captures.map(name=>{
      const v=locals.get(name);
      ensure(v&&/^[\p{ID_Start}_][\p{ID_Continue}]*$/u.test(name),"missing diagnostic argument "+name);
      return v;
    }));
    const lazy=new Set<number>();
    for(let i=0;i<slots.length;i++){
      const slot=slots[i],t=args[slot].type;
      if(specs[i]==="?"&&!scalar(t)&&(lazy.has(slot)||this.space.inputDebug(t))){
        lazy.add(slot);
        continue;
      }
      ensure(scalar(t)&&(specs[i]==="?"||!specs[i]&&display(t)),"unsupported diagnostic argument");
    }
    return args.map((v,i)=>lazy.has(i)?this.space.helper("debug_argument")+"("+v.ts+")":v.ts);
  }
  template(pattern:string,explicit:Value[],locals:ReadonlyMap<string,Value>){
    const projected=(v:Value)=>this.space.enumDisplay.projected(v);
    const mixed=explicit.some(projected)||[...locals].some(([k,v])=>pattern.includes("{"+k+"}")&&projected(v));
    if(!mixed&&!pattern.includes(":?}"))return;
    const {slots,fields,captures,specs,positional}=formatLayout(pattern);
    if(!mixed&&!specs.includes("?")||slots.some((n,i)=>n!==i))return;
    ensure(positional===explicit.length,"invalid positional Debug arguments");
    const args=[...explicit];
    for(const name of captures){
      const v=locals.get(name);
      ensure(v&&/^[\p{ID_Start}_][\p{ID_Continue}]*$/u.test(name),"missing Debug argument "+name);
      args.push(v);
    }
    ensure(args.length===slots.length,"unused Debug argument");
    const kinds=args.map((v,i)=>specs[i]==="?"?debug(v.type):specs[i]?undefined:
      projected(v)?"displayEnum":display(v.type)?"":undefined);
    if(kinds.some(k=>k===undefined))return;
    const values=args.map((v,i)=>{
      if(kinds[i]==="displayEnum")return this.space.enumDisplay.call(v,locals);
      if(kinds[i]!=="enum"&&kinds[i]!=="enumOption")return kinds[i]?this.use(kinds[i]!)+"("+v.ts+")":v.ts;
      const t=kinds[i]==="enumOption"?v.type.args[0]:v.type;
      ensure(t.binding&&t.def?.kind==="enum"&&!t.qualifiedName&&
        sameBinding(this.space.ctx.scope.find([t.name]),t.binding)&&
        t.def.cases.every(c=>this.space.inputVariant(t,[t.name,c.name])===c),
        "unverified Debug variants "+t.name);
      return this.space.helper(kinds[i]==="enumOption"?"debug_option":"debug")+"("+ident(t.name)+", "+v.ts+", "+t.def.cases.length+")";
    });
    if(!explicit.length)return interpolate(fields,values);
    return this.space.helper("format_str")+"("+[JSON.stringify(pattern),...values].join(", ")+")";
  }
}
