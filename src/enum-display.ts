import {functionHeader} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {typeName,type Variant} from "./record-fields";
import type {RecordScope} from "./record-index";
import {matchRows,metadata,shape} from "./record-repetitions";
import {groupEnd} from "./rust";

// The representation is a string for units and [tag, u64] for a payload.
// Read the discriminant once, but leave display arms in declaration order.
export function enumDisplay(scope:RecordScope,name:string,choices:Map<string,Variant>){
  const impls=scope.source().implementations.filter(d=>
    shape(d.row.slice(d.start,d.start+7),"impl fmt::Display for @name {",{name}));
  if(!impls.length)return;
  if(impls.length!==1||!metadata(impls[0].attrs)||
     ["Display","Formatter","Result"].some(id=>scope.find(["fmt",id])?.external!=="core::fmt::"+id))
    throw SyntaxError("unverified display trait for "+name);
  const {row,start}=impls[0];
  const fn=functionHeader(row,start+7);
  const sig=fn&&shape(row.slice(start+7,fn.body+1),"fn fmt(&self, @out: &mut fmt::Formatter<'_>) -> fmt::Result {");
  if(!fn||!sig||groupEnd(row,fn.body)!==row.length-1)throw SyntaxError("invalid display method "+name);
  const body=row.slice(fn.body+1,-2),f=typeName(sig.out);
  const arms=body[1]==="*"&&body[2]==="self"&&matchRows(body,3);
  if(!arms||!arms.length)throw SyntaxError("expected match on the displayed value");
  const remaining=new Map(choices),cases:string[]=[];
  let binding:string|undefined;
  for(const {pattern,expr} of arms){
    const m=shape(pattern,"Self::@key(@value)")??shape(pattern,"Self::@key");
    const def=m&&remaining.get(m.key);
    if(!m||!def||def.fields||!!def.tuple!==!!m.value||def.tuple&&
        (def.tuple.length!==1||def.tuple[0].join("")!=="u64"))
      throw SyntaxError("invalid display variant "+pattern.join(""));
    remaining.delete(m.key);
    const token=expr[m.value?5:4],literal=token&&stringToken(token);
    if(literal===undefined)throw SyntaxError("expected display string");
    const match="self === "+JSON.stringify(m.key)+" ? ";
    if(m.value){
      const id=typeName(m.value);
      if(binding&&binding!==id||!scope.prelude("write")||
         !shape(expr.toSpliced(5,1,"text"),"write!(@out,text)",{out:f})||
         !literal.endsWith("{"+id+"}")||/[{}]/.test(literal.slice(0,-id.length-2)))
        throw SyntaxError("invalid single display capture");
      binding=id;
      cases.push(match+"write("+f+", "+JSON.stringify(literal)+", "+id+") :");
    }else{
      if(!shape(expr.toSpliced(4,1,"text"),"@out.write_str(text)",{out:f}))
        throw SyntaxError("expected literal write_str");
      cases.push(match+f+".write_str("+JSON.stringify(literal)+") :");
    }
  }
  if(remaining.size||!binding||new Set([binding,f,name,"value","self","write","fmt","unreachable"]).size!==8)
    throw SyntaxError("incomplete or shadowed display method for "+name);
  const line="const [self, "+binding+"] = typeof value === \"string\" ? [value] as const : value;";
  const statements=line+"\nreturn "+cases.join("\n    ")+"\n    unreachable();";
  const ts="export const "+name+" = {\n"+indent(
    "fmt(value: "+name+", "+f+": fmt.Write): fmt.Result {\n"+indent(statements)+"\n}")+"\n};";
  return {source:row.join(" "),ts};
}
