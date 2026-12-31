import type {Expr,Statement} from "./body-syntax";
import {parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {expectKind,generic,type Env,type Value,value} from "./syn-model-types";
import {bind,block,itemType,ModelValues,path} from "./syn-model-values";
import {need} from "./traversal-model";

type Output=(v:Value)=>string;
const brace=(s:string)=>"{\n"+indent(s)+"\n}";
function tupleNames(p:Row){
  const pair=shape(p,"(@a,@b)")??shape(p,"(mut @a,@b)");
  if(pair)return [pair.a,pair.b];
  need(p.length===1||p.length===2&&p[0]==="mut","unsupported syntax pattern");
  return [typeName(p.at(-1)!)];
}
function split(v:Value,count:number){
  if(count===1)return [v.kind];
  need(v.kind.startsWith("(")&&v.kind.endsWith(")"),"missing tuple result");
  const fields=v.kind.slice(1,-1).split(",");
  need(fields.length===count&&fields.every(k=>k.length),"unmatched tuple type");
  return fields;
}
function assignment(names:Row){return names.length===1?names[0]:"["+names.join(", ")+"]";}
export class ModelBody extends ModelValues {
  private temporary=0;
  private switchDepth=-1;
  // A parse() result without turbofish can be constrained by a returned
  // record's field, including a field with a different binding name.
  protected inferred(statements:Statement[],i:number,key:string){
    const tail=statements.at(-1);
    if(!this.handler.parser||tail?.kind!=="expr"||tail.value.kind!=="call"||
       tail.value.callee.kind!=="path"||path(tail.value.callee.path)!=="Ok")return;
    const record=tail.value.args[0];
    if(record?.kind!=="struct")return;
    const fields=this.m.records.get(path(record.path));
    if(!fields||statements.slice(i+1,-1).some(s=>s.kind==="let"&&s.pattern.includes(key)))return;
    const kinds=new Set<string>();
    for(const f of record.fields){
      const id=f.value?f.value.kind==="path"&&path(f.value.path):f.name;
      const t=fields.get(f.name);
      if(id===key&&t)kinds.add(t);
    }
    need(kinds.size<=1,"conflicting inference on "+key);
    return [...kinds][0];
  }
  emit(){
    const {fn,owner,name,parser,args,result}=this.handler;
    const env:Env=new Map();
    if(fn.receiver&&owner)env.set("self",{kind:owner,code:"this",mutable:fn.receiver.kind==="mut"});
    const params=args.map(a=>{
      need(!env.has(a.name)&&!this.m.names.has(a.name),"shadowed parser parameter");
      env.set(a.name,{kind:a.kind,code:a.name,mutable:a.borrow==="mut",borrow:a.borrow});
      return a.name+": "+this.m.type(a.kind);
    });
    const header=name+"("+params.join(", ")+"): "+this.m.type(result);
    const body=this.statements(fn.body!,env,0,result==="()"?undefined:v=>"return "+expectKind(v,result)+";");
    const prefix=owner?this.m.variants.has(owner)||this.m.byValue(owner)?"export function ":fn.receiver?"":"static ":"function ";
    return prefix+header+" "+brace(body);
  }
  private statements(rows:Statement[],env:Env,depth:number,out?:Output){
    const lines:Row=[];
    let complete=false;
    for(const [i,s] of rows.entries()){
      need(!s.attrs.length&&s.kind!=="item"&&!complete,"unsupported syntax statement");
      if(s.kind==="let"){
        need(!s.otherwise,"unexpected syntax let-else");
        const names=tupleNames(s.pattern);
        if(!s.value){
          need(!s.annotation&&s.pattern.length===1,"unsupported late binding");
          const id=bind(env,names[0],value("pending",""));
          continue;
        }
        const hint=s.annotation?.join("")??this.inferred(rows,i,names[0]);
        const mut=s.pattern.includes("mut");
        if(s.value.kind==="match"||s.value.kind==="if"&&s.value.test.kind==="bind"){
          const before=new Map(env);
          let kinds:Row=[],declared:Row=[];
          const assign:Output=v=>{
            if(!kinds.length){
              kinds=split(v,names.length);
              declared=kinds.map((kind,i)=>bind(env,names[i],value(kind,""),mut&&i===0));
            }
            if(hint)expectKind(v,hint);
            need(split(v,names.length).every((k,j)=>k===kinds[j]),"inconsistent branch results");
            return assignment(declared)+" = "+v.code+";";
          };
          const body=this.control(s.value,before,depth,assign,hint);
          need(kinds.length,"unresolved branch assignment");
          lines.push("let "+declared.map((n,j)=>n+": "+this.m.type(kinds[j])).join(", ")+";",body);
          continue;
        }
        const v=this.expr(s.value,env,hint);
        need(v.kind!=="()","void syntax initializer");
        if(hint)expectKind(v,hint);
        const kinds=split(v,names.length);
        const codes=names.map((n,j)=>bind(env,n,{...v,kind:kinds[j]},mut&&j===0));
        const note=s.annotation||this.m.variants.has(v.kind)?": "+this.m.type(v.kind):"";
        const lhs=v.kind==="(TokenStream,Vec<syn::Error>)"&&codes.length===2?
          "{ "+["output","errors"].map((k,j)=>codes[j]===k?k:k+": "+codes[j]).join(", ")+" }":assignment(codes);
        lines.push("let "+lhs+note+" = "+v.code+";");
        continue;
      }
      const e=s.value;
      const target=!s.semi&&i===rows.length-1?out:undefined;
      if(e.kind==="loop"){
        need(!target&&e.op==="for"&&e.pattern?.length===1&&e.input&&!e.label,"invalid syntax iteration");
        const list=this.expr(e.input,env),kind=itemType(list.kind),inner=new Map(env);
        need(kind,"expected iterable syntax");
        const id=bind(inner,e.pattern[0],value(kind,""));
        const source=list.code+(list.sequence?".iter()":"");
        lines.push("for (const "+id+" of "+source+") "+brace(this.statements(block(e.body),inner,depth+1)));
      }else if(e.kind==="jump"){
        need(!e.label,"unsupported labeled syntax jump");
        if(e.op==="return"){
          need(e.value,"missing syntax result");
          lines.push("return "+expectKind(this.expr(e.value,env),this.handler.result)+";");
        }else{
          need(depth&&!e.value&&(e.op==="break"&&this.switchDepth<depth||e.op==="continue"),"invalid syntax loop control");
          lines.push(e.op+";");
        }
        complete=true;
      }else if(e.kind==="if"||e.kind==="match"){
        lines.push(this.control(e,env,depth,target));
        complete=!!target;
      }else{
        const v=this.expr(e,env);
        lines.push(target?target(v):(s.semi&&e.kind==="call"?v.code:expectKind(v,"()"))+";");
        complete=!!target;
      }
    }
    need(!out||complete,"missing branch result");
    for(const v of env.values())need(v.kind!=="pending","incomplete syntax buffer");
    return lines.join("\n");
  }
  private arm(e:Expr,env:Env,depth:number,out?:Output){
    const rows:Statement[]=e.kind==="block"?block(e):[{kind:"expr",attrs:[],value:e,semi:false,at:e.at,end:e.end}];
    return this.statements(rows,new Map(env),depth,out);
  }
  private condition(test:Expr,env:Env,success:(inner:Env)=>string,no?:string):string{
    if(test.kind==="binary"&&test.op==="&&"){
      need(no===undefined,"unsupported negative let chain");
      return this.condition(test.lhs,env,inner=>this.condition(test.rhs,inner,success));
    }
    let pre="",condition="";
    const inner=new Map(env);
    if(test.kind==="bind"){
      const item=this.expr(test.value,env);
      const optional=generic(item.kind,"Option");
      let kind:string,pattern:string;
      if(optional){kind=optional;pattern="Some(@name)";this.m.standard("Some");}
      else if(item.kind==="ParsedBody"){kind="LitStr";pattern="Ok(@name)";this.m.standard("Ok");}
      else{
        need(item.kind==="Lit","unsupported conditional pattern");
        kind="LitStr";pattern="Lit::Str(@name)";
        this.m.api.check("Lit");
      }
      const p=shape(test.pattern,pattern);
      need(p,"invalid syntax conditional pattern");
      const id=bind(inner,p.name,value(kind,""));
      pre="let "+id+" = "+item.code+";\n";condition=id+" !== null";
    }else condition=expectKind(this.expr(test,env),"bool");
    return pre+"if ("+condition+") "+brace(success(inner))+(no===undefined?"":" else "+brace(no));
  }
  private control(e:Extract<Expr,{kind:"match"|"if"}>,env:Env,depth:number,out?:Output,hint?:string){
    if(e.kind==="if"){
      need(!out||e.no,"expected an alternative");
      return this.condition(e.test,env,inner=>this.arm(e.yes,inner,depth,out),e.no&&this.arm(e.no,env,depth,out));
    }
    need(e.arms.length>0&&e.arms.every(a=>!a.guard&&!a.attrs.length),"unexpected syntax match arm");
    const input=this.expr(e.value,env,hint);
    const parsed=generic(input.kind,"Parsed");
    if(parsed||input.kind==="EnvResult"){
      this.m.standard("Ok");this.m.standard("Err");
      need(e.arms.length===2,"invalid result match");
      const ok=e.arms.find(a=>a.pattern[0]==="Ok"),err=e.arms.find(a=>a.pattern[0]==="Err");
      need(ok&&err,"missing result case");
      const local=e.value.kind==="path"&&env.has(path(e.value.path));
      const id=local?input.code:"$result"+this.temporary++,prefix=local?"":"let "+id+" = "+input.code+";\n";
      const emit=(arm:typeof ok,tag:string,kind:string,field:string)=>{
        const p=shape(arm.pattern,tag+"(@id)");
        need(p,"unsupported result pattern");
        const inner=new Map(env);inner.set(p.id,value(kind,id+"."+field));
        return brace(this.arm(arm.body,inner,depth,out));
      };
      return prefix+"if ("+id+".ok) "+emit(ok,"Ok",parsed??"String","value")+
        " else "+emit(err,"Err",parsed?"syn::Error":"VarError","error");
    }
    const expression=input.kind==="Expr",variants=this.m.variants.get(input.kind);
    need(expression||variants,"unresolved syntax match");
    const pending=new Set(variants?.keys()),cases:Row=[];
    const simple=e.value.kind==="path"||e.value.kind==="unary"&&e.value.value.kind==="path";
    const id=expression&&simple?input.code:"$v"+this.temporary++;
    let wildcard=false;
    for(const arm of e.arms){
      need(!wildcard,"unreachable pattern");
      const inner=new Map(env),labels:Row=[];
      const alternatives:Row[]=[[]];
      for(const t of arm.pattern){
        if(t==="|")alternatives.push([]);
        else alternatives.at(-1)!.push(t);
      }
      for(const p of alternatives){
        if(p.join("")==="_"){
          need(alternatives.length===1,"invalid wildcard");labels.push("default:");wildcard=true;
          continue;
        }
        const tag=p[2];
        need(p[0]===input.kind&&p[1]==="::"&&!!tag,"unexpected syntax constructor");
        const types=expression?(tag==="Lit"?["ExprLit"]:tag==="Macro"?["ExprMacro"]:undefined):variants?.get(tag);
        need(types&&(expression||pending.delete(tag)),"unexpected syntax variant "+tag);
        labels.push("case "+JSON.stringify(tag)+":");
        if(!types.length){need(p.length===3,"unexpected payload");continue;}
        need(p[3]==="("&&p.at(-1)===")","missing payload");
        const slots=parts(p.slice(4,-1));
        if(slots.length===1&&slots[0].join("")==="..")continue;
        need(slots.length===types.length,"payload arity mismatch");
        for(const [i,slot] of slots.entries()){
          need(slot.length===1,"complex syntax binding");
          if(slot[0]==="_")continue;
          need(alternatives.length===1,"binding in disjunction");
          inner.set(typeName(slot[0]),value(types[i],id+(expression?"":i===0?".a":".b")));
        }
      }
      const previous=this.switchDepth;
      this.switchDepth=depth;
      const body=this.arm(arm.body,inner,depth,out);
      this.switchDepth=previous;
      const last=arm.body.kind==="block"?arm.body.statements.at(-1):undefined;
      const jump=arm.body.kind==="jump"||last?.kind==="expr"&&last.value.kind==="jump";
      cases.push(labels.join("\n")+" "+brace(body+(jump?"":"\nbreak;")));
    }
    need(wildcard||!expression&&!pending.size,"nonexhaustive syntax match");
    const prefix=expression?(simple?"":"let "+id+" = "+input.code+";\n"):
      "let "+id+" = "+this.api("match")+"("+input.code+");\n";
    return prefix+"switch ("+id+(expression?".kind":".tag")+") "+brace(cases.join("\n"));
  }
}
