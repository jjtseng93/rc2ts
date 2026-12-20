// The same private functions guard validation and insertion into the
// reverse index. Check their signatures, bindings and fallible results.
import {functionHeader,parameter,type Row} from "./item-syntax";
import type {Catalog} from "./record-catalog";
import type {CatalogProjection} from "./record-catalog-projection";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {decodeRustString} from "./unescape";

export type FilterItem={id:string;comments:Row;body:Row};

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

export function catalogFilters(scope:RecordScope,g:Pick<CatalogProjection,"n"|"item"|"target"|"arches">,c:Catalog,items:FilterItem[]){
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
  const signatures=items.map(({body:row,id,comments})=>{
    const h=functionHeader(row,0),binding=scope.find([id]);
    if(!h||h.generics.length||h.predicates.length||h.name!==id||binding?.owner!==scope||
       binding.name!==id||binding.kind!=="fn"||row[h.body]!=="{"||groupEnd(row,h.body)!==row.length)
      throw SyntaxError("unexpected catalogue helper "+id);
    const helper=h.result.join("")==="bool"&&h.params.length===1;
    if(!helper&&(h.result.join("")!=="Result<(),&'staticstr>"||h.params.length!==types.length))
      throw SyntaxError("unexpected filter signature "+id);
    const args=h.params.map((row,i)=>{
      const p=parameter(row);
      if(!p||p.mutable||p.type.join("")!==types[helper?2:i])throw SyntaxError("invalid filter parameter");
      return typeName(p.name);
    });
    (helper?helpers:filters).add(id);
    return {args,id,comments,expr:row.slice(h.body+1,-1),helper};
  });
  if(filters.size+helpers.size!==items.length||!filters.size)throw SyntaxError("duplicate or missing filter");
  for(const e of c.entries)for(const id of e.filters){
    if(!filters.has(id))throw SyntaxError("unknown catalogue filter "+id);
  }
  const lines:string[]=[];
  for(const {id,args,comments,expr,helper} of signatures){
    const features=args[helper?0:2];
    if(new Set([...args,...filters,...helpers,"Ok","Err",n.Arch]).size!==args.length+items.length+3)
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
  const rules=[...filters].map(id=>"["+JSON.stringify(id)+", "+id+"],");
  return {lines,rules:"new Map([\n"+indent(rules.join("\n"))+"\n])",uses:[...aliases,...modules],locals:[...filters,...helpers],
    compat:["FxIndexSet","Result","str","Ok","Err"],
    types:"import type { "+n.Model+", "+n.Target+" } from "+JSON.stringify(g.target)+";"};
}
