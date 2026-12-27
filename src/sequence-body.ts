import {ident} from "./byte-scans";
import {outside,parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent} from "./record-code";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {bind,candidate,ensure,local,option,read,requireType,slice,symbols,variable,words,type Env,type Locals,type Signature} from "./sequence-expr";

// Consume a zip of two fresh scalar slices only when both rests are
// immediately assigned back to their owners and no aliases can escape.
function zipped(row:Row,vars:Locals){
  const z=shape(row,"while let Some(((@u,@ur),(@v,@vr)))=@x.@left().zip(@y.@right())&&@v==@u{@y=@vr;@x=@ur;}");
  ensure(z&&["split_first","split_last"].includes(z.left)&&z.left===z.right&&z.x!==z.y);
  const names=[z.u,z.ur,z.v,z.vr];
  ensure(new Set(names).size===4&&names.every(n=>!vars.has(variable(n))));
  const x=local(vars,z.x,"scalars"),y=local(vars,z.y,"scalars");
  ensure(x.mutable&&y.mutable);
  const end=z.left.slice(6);
  return [
    "while ("+x.code+".len() && "+y.code+".len()) {",
    "    const "+z.u+" = "+x.code+"."+end+"(), "+z.v+" = "+y.code+"."+end+"();",
    "    if ("+z.v+" !== "+z.u+") break;",
    "    "+y.code+"."+z.right+"();",
    "    "+x.code+"."+z.left+"();",
    "}",
  ].join("\n");
}

// Fuse the iterator pipeline when its only observable result is a minimum.
// Iterators are lazy. Invoke the comparison once per subsequent Some and
// retain the first value on equal keys.
function minimum(row:Row,env:Env,vars:Locals){
  const c=new MethodSyntax(row),seq=local(vars,ident(c),slice);
  c.need(".","iter","(",")",".","map","(","|");
  const s=ident(c);bind(vars,s,"Symbol");c.need("|","(",s,",");
  const end=outside(c.rest(),")"),expr=requireType(read(env,vars,c.rest().slice(0,end)),candidate);
  const d=new MethodSyntax(c.rest().slice(end));
  d.need(")",")",".","filter_map","(","|","(",s,",");
  const r=ident(d);bind(vars,r,"Symbol");
  d.need(")","|",r,".","map","(","|",r,"|","(",s,",",r,")",")",")",".","min_by","(","|","(");
  function pair(){
    const left=bind(vars,ident(d),"Symbol");d.need(",");
    const right=bind(vars,ident(d),"Symbol");d.need(")");
    return [left,right];
  }
  const [s1,r1]=pair();d.need(",","(");const [s2,r2]=pair();
  d.need("|","{");
  function key(){
    d.need("let");
    const id=ident(d);d.need("=");
    const tokens:Row=[];while(d.peek()!==";")tokens.push(d.take());d.need(";");
    const code=requireType(read(env,vars,tokens),"usize");
    return [bind(vars,id,"usize"),code];
  }
  const [a,x]=key(),[b,y]=key();
  d.need(a,".","cmp","(","&",b,")","}",")",".","map","(","|","(","_",",",r,")","|",r,")");d.done();
  env.helpers.add("None");
  return [
    "let "+s1+": Option<Symbol> = None, "+r1+": Option<Symbol> = None;",
    "for (const "+s+" of "+seq.code+") {",
    "    const "+r+" = "+expr+";",
    "    if ("+r+" === None) continue;",
    "    const "+s2+" = "+s+", "+r2+" = "+r+";",
    "    if ("+s1+" !== None && "+r1+" !== None) {",
    "        const "+a+" = "+x+";",
    "        const "+b+" = "+y+";",
    "        if ("+a+" <= "+b+") continue;",
    "    }",
    "    "+s1+" = "+s2+";",
    "    "+r1+" = "+r2+";",
    "}",
    "return "+r1+";",
  ].join("\n");
}

function fold(row:Row,env:Env,vars:Locals){
  const c=new MethodSyntax(row),seq=local(vars,ident(c),slice);
  c.need(".","iter","(",")",".","fold","(","None",",","|");
  const acc=bind(vars,ident(c),candidate);c.need(",");
  const x=bind(vars,ident(c),"Symbol");c.need("|","{","if");
  const at=outside(c.rest(),"{"),cond=requireType(read(env,vars,c.rest().slice(0,at)),"bool");
  const d=new MethodSyntax(c.rest().slice(at));
  d.need("{","Some","(","*",x,")","}","else","{",acc,"}","}",")");d.done();
  env.helpers.add("None");env.helpers.add("Some");
  return [
    "let "+acc+": Option<Symbol> = None;",
    "for (const "+x+" of "+seq.code+") {",
    "    if ("+cond+") "+acc+" = Some("+x+");",
    "}",
    "return "+acc+";",
  ].join("\n");
}

