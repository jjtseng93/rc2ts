// Render expression-valued branches by passing the result destination
// into their arms. Only the selected arm is evaluated.
import {collectInput,unescapeCall} from "./scalar-input";
import {matchArms,parts,top} from "./fragment";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {groupEnd} from "./rust";
import {branch,condition} from "./scalar-pattern";
import {scalar,type ScanEnv} from "./scalar-values";
import {need} from "./traversal-model";

export function indent(text:string){return text.split("\n").map(s=>s?"    "+s:"").join("\n");}
function braced(body:string){return body?"{\n"+indent(body)+"\n}":"{}";}
function controlEnd(t:Row){
  let i=groupEnd(t,top(t,"{"));
  if(t[0]==="if"&&t[i]==="else")i=t[i+1]==="if"?i+1+controlEnd(t.slice(i+1)):groupEnd(t,i+1);
  return i;
}
export function blocks(input:ScanEnv,body:Row,tail:string,pair:boolean){
  let index=0;
  function control(e:ScanEnv,t:Row,dest:string,exit:string):string{
    const start=top(t,"{"),end=groupEnd(t,start),args=t.slice(1,start),inner=t.slice(start+1,end-1);
    if(t[0]==="loop"){
      need(!args.length&&end===t.length,"loop syntax");
      return "for (;;) "+braced(block(branch(e),inner,"",dest));
    }
    if(t[0]==="match"){
      need(end===t.length,"match syntax");
      const values=args[0]==="("?parts(args.slice(1,-1)):[args];
      const rows:Row=[],locals=values.map(value=>{
        if(value.length===1||value.length===3&&value[1]===".")return scalar(e,value);
        const id="$"+index++;
        rows.push("let "+id+" = "+scalar(e,value)+";");
        return id;
      });
      const branches:Row=[];
      let fallback=false;
      for(const {pattern:p,value} of matchArms(inner)){
        need(!fallback,"unreachable match arm");
        const guard=top(p,"if"),q=p.slice(0,guard),test=condition(e,index++);
        if(q.join("")!=="_"){
          const ps=values.length===1?[q]:parts(q.slice(1,-1));
          need(ps.length===values.length,"pattern arity");
          for(const [i,v] of ps.entries())test.pattern(v,locals[i]);
        }
        if(guard<p.length)test.guard(p.slice(guard+1));
        const c=test.result();
        need(!c.prefix.length,"match guard temporary");
        const statements=[...c.bindings,block(c.env,value[0]==="{"?value.slice(1,-1):value,dest,exit)];
        fallback=!c.test;
        branches.push((fallback?"":"if ("+c.test+") ")+braced(statements.filter(Boolean).join("\n")));
      }
      if(!fallback)branches.push('{ throw Error("non-exhaustive match"); }');
      return [...rows,branches.join(" else ")].join("\n");
    }
    const test=condition(e,index++);
    test.check(args);
    const c=test.result(),result=block(c.env,inner,dest,exit);
    if(t[0]==="while"){
      need(end===t.length&&!dest,"while syntax");
      return "for (;;) "+braced([...c.prefix,"if (!("+c.test+")) break;",...c.bindings,result].join("\n"));
    }
    need(t[0]==="if","condition");
    let main="if ("+c.test+") "+braced([...c.bindings,result].join("\n"));
    if(end<t.length){
      need(t[end]==="else","else keyword");
      const other=t.slice(end+1);
      if(other[0]==="if"){
        const next=control(e,other,dest,exit);
        main+=" else "+(next.startsWith("if (")?next:braced(next));
      }else{
        need(other[0]==="{"&&groupEnd(other,0)===other.length,"else block");
        main+=" else "+braced(block(branch(e),other.slice(1,-1),dest,exit));
      }
    }else need(!dest,"missing else");
    const statement=[...c.prefix,main].join("\n");
    return c.prefix.some(line=>!line.startsWith("let $"))?braced(statement):statement;
  }
  function value(e:ScanEnv,row:Row,dest:string,exit:string):string{
    if(["if","match","loop"].includes(row[0]))return control(e,row,dest,exit);
    if(row[0]==="{"&&groupEnd(row,0)===row.length)return braced(block(branch(e),row.slice(1,-1),dest,exit));
    if(dest==="return triple"){
      need(row[0]==="("&&groupEnd(row,0)===row.length,"triple result");
      const fields=parts(row.slice(1,-1));
      need(fields.length===3,"triple size");
      return dest+"("+fields.map((f,i)=>i===2&&f.join("")==="vec![]"?"empty()":scalar(e,f)).join(", ")+");";
    }
    if(dest.startsWith("[")&&row[0]==="("&&groupEnd(row,0)===row.length){
      const names=dest.slice(1,dest.indexOf("]")).split(", "),fields=parts(row.slice(1,-1));
      need(fields.length===names.length&&fields.every(f=>!f.some(t=>names.includes(t))),"independent pair");
      return fields.map((f,i)=>names[i]+" = "+scalar(e,f)+";").join("\n");
    }
    if(pair&&dest==="return "&&row[0]==="Some"&&row[2]==="("){
      need(groupEnd(row,1)===row.length&&groupEnd(row,2)===row.length-1,"pair");
      const fields=parts(row.slice(3,-2));need(fields.length===2,"pair length");
      return dest+"Some({r: "+scalar(e,fields[0])+", idx: "+scalar(e,fields[1])+"});";
    }
    return dest+scalar(e,row)+";";
  }
  function block(e:ScanEnv,t:Row,dest:string,exit:string):string{
    const out:Row=[];
    for(let i=0;i<t.length;){
      if(t[i]===";"){i++;continue;}
      if(["if","match","while","loop"].includes(t[i])){
        const end=i+controlEnd(t.slice(i));
        out.push(control(e,t.slice(i,end),end===t.length?dest:"",exit));i=end;continue;
      }
      const end=top(t,";",i),row=t.slice(i,end),result=end===t.length?dest:"",eq=top(row,"=");
      i=end+1;
      if(row[0]==="rustc_literal_escaper")out.push(unescapeCall(e,row));
      else if(row[0]==="return")out.push(row.length===1?"return;":value(e,row.slice(1),"return ",exit));
      else if(row[0]==="break"){
        need(row.length===1?!exit:!!exit,"break arity");
        if(exit)out.push(value(e,row.slice(1),exit,""));
        out.push("break;");
      }else if(row[0]==="let"){
        const colon=top(row,":"),lhs=row.slice(row[1]==="mut"?2:1,Math.min(colon,eq)),rhs=row.slice(eq+1);
        need(eq<row.length&&end<t.length,"let binding");
        if(lhs[0]==="Some"){
          const j=top(rhs,"else"),test=condition(e,index++);
          need(rhs[j+1]==="{"&&groupEnd(rhs,j+1)===rhs.length,"let else");
          test.check(["let",...lhs,"=",...rhs.slice(0,j)]);
          const c=test.result();
          out.push(...c.prefix,"if (!("+c.test+")) "+braced(block(branch(e),rhs.slice(j+2,-1),"",exit)),...c.bindings);
          e=c.env;continue;
        }
        const tuple=lhs[0]==="("&&groupEnd(lhs,0)===lhs.length;
        const names=(tuple?parts(lhs.slice(1,-1)):[lhs]).map(n=>{if(n[0]==="mut")n=n.slice(1);need(n.length===1,"local name");return typeName(n[0]);});
        const name=names[0],target=tuple?"["+names.join(", ")+"]":name;
        if(row.slice(colon+1,eq).join("")==="Vec<(Range<usize>,usize,char)>"){
          out.push(collectInput(e,rhs,name));
        }else if(tuple&&rhs.join("")==="(true,vec![])"){
          need(names.length===2,"vec binding");
          out.push("let "+name+" = true;","let "+names[1]+" = empty();");
        }else if(tuple&&names.length===3&&rhs.includes("unescape_str")){
          const members=names.map((k,i)=>["a","b","c"][i]+": "+k);
          out.push("let { "+members.join(", ")+" } = (() => "+braced(value(e,rhs,"return triple",""))+")();");
        }else if(rhs[2]==="unwrap_or_else"&&rhs[0]===name){
          need(e.aliases.has(name)&&!tuple&&rhs.slice(1,6).join("")===".unwrap_or_else(||{"&&groupEnd(rhs,5)===rhs.length-1,"optional fallback");
          out.push("if ("+name+" === None) "+braced(block(branch(e),rhs.slice(6,-2),name+" = ",exit)));
        }else if(tuple&&["overflowing_mul","overflowing_add"].includes(rhs[2])){
          need(names.length===2&&rhs[1]==="."&&rhs[3]==="("&&groupEnd(rhs,3)===rhs.length,"overflowing u16");
          const op=rhs[2]==="overflowing_mul"?" * ":" + ";
          out.push((e.aliases.has(name)?"":"let ")+name+" = "+scalar(e,[rhs[0]])+op+scalar(e,rhs.slice(4,-1))+";",
            "let "+names[1]+" = "+name+" > 0xffff;",name+" &= 0xffff;");
        }else if(["if","match","loop","{"].includes(rhs[0])){
          const type=colon<eq?row.slice(colon+1,eq).join(""):"";
          need(!type||type==="(usize,usize)"&&names.length===2,"local type");
          const tagged=rhs.find((k,i)=>rhs[i+1]==="::"&&e.variants.get(rhs[i+2])?.type===k&&!e.variants.get(rhs[i+2])?.numeric);
          out.push("let "+names.map(n=>n+(type?": usize":!tuple&&tagged?": "+tagged:"")).join(", ")+";",
            value(e,rhs,target+" = ",exit));
        }else{
          const ty=colon<eq?row.slice(colon+1,eq).join(""):"";
          need(!ty||ty==="u16","scalar type");
          out.push(value(e,rhs,"let "+target+(ty?": "+ty:"")+" = ",exit));
        }
        for(const k of names)e.aliases.set(k,k);
      }else if(eq<row.length){
        const add=row[eq-1]==="+";
        out.push(value(e,row.slice(eq+1),scalar(e,row.slice(0,add?eq-1:eq))+(add?" += ":" = "),exit));
      }else out.push(value(e,row,result,exit));
    }
    return out.join("\n");
  }
  return block(branch(input),body,tail,"");
}
