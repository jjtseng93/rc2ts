// Search a field collection for exactly one element outside a predicate.
// Keep the early return, the original index type and the count evaluated once.
import {type Portion,type ReceiverGraph} from "./receiver-contract";
import {operations,fieldAt,id,type Input,type Operation} from "./receiver-inputs";
import {bind,formals,equal,satisfies,region,ty,types} from "./receiver-types";
import {typeName} from "./record-fields";
import {rustTokens} from "./rust";

export function uniqueField(g:ReceiverGraph,p:Portion,input:Input,op:Operation,variable:string){
  const {fn,params}=op,{b}=input,[index,owner]=op.result.args[0].args;
  const body=fn.body!,bound=op.bounds.get(variable),cx=fn.params[0].name;
  const key=index.binding,limit=key?.indexMax;
  if(!key||!limit||key.name!==fn.result[3]||!bound?.binding||!g.selfTypes.has(id(bound.binding))||
    op.bounds.size!==1||bound.additional?.length||!b.owner.prelude("None")||!b.owner.prelude("Some"))
    throw SyntaxError("unverified indexed search");
  const value=typeName(body[2]),i=typeName(body[7]),fields=typeName(body[13]),count=typeName(body[15]);
  const first=body.indexOf("{"),j=body.indexOf("if");
  const field=typeName(body[first+2]),get=typeName(body[first+6]),test=typeName(body[j+3]);
  const found=[value,i,field,cx,"self","None","Some","Range",key.name];
  if(new Set(found).size!==found.length||found.slice(0,4).some(n=>n!=="_"&&b.owner.find([n])))
    throw SyntaxError("shadowed search binding");
  const expected="let mut "+value+" = None;for "+i+" in 0..self."+fields+"."+count+"(){"+
    "let "+field+"=self."+get+"("+cx+","+i+");if "+field+"."+test+"(){continue;}"+
    "if "+value+".is_some(){return None;}"+value+"=Some(("+key.name+"::from_usize("+i+"),"+field+"));}"+value;
  if(rustTokens(expected).join(" ")!==body.join(" "))throw SyntaxError("unsupported indexed search body "+fn.name);
  const container=fieldAt(owner,fields,b.owner).binding;
  const size=container&&operations(container,bind(formals(container).params)).get(count);
  const base=input.base?.binding;
  const check=base&&g.inputs.shapes.get(id(base))?.ops.get(test),read=input.ops.get(get);
  if(!size||size.params.length||!equal(size.result,ty("usize"))||
    !check||check.params.length||!equal(check.result,ty("bool"))||
    !read||read.params.length!==2||!equal(read.params[0],params[0])||!equal(read.params[1],ty("usize"))||
    !equal(read.result,owner)||!read.bounds.has(variable)||!satisfies(bound,read.bounds.get(variable)!,new Map()))
    throw SyntaxError("incompatible search operations for "+fn.name);
  const boundText=g.text(p,{...bound,args:[...bound.args,ty(variable)]});
  const args=[fn.generics[0][0],...input.params.map(region)],type=g.text(p,owner);
  const receiver=type+" & where<"+variable+", "+boundText+">";
  const name=typeName(fn.name);
  if(b.owner.find([name])||p.functions.has(name))throw SyntaxError("duplicate field search "+name);
  const idx=g.text(p,index);
  p.indexes.set(idx,limit);
  for(const helper of ["Index","None","Range","Some","Pair"])p.compat.add(helper);
  const ts=["export function "+name+types(args)+"(self: "+receiver+", "+cx+": "+args[0]+") {",
    "    let "+value+" = null;",
    "    for (let "+i+" of Range(0, self."+fields+"."+count+"())) {",
    "        let "+field+" = self."+get+"("+cx+", "+i+");",
    "        if ("+field+"."+test+"()) { continue; }",
    "        if ("+value+" !== None) { return None; }",
    "        "+value+" = Some(new Pair("+idx+".from_usize("+i+"), "+field+"));",
    "    }",
    "    return "+value+";",
    "}"];
  p.functions.set(name,{rs:fn.decl.row.join(" "),ts:ts.join("\n")});
}