export function sequenceBody(raw:Row,fn:Signature,env:Env){
  const row:Row=[],comments=new Map<number,Row>();
  for(const t of raw){
    if(!t.startsWith("//")){row.push(t);continue;}
    const list=comments.get(row.length)??[];list.push(t);comments.set(row.length,list);
  }
  const params:Locals=new Map();
  for(const [id,kind] of fn.args)bind(params,id,kind);
  function block(begin:number,end:number,vars:Locals,tail=false){
    const lines:Row=[];
    function note(from:number,to:number){
      for(let k=from;k<to;k++)if(comments.has(k))lines.push(...comments.get(k)!);
    }
    const expr=(r:Row)=>read(env,vars,r);
    const condition=(r:Row)=>requireType(expr(r),"bool");
    const result=(r:Row)=>{
      const value=expr(r);
      if(value.kind==="None"&&[option,candidate].includes(fn.result))return value.code;
      return requireType(value,fn.result);
    };
    const nested=(open:number,close:number,scope=new Map(vars))=>"{\n"+indent(block(open+1,close-1,scope))+"\n}";
    let returned=false;
    for(let i=begin;i<end;){
      const head=row[i];
      if(head==="while"||head==="for"||head==="if"){
        const open=outside(row,"{",i),close=groupEnd(row,open);
        ensure(close<=end);note(i,open+1);
        if(head==="while"){
          lines.push(zipped(row.slice(i,close),vars));note(open+1,close);
        }else if(head==="for"){
          const name=row[i+1],child=new Map(vars);
          ensure(row[i+2]==="in");
          const range=row.slice(i+3,open);
          if(range.length===1){
            const list=local(vars,range[0],slice);
            lines.push("for (const "+bind(child,name,"Symbol")+" of "+list.code+") "+nested(open,close,child));
          }else{
            ensure(/^\d+$/.test(range[0])&&range[1]===".."&&range[2]==="="&&shape(range.slice(3),"@s.len()"));
            const limit=requireType(expr(range.slice(3)),"usize");
            ensure(local(vars,range[3],"scalars")&&!row.slice(open,close).includes("split_first")&&!row.slice(open,close).includes("split_last"));
            bind(child,name,"usize");
            lines.push("for (let "+name+" = "+Number(range[0])+"; "+name+" <= "+limit+"; "+name+"++) "+nested(open,close,child));
          }
        }else if(row[i+1]==="let"){
          const c=new MethodSyntax(row.slice(i+2,open));
          c.need("Some","(");
          const id=ident(c),child=new Map(vars);bind(child,id,"Symbol");
          c.need(")","=");
          const list=local(vars,ident(c),slice);
          c.need(".","iter","(",")",".","find","(","|",id,"|");
          ensure(c.rest().at(-1)===")"&&shape(row.slice(open+1,close-1),"return Some(*@id);",{id})&&fn.result===candidate);
          const test=requireType(read(env,child,c.rest().slice(0,-1)),"bool");
          lines.push("for (const "+id+" of "+list.code+") {\n    if ("+test+") return Some("+id+");\n}");
          env.helpers.add("Some");note(open+1,close);
        }else{
          let code="if ("+condition(row.slice(i+1,open))+") "+nested(open,close);
          if(row[close]==="else"){
            const last=groupEnd(row,close+1);ensure(last<=end);
            code+=" else "+nested(close+1,last);i=last;lines.push(code);continue;
          }
          lines.push(code);
        }
        i=close;continue;
      }
      if(head==="match"){
        const start=outside(row,"{",i+1),second=groupEnd(row,start)+1,last=groupEnd(row,second);
        const open=last,endMatch=groupEnd(row,open);
        ensure(row[i+1]==="if"&&row[second-1]==="else"&&endMatch<=end);
        note(i,open+1);
        const selection=requireType(expr(row.slice(i+1,last)),option);
        const c=new MethodSyntax(row.slice(open+1,endMatch-1));
        c.need("Some","(","0",")","=>","return");
        const zero:Row=[];while(c.peek()!==",")zero.push(c.take());
        c.need(",","Some","(");
        const child=new Map(vars),name=bind(child,ident(c),"usize");c.need(")","=>");
        const at=endMatch-1-c.rest().length,stop=groupEnd(row,at);
        c.group("{");c.need("None","=>","{","}");c.done();
        env.helpers.add("None");
        lines.push("const "+name+" = "+selection+";","if ("+name+" === 0) return "+result(zero)+";",
          "if ("+name+" !== None) "+nested(at,stop,child));
        i=endMatch;continue;
      }
      const semi=outside(row,";",i),line=row.slice(i,Math.min(end,semi));
      note(i,Math.min(end,semi+1));i=semi+1;
      if(semi>=end){
        ensure(tail);returned=true;
        if(fn.result===candidate&&line.includes("min_by"))lines.push(minimum(line,env,vars));
        else if(fn.result===candidate&&line.includes("fold"))lines.push(fold(line,env,vars));
        else lines.push("return "+result(line)+";");
      }else if(head==="let"){
        const mutable=line[1]==="mut",start=mutable?2:1,key=variable(line[start]),eq=outside(line,"=");
        ensure(eq===start+1||line.slice(start+1,eq).join("")===":Vec<&str>");
        const rhs=line.slice(eq+1),fallible=rhs.at(-1)==="?",v=expr(fallible?rhs.slice(0,-1):rhs);
        if(eq!==start+1)ensure(v.kind===words);
        if(fallible)ensure(v.kind===option&&fn.result===option);
        const kind=fallible?"usize":v.kind==="None"?candidate:v.kind;
        const old=vars.get(key),code=old?"$"+old.code:key;
        if(old)ensure(!old.mutable&&["str",option,"usize"].includes(old.kind));
        const hint=v.kind==="None"?": "+candidate:v.kind===symbols||v.kind===words?": "+kind:"";
        if(v.kind==="None")env.helpers.add("Symbol");
        if(v.kind===symbols||v.kind===words)env.helpers.add("Vec");
        vars.set(key,{kind,code,mutable});
        const writable=mutable&&![words,symbols].includes(kind);
        lines.push((writable?"let ":"const ")+code+hint+" = "+v.code+";");
        if(fallible){env.helpers.add("None");lines.push("if ("+code+" === None) return None;");}
      }else if(head==="return")lines.push("return "+result(line.slice(1))+";");
      else if(head==="debug_assert"){
        ensure(line[1]==="!"&&line[2]==="("&&groupEnd(line,2)===line.length);
        const test=condition(line.slice(3,-1));
        if(env.debug){env.helpers.add("debug_assert");lines.push("debug_assert("+test+");");}
      }else if(head==="mem"){
        const pair=shape(line,"mem::swap(&mut @a,&mut @b)");ensure(pair&&pair.a!==pair.b);
        const a=local(vars,pair.a,"scalars"),b=local(vars,pair.b,"scalars");ensure(a.mutable&&b.mutable);
        lines.push("const $tmp = "+a.code+"; "+a.code+" = "+b.code+"; "+b.code+" = $tmp;");
      }else if(head==="["){
        const close=groupEnd(line,0);
        ensure(line[close]==="="&&line[close+1]==="["&&groupEnd(line,close+1)===line.length);
        const names=(r:Row)=>parts(r).map(p=>{
          ensure(p.length===1);const v=local(vars,p[0],"row");ensure(v.mutable);return v.code;
        });
        const lhs=names(line.slice(1,close-1)),rhs=names(line.slice(close+2,-1));
        ensure(new Set(lhs).size===lhs.length&&lhs.slice().sort().join()===rhs.slice().sort().join());
        lines.push("["+lhs.join(", ")+"] = ["+rhs.join(", ")+"];");
      }else{
        const v=local(vars,head);ensure(v.mutable);
        if(line[1]==="."){
          if(v.kind===words&&shape(line.slice(1),".sort_unstable()"))lines.push(v.code+".sort();");
          else if(v.kind===symbols&&shape(line.slice(1),".clear()"))lines.push(v.code+".length = 0;");
          else{
            ensure(v.kind===symbols&&line[2]==="push"&&line[3]==="("&&groupEnd(line,3)===line.length);
            lines.push(v.code+".push("+requireType(expr(line.slice(4,-1)),"Symbol")+");");
          }
        }else{
          const eq=outside(line,"="),lhs=expr(line.slice(0,eq));
          ensure(eq===1||v.kind==="row"&&line[1]==="[");
          lines.push(lhs.code+" = "+requireType(expr(line.slice(eq+1)),lhs.kind)+";");
        }
      }
    }
    note(end,end+1);ensure(!tail||returned);return lines.join("\n");
  }
  return block(0,row.length,params,true);
}
