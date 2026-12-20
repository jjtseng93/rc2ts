// Group only disjoint unit cases. A guarded row must still have an
// explicit fallback, including the original panic for unsupported inputs.
import {parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {matchRows,shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {decodeRustString} from "./unescape";

export function characters(row:Row){
  if(row[0]!=="&"||row[1]!=="["||groupEnd(row,1)!==row.length)
    throw SyntaxError("expected a borrowed character slice");
  const values=parts(row.slice(2,-1),true).map(item=>{
    const literal=item[0];
    if(item.length!==1||!literal.startsWith("'")||!literal.endsWith("'"))
      throw SyntaxError("expected character literal");
    const value=decodeRustString(literal.slice(1,-1));
    if(Array.from(value).length!==1||!value.isWellFormed())throw SyntaxError("invalid character");
    return JSON.stringify(value);
  });
  return "["+values.join(", ")+"]";
}

type Table={cases:Map<string,string>;otherwise?:string;failure?:string};
export type ChoiceInput={
  keys:string[];named:boolean;arch:string;variants:Set<string>;
  params:string[];body:Row;value:(row:Row)=>string;panic:boolean;
};
export function choiceRows({keys,named,arch,variants,params,body,value,panic}:ChoiceInput){
  const pair=body[1]==="("&&shape(body.slice(1,6),"(self, @arg)",{arg:params[0]});
  const arms=matchRows(body,pair?6:2);
  if(!arms||!pair&&body[1]!=="self")throw SyntaxError("expected a class match");
  const groups=new Map<string,Table>();
  // One Rust OR pattern can guard a whole slice shared by several keys.
  const alternatives=new Map<Row,string[]>(),shared=new Map<string,string[]>();
  function variant(id:string){
    if(!variants.has(id))throw SyntaxError("unknown "+arch+" variant "+id);
    return arch+"."+id;
  }
  function insert(key:string,expr:Row,test?:string){
    if(!keys.includes(key))throw SyntaxError("unknown class "+key);
    let group=groups.get(key);
    if(!group)groups.set(key,group={cases:new Map()});
    if(group.otherwise!==undefined||group.failure!==undefined||test&&group.cases.has(test))
      throw SyntaxError("duplicate case "+key);
    if(expr[0]==="if"){
      const start=expr.indexOf("{"),cond=expr.slice(1,start);
      const when=shape(cond,"@arg == @arch::@id",{arg:params[0],arch});
      const check=when?variant(when.id):cond.length===1&&cond[0]===params[1]?"true":undefined;
      if(test||group.cases.size||!check||start<2)throw SyntaxError("unexpected condition in "+key);
      const end=groupEnd(expr,start);
      if(expr[end]!=="else"||expr[end+1]!=="{"||groupEnd(expr,end+1)!==expr.length)
        throw SyntaxError("incomplete choice in "+key);
      const labels=alternatives.get(expr)??[];
      labels.push(named?key:JSON.stringify(key));
      alternatives.set(expr,labels);
      shared.set(key,labels);
      group.cases.set(check,value(expr.slice(start+1,end-1)));
      group.otherwise=value(expr.slice(end+2,-1));
    }else if(test)group.cases.set(test,value(expr));
    else if(panic&&expr.length===5&&expr[0]==="unreachable"&&expr[1]==="!"&&expr[2]==="("&&expr[4]===")"){
      const msg=stringToken(expr[3]);
      if(!group.cases.size||msg===undefined||/[{}]/.test(msg))throw SyntaxError("invalid table fallback");
      group.failure=JSON.stringify(msg);
    }else group.otherwise=value(expr);
  }
  for(const [i,{pattern,expr}] of arms.entries()){
    if(pattern.length===1&&pattern[0]==="_"){
      const rest=keys.filter(key=>groups.get(key)?.otherwise===undefined);
      if(!rest.length||i!==arms.length-1)throw SyntaxError("unreachable table arm");
      for(const key of rest)insert(key,expr);
    }else if(pair){
      const exact=shape(pattern,"(Self::@key, @arch::@id)",{arch});
      if(exact)insert(exact.key,expr,variant(exact.id));
      else{
        const simple=shape(pattern,"(Self::@key, _)");
        if(!simple)throw SyntaxError("unexpected pair pattern");
        insert(simple.key,expr);
      }
    }else{
      for(let j=0;j<pattern.length;j+=4){
        const unit=shape(pattern.slice(j,j+3),"Self::@key");
        if(!unit||j+3<pattern.length&&(pattern[j+3]!=="|"||j+4===pattern.length))
          throw SyntaxError("invalid class alternatives");
        insert(unit.key,expr);
      }
    }
  }
  if(groups.size!==keys.length)throw SyntaxError("incomplete class match");
  const defaults:string[]=[],tests:string[]=[];
  let failure:string|undefined;
  for(const [id,group] of groups){
    const key=named?id:JSON.stringify(id);
    if(group.failure!==undefined){
      if(failure!==undefined&&failure!==group.failure)throw SyntaxError("different fallback diagnostics");
      failure=group.failure;
    }else{
      if(group.otherwise===undefined)throw SyntaxError("missing fallback for "+id);
      defaults.push((named?"["+id+"]":key)+": "+group.otherwise+",");
    }
    const labels=shared.get(id);
    if(labels&&labels[0]!==key)continue;
    const label=labels&&labels.length>1?"["+labels.join(", ")+"]":key;
    for(const [test,result] of group.cases)tests.push("["+label+", "+test+", "+result+"],");
  }
  const base=defaults.length?"{\n"+indent(defaults.join("\n"))+"\n}":"{}";
  const overrides=tests.length?", [\n"+indent(tests.join("\n"))+"\n]":"";
  return base+overrides+(failure===undefined?"":", "+failure);
}
