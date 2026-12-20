// Mixed enums represented by a unit tag or a [tag, u64] tuple. Resolve the
// constructor and binding of every arm before generating a cross-enum call.
import {functionHeader,type Row} from "./item-syntax";
import {integerText} from "./package-constants";
import {indent} from "./record-code";
import {memberName,typeName,type Variant} from "./record-fields";
import type {RecordScope} from "./record-index";
import {matchRows,metadata,methodRows,shape} from "./record-repetitions";
import {groupEnd} from "./rust";

type Enum={name:string;cases:Map<string,Variant>};

function patterns(input:Row,left:Map<string,Variant>){
  const keys:Row=[];
  let binding:string|undefined;
  for(let i=0;i<input.length;){
    if(i&&input[i++]!=="|"||input[i++]!=="Self"||input[i++]!=="::")
      throw SyntaxError("expected enum alternatives");
    const key=memberName(input[i++]),v=left.get(key);
    if(!v||v.fields||v.tuple&&(v.tuple.length!==1||v.tuple[0].join("")!=="u64"))
      throw SyntaxError("unknown or repeated variant "+key);
    left.delete(key);
    let local:string|undefined;
    if(v.tuple){
      if(input[i]!=="("||input[i+2]!==")")throw SyntaxError("expected one bound field");
      local=typeName(input[i+1]);
      i+=3;
    }
    if(keys.length&&local!==binding)throw SyntaxError("alternatives bind different values");
    binding=local;
    keys.push("self === "+JSON.stringify(key));
  }
  if(!keys.length)throw SyntaxError("empty enum pattern");
  return {binding,test:keys.join(" || ")};
}

function literal(token:string){
  const number=integerText(token,"u64");
  if(!number)throw SyntaxError("expected a u64 literal");
  return number;
}

function result(scope:RecordScope,expr:Row,other:Enum|undefined,local?:string){
  if(!other){
    if(expr.length===1&&expr[0]==="None"&&scope.prelude("None"))return "None";
    if(local&&scope.prelude("Some")&&shape(expr,"Some(@var)",{var:local}))return "Some("+local+")";
    throw SyntaxError("expected optional payload");
  }
  const v=other.cases.get(expr[2]);
  if(expr[0]!==other.name||expr[1]!=="::"||!v||v.fields)throw SyntaxError("unknown destination variant");
  const ctor=other.name+"."+memberName(v.name);
  if(!v.tuple&&expr.length===3)return ctor;
  if(v.tuple?.length!==1||v.tuple[0].join("")!=="u64"||expr[3]!=="("||groupEnd(expr,3)!==expr.length)
    throw SyntaxError("invalid variant constructor");
  const arg=expr.slice(4,-1);
  if(arg.length===1)return ctor+"("+(arg[0]===local?local:literal(arg[0]))+")";
  if(arg.length===3&&arg[0]===local&&arg[1]==="*")
    return ctor+"(BigInt("+local+") * "+literal(arg[2])+")";
  throw SyntaxError("unsupported tuple argument");
}

function method(scope:RecordScope,owner:Enum,target:Enum|undefined,id:string,row:Row){
  const h=functionHeader(row,0)!;
  if(h.params.length!==1||h.params[0].join("")!=="self")throw SyntaxError("expected by-value enum receiver");
  const body=row.slice(h.body+1,-1),out=h.result.join("");
  if(out==="bool"&&scope.primitive("bool")&&scope.prelude("matches")&&
     shape(body.slice(0,5),"matches!(self,")&&groupEnd(body,2)===body.length){
    const {test,binding}=patterns(body.slice(5,-1),new Map(owner.cases));
    if(binding)throw SyntaxError("expected unit alternatives");
    return id+"(self: "+owner.name+"): bool {\n    return "+test+";\n}";
  }
  const other=out===target?.name?target:undefined;
  const arms=body[1]==="self"&&matchRows(body,2);
  if(!arms||!other&&(out!=="Option<u64>"||!scope.prelude("Option")))
    throw SyntaxError("expected enum or optional return");
  const left=new Map(owner.cases);
  const branches:{test:string;binding?:string;value:string}[]=[];
  let field:string|undefined;
  for(const {pattern,expr} of arms){
    const {binding,test}=patterns(pattern,left);
    if(binding){
      if(field&&binding!==field||[owner.name,other?.name,"self","value","BigInt","Array","unreachable","None","Some"].includes(binding))
        throw SyntaxError("conflicting arm binding "+binding);
      field=binding;
    }
    branches.push({test,binding,value:result(scope,expr,other,binding)});
  }
  if(!field||left.size)throw SyntaxError("non-exhaustive tuple enum match");
  // For a projection of the only payload, excluding the unit tags narrows
  // the receiver to its tuple. Never test a whole tuple against a string.
  if(!other&&branches.length===2&&!branches[1].binding&&
     branches[0].value==="Some("+field+")"&&branches[1].value==="None"){
    return id+"(self: "+owner.name+"): "+out+" {\n    if ("+branches[1].test+") return None;\n"+
      "    const [, "+field+"] = self;\n    return Some("+field+");\n}";
  }
  const tests=branches.map(({test,value})=>test+" ? "+value+" :");
  const statements="const [self, "+field+'] = Array.isArray(value) ? value : [value];\n'+
    "return "+tests.join("\n    ")+"\n    unreachable();";
  return id+"(value: "+owner.name+"): "+out+" {\n"+indent(statements)+"\n}";
}

export function pairedMethods(scope:RecordScope,owner:Enum,target?:Enum){
  const impls=scope.source().implementations.filter(d=>
    shape(d.row.slice(d.start,d.start+3),"impl @type {",{type:owner.name}));
  if(!impls.length)return;
  if(impls.length!==1||!metadata(impls[0].attrs)||!scope.primitive("u64"))
    throw SyntaxError("ambiguous enum implementation");
  const {row,start}=impls[0],members=methodRows(row.slice(start+3,-1));
  const ts:Row=[];
  for(const [id,fn] of members){
    if(owner.cases.has(id))throw SyntaxError("method conflicts with variant");
    ts.push(method(scope,owner,target,id,fn));
  }
  return {source:row.join(" "),members,ts};
}

export function constructors(owner:Enum){
  return [...owner.cases].map(([id,v])=>{
    const key=JSON.stringify(id);
    return v.tuple?memberName(id)+"(n: u64): "+owner.name+" { return ["+key+", u64.check(n)]; }":
      memberName(id)+": "+key+" as const";
  });
}
