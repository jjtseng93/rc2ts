import {parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import {bindingParts,forParts,outside,statements} from "./visitor-syntax";
import {WalkExpressions} from "./walk-expr";
import {show,ty,value,type Env,type Type} from "./walk-types";

export class WalkBody extends WalkExpressions {
  readonly methods=new Map<string,string>();
  readonly active=new Set<string>();
  private loop(head:Row,body:Row,env:Env){
    const locals=new Map(env),{pattern,value:rhs}=forParts(head),end=outside(rhs,"as");
    if(end<rhs.length)need(shape(rhs.slice(end),"as &[_]"),"unsupported iteration cast");
    const list=rhs.slice(0,end),method=list.at(-4)==="."&&list.at(-2)==="("&&list.at(-1)===")"?list.at(-3):undefined;
    const base=this.expr(list.slice(0,method?-4:undefined),env),storage=this.sequence(base.t);
    let code=base.code,k:string;
    if(method){
      need(storage.name===this.w.a.vector,"invalid indexed iteration");
      const index=show(storage.args[0]);
      if(method==="iter_enumerated"){
        const pair=shape(pattern,"(@key,@item)");
        need(pair,"expected enumerated elements");
        const id=this.bind(locals,pair.key,value(pair.key,storage.args[0]));
        locals.get(pair.key)!.code=id+" as "+index;
        k="["+id+", "+this.bind(locals,pair.item,value(pair.item,storage.args[1]))+"]";
        code+=".entries()";
      }else{
        need(method==="indices"&&pattern.length===1,"unknown iterator "+method);
        k=this.bind(locals,pattern[0],value(pattern[0],storage.args[0]));
        locals.get(pattern[0])!.range=code;
        return "for (let "+k+" = 0 as "+index+"; "+k+" < "+code+".length; "+k+" = ("+k+" + 1) as "+index+") {\n"+indent(this.emit(body,locals))+"\n}";
      }
    }else{
      need(pattern.length===1,"expected element binding");
      k=this.bind(locals,pattern[0],value(pattern[0],storage.args.at(-1)!));
      if(storage.name==="Vec")code+=".iter()";
    }
    return "for (const "+k+" of "+code+") {\n"+indent(this.emit(body,locals))+"\n}";
  }
  emit(row:Row,env:Env):string{
    const lines:Row=[];
    for(const {kind,head,block,otherwise} of statements(row)){
      need(!otherwise,"unexpected visitor alternative");
      if(kind==="let"){
        const {pattern,value:rhs}=bindingParts(head),v=this.expr(rhs,env);
        if(pattern.length===1){
          const name=this.bind(env,pattern[0],v);
          const annotation=this.roles.get(v.t.name)==="context"?": "+show(v.t):"";
          lines.push("let "+name+annotation+" = "+v.code+";");
        }else lines.push(this.letPattern(pattern,v,env));
      }else if(kind==="for")lines.push(this.loop(head,block!,env));
      else if(kind==="match"){
        const v=this.expr(head,env);
        lines.push(this.match(block!,v,env,(body,locals)=>this.emit(body,locals)));
      }else if(kind==="if"){
        const {pattern,value:rhs}=bindingParts(head),v=this.expr(rhs,env),locals=new Map(env);
        const {conditions,path,locals:added}=this.unpacked(pattern,v),inside:Row=[];
        need(path.join("")==="Some","unsupported visitor condition");
        inside.push(...this.bindings(added,locals,new Set(),true));
        inside.push(this.emit(block!,locals));
        lines.push("if ("+conditions.join(" && ")+") {\n"+indent(inside.join("\n"))+"\n}");
      }else if(kind==="expression"){
        const inc=shape(head,"@n += 1");
        if(inc){
          const v=env.get(inc.n);
          need(v?.t.name==="usize","invalid counter");lines.push(v.code+" += 1;");
        }else lines.push(this.expr(head,env,ty("void")).code+";");
      }else throw SyntaxError("unsupported visitor statement");
    }
    return lines.join("\n");
  }
  visit(k:string){
    if(this.w.base.code.has(k)||this.methods.has(k))return;
    const fn=this.w.items.get(k);
    need(fn?.body&&fn.receiver==="mut"&&!fn.decl.attrs.length&&!fn.generics.length&&!fn.result.length&&!fn.predicates.length&&!this.active.has(k),"invalid default "+k);
    this.active.add(k);
    const env:Env=new Map();
    const params=fn.params.map(p=>{
      const t=this.type(p.type);
      if(p.name!=="_")env.set(p.name,value(p.name,t));
      this.calls.add(t.name);
      return p.name+": "+show(t);
    });
    if(k==="visit_assign"){
      need(params.length===3,"unexpected assign operands");
      params.push("_assign: {lhs:"+show(this.type(fn.params[0].type))+",rvalue:"+show(this.type(fn.params[1].type))+"}");
    }
    let body=k===this.w.forward?this.w.expanded:fn.body;
    let wildcard:string|undefined;
    if(body[0]==="use"){
      const end=body.indexOf(";"),path=body.slice(1,end-2).filter(t=>t!=="::"),b=this.scope.find(path);
      need(b?.kind==="enum"&&body[end-1]==="*","unsupported block import");
      this.wildcards.add(wildcard=b.name);body=body.slice(end+1);
    }
    // Keep a single receiver for all arms of a match, including
    // callbacks made through overridden visitor methods.
    const receiver=body.includes("match")&&body.includes("self");
    if(receiver)env.set("self",value("self",ty("Self")));
    let code:string;
    try{code=(receiver?"const self = this;\n":"")+this.emit(body,env);}
    catch(e){if(e instanceof SyntaxError)throw SyntaxError(k+": "+e.message);throw e;}
    if(wildcard)this.wildcards.delete(wildcard);
    this.methods.set(k,typeName(k)+"("+params.join(", ")+") {"+(code?"\n"+indent(code)+"\n":"")+"}");
    this.active.delete(k);
  }
}
