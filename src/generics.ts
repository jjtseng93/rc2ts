import type {ProgramRuntime} from "./program-args";
import {Method,DispatchTable,VirtualCall} from "./vtable";
import {Closure,CaptureBy,UpvarCapture} from "./captures";
import type {Groups} from "./source-groups";
import {Ty,FnCtxt,Generics,GenericParamDef,PathSegment,FnSig,substitute} from "./generic-types";
import {TypeRelation} from "./relation";
import {EvalCtxt,Impl,Candidate} from "./solver";
import {check_generic_arg_count} from "../output/rustc_hir_analysis/src/hir_ty_lowering/generics.partial";
import {inferred_kind,instantiate_value_path} from "../output/rustc_hir_typeck/src/fn_ctxt/_impl.partial";
import {relate} from "../output/rustc_type_ir/src/relate.partial";
import {collect_items_root} from "../output/rustc_monomorphize/src/collector.partial";
import {Limit,SharedState,MonoItem} from "./mono";

type Tokens=string[];
type Env=Map<string,Ty>;
function parts(row:Tokens,sep=",",angles=true){
  const out:Tokens[]=[];
  let depth=0,start=0;
  for(let i=0;i<row.length;i++){
    const t=row[i];
    if(angles&&t==="<")depth++;
    if(angles&&t===">")depth--;
    if(!depth&&t===sep){out.push(row.slice(start,i));start=i+1;}
  }
  if(start<row.length)out.push(row.slice(start));
  return out;
}
function join(rows:Tokens[]){
  const out:Tokens=[];
  for(const row of rows){
    if(out.length)out.push(",");
    for(const t of row)out.push(t);
  }
  return out;
}
function angle(row:Tokens,start:number){
  let n=0;
  for(let i=start;i<row.length;i++){
    if(row[i]==="<")n++;
    if(row[i]===">"&&--n===0)return i;
  }
  throw SyntaxError("unclosed generic arguments");
}
function brace(row:Tokens,start:number){
  for(let i=start;i<row.length;i++)if(row[i].startsWith("{"))return i;
  throw SyntaxError("expected body");
}
class GenericExpr {
  constructor(readonly code:Tokens,readonly ty:Ty){}
}
class GenericItem {
  fields=new Map<string,Ty>();
  variants=new Map<string,Ty[]>();
  units=new Set<string>();
  constructor(readonly kind:string,readonly identText:string,readonly gen:Generics,
    readonly body:Tokens,readonly params=new Map<string,Ty>(),readonly attrs:Tokens=[]){}
}
class GenericScope {
  vars=new Map<string,Ty>();
  mutable=new Set<string>();
  dynIndex=new Map<string,string>();
  closures=new Map<string,Closure>();
  borrowed=new Set<string>();
  constructor(readonly bindings:Env,readonly returnType:Ty){}
}
class GenericInstance {
  constructor(readonly item:GenericItem,readonly symbol:string,readonly lexical:GenericScope){}
}
const unit=new Ty("()");
export function hasGenericItems(g:Groups){
  const row=g.root;
  for(let i=0;i<row.length;i++){
    if(row[i]==="trait"||row[i]==="impl"&&row[i+1]==="<")return true;
    if(["struct","enum","fn"].includes(row[i])&&row[i+2]==="<"&&!row[i+3].startsWith("'"))return true;
  }
  for(const list of g.nodes.values()){
    for(let i=1;i<list.length;i++)if((list[i-1]==="="||list[i-1]==="move")&&["|","||"].includes(list[i]))return true;
  }
  return false;
}

