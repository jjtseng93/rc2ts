// A match arm may bind through a struct, tuple, Option or an inner enum.
// Track the remaining discriminants, including nested Some/None splits,
// before choosing JS property accesses for the shared arm.
import {sameBinding} from "./input-shapes";
import {outside,parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {pathAt,typeName} from "./record-fields";
import {matchRows} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {actual,keyed,tupleGuard,unary,show,slots,value,WalkTypes,type Type,type Value,type Env} from "./walk-types";

type Pattern={conditions:Row;locals:Env;path:Row;splits:{code:string;keys:Row}[]};

// Destructure tuple slots together. Numeric properties are exact tuple
// positions and do not require inferring a heterogeneous JS iterator.
type Tuple={parts:Map<string,Tuple|string>};
function destructure({parts}:Tuple):string{
  return "{ "+[...parts].map(([key,item])=>key+": "+(typeof item==="string"?item:destructure(item))).join(", ")+" }";
}
function cover(p:Pattern,remaining:Set<string>,branches:Map<string,string>){
  need(p.conditions.length&&p.path.length===p.splits.length,"invalid arm");
  let path="";
  for(const [i,key] of p.path.entries()){
    const {code,keys}=p.splits[i];
    if(!branches.has(path)){
      need(remaining.delete(path),"overlapping arm "+path);
      for(const k of keys)remaining.add(path+"::"+k);
      branches.set(path,code);
    }
    need(branches.get(path)===code,"conflicting nested matches");
    path+="::"+key;
  }
  need(remaining.delete(path),"repeated variant "+path);
}
export class WalkPatterns extends WalkTypes {
  readonly wildcards=new Set<string>();
  private unpack(r:Row,v:Value,out:Pattern,ignore=false){
    if(r.length===1&&(r[0]==="_"||ignore&&r[0].startsWith("_")))return;
    const t=r.length===1&&!this.wildcards.size?v.t:this.resolve(v.t),code=v.code;
    if(r[0]==="("){
      const xs=parts(r.slice(1,-1));
      need(groupEnd(r,0)===r.length&&t.name==="tuple"&&xs.length===t.args.length,"invalid tuple pattern");
      xs.forEach((x,i)=>this.unpack(x,value(code+"["+i+"]",t.args[i]),out,ignore));return;
    }
    if(t.name==="Option"&&(r[0]==="Some"||r[0]==="None")){
      const some=r[0]==="Some";
      need(this.scope.prelude(r[0])&&(some?r[1]==="("&&groupEnd(r,1)===r.length:r.length===1),"invalid option pattern");
      out.splits.push({code,keys:["Some","None"]});out.path.push(r[0]);out.conditions.push(code+(some?" !== null":" === null"));
      if(some)this.unpack(r.slice(2,-1),value(code,t.args[0]),out,ignore);
      return;
    }
    if(r.length===1&&!(this.wildcards.has(t.name)&&this.choices(t).choices.has(r[0]))){
      const id=typeName(r[0]);need(!out.locals.has(id),"duplicate pattern binding");
      out.locals.set(id,v);return;
    }
    const {path,end}=pathAt(r),b=actual(t),delim=r[end];
    need(end===r.length||groupEnd(r,end)===r.length,"invalid visitor pattern");
    const children=parts(r.slice(end+1,-1));
    function matchFields(keys:Set<string>,get:(k:string)=>Value,rest:boolean,visit:(r:Row,v:Value)=>void){
      need(delim==="{","expected record pattern");
      for(const [i,p] of children.entries()){
        if(p.join("")===".."){
          need(rest&&i===children.length-1,"invalid rest pattern");return;
        }
        const k=p[0];
        need(keys.delete(k)&&(p.length===1||p[1]===":"),"invalid record key "+k);
        const pat=p.length===1?p:p.slice(2);
        if(pat[0]!=="_"||pat.length!==1)visit(pat,get(k));
      }
      need(!keys.size,"incomplete record pattern");
    }
    const child=(r:Row,v:Value)=>this.unpack(r,v,out,ignore);
    if(b.kind==="struct"){
      need(sameBinding(this.scope.find(path),b),"mismatched record pattern "+path.join("::"));
      matchFields(new Set(slots(b).keys()),k=>this.field(v,k),false,child);return;
    }
    const k=path.at(-1)!,{choices}=this.choices(t),tag=choices.get(k);
    need(tag&&(path.length===1?this.wildcards.has(t.name):sameBinding(this.scope.find(path.slice(0,-1)),b)),"unresolved tag "+path.join("::"));
    const named=keyed(choices);
    out.splits.push({code,keys:[...choices.keys()]});
    out.conditions.push(code+(named?".kind":".tag")+" === "+JSON.stringify(k));out.path.push(k);
    if(tag.fields){
      const fields=tag.fields;
      matchFields(new Set(fields.keys()),k=>value(code+"."+k,this.sub(t,fields.get(k)!.type)),true,child);
    }else if(tag.tuple){
      const fields=tag.tuple;
      need(delim==="("&&children.length===fields.length,"tuple arity");
      children.forEach((p,i)=>{
        if(p.join("")!=="_"&&(!ignore||!p[0].startsWith("_")))child(p,value(code+"."+(named?k:unary(choices)?"payload":"data")+(fields.length===1?"":"["+i+"]"),this.sub(t,fields[i])));
      });
    }else need(!delim,"unexpected variant payload");
  }
  unpacked(r:Row,v:Value,ignore=false){
    const pattern:Pattern={locals:new Map(),conditions:[],path:[],splits:[]};
    this.unpack(r,v,pattern,ignore);return pattern;
  }
  bind(env:Env,id:string,v:Value){
    const code=(env.has(id)?"$":"")+typeName(id);
    need(![...env.values()].some(x=>x.code===code&&code!==id),"duplicate binding "+id);
    env.set(id,value(code,v.t));return code;
  }
  bindings(added:Env,locals:Env,some=new Set<string>(),reuse=false){
    const roots=new Map<string,Tuple>(),lines:Row=[];
    for(const [key,x] of added){
      if(reuse&&x.code===key){locals.set(key,x);continue;}
      const id=this.bind(locals,key,x),parts=x.code.match(/^([\w$.]+)((?:\[\d+\])+)$/);
      if(!parts||some.has(x.code)){
        lines.push("let "+id+" = "+x.code+(some.has(x.code)?"!":"")+";");
        continue;
      }
      const root=parts[1],slots=parts[2].match(/\d+/g)!;
      if(slots.length===1)locals.get(key)!.tuple=root;
      const tuple=roots.get(root)??{parts:new Map<string,Tuple|string>()};
      roots.set(root,tuple);
      if(root.endsWith(".Assign")&&slots.length===1&&Number(slots[0])<2)
        slots[0]=slots[0]==="0"?"lhs":"rvalue";
      let current=tuple;
      for(const slot of slots.slice(0,-1)){
        const child=current.parts.get(slot)??{parts:new Map<string,Tuple|string>()};
        need(typeof child!=="string","overlapping tuple slot");
        current.parts.set(slot,child);current=child;
      }
      const last=slots.at(-1)!;
      need(!current.parts.has(last),"duplicate slot");
      current.parts.set(last,id);
    }
    for(const [root,tuple] of roots)lines.push("let "+destructure(tuple)+" = "+root+";");
    return lines;
  }
  letPattern(r:Row,v:Value,env:Env){
    const {conditions,locals}=this.unpacked(r,v);
    need(!conditions.length&&locals.size,"unexpected refutable binding");
    const fields:Row=[];
    for(const [k,x] of locals){
      const id=this.bind(env,k,x);
      need(x.code.startsWith(v.code+"."),"expected a direct field");
      const key=x.code.slice(v.code.length+1);
      fields.push(key===id?id:key+": "+id);
    }
    return "let { "+fields.join(", ")+" } = "+v.code+";";
  }
  match(r:Row,v:Value,env:Env,emit:(r:Row,env:Env)=>string,expression=false):string{
    const body=["match","x","{",...r,"}"],rows=matchRows(body,2,true);
    need(rows,"invalid visitor match");
    const required=new Set([""]),branches=new Map<string,string>(),arms:Row=[];
    const {choices}=this.choices(v.t);
    for(const {pattern,expr} of rows){
      const alternatives:Pattern[]=[];
      for(let i=0;i<pattern.length;){
        const end=outside(pattern,"|",i);
        const sub=pattern.slice(i,end),p=this.unpacked(sub,v,!expr.some(k=>k.startsWith("_")));
        cover(p,required,branches);alternatives.push(p);i=end+1;
      }
      const first=alternatives[0],locals=new Map(env),some=new Set<string>();
      need(first&&alternatives.every(p=>p.locals.size===first.locals.size),"inconsistent or-pattern");
      for(const [k,bound] of first.locals){
        need(!expression,"binding in value match");
        for(const p of alternatives)need(p.locals.get(k)?.code===bound.code&&show(p.locals.get(k)!.t)===show(bound.t),"inconsistent binding "+k);
        // Different enum variants can carry records under different
        // names. Keep the discriminant check and prove the presence
        // of each directly bound record before passing it by reference.
        if(bound.t.binding?.kind==="struct"&&!bound.t.binding.indexType&&bound.code.startsWith(v.code+".")){
          const field=bound.code.slice(v.code.length+1);
          if(/^\w+$/.test(field))for(const p of alternatives)p.conditions.push(JSON.stringify(field)+" in "+v.code);
        }
        // All alternatives bind the same field to the same nonnullable
        // type, but only some need Some(x). TS can lose this refinement
        // across an or-pattern with nested discriminants.
        if(alternatives.some(p=>p.conditions.includes(bound.code+" !== null")))some.add(bound.code);
      }
      const lines=this.bindings(first.locals,locals,some);
      const test=alternatives.map(p=>p.conditions.join(" && ")).join(" || ");
      const result=emit(expr,locals);
      if(expression)arms.push(test+" ? "+result);
      else{
        if(result)lines.push(result);
        arms.push("if ("+test+") {"+(lines.length?"\n"+indent(lines.join("\n"))+"\n":"")+"}");
      }
    }
    need(!required.size,"missing variants "+[...required]);
    if(expression)return arms.join(" : ")+" : unreachable()";
    const guard=tupleGuard(choices)?'if (typeof '+v.code+' !== "object" || '+v.code+' === null) throw TypeError("invalid enum");\n':"";
    return guard+arms.join(" else ");
  }
}
