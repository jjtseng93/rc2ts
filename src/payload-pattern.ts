import {ignoredTuple} from "./receiver-pattern-chain";
import {type Row,parts} from "./item-syntax";
import {type Calls} from "./receiver-calls";
import {type RecordBinding} from "./record-index";
import {type PayloadCase} from "./payload-inputs";
import {pathAt,typeName} from "./record-fields";
import {valueType} from "./receiver-enum";
import {id} from "./receiver-inputs";
import {decl,equal,ty,type Type} from "./receiver-types";
import {groupEnd} from "./rust";

export function resolveVariant(c:Calls,b:RecordBinding,row:Row,at:number,literal=false){
  const {path,end}=pathAt(row,at);
  const variant=path.at(-1)!;
  const local=c.graph.localVariants.get(variant);
  if(path.length===1&&local&&id(local)===id(b)&&!c.locals.has(variant))
    return {variant,text:variant,name:b.name,end};
  const name=typeName(path.at(-2)??"");
  const scope=c.graph.ctx.scope,choice=scope.variant(path),owner=scope.find(path.slice(0,-1));
  if(!owner||id(owner)!==id(b)||!choice||choice.name!==b.name||choice.owner!==b.owner||choice.variant!==variant||
     c.locals.has(name)||c.functions.has(name)||c.state?.constants.has(name))
    throw SyntaxError("unresolved variant "+path.join("::"));
  if(path.length>2)c.graph.caller.qualified.add(name);
  const text=literal?JSON.stringify(variant):c.graph.text(c.graph.caller,ty(name,[],b),true)+"."+variant;
  return {variant,text,name,end};
}

