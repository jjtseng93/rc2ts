// The same private functions guard validation and insertion into the
// reverse index. Check their signatures, bindings and fallible results.
import {RecordFunctions} from "./record-functions";
import {ref,type RecordSchema,type Definition} from "./record-schema";
import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import type {Catalog} from "./record-catalog";
import type {CatalogProjection} from "./record-catalog-projection";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {matchRows,shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {decodeRustString} from "./unescape";

export type FilterItem={id:string;comments:Row;body:Row;exported?:boolean};

function branch(expr:Row){
  if(shape(expr,"Ok(())"))return "Ok(undefined)";
  if(expr.length===4&&expr[0]==="Err"&&expr[1]==="("&&expr[3]===")"){
    const msg=stringToken(expr[2]);
    if(msg!==undefined)return "Err("+JSON.stringify(msg)+")";
  }
  throw SyntaxError("unsupported filter result "+expr.join(" "));
}

function symbol(scope:RecordScope,row:Row,modules:Set<string>){
  if(row[1]!=="::"||row.length!==3&&row.length!==6)throw SyntaxError("invalid feature path");
  const path=[row[0],row[2]],local=scope.find(path),original=scope.find(["rustc_span",...path]);
  if(!local||original?.owner!==local.owner||local.name!==path[1]||original.name!==local.name)
    throw SyntaxError("unverified feature path "+path.join("::"));
  modules.add(typeName(path[0]));
  if(row.length===3&&local.symbolValue!==undefined)return JSON.stringify(local.symbolValue);
  if(row.length===6&&row[3]==="("&&row[5]===")"&&row[4].startsWith("'")&&row[4].endsWith("'")){
    const value=local.symbolCharacter?.(decodeRustString(row[4].slice(1,-1)));
    if(value!==undefined)return JSON.stringify(value);
  }
  throw SyntaxError("unresolved feature "+path.join("::"));
}

type FilterContext=Pick<CatalogProjection,"n"|"item"|"target"|"arches">&{schema?:RecordSchema};
type Signature={
  id:string;args:Row;expr:Row;helper:boolean;positions:number[];exported?:boolean;
};

function matchPredicate(g:FilterContext,code:RecordFunctions,def:Definition,tail:Row,args:Row,
                        values:Set<string>,extra:Set<string>,lines:Row){
  const index=args.indexOf(tail[1]),arms=matchRows(tail,2);
  if(!arms||!arms.length||index!==0&&index!==1)throw SyntaxError("invalid filter match");
  const owner=index===0?g.n.Arch:g.n.Model;
  const choices=code.schema.modules.get(def.owner)?.get(owner)?.choices;
  if(index===1)values.add(owner);
  const seen=new Set<string>();
  lines.push("    switch ("+tail[1]+") {");
  for(const [i,{pattern,expr}] of arms.entries()){
    if(pattern.length===1&&pattern[0]==="_"){
      if(i!==arms.length-1)throw SyntaxError("unreachable predicate arm");
      lines.push("        default:");
    }else{
      if(i===arms.length-1)throw SyntaxError("expected default predicate arm");
      if(pattern.length%4!==3)throw SyntaxError("incomplete predicate pattern");
      for(let k=0;k<pattern.length;k+=4){
        const key=pattern[k+2],entry=choices?.get(key);
        if(pattern[k]!==owner||pattern[k+1]!=="::"||k+3<pattern.length&&pattern[k+3]!=="|"||seen.has(key)||
          (index===0?!g.arches.has(key):!entry||entry.tuple||entry.fields))
          throw SyntaxError("unknown or repeated predicate variant "+key);
        seen.add(key);
        lines.push("        case "+owner+"."+key+":");
      }
    }
    let result:string;
    if(shape(expr,"unreachable!()")&&code.scope.prelude("unreachable")){
      extra.add("unreachable");
      result="unreachable()";
    }else result=branch(expr);
    lines.push("            return "+result+";");
  }
  lines.push("    }");
}

// Keep target field reads and Result propagation in their Rust order.
// Compact feature-only factories below cannot represent this control flow.
function predicate(g:FilterContext,code:RecordFunctions,def:Definition,fn:Signature,filters:Set<string>,
                   helpers:Map<string,number[]>,modules:Set<string>,values:Set<string>,extra:Set<string>,lines:Row){
  const {n}=g,{args,id,expr,helper,positions,exported}=fn;
  const {scope}=code,abi=g.item.methods.get("validate")!.params;
  const param=(at:number)=>args[positions.indexOf(at)];
  const declaration=args.map((arg,i)=>arg+": "+abi[positions[i]].type);
  const header=(exported?"export ":"")+"function "+id;
  code.locals.clear();
  if(param(3))code.locals.set(param(3),{type:ref(def.name,[],def),code:param(3),shared:true});
  function condition(row:Row):string{
    for(const op of ["||","&&"])for(let i=0;i<row.length;i++){
      if(row[i]==="("){i=groupEnd(row,i)-1;continue;}
      if(row[i]===op)return condition(row.slice(0,i))+" "+op+" "+condition(row.slice(i+1));
    }
    if(row[0]==="("&&groupEnd(row,0)===row.length)return "("+condition(row.slice(1,-1))+")";
    if(row[0]==="!"){
      for(let i=1;i<row.length;i++){
        if(row[i]==="(")i=groupEnd(row,i)-1;
        else if(row[i]==="=="||row[i]==="!=")throw SyntaxError("ambiguous filter negation");
      }
      return "!("+condition(row.slice(1))+")";
    }
    if(row[0]===param(3)&&row[1]===".")return code.condition(row);
    if(row[0]===param(2)&&row[1]==="."&&row[2]==="contains"&&row[3]==="("&&row[4]==="&"&&
       !args.includes(row[5])&&groupEnd(row,3)===row.length)
      return param(2)+".has("+symbol(scope,row.slice(5,-1),modules)+")";
    if(!helper&&row.length===5&&row[0]===args[0]&&["==","!="].includes(row[1])&&
       row[2]===n.Arch&&row[3]==="::"&&g.arches.has(row[4]))
      return args[0]+" "+row[1]+"= "+n.Arch+"."+row[4];
    if(!helper&&helpers.has(row[0])&&row[1]==="("&&groupEnd(row,1)===row.length){
      const fields=helpers.get(row[0])!.map(param);
      const input=parts(row.slice(2,-1),true);
      if(input.length===fields.length&&input.every((arg,i)=>arg.length===1&&arg[0]===fields[i]))
        return row[0]+"("+fields.join(", ")+")";
    }
    if(!helper&&row.length===1&&row[0]===args[4])return args[4];
    throw SyntaxError("unknown predicate "+row.slice(0,7).join(" "));
  }
  if(helper){
    lines.push(header+"("+declaration.join(", ")+"): bool {","    return "+condition(expr)+";","}","");
  }else{
    lines.push(header+"(",indent(declaration.join(",\n") + ","),"): Result<void, $static<str>> {");
    let tail=expr;
    if(filters.has(expr[0])&&expr[1]==="("){
      const end=groupEnd(expr,1),input=parts(expr.slice(2,end-1),true);
      if(id===expr[0]||args.includes("result")||filters.has("result")||helpers.has("result")||input.length!==args.length||
         input.some((a,i)=>a.length!==1||a[0]!==args[i])||expr[end]!=="?"||expr[end+1]!==";")
        throw SyntaxError("invalid fallible predicate call");
      lines.push("    const result = "+expr[0]+"("+args.join(", ")+");","    if (!result.ok) return result;");
      tail=expr.slice(end+2);
    }
    if(tail[0]==="match"){
      matchPredicate(g,code,def,tail,args,values,extra,lines);
    }else{
      const open=tail.indexOf("{"),end=groupEnd(tail,open);
      if(open<2||tail[0]!=="if"||tail[end]!=="else"||tail[end+1]!=="{"||groupEnd(tail,end+1)!==tail.length)
        throw SyntaxError("expected full predicate "+id);
      lines.push("    if ("+condition(tail.slice(1,open))+") {",
        "        return "+branch(tail.slice(open+1,end-1))+";",
        "    } else {","        return "+branch(tail.slice(end+2,-1))+";","    }");
    }
    lines.push("}","");
  }
}

export function catalogFilters(scope:RecordScope,g:FilterContext,c:Catalog,items:FilterItem[]){
  const {n}=g,filters=new Set<string>(),helpers=new Set<string>(),modules=new Set<string>();
  const aliases=[n.Model,n.Target,"FxIndexSet"];
  const abi=g.item.methods.get("validate")!.params;
  const types=[n.Arch,n.Model,"&FxIndexSet<Symbol>","&"+n.Target,"bool"];
  for(const id of aliases){
    const binding=scope.find([id]);
    const target=scope.find(id==="FxIndexSet"?["rustc_data_structures","fx",id]:["crate",n.module,id]);
    if(!binding||binding.name!==id||target?.owner!==binding.owner||target.name!==id)
      throw SyntaxError("unverified input type "+id);
  }
  const signatures=items.map(({body:row,id,comments,exported})=>{
    const h=functionHeader(row,0),binding=scope.find([id]);
    if(!h||h.generics.length||h.predicates.length||h.name!==id||binding?.owner!==scope||
       binding.name!==id||binding.kind!=="fn"||row[h.body]!=="{"||groupEnd(row,h.body)!==row.length)
      throw SyntaxError("unexpected catalogue helper "+id);
    const helper=h.result.join("")==="bool"&&h.params.length>0;
    if(exported&&!helper)throw SyntaxError("unsupported filter visibility");
    if(!helper&&(h.result.join("")!=="Result<(),&'staticstr>"||h.params.length!==types.length))
      throw SyntaxError("unexpected filter signature "+id);
    const positions:number[]=[];
    const args=h.params.map((row,i)=>{
      const p=parameter(row);
      const pos=p&&types.indexOf(p.type.join(""));
      if(!p||p.mutable||pos===undefined||(helper?pos!==2&&pos!==3:pos!==i)||positions.includes(pos))
        throw SyntaxError("invalid filter parameter");
      positions.push(pos);
      return typeName(p.name);
    });
    (helper?helpers:filters).add(id);
    return {args,id,comments,expr:row.slice(h.body+1,-1),helper,positions,exported};
  });
  if(filters.size+helpers.size!==items.length||!filters.size)throw SyntaxError("duplicate or missing filter");
  for(const e of c.entries)for(const id of e.filters){
    if(!filters.has(id))throw SyntaxError("unknown catalogue filter "+id);
  }
  const lines:string[]=[],values=new Set<string>(),extra=new Set<string>();
  const target=scope.find([n.Target]),def=target&&g.schema?.modules.get(target.owner)?.get(n.Target);
  const code=g.schema&&def?new RecordFunctions(g.schema,scope,new Map()):undefined;
  const fallible=signatures.some(s=>s.expr.includes("?"));
  const complex=fallible||signatures.some(s=>s.exported||s.expr[0]==="match"||s.expr.includes("!=")||
    s.positions.includes(3)&&(s.helper||s.expr.includes(s.args[s.positions.indexOf(3)])));
  const helperParams=new Map(signatures.filter(s=>s.helper).map(s=>[s.id,s.positions]));
  for(const current of signatures){
    const {id,args,comments,expr,helper}=current;
    const features=args[helper?0:2];
    if(expr.length===0)throw SyntaxError("empty filter body");
    const locals=[...args,...filters,...helpers,"Ok","Err","Some","None","unreachable",n.Arch,...aliases];
    if(new Set(locals).size!==locals.length)
      throw SyntaxError("shadowed filter binding in "+id);
    function test(row:Row):string{
      if(row[0]===features&&row[1]==="."&&row[2]==="contains"&&row[3]==="("&&row[4]==="&"&&
         !args.includes(row[5])&&groupEnd(row,3)===row.length)
        return symbol(scope,row.slice(5,-1),modules);
      if(!helper&&row.length===5&&row[0]===args[0]&&row[1]==="=="&&row[2]===n.Arch&&row[3]==="::"&&g.arches.has(row[4]))
        return n.Arch+"."+row[4];
      if(!helper&&helpers.has(row[0])&&shape(row,"@f(@arg)",{arg:features}))return row[0];
      throw SyntaxError("unsupported filter condition "+row.slice(0,8).join(" "));
    }
    lines.push(...comments);
    if(complex){
      if(!def||!code)throw SyntaxError("unverified target instance");
      predicate(g,code,def,current,filters,helperParams,modules,values,extra,lines);
      continue;
    }
    if(helper){
      lines.push("function "+id+"("+features+": "+abi[2].type+"): bool {",
        "    return "+features+".has("+test(expr)+");","}","");
      continue;
    }
    const start=expr.indexOf("{");
    if(start<2||expr[0]!=="if")throw SyntaxError("expected conditional in "+id);
    const end=groupEnd(expr,start);
    if(expr[end]!=="else"||expr[end+1]!=="{"||groupEnd(expr,end+1)!==expr.length)
      throw SyntaxError("expected complete conditional in "+id);
    // Both branches are literal Results. Share the conditional at runtime,
    // preserving the selected feature, any flag and the original error text.
    let yes=branch(expr.slice(start+1,end-1)),no=branch(expr.slice(end+2,-1));
    let condition=expr.slice(1,start),flag="";
    if(condition[0]==="!"){
      condition=condition.slice(1);
      [yes,no]=[no,yes];
    }else if(condition.at(-1)===args[4]){
      const negated=condition.at(-2)==="!";
      const at=condition.length-(negated?3:2);
      if(condition[at]!=="&&")throw SyntaxError("unsupported filter guard");
      flag=negated?", false":", true";
      condition=condition.slice(0,at);
    }
    const signature=indent(args.map((arg,i)=>arg+": "+abi[i].type+",").join("\n"));
    lines.push("const "+id+" = filter<(",signature,") => Result<void, $static<str>>>("+
      test(condition)+", "+yes+", "+no+flag+");","");
  }
  for(const [name,used] of code?.imports??[]){
    if(used.id!==name||signatures.some(s=>s.args.includes(name)))throw SyntaxError("conflicting predicate import "+name);
    if(!used.scope&&["Some","None"].includes(name))extra.add(name);
    else if(used.scope===target?.owner&&used.value)values.add(name);
    else throw SyntaxError("unverified helper import "+name);
  }
  // Indirect calls into a heterogeneous list of fallible functions lose
  // their result shape in AOT. Separate direct calls from chained checks.
  const keys=[...filters];
  const routes=keys.map(id=>"case "+JSON.stringify(id)+": return "+id+"(a, m, f, t, c);");
  if(complex&&["Error","id","a","m","f","t","c"].some(k=>filters.has(k)||helpers.has(k)))
    throw SyntaxError("conflicting filter dispatch name");
  const mode=fallible?"chain":signatures.every(s=>s.expr[0]==="match")?"select":
    signatures.some(s=>s.helper&&s.positions.length>1)?"check":"guard";
  const dispatch=complex?mode+"(id, a, m, f, t, c) {\n"+
    "    switch (id) {\n"+indent(indent(routes.join("\n")))+"\n        default: throw Error(id);\n    }\n}":undefined;
  const pairs=keys.map(id=>"["+JSON.stringify(id)+", "+id+"],");
  const rules=complex?undefined:"new Map([\n"+indent(pairs.join("\n"))+"\n])";
  return {lines,rules,dispatch,uses:[...new Set([...aliases,...modules,...values])],
    values:[...values].filter(v=>!aliases.includes(v)),factory:!complex,locals:[...filters,...helpers],
    compat:["FxIndexSet","Result","str","Ok","Err",...extra],
    types:(values.size?"import { "+[...values,...[n.Model,n.Target].filter(id=>!values.has(id)).map(id=>"type "+id)].join(", "):
      "import type { "+n.Model+", "+n.Target)+" } from "+JSON.stringify(g.target)+";"};
}