// Front-end bridge from balanced token groups to the projected rustc queries.
// Names are local to one crate. No specialization is keyed by file or example.
export class Specializer {
  solver=new EvalCtxt();
  defs=new Map<string,GenericItem>();
  fns=new Map<string,GenericItem>();
  traits=new Map<string,Map<string,GenericItem>>();
  symbols=new Map<string,string>();
  instances=new Map<string,GenericInstance>();
  used:MonoItem[]=[];
  output:Tokens=[];
  prefix="__mono";
  id=0;
  tables=new Map<string,DispatchTable>();
  constructor(readonly g:Groups,src:string,readonly dispatch:ProgramRuntime){
    while(src.includes(this.prefix))this.prefix+="_";
  }
  fresh(){return this.prefix+(this.id++);}
  node(open:string,row:Tokens){const strings:string[]=[];for(const t of row)strings.push(String(t));return this.g.add(open,strings);}
  types(rows:Tokens[]){
    const types:Ty[]=[];
    for(const row of rows)types.push(this.type(row));
    return types;
  }
  values(args:GenericExpr[]){
    const rows:Tokens[]=[];
    for(const a of args)rows.push(a.code);
    return join(rows);
  }
  type(row:Tokens):Ty{
    const name=row[0];
    if(!name)return unit;
    if(name==="&"||name==="dyn")return new Ty(name,[this.type(row.slice(1))]);
    if(name.startsWith("[")){
      const pair=parts(this.g.body(name),";");
      if(pair.length!==2)throw SyntaxError("expected array length");
      return new Ty("[]",this.types(pair));
    }
    if(row[1]==="::")return new Ty("::"+row[2],[new Ty(name)]);
    if(row[1]==="=")return new Ty(name,[this.type(row.slice(2))]);
    if(row[1]==="<"){
      const end=angle(row,1);
      if(end!==row.length-1)throw SyntaxError("trailing generic type");
      return new Ty(name,this.types(parts(row.slice(2,end))));
    }
    if(row.length!==1)throw SyntaxError("unsupported type "+row.join(" "));
    return new Ty(name);
  }
  generics(row:Tokens){
    const params:GenericParamDef[]=[];
    for(const p of parts(row)){
      const constant=p[0]==="const",name=p[constant?1:0];
      const eq=p.indexOf("="),end=eq<0?p.length:eq;
      if(constant&&p[3]!=="usize")throw TypeError("expected const usize");
      const bounds=constant||p[1]!==":"?[]:this.types(parts(p.slice(2,end),"+"));
      params.push(new GenericParamDef(name,constant,bounds,eq<0?undefined:this.type(p.slice(eq+1))));
    }
    return params;
  }
  read(row:Tokens,methods?:Map<string,string>,assoc?:Env,trait?:Map<string,GenericItem>){
    let attrs:Tokens=[];
    for(let i=0;i<row.length;){
      const kind=row[i++];
      if(kind===";"||kind==="pub")continue;
      if(kind==="#"){attrs.push("#",row[i++]);continue;}
      const name=kind==="impl"?"":row[i++];
      let ps:GenericParamDef[]=[];
      if(row[i]==="<"){
        const end=angle(row,i);
        ps=this.generics(row.slice(i+1,end));
        i=end+1;
      }
      if(kind==="type"){
        const stop=row.indexOf(";",i);
        if(stop<0)throw SyntaxError("associated type");
        if(assoc)assoc.set(name,this.type(row.slice(i+1,stop)));
        i=stop+1;
      }else if(kind==="trait"){
        const declared=new Map<string,GenericItem>();
        this.traits.set(name,declared);
        this.read(this.g.body(row[i++]),undefined,undefined,declared);
      }else if(kind==="impl"){
        const end=brace(row,i),head=row.slice(i,end),at=head.indexOf("for");
        const impls=this.solver.tcx.impls;
        const imp=new Impl(impls.length,at<0?"":head[0],this.type(head.slice(at+1)),new Generics(ps,unit));
        impls.push(imp);
        this.read(this.g.body(String(row.at(end))),imp.methods,imp.associated);
        i=end+1;
      }else if(kind==="fn"){
        const params=new Map<string,Ty>();
        for(const p of parts(this.g.body(row[i++]))){
          if(p[p.length-1]==="self")params.set("self",new Ty(p.includes("mut")?"&mut":"&",[new Ty("Self")]));
          else if(p[1]===":")params.set(p[0],this.type(p.slice(2)));
          else throw SyntaxError("function parameter");
        }
        const start=i;
        while(i<row.length&&!row[i].startsWith("{")&&row[i]!==";")i++;
        if(i>=row.length)throw SyntaxError("missing function body");
        const head=row.slice(start,i),where=head.indexOf("where");
        if(where>=0){
          for(const bound of parts(head.slice(where+1))){
            let param:GenericParamDef|undefined;for(const v of ps)if(v.identText===bound[0])param=v;
            if(!(param instanceof GenericParamDef)||bound[1]!==":")throw SyntaxError("where clause");
            for(const b of parts(bound.slice(2),"+"))param.bounds.push(this.type(b));
          }
        }
        const result=head[0]==="->"?this.type(head.slice(1,where<0?head.length:where)):unit;
        const body=row[i]===";"?[]:this.g.body(row[i]);
        const item=new GenericItem(kind,name,new Generics(ps,result),body,params);
        if(trait)trait.set(name,item);
        else{
          const key=methods?this.fresh():name;
          if(methods)methods.set(name,key);
          this.fns.set(key,item);
        }
        i++;
      }else if(kind==="enum"||kind==="struct"){
        const body=this.g.body(row[i++]);
        const variables:Ty[]=[];for(const p of ps)variables.push(new Ty(p.identText));
        const item=new GenericItem(kind,name,new Generics(ps,new Ty(name,variables)),body,undefined,attrs);
        for(const field of parts(body)){
          if(kind==="enum"){
            const types=field[1]?this.types(parts(this.g.body(field[1]))):[];
            if(!field[1])item.units.add(field[0]);
            item.variants.set(field[0],types);
          }else if(field[1]===":")item.fields.set(field[0],this.type(field.slice(2)));
          else item.fields.set(String(item.fields.size),this.type(field));
        }
        this.defs.set(name,item);
      }else throw SyntaxError("unsupported generic item "+kind);
      attrs=[];
    }
  }
  normalize(t:Ty,env:Env):Ty{
    if(!(t instanceof Ty))throw TypeError("type");
    if(!t.args.length)return env.get(t.identText)??t;
    const args:Ty[]=[];for(const a of t.args)args.push(this.normalize(a,env));
    if(t.identText.startsWith("::")){
      const key=t.identText.slice(2);
      const base=t.args.at(0);if(!(base instanceof Ty))throw TypeError("projection");
      const local=env.get(base.identText+t.identText);
      if(local)return local;
      for(const impl of this.solver.tcx.impls){
        if(!impl.associated.has(key))continue;
        const a=args.at(0);if(!(a instanceof Ty))throw TypeError("projection");
        const c=this.solver.select(a,impl.trait,key);
        return substitute(c.impl.associated.get(key)!,c.env);
      }
      throw TypeError("E0220 "+key);
    }
    return new Ty(t.identText,args);
  }
  concrete(t:Ty):string{
    if(!(t instanceof Ty))throw TypeError("type");
    if(t.is_array()){
      const a=t.args.at(0),n=t.args.at(1);
      if(!(a instanceof Ty)||!(n instanceof Ty))throw TypeError("array");
      return this.node("[",[this.concrete(a),";",n.identText]);
    }
    const item=this.defs.get(t.identText);
    if(!(item instanceof GenericItem))return t.identText;
    const key=t.typeKey(),prior=this.symbols.get(key);
    if(prior)return prior;
    const ps=item.gen;
    check_generic_arg_count(new PathSegment(t.args.length,false),ps);
    const name=this.fresh();
    this.symbols.set(key,name);
    const env=ps.env(t.args),fields:Tokens[]=[];
    for(const field of item.fields.keys()){const ty=item.fields.get(field)!;fields.push([field,":",this.concrete(this.normalize(ty,env))]);}
    for(const variant of item.variants.keys()){const args=item.variants.get(variant)!;
      const types:Tokens[]=[];for(const a of args)types.push([this.concrete(this.normalize(a,env))]);
      fields.push(item.units.has(variant)?[variant]:[variant,this.node("(",join(types))]);
    }
    for(const attr of item.attrs)this.output.push(attr);
    this.output.push(item.kind,name,this.node("{",join(fields)));
    return name;
  }
  infer(item:GenericItem,explicit:Ty[],inputs:Ty[],actual:GenericExpr[],expected?:Ty){
    const ps=item.gen,rel=new TypeRelation(),infer=!explicit.length;
    check_generic_arg_count(new PathSegment(explicit.length,infer),ps);
    const cx=new FnCtxt(ps,rel,item.identText,o=>this.solver.prove(o.predicate,o.span));
    const args=explicit.slice();
    for(let i=args.length;i<ps.params.length;i++){
      const p=ps.params[i];if(!(p instanceof GenericParamDef))throw Error("generic");
      const t=inferred_kind(cx,args,p,infer);if(!(t instanceof Ty))throw Error("inference");
      args.push(t);
    }
    const env=ps.env(args);
    const formal:Ty[]=[],given:Ty[]=[];
    for(const t of inputs)formal.push(substitute(t,env));

    // Output projections are only normalizable after input unification.
    const ret=ps.result.identText.startsWith("::")?unit:substitute(ps.result,env);
    if(expected&&ret!==unit)rel.relate(ret,expected);
    // Delay integer fallback until expected types and suffixed inputs
    // constrain the same variables, independent of argument order.
    const integers:Ty[]=[];
    if(actual.length!==formal.length)throw TypeError("E0061 argument count");
    for(let i=0;i<actual.length;i++){
      const code=actual[i].code;
      if(code.length===1&&/^[0-9][0-9_]*$/.test(code[0])){
        const t=formal.at(i);
        if(!(t instanceof Ty))throw TypeError("parameter type");
        integers.push(t);
        given.push(t);
      }else given.push(actual[i].ty);
    }
    formal.push(ret);
    given.push(expected&&ret!==unit?expected:ret);
    relate(rel,new FnSig(formal),new FnSig(given));
    for(const value of integers){
      const t=rel.shallow_resolve(value);
      if(t.is_ty_var())rel.relate(t,new Ty("i32"));
      else if(!/^[iu](8|16|32|size)$/.test(t.identText))throw TypeError("E0308 expected integer");
    }
    const resolved:Ty[]=[];for(const t of args)resolved.push(rel.resolve(t));
    for(let i=0;i<resolved.length;i++){
      if(ps.params[i].constant!==/^\d+$/.test(resolved[i].identText))throw TypeError("E0747 generic argument kind");
    }
    const ty=instantiate_value_path(cx,item.identText,item.identText,resolved,item.identText);
    return {ty:this.normalize(ty,ps.env(resolved)),env:ps.env(resolved),args:resolved};
  }
  construct(item:GenericItem,variant:string,group:string,explicit:Ty[],s:GenericScope,expected?:Ty){
    const formals:Ty[]=[],values:GenericExpr[]=[],rows:Tokens[]=[];
    const payload=variant?item.variants.get(variant):undefined;
    if(variant&&!payload)throw TypeError("E0599 unknown variant "+variant);
    if(variant&&item.units.has(variant)===!!group)throw TypeError("wrong variant constructor "+variant);
    const named=group?.startsWith("{");
    if(group)for(const part of parts(this.g.body(group))){
      const key=named?part[0]:String(formals.length);
      const field=payload?payload.at(formals.length):item.fields.get(key);
      if(!(field instanceof Ty))throw TypeError("E0560 field "+key);
      formals.push(field);
      const expr=this.expr(named&&part[1]===":"?part.slice(2):part,s);
      values.push(expr);
      rows.push(named?[key,":"].concat(expr.code):expr.code);
    }
    if(formals.length!==(payload?payload.length:item.fields.size))throw TypeError("E0063 missing fields");
    const {ty}=this.infer(item,explicit,formals,values,expected);
    const name=this.concrete(ty);
    const code=variant?[name,"::",variant]:[name];
    if(group||!variant)code.push(this.node(named?"{":"(",join(rows)));
    return new GenericExpr(code,ty);
  }
  schedule(key:string,item:GenericItem,env:Env,result:Ty){
    let instance=this.instances.get(key);
    if(!instance){
      instance=new GenericInstance(item,key===item.identText?key:this.fresh(),new GenericScope(env,result));
      this.instances.set(key,instance);
    }
    this.used.push(new MonoItem(key,item.identText));
    return instance.symbol;
  }
  traitObject(t:Ty){
    if(t.identText!=="&"||t.args[0].identText!=="dyn")return "";
    return t.args[0].args[0].identText;
  }
  virtualTable(trait:string){
    const old=this.tables.get(trait);
    if(old)return old;
    const methods=this.traits.get(trait);
    if(!methods)throw TypeError("E0405 unknown trait "+trait);
    const table=new DispatchTable(trait);
    for(const name of methods.keys()){
      const sig=methods.get(name)!;
      const safe=sig.params.size===1&&sig.params.get("self")?.identText==="&"&&
        !sig.gen.params.length&&sig.gen.result.identText==="i32";
      if(!safe)throw TypeError("unsupported dyn method "+name);
      table.tcx.methods.push(new Method(name,safe));
    }
    for(const imp of this.solver.tcx.impls){
      if(imp.trait!==trait)continue;
      const t=imp.target,ty=t.identText,def=this.defs.get(ty);
      if(imp.params.params.length||t.args.length)throw TypeError("generic dyn receiver");
      let field="";
      if(def){
        if(def.fields.size!==1)throw TypeError("expected one scalar field for dyn receiver");
        for(const k of def.fields.keys())field=k;
        if(def.fields.get(field)?.identText!=="i32")throw TypeError("expected i32 field");
      }else if(ty!=="i32")throw TypeError("expected i32 receiver");
      this.solver.select(t,trait,"dyn");
      for(const name of methods.keys()){
        const id=imp.methods.get(name);
        if(!id)throw TypeError("E0046 missing method "+name);
        const fn=this.fns.get(id)!;
        if(fn.gen.result.identText!=="i32"||fn.params.get("self")?.identText!=="&")throw TypeError("E0053 "+name);
        const data=this.fresh(),body:Tokens=[];
        for(let i=0;i<fn.body.length;i++){
          const token=fn.body[i];
          if(token==="self"&&field&&fn.body[i+1]==="."&&fn.body[i+2]===field){
            body.push(data);i+=2;
          }else if(token==="*"&&!field&&fn.body[i+1]==="self"){
            body.push(data);i++;
          }else body.push(token);
        }
        const params=new Map<string,Ty>();
        params.set(data,new Ty("i32"));
        const item=new GenericItem("fn",id,fn.gen,body,params);
        this.schedule(id,item,new Map<string,Ty>(),fn.gen.result);
        table.tcx.symbols.set(ty+"::"+name,id);
      }
      table.add(ty,field);
    }
    if(!table.rows.length)throw TypeError("E0277 no implementation for "+trait);
    const entries=table.tcx.own_existential_vtable_entries(trait);
    let slot=3;
    for(const name of entries){
      const symbol=this.fresh(),data=this.fresh(),index=this.fresh();
      const params=this.node("(",[data,":","i32",",",index,":","usize"]);
      const body:Tokens=[];
      // MIR expresses the finite target set. Both backends consume the
      // allocation for the same method slot to perform the indirect call.
      for(let i=0;i<table.rows.length;i++){
        const call=[table.rows[i].slots[slot],this.node("(",[data])];
        if(i===table.rows.length-1)body.push(call[0],call[1]);
        else body.push("if",index,"==",String(i),this.node("{",["return",call[0],call[1],";"]));
      }
      this.output.push("fn",symbol,params,"->","i32",this.node("{",body));
      this.dispatch.calls.set(symbol,new VirtualCall(table,slot,data,index));
      table.helpers.set(name,symbol);
      slot++;
    }
    this.tables.set(trait,table);
    return table;
  }
  dynamicCall(item:GenericItem,trait:string,arg:GenericExpr){
    const table=this.virtualTable(trait),ty=arg.ty.identText;
    const index=table.index(ty),field=table.receivers.get(ty);
    if(arg.code.length!==2||arg.code[0]!=="&")throw TypeError("expected borrowed dyn receiver");
    const args=[arg.code[1]];
    if(field)args.push(".",field);
    args.push(",",String(index));
    const result=item.gen.result;
    const name=this.schedule(item.identText,item,new Map<string,Ty>(),result);
    return new GenericExpr([name,this.node("(",args)],result);
  }
  call(item:GenericItem,explicit:Ty[],actual:GenericExpr[],expected?:Ty){
    const inputs:Ty[]=[];for(const t of item.params.values())inputs.push(t);
    if(inputs.length===1&&actual.length===1){
      const trait=this.traitObject(inputs[0]);
      if(trait)return this.dynamicCall(item,trait,actual[0]);
    }
    const {ty,env,args}=this.infer(item,explicit,inputs,actual,expected);
    const key=new Ty(item.identText,args).typeKey();
    const fn=this.schedule(key,item,env,ty);
    return new GenericExpr([fn,this.node("(",this.values(actual))],ty);
  }
  method(t:Ty,name:string){
    const candidates:Candidate[]=[];
    const seen=new Set<string>();
    for(const imp of this.solver.tcx.impls){
      if(seen.has(imp.trait)||!imp.methods.has(name))continue;
      seen.add(imp.trait);
      if(imp.trait===""&&imp.target.identText!==t.identText)continue;
      candidates.push(this.solver.select(t,imp.trait,name));
    }
    if(!candidates.length)throw TypeError("E0599 method "+name+" on "+t.typeKey());
    if(candidates.length>1)throw TypeError("E0034 multiple methods "+name);
    const c=candidates[0],env=c.env;
    env.set("Self",t);
    for(const key of c.impl.associated.keys())env.set("Self::"+key,substitute(c.impl.associated.get(key)!,env));
    const fn=this.fns.get(c.impl.methods.get(name)!)!;
    const result=this.normalize(fn.gen.result,env);
    const sig=this.traits.get(c.impl.trait)?.get(name);
    if(sig)new TypeRelation().relate(this.normalize(sig.gen.result,env),result);
    return {fn,env,result};
  }
  replace(row:Tokens,aliases:Map<string,string>):Tokens{
    const out:Tokens=[];
    for(const token of row){
      const inner=this.g.nodes.get(token);
      if(inner)out.push(this.node(token[0],this.replace(inner,aliases)));
      else out.push(aliases.get(token)??token);
    }
    return out;
  }
  invoke(receiver:string,name:string,params:Tokens,s:GenericScope){
    const t=s.vars.get(receiver)!;
    const {fn,env,result}=this.method(t,name);
    if(params.length||fn.params.size!==1)throw TypeError("E0061 method arguments");
    if(fn.params.get("self")?.identText==="&mut"&&!s.mutable.has(receiver))throw TypeError("E0596 "+receiver);
    const aliases=new Map<string,string>();
    aliases.set("self",receiver);
    for(const k of env.keys())aliases.set(k,env.get(k)!.identText);
    let row=this.replace(fn.body,aliases);
    if(String(row[0])==="*"&&String(row[1])===receiver)row=row.slice(1);
    return new GenericExpr(row,result);
  }
  args(group:string,s:GenericScope){
    const args:GenericExpr[]=[];for(const p of parts(this.g.body(group)))args.push(this.expr(p,s));return args;
  }
  expr(row:Tokens,s:GenericScope,expected?:Ty):GenericExpr{
    if(!row.length)return new GenericExpr([],unit);
    const first=row[0];
    if(first==="match"){
      const t=s.vars.get(row[1]);
      if(!(t instanceof Ty))throw TypeError("match requires a local");
      const name=this.concrete(t);
      const arms:Tokens[]=[];
      let result=expected;
      for(const arm of parts(this.g.body(row[2]))){
        const at=arm.indexOf("=>");
        if(at<0)throw SyntaxError("match arm");
        const pat=arm.slice(0,at);
        const inner=new GenericScope(s.bindings,s.returnType);
        for(const k of s.vars.keys())inner.vars.set(k,s.vars.get(k)!);
        if(pat[0]===t.identText){
          pat.splice(0,1,name);
          const item=this.defs.get(t.identText)!;
          const fields=item.variants.get(pat[2]);
          if(!fields)throw TypeError("E0599 variant "+pat[2]);
          const keys=pat[3]?parts(this.g.body(pat[3])):[];
          for(let i=0;i<fields.length;i++)inner.vars.set(String(keys.at(i)?.at(0)),this.normalize(fields[i],item.gen.env(t.args)));
        }
        const body=this.expr(arm.slice(at+1),inner,result);
        if(!result)result=body.ty;
        else new TypeRelation().relate(result,body.ty);
        arms.push(pat.concat(["=>"],body.code));
      }
      return new GenericExpr(["match",row[1],this.node("{",join(arms))],result??unit);
    }
    const out:Tokens=[];
    let ty:Ty|undefined;
    for(let i=0;i<row.length;i++){
      const t=row[i],next=row[i+1];
      const reader=this.dispatch.readers.get(t);
      if(reader&&next?.startsWith("(")){
        out.push(t,next);
        ty??=new Ty(reader.result);
        i++;continue;
      }
      const closure=s.closures.get(t);
      if(closure&&next?.startsWith("(")){
        const args=this.args(next,s);
        for(const k of closure.values)args.push(new GenericExpr([k],unit));
        out.push(closure.symbol,this.node("(",this.values(args)));
        ty??=closure.result;
        i++;continue;
      }
      const def=this.defs.get(t),fn=this.fns.get(t);
      if((def||fn)&&row[i-1]!=="."){
        let explicit:Ty[]=[];
        if(next==="::"&&row[i+2]==="<"){
          const stop=angle(row,i+2);
          for(const part of parts(row.slice(i+3,stop)))explicit.push(this.normalize(this.type(part),s.bindings));
          i=stop;
        }
        let value:GenericExpr;
        if(def){
          let variant="";
          if(row[i+1]==="::")variant=row[i+=2];
          const group=this.g.nodes.has(row[i+1])?row[++i]:"";
          value=this.construct(def,variant,group,explicit,s,expected);
        }else{
          const args=this.args(row[++i],s);
          value=this.call(fn!,explicit,args,expected);
        }
        for(const x of value.code)out.push(x);
        ty??=value.ty;
        continue;
      }
      const v=s.vars.get(t);if(v&&!(v instanceof Ty))throw TypeError("local");
      if(v&&next==="."&&row[i+3]?.startsWith("(")){
        const trait=this.traitObject(v);
        if(trait){
          const symbol=this.virtualTable(trait).helpers.get(row[i+2]);
          if(!symbol||this.g.body(row[i+3]).length)throw TypeError("E0599 dyn method");
          out.push(symbol,this.node("(",[t,",",s.dynIndex.get(t)!]));
          ty??=new Ty("i32");
          i+=3;
          continue;
        }
        const value=this.invoke(t,row[i+2],this.g.body(row[i+3]),s);
        out.push(this.node("(",value.code));
        i+=3;
        ty??=value.ty;
        continue;
      }
      if(v&&next==="."){
        const item=this.defs.get(v.identText);
        const field=item?.fields.get(row[i+2]);
        if(item&&field)ty??=this.normalize(field,item.gen.env(v.args));
      }
      if(v)ty??=v;
      if(t==="true"||t==="false")ty??=new Ty("bool");
      if(/^\d/.test(t)){
        const suffix=t.replace(/^[0-9_]+/, "");
        ty??=suffix?new Ty(String(suffix)):expected??new Ty("i32");
      }
      const body=this.g.nodes.get(t);
      if(body){
        const args=this.args(t,s);
        if(t.startsWith("[")){
          const element=args[0].ty;
          for(const e of args)new TypeRelation().relate(element,e.ty);
          ty??=new Ty("[]",[element,new Ty(String(args.length))]);
        }else ty??=args[0]?.ty;
        out.push(this.node(t[0],this.values(args)));
      }else out.push(s.bindings.get(t)?.identText??t);
    }
    return new GenericExpr(out,ty??unit);
  }
  // Fuse the producer's two constructor branches with a while-let consumer.
  // The condition and state updates remain inside the runtime loop.
  whileLet(head:Tokens,body:Tokens,s:GenericScope){
    const eq=head.indexOf("=");
    if(eq!==6||head[3]!=="::"||head[eq+2]!==".")throw SyntaxError("while let pattern");
    const receiver=head[eq+1],method=head[eq+3];
    const next=this.invoke(receiver,method,this.g.body(String(head.at(eq+4))),s);
    const t=next.ty,row=next.code,item=this.defs.get(t.identText);
    if(!item||head[2]!==t.identText||row[0]!=="if")throw TypeError("E0308 iterator result");
    const then=row.length-3;
    if(row[then+1]!=="else"||then<2)throw SyntaxError("expected two producer branches");
    const some=this.g.body(String(row.at(then))),none=this.g.body(String(row.at(then+2)));
    const start=some.lastIndexOf(";")+1;
    const variant=head[4],payload=item.variants.get(variant);
    if(some[start]!==head[2]||some[start+1]!=="::"||some[start+2]!==variant||
        none.length!==3||none[0]!==head[2]||none[1]!=="::"||none[2]===variant||
        item.variants.get(none[2])?.length!==0||payload?.length!==1)throw SyntaxError("expected payload and unit variants");
    const inner=this.child(s),binding=this.g.body(String(head.at(5)));
    if(binding.length!==1)throw SyntaxError("while let binding");
    const content=this.normalize(payload[0],item.gen.env(t.args));
    // Producer temporaries must not shadow bindings in the consumer.
    const names=new Map<string,string>();
    for(let i=0;i<start;i++)if(some[i]==="let")names.set(some[i+1],this.fresh());
    const init=this.replace(some.slice(0,start),names);
    const value=this.replace(this.g.body(String(some.at(start+3))),names);
    const steps=init.slice();
    steps.push("let",binding[0],":",this.concrete(content),"=");
    for(const v of value)steps.push(v);
    steps.push(";");
    inner.vars.set(binding[0],content);
    for(const v of this.block(body,inner))steps.push(v);
    return row.slice(1,then).concat([this.node("{",steps)]);
  }
  child(s:GenericScope){
    const inner=new GenericScope(s.bindings,s.returnType);
    for(const key of s.vars.keys())inner.vars.set(key,s.vars.get(key)!);
    for(const k of s.mutable)inner.mutable.add(k);
    for(const k of s.closures.keys())inner.closures.set(k,s.closures.get(k)!);
    for(const k of s.borrowed)inner.borrowed.add(k);
    return inner;
  }
  findCaptures(row:Tokens,s:GenericScope,params:Env,c:Closure){
    for(let i=0;i<row.length;i++){
      const token=row[i],body=this.g.nodes.get(token);
      if(body)this.findCaptures(body,s,params,c);
      else if(row[i-1]!=="."&&s.vars.has(token)&&!params.has(token))c.record(token,i);
    }
  }
  closure(name:string,rhs:Tokens,s:GenericScope,out:Tokens){
    const move=rhs[0]==="move",bar=move?1:0;
    const end=rhs[bar]==="||"?bar:rhs.indexOf("|",bar+1);
    if(end<0)throw SyntaxError("closure parameters");
    const params=new Map<string,Ty>();
    for(const p of parts(rhs.slice(bar+1,end))){
      params.set(p[0],p[1]===":"?this.type(p.slice(2)):new Ty("i32"));
    }
    let body=rhs.slice(end+1),result:Ty|undefined;
    if(body[0]==="->"){
      result=this.type(body.slice(1,-1));
      body=body.slice(-1);
    }
    if(body[0]?.startsWith("{"))body=this.g.body(body[0]);
    if(body.includes(";")||body.includes("="))throw SyntaxError("expected a read-only closure expression");
    const inner=this.child(s);
    for(const k of params.keys())inner.vars.set(k,params.get(k)!);
    const expr=this.expr(body,inner,result);
    if(result)new TypeRelation().relate(result,expr.ty);
    const symbol=this.fresh();
    const closure=new Closure(symbol,move?CaptureBy.Value:CaptureBy.Ref,expr.ty);
    this.findCaptures(body,s,params,closure);
    for(const k of closure.info.keys()){
      const t=s.vars.get(k)!;
      if(!/^(bool|[iu](8|16|32|size))$/.test(t.identText))throw TypeError("expected scalar capture");
      params.set(k,t);
      const info=closure.info.get(k)!;
      if(info.capture_kind===UpvarCapture.ByValue){
        const snapshot=this.fresh();
        out.push("let",snapshot,"=",k,";");
        closure.values.push(snapshot);
      }else{
        s.borrowed.add(k);
        closure.values.push(k);
      }
    }
    const item=new GenericItem("fn",symbol,new Generics([],expr.ty),body,params);
    this.schedule(symbol,item,s.bindings,expr.ty);
    s.closures.set(name,closure);
  }
  block(row:Tokens,s:GenericScope){
    const out:Tokens=[];
    for(let i=0;i<row.length;){
      if(row[i]==="while"&&row[i+1]==="let"){
        const stop=brace(row,i);
        const loop=this.whileLet(row.slice(i,stop),this.g.body(String(row.at(stop))),s);
        out.push("while");
        for(const token of loop)out.push(token);
        i=stop+1;
        continue;
      }
      const end=row.indexOf(";",i);
      const st=row.slice(i,end<0?row.length:end);
      i=end<0?row.length:end+1;
      if(st[0]==="let"){
        // The lexer joins >=, but a type argument list consumes only >.
        const joint=st.indexOf(">=");
        if(joint>0&&st.includes(":")&&(st.indexOf("=")<0||joint<st.indexOf("=")))st.splice(joint,1,">","=");
        const mut=st[1]==="mut",name=st[mut?2:1],eq=st.indexOf("="),colon=st.indexOf(":");
        if(["|","||","move"].includes(st[eq+1])){
          this.closure(name,st.slice(eq+1),s,out);
          continue;
        }
        const expected=colon>=0&&colon<eq?this.normalize(this.type(st.slice(colon+1,eq)),s.bindings):undefined;
        const value=this.expr(st.slice(eq+1),s,expected);
        if(expected)new TypeRelation().relate(expected,value.ty);
        s.vars.set(name,value.ty);
        if(mut)s.mutable.add(name);
        out.push("let");
        if(mut)out.push("mut");
        out.push(name);
        if(expected)out.push(":",this.concrete(expected));
        out.push("=");
        for(const t of value.code)out.push(t);
      }else{
        if(s.borrowed.has(st[0])&&["=","+=","-="].includes(st[1]))throw TypeError("E0506 "+st[0]);
        const expr=this.expr(st,s,end<0?s.returnType:undefined);
        for(const t of expr.code)out.push(t);
      }
      if(end>=0)out.push(";");
    }
    return out;
  }
  def_id(key:string){return this.instances.get(key)!.item.identText;}
  def_path_str(name:string){return name;}
  items_of_instance(key:string){
    this.used=[];
    const instance=this.instances.get(key);
    if(!(instance instanceof GenericInstance))throw Error("unknown instance");
    const item=instance.item,s=instance.lexical;
    if(!(item instanceof GenericItem)||!(s instanceof GenericScope))throw Error("invalid instance");
    const params:Tokens[]=[];
    for(const k of item.params.keys()){const t=item.params.get(k);
      if(!(t instanceof Ty))throw TypeError("type");
      const ty=this.normalize(t,s.bindings);
      if(this.traitObject(ty)){
        const index=this.fresh();
        s.dynIndex.set(k,index);
        params.push([k,":","i32"],[index,":","usize"]);
      }else params.push([k,":",this.concrete(ty)]);
      s.vars.set(k,ty);
    }
    const body=this.block(item.body,s);
    this.output.push("fn",instance.symbol,this.node("(",join(params)));
    if(s.returnType.identText!=="()")this.output.push("->",this.concrete(s.returnType));
    this.output.push(this.node("{",body));
    return this.used;
  }
  run(){
    this.read(this.g.root);
    const entry=this.fns.get("main")!;
    this.schedule("main",entry,new Map<string,Ty>(),unit);
    collect_items_root(this,new MonoItem("main","main"),new SharedState(),new Limit());
    this.g.root=[];for(const t of this.output)this.g.root.push(String(t));
  }
}
