import {functionHeader,outside,parameter,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {lineExpression,name,optional,pair,type LineEnv} from "./line-expr";
import {ensure,local,requireType,value,type Locals,type Signature} from "./sequence-expr";

export function lineFunction(input:Row,parent:LineEnv,pub=false){
  const env:LineEnv={...parent,fn:new Map(parent.fn)};
  const row:Row=[],comments=new Map<number,Row>();
  for(const t of input){
    if(!t.startsWith("//")){row.push(t);continue;}
    const list=comments.get(row.length)??[];list.push(t);comments.set(row.length,list);
  }
  const h=functionHeader(row,0);
  ensure(h&&!h.generics.length&&!h.predicates.length&&groupEnd(row,h.body)===row.length);
  function type(r:Row){
    const s=r.join("");
    if(env.enums.has(s))return s;
    const k=s==="&[&str]"?"Lines":s==="&str"?"str":s==="Option<(usize,usize)>"?pair:
      s==="Option<String>"?optional:s;
    ensure(["Symbol","Lines","str","bool","usize",pair,optional].includes(k));
    for(const id of k.match(/\w+/g)??[])if(id!=="string")env.imports.add(id);
    return k;
  }
  const id=name(h.name),fn:Signature={args:new Map(),result:type(h.result),public:pub};
  ensure(!parent.fn.has(id));parent.fn.set(id,fn);
  const initial:Locals=new Map();
  for(const p of h.params){
    const q=parameter(p);ensure(q&&!q.mutable&&!initial.has(q.name));
    const k=type(q.type);initial.set(name(q.name),value(k,q.name));fn.args.set(q.name,k);
  }
  function block(start:number,end:number,vars:Locals,tail=false,loop=false,exclude=new Set<string>()){
    const lines:Row=[];
    let returned=false;
    function note(a:number,b:number){
      for(let k=a;k<b;k++)if(comments.has(k))lines.push(...comments.get(k)!);
    }
    function put(id:string,kind:string,mutable=false){
      name(id);ensure(!exclude.has(id));exclude.add(id);vars.set(id,{kind,code:id,mutable});
    }
    const expr=(r:Row)=>lineExpression(env,vars,r);
    const cond=(r:Row)=>requireType(expr(r),"bool");
    function result(r:Row){
      if(r[0]==="Some"&&groupEnd(r,1)===r.length&&fn.result===optional){
        const v=expr(r.slice(2,-1));ensure(v.kind==="first");
        return v.code;
      }
      const v=expr(r);
      if(v.kind==="None"&&[pair,optional].includes(fn.result))return v.code;
      return requireType(v,fn.result);
    }
    const braces=(s:string)=>"{\n"+indent(s)+"\n}";
    function branch(at:number):[string,number]{
      const head=row[at],open=outside(row,"{",at),close=groupEnd(row,open);
      ensure(close<=end);note(at,open+1);
      const r=row.slice(at+1,open),child=new Map(vars);
      let code="";
      if(head==="for"){
        const e=shape(r,"(@index,@ch) in @line.chars().enumerate()");
        if(e){
          const line=local(vars,e.line,"Line");
          ensure(e.index!==e.ch&&!vars.has(name(e.index))&&!vars.has(name(e.ch))&&!row.slice(open,close).includes("continue"));
          child.set(e.index,value("usize",e.index));child.set(e.ch,value("char",e.ch));
          const s=block(open+1,close-1,child,false,true);
          code="let "+e.index+" = 0;\nfor (const "+e.ch+" of "+line.code+".text) "+braces(s+"\n"+e.index+"++;");
        }else{
          const p=shape(r,"@id in @seq")??shape(r,"@id in @seq.iter_mut()");
          ensure(p&&!vars.has(name(p.id)));
          const seq=local(vars,p.seq,"Lines"),mut=r.length>3;
          ensure(!mut||seq.mutable);
          child.set(p.id,{code:p.id,kind:"Line",mutable:mut});
          code="for (const "+p.id+" of "+seq.code+(mut?".iter_mut()":".items")+") "+braces(block(open+1,close-1,child,false,true));
        }
      }else if(head==="if"&&r[0]==="let"){
        const cap=shape(r.slice(0,6),"let Some(@id)=");ensure(cap&&!vars.has(name(cap.id)));
        child.set(cap.id,value("str",cap.id));
        code="const "+cap.id+" = "+requireType(expr(r.slice(6)),optional)+";\nif ("+cap.id+" !== None) "+
          braces(block(open+1,close-1,child,false,loop));
      }else code=head+" ("+cond(r)+") "+braces(block(open+1,close-1,child,false,loop||head==="while"));
      if(row[close]!=="else")return [code,close];
      ensure(head==="if");
      if(row[close+1]==="if"){
        const [next,last]=branch(close+1);return [code+" else "+next,last];
      }
      ensure(row[close+1]==="{");
      const last=groupEnd(row,close+1);ensure(last<=end);
      return [code+" else "+braces(block(close+2,last-1,new Map(vars),false,loop)),last];
    }
    for(let i=start;i<end;){
      const head=row[i];ensure(!returned);
      if(head==="fn"){
        const nested=functionHeader(row,i);ensure(nested&&tail);
        const last=groupEnd(row,nested.body),tokens:Row=[];
        for(let k=i;k<last;k++)tokens.push(...comments.get(k)??[],row[k]);
        lines.push(lineFunction(tokens,env));i=last;continue;
      }
      if(head==="while"||head==="for"||head==="if"&&(!tail||groupEnd(row,outside(row,"{",i))<end&&row[groupEnd(row,outside(row,"{",i))]!=="else")){
        const [code,last]=branch(i);lines.push(code);i=last;continue;
      }
      const semi=outside(row,";",i);
      if(semi>=end){
        note(i,end);ensure(tail);lines.push("return "+result(row.slice(i,end))+";");returned=true;break;
      }
      const r=row.slice(i,semi);
      if(head==="let"&&r[3]==="match"){
        // A rebinding through a two-arm exhaustive match. Only one arm
        // narrows the borrowed slice, the other returns it unchanged.
        const a=shape(r.slice(0,10),"let @seq=match @kind{@type::@variant=>");
        ensure(a&&r[10]==="{"&&env.enums.get(a.type)?.size===2&&env.enums.get(a.type)?.has(a.variant));
        const close=groupEnd(r,10),other=shape(r.slice(close),"@type::@second=>@seq,}",{type:a.type,seq:a.seq});
        ensure(other&&a.variant!==other.second&&env.enums.get(a.type)?.has(other.second));
        const s=local(vars,a.seq,"Lines").code,k=local(vars,a.kind,a.type).code;
        const range=shape(r.slice(close-8,close-1),"&@seq[@i..@j]",{seq:a.seq});ensure(range);
        const child=new Map(vars);note(i,i+11);
        const body=block(i+11,i+close-8,child);
        const from=local(child,range.i,"usize"),to=local(child,range.j,"usize");
        lines.push("if ("+k+" == "+a.type+"."+a.variant+") "+braces(body+"\n"+s+" = "+s+".slice("+from.code+", "+to.code+");"));
        note(i+close-7,semi);
      }else if(head==="let"&&r[3]==="if"){
        const open=outside(r,"{"),close=groupEnd(r,open);
        const a=shape(r.slice(0,14),"let @s=if let Some((@i,@j))=");
        ensure(a&&local(vars,a.s,"Lines").mutable&&a.i!==a.j&&!vars.has(name(a.i))&&!vars.has(name(a.j)));
        ensure(shape(r.slice(close-9),"&mut @s[@i..@j]}else{&mut @s}",a));
        const v=requireType(expr(r.slice(14,open)),pair),child=new Map(vars);
        child.set(a.i,value("usize",a.i));child.set(a.j,value("usize",a.j));
        note(i,i+open+1);
        const body=block(i+open+1,i+close-9,child);
        lines.push("const $pair = "+v+";","if ($pair !== None) "+braces("const ["+a.i+", "+a.j+"] = $pair;\n"+body+"\n"+
          a.s+" = "+a.s+".slice("+a.i+", "+a.j+");"));
        note(i+close-8,semi);
      }else{
        note(i,semi);
        if(head==="let"){
          const mut=r[1]==="mut",k=mut?2:1;ensure(r[k+1]==="=");
          const v=expr(r.slice(k+2));put(r[k],v.kind,mut);
          lines.push((mut?"let ":"const ")+r[k]+" = "+v.code+";");
        }else if(head==="return"){
          lines.push("return "+result(r.slice(1))+";");returned=true;
        }else if(head==="break"){
          ensure(loop&&r.length===1);lines.push("break;");returned=true;
        }else if(head==="*"){
          const target=local(vars,r[1],"Line");ensure(r[2]==="="&&target.mutable);
          lines.push(target.code+".set("+requireType(expr(r.slice(3)),"str")+");");
        }else{
          const target=local(vars,head);ensure(target.mutable&&["usize","bool"].includes(target.kind));
          const op=r.slice(1,3).join("");
          if(op==="+="||op==="-=")ensure(target.kind==="usize");else ensure(r[1]==="=");
          const assign=op==="+="||op==="-="?op:"=";
          lines.push(target.code+" "+assign+" "+requireType(expr(r.slice(1+assign.length)),target.kind)+";");
        }
      }
      i=semi+1;
    }
    ensure(!tail||returned);note(end,end+1);return lines.join("\n");
  }
  const args=[...fn.args].map(([k,t])=>k+": "+t);
  return (pub?"export ":"")+"function "+id+"("+args.join(", ")+"): "+fn.result+" {\n"+
    indent(block(h.body+1,row.length-1,initial,true,false,new Set(initial.keys())))+"\n}";
}
