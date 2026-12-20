// An ordered chain of discriminant tests selects a literal, a spelling
// match, or an offset. Use declaration positions, including gaps in names.
import {parts,type Row} from "./item-syntax";
import type {Catalog} from "./record-catalog";
import {characters} from "./record-catalog-choices";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {matchRows,shape} from "./record-repetitions";
import {groupEnd} from "./rust";

function char(t:string){
  return characters(["&","[",t,"]"]).slice(1,-1);
}

function write(row:Row,out:string,root:string){
  if(shape(row,"@out.write_str(@root)",{out,root}))return out+".write_str("+root+")";
  const text=row[5]&&stringToken(row[5]);
  if(!text||!shape(row.toSpliced(5,1,"pattern"),"write!(@out,pattern)",{out}))
    throw SyntaxError("invalid name format");
  const parts=text.split("{"+root+"}");
  if(parts.length!==2||parts.some(s=>/[{}]/.test(s)))throw SyntaxError("unknown or repeated format capture");
  return "write("+out+", "+JSON.stringify(text)+", "+root+")";
}

export function rangeNames(scope:RecordScope,catalog:Catalog,body:Row,params:Row,ids:Row,method:string,
                           name:string,arch:string,arches:Set<string>,tags:Map<string,number>){
  const [out,arg,modifier]=ids,keys=catalog.entries.map(e=>e.id);
  const start=shape(body.slice(0,5),"let @default = match @arg",{arg});
  if(!start||!scope.primitive("u32")||!scope.primitive("usize")||!scope.prelude("write")||!scope.prelude("unreachable"))
    throw SyntaxError("unverified range formatter");
  const fallback=typeName(start.default);
  const reserved=[...ids,arch,fallback,"self","$Self","write","unreachable"];
  if(new Set(reserved).size!==reserved.length)throw SyntaxError("conflicting formatter names");
  function ordinal(key:string){
    const n=keys.indexOf(key);
    if(n<0)throw SyntaxError("unknown ordinal "+key);
    tags.set(key,n);
    return n;
  }
  const end=groupEnd(body,5);
  const arms=matchRows(body.slice(3,end),2),last=arms?.pop();
  if(!arms?.length||last?.pattern.join("")!=="_"||!shape(last.expr,"unreachable!()")||body[end]!==";")
    throw SyntaxError("expected exhaustive architecture defaults");
  const seen=new Set<string>();
  const defaults=arms.map(({pattern,expr})=>{
    const m=shape(pattern,"@arch::@key",{arch});
    if(!m||!arches.has(m.key)||seen.has(m.key)||expr.length!==1)throw SyntaxError("invalid modifier default");
    seen.add(m.key);
    return arg+" === "+arch+"."+m.key+" ? "+char(expr[0])+" :";
  });
  const lines=["const "+fallback+" = "+defaults.join("\n    ")+" unreachable();","const self = this.row.index;"];
  const normal=(row:Row)=>!!shape(row,"@out.write_str(self.@method())",{out,method});
  function format(row:Row,low:number,high:number){
    if(normal(row))return "return "+out+".write_str(this."+method+"());";
    if(row[0]!=="let")throw SyntaxError("expected a formatting binding");
    const local=typeName(row[1]),semi=row.indexOf(";");
    if(reserved.includes(local)||row[2]!=="="||semi<4)throw SyntaxError("conflicting range binding");
    const value=row.slice(3,semi),tail=row.slice(semi+1);
    if(value[0]===modifier){
      const m=shape(tail.toSpliced(tail.length-2,1,"pattern"),`let @index = self as u32 - Self::@first as u32;
        write!(@out,pattern)`,{out});
      const label=tail.length>=2&&stringToken(tail.at(-2)!);
      if(!m||!shape(value.toSpliced(4,1,"literal"),"@modifier.unwrap_or(literal)",{modifier})||
         ordinal(m.first)>low||reserved.includes(m.index)||m.index===local||label!=="{"+local+"}{"+m.index+"}")
        throw SyntaxError("invalid prefix and offset");
      const index=typeName(m.index);
      return "const "+local+" = "+modifier+" ?? "+char(value[4])+";\n"+
        "const "+index+" = self - $Self."+m.first+";\n"+
        "return write("+out+", "+JSON.stringify(label)+", "+local+", "+index+");";
    }
    let rhs:string;
    if(shape(value,"self.@method()",{method}))rhs="this."+method+"()";
    else{
      const end=groupEnd(value,0),data=value.slice(1,end-1);
      const m=shape(value.slice(end),"[self as usize - Self::@first as usize]");
      if(value[0]!=="["||!m)throw SyntaxError("invalid indexed spelling");
      const base=ordinal(m.first);
      if(base>low||high-base>=parts(data,true).length)throw SyntaxError("spelling index out of bounds");
      rhs=characters(["&",...value.slice(0,end)])+".at(self - $Self."+m.first+")!";
    }
    const choices=matchRows(tail,7),last=choices?.pop();
    if(!choices?.length||!shape(tail.slice(0,7),"match @modifier.unwrap_or(@fallback)",{modifier,fallback})||
       last?.pattern.join("")!=="_"||!shape(last.expr,"unreachable!()"))throw SyntaxError("expected modifier match");
    const cases=new Set<string>();
    const rows=choices.map(({pattern,expr})=>{
      const key=char(pattern[0]);
      if(pattern.length!==1||cases.has(key))throw SyntaxError("invalid modifier key");
      cases.add(key);
      return "case "+key+": return "+write(expr,out,local)+";";
    });
    return "const "+local+" = "+rhs+";\nswitch ("+modifier+" ?? "+fallback+") {\n"+
      indent([...rows,"default: return unreachable();"].join("\n"))+"\n}";
  }
  let low=0,i=end+1;
  while(body[i]==="if"){
    const open=body.indexOf("{",i),m=shape(body.slice(i,open),"if self as u32 <= Self::@last as u32");
    if(!m)throw SyntaxError("expected inclusive ordinal range");
    const high=ordinal(m.last),end=groupEnd(body,open);
    if(high<low||body[end]!=="else")throw SyntaxError("missing or reversed ordinal range");
    lines.push((low?"} else ":"")+"if (self <= $Self."+m.last+") {",indent(format(body.slice(open+1,end-1),low,high)));
    i=end+1;
    low=high+1;
  }
  if(!low||body[i]!=="{"||groupEnd(body,i)!==body.length||!normal(body.slice(i+1,-1)))
    throw SyntaxError("missing format fallback");
  lines.push("} else {","    return "+out+".write_str(this."+method+"());","}");
  return name+": write_name,\nranges(this: Reg, "+params.join(", ")+"): fmt.Result {\n"+indent(lines.join("\n"))+"\n},";
}