type Local={name:string;type:Type;from:string;mutable?:boolean};
export class VariantPatterns{
  readonly covered=new Set<string>();
  readonly partial=new Map<string,string>();
  readonly units=new Map<string,Set<string>>();
  constructor(readonly c:Calls,readonly b:RecordBinding,readonly table:Map<string,PayloadCase>,
              readonly subject:string,readonly tag:string,readonly positional=false,readonly first?:string){}
  read(row:Row){
    const alternatives:Row=[];
    let local:Local|undefined;
    for(let i=0;i<row.length;){
      const {variant,text,end:next}=resolveVariant(this.c,this.b,row,i,this.positional);
      const v=this.table.get(variant);
      if(!v||this.covered.has(variant))throw SyntaxError("unavailable or repeated pattern "+variant);
      i=next;
      let condition=text+" === "+this.tag,complete=true;
      if(v.tuple){
        if(row[i]!=="(")throw SyntaxError("expected tuple pattern");
        const end=groupEnd(row,i),args=parts(row.slice(i+1,end-1));
        const rest=args.length===1&&args[0].join("")==="..";
        if(!rest&&(args.length!==v.tuple.length||args.slice(1).some(a=>a.join("")!=="_")))
          throw SyntaxError("unexpected tuple pattern arity");
        const key=args[0][0];
        if(this.positional&&!rest&&args[0].length===1&&key!=="_")throw SyntaxError("expected ignored positional fields");
        if(!rest&&args[0].length>1){
          const type=valueType(this.b,v.tuple[0]),b=type.binding;
          const unit=b&&this.c.graph.factories.enums.tables.get(id(b));
          if(!b||unit?.mode!=="unit")throw SyntaxError("expected a unit enum subpattern");
          const field=this.c.graph.payloads.keyed.has(id(this.b))?variant:"data";
          const read=this.positional?this.first:this.subject+"."+field;
          if(!read)throw SyntaxError("missing positional input");
          const nested=args[0],tests:Row=[],seen=this.units.get(variant)??new Set<string>();
          for(let k=0;k<nested.length;){
            const arm=resolveVariant(this.c,b,nested,k);
            if(seen.has(arm.variant)||!unit.cases.has(arm.variant))throw SyntaxError("repeated or unknown subpattern");
            seen.add(arm.variant);
            tests.push(arm.text);
            k=arm.end;
            if(k===nested.length)break;
            if(nested[k++]!=="|"||k===nested.length)throw SyntaxError("expected a unit alternative");
          }
          this.units.set(variant,seen);
          complete=seen.size===unit.cases.size;
          const guards:Row=[];
          if(v.tuple.length>1&&!this.positional){
            const c=this.c;
            if(c.locals.has("tupleIs")||c.functions.has("tupleIs")||c.state?.constants.has("tupleIs"))
              throw SyntaxError("shadowed tuple matcher");
            c.graph.caller.compat.add("tupleIs");
            for(let i=0;i<tests.length;i+=4)
              guards.push("tupleIs("+read+", "+tests.slice(i,i+4).join(", ")+")");
          }else for(const item of tests)guards.push(read+" === "+item);
          condition+=" && "+(guards.length===1?guards[0]:"("+guards.join(" || ")+")");
        }else if(key!=="_"&&key!==".."){
          if(v.tuple.length!==1)throw SyntaxError("unexpected tuple pattern arity");
          if(alternatives.length||end!==row.length||this.c.locals.has(key)||this.c.functions.has(key))
            throw SyntaxError("ambiguous payload binding "+key);
          const type=valueType(this.b,v.tuple[0]);
          if(!this.c.copy(type))throw SyntaxError("expected a copied tuple member");
          const field=this.c.graph.payloads.keyed.has(id(this.b))?variant:"data";
          local={name:typeName(key),type,from:this.subject+"."+field};
        }
        i=end;
      }else if(v.fields){
        if(row[i]!=="{")throw SyntaxError("expected field pattern");
        const end=groupEnd(row,i),data=parts(row.slice(i+1,end-1));
        i=end;
        if(data.length===2&&data[0].length===1&&data[1].join("")===".."){
          const key=typeName(data[0][0]),f=v.fields.get(key);
          if(!f||alternatives.length||end!==row.length||this.c.locals.has(key)||this.c.functions.has(key))
            throw SyntaxError("invalid named field binding "+key);
          const type=valueType(this.b,f.type);
          if(!this.c.copy(type))throw SyntaxError("expected a copied field");
          local={name:key,type,from:this.subject+"."+key};
        }else if(data.some(r=>r.includes("ref"))){
          if(alternatives.length||end!==row.length)throw SyntaxError("ambiguous mutable variant");
          const seen=new Set<string>();
          const rest=data.at(-1)?.join("")==="..";
          for(const part of rest?data.slice(0,-1):data){
            const explicit=part[1]===":",pattern=explicit?part.slice(2):part;
            const field=explicit?part[0]:part[2],entry=v.fields.get(field);
            if(!entry||seen.has(field))throw SyntaxError("unavailable variant field "+field);
            seen.add(field);
            if(explicit&&pattern.join("")==="_")continue;
            const key=pattern[2];
            if(local||pattern.length!==3||pattern[0]!=="ref"||pattern[1]!=="mut"||
               this.c.locals.has(key)||this.c.functions.has(key)||this.c.state?.constants.has(key))
              throw SyntaxError("unsupported mutable variant binding");
            const type=valueType(this.b,entry.type);
            if(!type.binding||this.c.graph.factories.enums.tables.get(id(type.binding))?.mode!=="unit")
              throw SyntaxError("expected a mutable unit enum field");
            local={name:typeName(key),type,from:this.subject+"."+field,mutable:true};
          }
          if(!local||!rest&&seen.size!==v.fields.size)throw SyntaxError("incomplete mutable variant pattern");
        }else if(data.length!==1||data[0].join("")!==".."){
          const [field,sep,literal]=data[0]??[],f=v.fields.get(field);
          if(data.length!==1||data[0].length!==3||v.fields.size!==1||sep!==":"||!f||
             !equal(valueType(this.b,f.type),ty("bool"))||!["true","false"].includes(literal))
            throw SyntaxError("unsupported variant guard");
          const prior=this.partial.get(variant);
          if(prior===literal)throw SyntaxError("repeated boolean pattern");
          complete=prior!==undefined;
          this.partial.set(variant,literal);
          condition+=" && "+(literal==="false"?"!":"")+this.subject+"."+field;
        }
      }
      if(complete)this.covered.add(variant);
      alternatives.push(condition);
      if(i===row.length)break;
      if(row[i++]!=="|"||i===row.length)throw SyntaxError("invalid or-pattern");
    }
    return {test:alternatives.join(" || "),local};
  }
}

