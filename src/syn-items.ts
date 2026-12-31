// Lower item parsers and transformations from ordinary declarations. Each
// Parse impl consumes a complete input at parse_macro_input! boundaries.
// Mutable visits operate on the resolved field, never on textual captures.
import type {Expr,Statement} from "./body-syntax";
import {parts,type Row} from "./item-syntax";
import {shape} from "./record-repetitions";
import {cases,ItemModel} from "./syn-items-api";
import {brace,ItemValues,stream} from "./syn-item-values";
import {renderModel} from "./syn-model";
import {expectKind,type Env,type Value,value} from "./syn-model-types";
import {block,path,requireLocal} from "./syn-model-values";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

const unit="()";
class ItemBody extends ItemValues {
  private parses=false;
  override emit(){
    const {args,fn,name,owner,result}=this.handler,env:Env=new Map();
    const params=args.map(a=>{
      need(!env.has(a.name)&&!this.m.names.has(a.name),"shadowed syntax parameter");
      const code=this.local(env,a.name,{...a,code:a.name},a.mutable);
      return code+": "+this.m.type(a.kind);
    });
    const signature=name+"("+params.join(", ")+"): "+this.m.type(result);
    let body=this.sequence(fn.body!,env,result);
    if(this.parses){
      need(!owner&&result===stream,"parse_macro_input! outside procedural macro");
      body="return "+this.api("macro")+"(parse_macro_input => "+brace(body)+");";
    }
    for(const id of this.localNames)
      need(!this.m.api.imports.has(id)&&!this.m.names.has(id)&&id!=="parse_macro_input","shadowed item runtime "+id);
    return (owner?"export ":"")+"function "+signature+" "+brace(body);
  }
  private binding(s:Extract<Statement,{kind:"let"}>,env:Env,rows:Statement[],index:number){
    need(!s.otherwise,"unsupported syn let-else");
    const {pattern:p,value:e}=s;
    if(!e){
      need(!s.annotation&&p.length===1&&this.handler.parser,"unsupported delayed syntax binding");
      this.local(env,p[0],value("pending",""));
      return "";
    }
    if(e.kind==="macro"&&path(e.path)==="parse_macro_input"){
      this.m.api.check("parse_macro_input");
      const arg=shape(e.input,"@input as @kind"),k=arg?.kind,fields=k&&this.m.records.get(k);
      need(k&&fields&&arg&&this.m.parsers.has(k)&&!s.annotation&&p[0]===k&&p[1]==="{"&&p.at(-1)==="}",
        "invalid input destructuring");
      const input=expectKind(requireLocal(env,arg.input),stream),rest=new Map(fields);
      const targets=parts(p.slice(2,-1)).map(slot=>{
        const key=slot[0],kind=rest.get(key);
        need(kind&&rest.delete(key)&&(slot.length===1||slot.length===3&&slot[1]===":"),"invalid parsed field "+key);
        const id=this.local(env,slot.at(-1)!,value(kind,""));
        return key===id?key:key+": "+id;
      });
      need(!rest.size,"incomplete input destructuring");
      this.parses=true;
      return "let { "+targets.join(", ")+" } = "+k+".parse(parse_macro_input("+input+"));";
    }
    need(p.length===1||p.length===2&&p[0]==="mut","invalid syntax binding");
    const id=p.at(-1)!;
    if(e.kind==="macro"&&path(e.path)==="braced"){
      need(p.length===1&&!s.annotation&&this.handler.parser,"unexpected braced!");
      this.m.api.check("braced");
      const q=shape(e.input,"@target in @parent");
      need(q,"invalid brace input");
      const target=env.get(q.target),parent=expectKind(requireLocal(env,q.parent),"ParseStream");
      need(target?.kind==="pending","missing delayed group binding");
      target.kind="ParseStream";
      // The brace token cannot be mistaken for the delimited cursor.
      if(id!=="_")env.delete(id);
      return "let "+target.code+" = "+this.api("braced")+"("+parent+");";
    }
    const hint=s.annotation?.join("")??this.inferred(rows,index,id);
    const v=this.expr(e,env,hint);
    if(hint&&hint!=="Vec<_>")expectKind(v,hint);
    else if(hint)need(v.kind.startsWith("Vec<"),"expected vector inference");
    if(id==="_")return v.code+";";
    need(v.kind!==unit,"void item binding");
    const key=this.local(env,id,v,p[0]==="mut");
    const note=s.annotation&&hint!=="Vec<_>"||v.code==="[]"?": "+this.m.type(v.kind):"";
    return "let "+key+note+" = "+v.code+";";
  }
  private sequence(rows:Statement[],env:Env,result:string):string{
    const lines:Row=[];
    let complete=result===unit;
    for(const [index,s] of rows.entries()){
      need(!s.attrs.length&&s.kind!=="item","unsupported item statement");
      if(s.kind==="let"){
        const text=this.binding(s,env,rows,index);
        if(text)lines.push(text);
        continue;
      }
      const tail=!s.semi&&index===rows.length-1;
      lines.push(this.visit(s.value,env,tail?result:unit,s.semi));
      if(tail)complete=true;
    }
    need(complete&&![...env.values()].some(v=>v.kind==="pending"),"incomplete syntax block");
    return lines.join("\n");
  }
  protected closure(e:Expr,env:Env,expected:string){
    return value(expected,this.visit(e,env,expected));
  }
  private visit(e:Expr,env:Env,expected:string,discard=false):string{
    if(e.kind==="block")return this.sequence(block(e),new Map(env),expected);
    if(e.kind==="loop"){
      need(expected===unit&&!e.label&&e.input,"unsupported item loop");
      const input=this.expr(e.input,env),nested=new Map(env);
      let clause:string;
      if(e.op==="while"){
        need(this.handler.parser,"unsupported parser loop");
        clause="while ("+expectKind(input,"bool")+")";
      }else{
        const pair=e.pattern&&shape(e.pattern,"(@index,@value)");
        need(e.op==="for"&&pair&&pair.index!==pair.value,"unsupported item visit");
        const idx=this.local(nested,pair.index,value("usize",""));
        const item=this.local(nested,pair.value,{kind:"FnArg",code:"",borrow:"mut"},true);
        clause="for (let ["+idx+", "+item+"] of "+expectKind(input,"Enumerate<&mut FnArg>")+")";
      }
      return clause+" "+brace(this.visit(e.body,nested,unit));
    }
    if(e.kind==="if"){
      need(expected===unit||e.no,"missing syntax else");
      const test=expectKind(this.expr(e.test,env),"bool");
      return "if ("+test+") "+brace(this.visit(e.yes,new Map(env),expected))+
        (e.no?" else "+brace(this.visit(e.no,new Map(env),expected)):"");
    }
    if(e.kind==="match"){
      const v=this.expr(e.value,env),remaining=new Map(cases.get(v.kind)),arms:Row=[];
      need(remaining.size&&v.kind!=="TraitItem"&&/^[\p{ID_Start}_][.\p{ID_Continue}]*$/u.test(v.code),"invalid item match");
      let fallback=false;
      for(const arm of e.arms){
        need(!arm.guard&&!arm.attrs.length&&!fallback,"invalid match branch");
        const inner=new Map(env),p=arm.pattern;
        let label="default:",decl="";
        if(p.length===1&&p[0]==="_")fallback=true;
        else{
          const pat=shape(p,"@kind::@tag(@binding)")??shape(p,"syn::@kind::@tag(@binding)");
          need(pat&&pat.kind===v.kind,"mismatched syntax pattern");
          this.m.api.check((p[0]==="syn"?"syn::":"")+pat.kind);
          const kind=remaining.get(pat.tag);
          need(kind&&remaining.delete(pat.tag),"unsupported syn variant "+pat.tag);
          label="case "+this.api(v.kind)+"."+pat.tag+":";
          if(pat.binding!=="_"){
            const id=this.local(inner,pat.binding,{kind,code:"",borrow:v.borrow},v.mutable);
            let target=v.code;
            if(v.kind==="FnArg")target="FnArg."+pat.tag.toLowerCase()+"("+v.code+")";
            if(v.kind==="Pat")target=this.api("asIdent")+"("+v.code+")";
            if(pat.tag==="Verbatim")target+=".stream";
            decl="let "+id+" = "+target+";\n";
          }
        }
        const body=this.visit(arm.body,inner,expected);
        arms.push(label+" "+brace(decl+body+(expected===unit?"\nbreak;":"")));
      }
      need(fallback||v.kind==="FnArg"&&!remaining.size,"incomplete item match");
      return "switch ("+v.code+".tag) "+brace(arms.join("\n"));
    }
    if(e.kind==="macro"&&path(e.path)==="unimplemented"&&!e.input.length){
      this.m.standard("unimplemented");
      return "throw new Error(\"not implemented\");";
    }
    const v=this.expr(e,env,expected);
    if(discard)return v.code+";";
    return (expected===unit?"":"return ")+expectKind(v,expected)+";";
  }
}

export function syntaxItems(source:string,tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!tokens.includes("ParseStream")||!tokens.includes("parse_macro_input")||
    !tokens.includes("ImplItem")||!tokens.includes("quote"))return;
  const m=new ItemModel(resolver.recordIndex(),source,tokens);
  return renderModel(m,resolver,"@rc2ts/syn-items",h=>new ItemBody(m,h).emit(),true);
}
