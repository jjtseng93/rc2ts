// Match a borrowed scalar tuple exactly once. Tuple scrutinees evaluate
// both calls eagerly. Separate let chains defer each subsequent test.
import {parts,top} from "./fragment";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {groupEnd,identifierToken} from "./rust";
import {scalar,type ScanEnv} from "./scalar-values";
import {need} from "./traversal-model";

export type Condition={prefix:Row;test:string;bindings:Row;env:ScanEnv};
export function branch(e:ScanEnv):ScanEnv{return {...e,aliases:new Map(e.aliases)};}
function chars(value:string,p:Row){
  const conditions=parts(p,"|").map(row=>{
    need(row.length===1&&row[0].startsWith("'"),"character pattern");
    return value+" === "+row[0];
  });
  return conditions.length===1?conditions[0]:"("+conditions.join(" || ")+")";
}

export function condition(e:ScanEnv,index:number){
  const env=branch(e),guards=branch(e),tests:Row=[],prefix:Row=[],bindings:Row=[];
  let number=0;
  const temp=()=>"$"+index+(number++?"_"+number:"");
  function bind(name:string,value:string){
    if(name==="_")return;
    typeName(name);env.aliases.set(name,name);guards.aliases.set(name,value);
    bindings.push("let "+name+" = "+value+";");
  }
  function tupleField(pattern:Row,value:string){
    if(pattern[0]==="ref")pattern=pattern.slice(1);
    if(pattern[0]==="Range"&&pattern[1]==="{"&&groupEnd(pattern,1)===pattern.length){
      for(const f of parts(pattern.slice(2,-1))){
        need(f.length===1&&["start","end",".."].includes(f[0]),"range field");
        if(f[0]!=="..")bind(f[0],value+"."+f[0]);
      }
    }else if(pattern[1]==="@"&&pattern[2]==="("&&groupEnd(pattern,2)===pattern.length){
      bind(pattern[0],value);tests.push(chars(value,pattern.slice(3,-1)));
    }else if(pattern.length===1&&identifierToken(pattern[0]))bind(pattern[0],value);
    else tests.push(chars(value,pattern));
  }
  function pattern(row:Row,value:string){
    const key=row[0],kind=e.variants.get(key);
    if(row.length===1&&key==="_")return;
    if(key==="Some"&&row[1]==="("&&groupEnd(row,1)===row.length){
      const fields=row.slice(2,-1);
      if(fields[0]==="("&&groupEnd(fields,0)===fields.length){
        const tuple=parts(fields.slice(1,-1));
        need(tuple.length===2||tuple.length===3,"input tuple");
        tests.push(value);
        const first=bindings.length;
        for(const [i,col] of tuple.entries())tupleField(col,value+"."+["r","idx","ch"][i]);
        if(bindings.length-first>1){
          const keys:Row=[],range:Row=[];
          for(const k of guards.aliases.keys()){
            const v=guards.aliases.get(k)!;
            if(!v.startsWith(value+"."))continue;
            const col=v.slice(value.length+1);
            if(col.startsWith("r."))range.push(col.slice(2));
            else keys.push(col===k?k:col+": "+k);
          }
          if(range.length)keys.unshift("r: {"+range.join(", ")+"}");
          bindings.splice(first,bindings.length-first,"let { "+keys.join(", ")+" } = "+value+";");
        }
      }else{
        tests.push(value+" !== None");
        need(fields.length===1,"optional scalar capture");
        bind(fields[0],value);
      }
    }else if(kind?.glob&&kind.arity===1&&row.slice(1).join("")==="(_)"){
      tests.push(value+(e.tuples.has(kind.type)?".data":"")+"[0] === "+JSON.stringify(key));
    }else if(row[1]==="::"&&row.length===3&&e.variants.get(row[2])?.type===key){
      tests.push(value+" === "+key+"."+row[2]);
    }else tests.push(chars(value,row));
  }
  function guard(row:Row){
    const isSome=shape(row,"self.@peek().is_some_and(|(_,_,@ch)|rustc_lexer::@test(@ch))");
    const last=shape(row,"self.@spans.last()!=Some(&@span)");
    if(isSome){
      need(e.methods.has(isSome.peek)&&["is_id_start","is_id_continue"].includes(isSome.test),"scalar predicate");
      const next=temp();
      prefix.push("let "+next+";");
      tests.push("("+next+" = "+e.aliases.get("self")+"."+isSome.peek+"()) !== None && rustc_lexer."+isSome.test+"("+next+".ch)");
    }else if(last)tests.push("!same("+e.aliases.get("self")+"."+last.spans+".at(-1), "+last.span+")");
    else tests.push(scalar(guards,row));
  }
  function check(row:Row){
    for(const q of parts(row,"&&")){
      if(q[0]!=="let"){guard(q);continue;}
      const eq=top(q,"="),lhs=q.slice(1,eq),rhs=q.slice(eq+1);
      const tuples=lhs[0]==="(";
      if(tuples)need(groupEnd(lhs,0)===lhs.length&&rhs[0]==="("&&groupEnd(rhs,0)===rhs.length,"tuple pattern");
      const keys=tuples?parts(lhs.slice(1,-1)):[lhs],values=tuples?parts(rhs.slice(1,-1)):[rhs];
      need(keys.length===values.length&&(!tuples||!tests.length),"let chain arity");
      const prior=tests.join(" && "),before=tests.length;
      for(const [i,p] of keys.entries()){
        const value=scalar(guards,values[i]);
        const single=shape(p,"Some((@r,_))")??shape(p,"Some((@r,_,_))");
        const some=shape(p,"Some(@n)");
        const direct=!prior&&q.length===row.length&&keys.length===1&&(single?.r??some?.n);
        if(direct&&!e.aliases.has(direct)){
          typeName(direct);
          prefix.push("let "+direct+" = "+(single?"("+value+")":value)+(single?"?.r":"")+";");
          tests.push(single?direct:direct+" !== None");
          env.aliases.set(direct,direct);
          guards.aliases.set(direct,direct);
          continue;
        }
        const id=temp();
        prefix.push("let "+id+" = "+(prior?prior+" ? "+value+" : None":value)+";");
        pattern(p,id);
      }
      // A null value already prevents the pattern from matching. Do not
      // evaluate a successful prefix twice, even if it mutates the scanner.
      if(prior){
        need(keys[0][0]==="Some","conditional pattern");
        if(tests.slice(0,before).some(x=>!/^\$[\d_]+$/.test(x)))tests.splice(0,before);
      }
    }
  }
  function result():Condition{return {prefix,test:tests.join(" && "),bindings,env};}
  return {pattern,guard,check,result};
}