// The tuple's first payload is tested against a unit enum. Validate the
// variant owner and every ignored slot before generating a single read.
export function tuplePredicate(c:Calls,row:Row){
  if(row[0]!=="matches"||row[1]!=="!"||row[2]!=="("||groupEnd(row,2)!==row.length||
     !c.graph.ctx.scope.prelude("matches"))throw SyntaxError("invalid matches invocation");
  const args=parts(row.slice(3,-1),true),pattern=args[1];
  if(args.length===2&&pattern[1]==="::"&&(pattern.length===3||pattern[3]==="|")){
    const value=c.expr(args[0]),b=value.type.binding;
    const table=b&&c.graph.factories.enums.tables.get(id(b));
    if(!b||!table||!["ordinal","unit"].includes(table.mode)||value.type.borrow)throw SyntaxError("expected an ordinal input");
    const tests:string[]=[];
    for(let i=0;i<pattern.length;){
      const arm=resolveVariant(c,b,pattern,i),v=table.cases.get(arm.variant);
      if(!v||v.tuple||v.fields||tests.includes(arm.text))throw SyntaxError("invalid unit alternatives");
      tests.push(arm.text);
      i=arm.end;
      if(i===pattern.length)break;
      if(pattern[i++]!=="|"||i===pattern.length)throw SyntaxError("expected unit alternatives");
    }
    if(c.locals.has("matches")||c.functions.has("matches")||c.state?.constants.has("matches"))
      throw SyntaxError("shadowed pattern matcher");
    c.graph.caller.compat.add("matches");
    return {type:ty("bool"),text:"matches("+value.text+", "+tests.join(", ")+")"};
  }
  if(args.length===2&&pattern[3]==="{"){
    const value=c.expr(args[0]),b=value.type.binding;
    if(!b||pattern.slice(3).join("")!=="{..}")throw SyntaxError("expected a record discriminant");
    const {text,variant}=resolveVariant(c,b,pattern,0);
    const entry=c.graph.payloads.tables.get(id(b))??c.graph.fieldTags.get(id(b));
    if(!entry?.get(variant)?.fields)throw SyntaxError("expected a record variant");
    const key=c.graph.payloads.keyed.has(id(b))?b.name:"tag";
    return {type:ty("bool"),text:value.text+"."+key+" === "+text};
  }
  if(args.length===2&&pattern[3]==="("){
    const end=groupEnd(pattern,3),rhs=pattern.slice(end+1);
    if(pattern[end]==="|"&&rhs[3]==="("&&groupEnd(rhs,3)===rhs.length){
      const value=c.expr(args[0]),first=tupleArm(c,value,pattern.slice(0,end),false),next=tupleArm(c,value,rhs,false);
      if(first.text===next.text)throw SyntaxError("duplicate tuple comparison");
      return {text:"matchesTuple<"+first.name+">("+value.text+", "+first.text+", "+next.text+")",type:ty("bool")};
    }
  }
  if(args.length!==2||pattern[3]!=="("||groupEnd(pattern,3)!==pattern.length)
    throw SyntaxError("expected a single tuple pattern");
  return ignoredTuple(c,args[0],pattern)??tupleCheck(c,c.expr(args[0]),pattern,false);
}
export function tupleCheck(c:Calls,value:{text:string;type:Type},pattern:Row,equality:boolean){
  const b=value.type.binding,table=b&&c.graph.factories.enums.tables.get(id(b));
  if(b&&!equality&&table?.mode==="ordinal"&&!value.type.borrow){
    const {variant,text}=resolveVariant(c,b,pattern,0),v=table.cases.get(variant);
    if(v?.tuple?.length!==1||pattern[3]!=="("||groupEnd(pattern,3)!==pattern.length)
      throw SyntaxError("expected a single ordinal field");
    const inner=valueType(b,v.tuple[0]).binding;
    if(!inner||c.graph.factories.enums.tables.get(id(inner))?.mode!=="unit")
      throw SyntaxError("expected an ordinal enum field");
    const arm=resolveVariant(c,inner,pattern,4);
    if(arm.end!==pattern.length-1||c.locals.has("matchesVariant")||c.functions.has("matchesVariant"))
      throw SyntaxError("unexpected ordinal pattern");
    c.graph.caller.compat.add("matchesVariant");
    return {text:"matchesVariant("+value.text+", "+text+"("+arm.text+"))",type:ty("bool")};
  }
  const arm=tupleArm(c,value,pattern,equality);
  return {text:"matchesTuple<"+arm.name+">("+value.text+", "+arm.text+")",type:ty("bool")};
}
function tupleArm(c:Calls,value:{text:string;type:Type},pattern:Row,equality:boolean){
  const b=value.type.binding;
  if(!b||value.type.borrow)throw SyntaxError("expected tuple enum");
  const info=c.graph.factories.enums.tables.get(id(b)),{variant,name}=resolveVariant(c,b,pattern,0);
  const tuple=info?.cases.get(variant)?.tuple,fields=parts(pattern.slice(4,-1));
  if(info?.mode!=="tuple"||!tuple?.length||tuple.length!==fields.length||fields[0].length!==3||
      fields[0][1]!=="::"||fields.slice(1).some(f=>f.join("")!=="_"))throw SyntaxError("invalid tuple pattern");
  const check=valueType(b,tuple[0]),unit=check.binding&&c.graph.factories.enums.tables.get(id(check.binding));
  if(unit?.mode!=="unit")throw SyntaxError("expected a unit enum pattern");
  if(equality){
    if(tuple.length!==1||!check.binding||![b,check.binding].every(item=>item.owner.prelude("PartialEq")&&
       decl(item).attrs.some(a=>a[0]==="derive"&&parts(a.slice(2,-1)).some(p=>p.length===1&&p[0]==="PartialEq"))))
      throw SyntaxError("unverified tuple equality");
  }
  const test=c.expr(fields[0],check);
  c.match(test.type,check);
  if(c.locals.has("matchesTuple")||c.functions.has("matchesTuple")||c.state?.constants.has("matchesTuple"))
    throw SyntaxError("shadowed tuple matcher");
  c.graph.caller.compat.add("matchesTuple");
  return {name,text:JSON.stringify(variant)+", "+test.text};
}

