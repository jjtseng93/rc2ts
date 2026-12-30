// Keep native Debug values separate from handwritten fmt implementations.
// A debug-bound parameter needs both a checked TypeScript constraint and
// a proof at each Rust call. Characters cannot share string Debug syntax.
import {ensure} from "./body-inputs";
import {integer,parameterId,type Term,type Signature,type Value} from "./body-values";
import type {StandardBindings} from "./body-standard-bindings";
import {formatLayout} from "./std-format-str";
import {interpolate} from "./body-template";

const bound=Symbol("native Debug bound");
type Parameter=Term&{[bound]?:true};
function native(t:Term){
  return !t.binding&&!t.def&&!t.container&&!t.region&&!t.parameter&&!t.pointee&&t.borrow!=="mut";
}
function scalar(t:Term){
  return t.parameter?!t.pointee&&t.borrow!=="mut"&&!!(t as Parameter)[bound]:native(t)&&(integer(t.name)||
    ["bool","str","String","std.io.Error","std.ffi.OsStr","std.ffi.OsString","std.path.Path","std.path.PathBuf"].includes(t.name));
}
function debug(t:Term){
  if(scalar(t))return "value";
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
  template(pattern:string,explicit:Value[],locals:ReadonlyMap<string,Value>){
    if(!pattern.includes(":?}"))return;
    const {slots,fields,captures,specs,positional}=formatLayout(pattern);
    if(!specs.includes("?")||slots.some((n,i)=>n!==i))return;
    ensure(positional===explicit.length,"invalid positional Debug arguments");
    const args=[...explicit];
    for(const name of captures){
      const v=locals.get(name);
      ensure(v&&/^[\p{ID_Start}_][\p{ID_Continue}]*$/u.test(name),"missing Debug argument "+name);
      args.push(v);
    }
    ensure(args.length===slots.length,"unused Debug argument");
    const kinds=args.map((v,i)=>specs[i]==="?"?debug(v.type):!specs[i]&&display(v.type)?"":undefined);
    if(kinds.some(k=>k===undefined))return;
    const values=args.map((v,i)=>kinds[i]?this.use(kinds[i]!)+"("+v.ts+")":v.ts);
    if(!explicit.length)return interpolate(fields,values);
    return this.space.helper("format_str")+"("+[JSON.stringify(pattern),...values].join(", ")+")";
  }
}
