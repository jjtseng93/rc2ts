import {parts,top} from "./fragment";
import {indent} from "./record-code";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {PairValues} from "./pair-values";
import type {Row} from "./item-syntax";
import type {Notes} from "./enum-lookup";

function statement(v:PairValues,r:Row){
  if(shape(r,"return")){need(v.writable,"expected a value");return "return;";}
  if(r[0]==="let"){
    const assign=top(r,"="),mut=r[1]==="mut",name=r[mut?2:1],rhs=r.slice(assign+1);
    if(name==="("){
      const values=parts(rhs.slice(1,-1));
      need(!mut&&rhs[0]==="("&&groupEnd(rhs,0)===rhs.length&&values.length===2,"pair destructuring");
      const terms=values.map(x=>v.require(x,"set"));
      return `let ${v.pair(r.slice(1,assign),"set")} = [${terms.join(", ")}];`;
    }
    need(assign===(mut?3:2),"expected local");
    const borrow=shape(rhs,"&mut self.0"),value=v.read(borrow?rhs.slice(2):rhs);
    need(!borrow||v.writable,"immutable borrow");
    need(value.kind!=="vector"||borrow||shape(rhs,"Vec::new()"),"unverified vector alias");
    v.bind(name,value.kind,mut||!!borrow);
    return `let ${name} = ${value.code};`;
  }
  if(shape(r.slice(0,6),"drop(@id.drain(")&&shape(r.slice(-2),"))")){
    const base=v.read([r[2]]),range=parts(r.slice(6,-2),"..");
    need(base.kind==="vector"&&base.mutable&&range.length===2,"unsupported drain");
    return `${base.code}.drain(${range.map(x=>v.require(x,"index")).join(", ")});`;
  }
  const name=r[0],lhs=v.vars.get(name);
  need(lhs?.mutable,"expected mutable pair binding "+name);
  if(lhs.kind==="vector"){
    if(r[1]==="["){
      const end=groupEnd(r,1);
      need(r[end]==="=","expected index assignment");
      return `${name}.set(${v.require(r.slice(2,end-1),"index")}, ${v.require(r.slice(end+1),"pair")});`;
    }
    need(r[1]==="."&&r[3]==="("&&groupEnd(r,3)===r.length,"expected vector method");
    const args=parts(r.slice(4,-1));
    if(r[2]==="push"&&args.length===1)return `${name}.push(${v.require(args[0],"pair")});`;
    need(r[2]==="insert"&&args.length===2,"unsupported vector method");
    return `${name}.insert(${v.require(args[0],"index")}, ${v.require(args[1],"pair")});`;
  }
  if(lhs.kind==="index"&&shape(r,"@i += 1"))return name+" += 1;";
  need(lhs.kind==="element"&&r[1]==="=","unsupported pair assignment");
  return name+" = "+v.require(r.slice(2),"element")+";";
}

// Convert repeated get() to a borrowed suffix scan only for a proven
// induction variable: the final statement must advance it by one, and
// earlier statements cannot touch the index or change the source vector.
function scan(v:PairValues,source:Row,index:Row,body:Row){
  const inc=index.at(-1)!;
  need((shape(index,"@i")||shape(index,"@first + @i"))&&v.vars.get(inc)?.mutable&&
    shape(body.slice(-5),"@inc += 1;",{inc}),"unverified scan index");
  const prefix=body.slice(0,-5);
  need(index.every(n=>n==="+"||!prefix.includes(n))&&!prefix.includes(source[0])&&
    !prefix.includes("return")&&!prefix.includes("while")&&!prefix.includes("for"),"unstable pair scan");
}

export function pairBlock(v:PairValues,row:Row,at:number,notes:Notes,tail=false):string{
  const lines:Row=[];
  for(let i=0;i<row.length;){
    lines.push(...notes(at+i+1));
    const keyword=row[i];
    if(!["if","while","for"].includes(keyword)){
      const end=top(row,";",i);
      if(end===row.length){
        const last=shape(row.slice(i),"Self(@result)");
        need(last&&tail&&!v.writable,"unsupported pair method result");
        lines.push(`return new ${v.set}(this.${v.param}, ${v.require([last.result],"vector")});`);
        tail=false;
      }else lines.push(statement(v,row.slice(i,end)));
      i=end+1;
      continue;
    }
    const open=top(row,"{",i+1),end=groupEnd(row,open),head=row.slice(i+1,open),body=row.slice(open+1,end-1);
    const inner=v.fork(),chain=head[0]==="let";
    if(chain){
      const pat=shape(head.slice(0,11),"let Some(&(@x,@y)) =");
      const and=top(head,"&&"),get=head.indexOf("get",11);
      need(pat&&get>12&&head[get-1]==="."&&head[get+1]==="("&&groupEnd(head,get+1)===and,"expected pair let chain");
      const source=head.slice(11,get-1),index=head.slice(get+2,and-1);
      const vector=v.require(source,"vector"),idx=v.require(index,"index");
      const pair=inner.pair(head.slice(4,9)),cond=inner.require(head.slice(and+1),"flag");
      if(keyword==="while"){
        scan(v,source,index,body);
        lines.push(`for (let ${pair} of ${vector}.iter(${idx})) {`,`    if (!${cond}) break;`);
      }else{
        need(keyword==="if"&&!row.slice(end).some(t=>t===pat.x||t===pat.y),"escaping pattern binding");
        lines.push(`let ${pair} = ${vector}.get(${idx});`,`if (${pat.x} && ${pat.y} && ${cond}) {`);
      }
    }else if(keyword==="for"){
      need(shape(head.slice(0,7),"&(@x,@y) in")&&shape(head.slice(-4),".iter()"),"expected pair iteration");
      const source=head.slice(7,-4),vector=v.require(source,"vector");
      need(!v.read(source).mutable,"cannot mutate borrowed pair vector");
      lines.push(`for (let ${inner.pair(head.slice(1,6))} of ${vector}.iter()) {`);
    }else{
      need(keyword==="if","unsupported pair loop");
      lines.push(`if (${v.require(head,"flag")}) {`);
    }
    lines.push(indent(pairBlock(inner,body,at+open+1,notes)));
    i=end;
    if(row[i]==="else"){
      const close=groupEnd(row,i+1);
      need(keyword==="if"&&row[i+1]==="{","unsupported alternative");
      lines.push("} else {",indent(pairBlock(v.fork(),row.slice(i+2,close-1),at+i+2,notes)));
      i=close;
    }
    lines.push("}");
  }
  need(!tail,"missing return value");
  lines.push(...notes(at+row.length+1));
  return lines.join("\n");
}