// Keep the scrutinee alive through the guard and body without evaluating
// a method or field access twice. Locals are read only inside this branch.
export function variantBinding(c:Calls,pattern:Row,subject:Row){
  const value=c.expr(subject),b=value.type.binding,table=b&&c.graph.payloads.tables.get(id(b));
  if(b&&c.graph.fieldInputs.has(id(b))&&value.member){
    const {variant,end,text}=resolveVariant(c,b,pattern,0);
    const item=c.graph.fieldTags.get(id(b))?.get(variant);
    if(!item?.fields||pattern.slice(end).join("")!=="{..}")throw SyntaxError("expected an ignored record pattern");
    return {name:undefined,init:"",test:{text:value.text+".tag === "+text,type:ty("bool")}};
  }
  if(!b||!table||!value.member&&!c.copy(value.type))throw SyntaxError("unverified variant in if let");
  const reused=subject.length===1&&c.locals.has(subject[0])&&!value.mutable&&!value.type.borrow;
  const name=reused?value.text:c.plan.fn.body!.includes("v")?"$value":"v";
  const key=c.graph.payloads.keyed.has(id(b))?b.name:"tag";
  const match=new VariantPatterns(c,b,table,name,name+"."+key).read(pattern);
  const local=match.local;
  if(local){
    if(local.mutable||c.state?.constants.has(local.name))throw SyntaxError("unexpected if let binding");
    // Test the actual payload slot as well as the discriminant. This
    // preserves narrowing with heterogeneous host objects in Bun AOT.
    if(local.from===name+".data")match.test+=' && "data" in '+name;
    c.locals.set(local.name,{type:local.type,text:local.from});
  }
  return {name:local?.name,init:reused?"":"const "+name+" = "+value.text+";",test:{text:match.test,type:ty("bool")}};
}
