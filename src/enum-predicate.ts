// Intern unit cases once. A tuple case carries its value and can never
// compare equal to a unit. Keep receiver methods on the resulting class.
import {bind,braces,inside,read} from "./choice-head";
import {parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {matchRows} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

export type Choice={
  name:string;alias:string;units:Set<string>;payload?:string;
  fields:Row;methods:Set<string>;statics:Row;
};
export class EnumPredicates {
  enums=new Map<string,Choice>();
  symbols=new Map<string,string>();
  globs=new Map<string,Set<string>>();
  arities=new Set<number>();
  constructor(readonly scope:RecordScope,readonly kinds:Set<string>){}
  choice(name:string){
    const v=this.enums.get(name);
    need(v,"not an enum: "+name);
    return v;
  }
  match(value:string,arms:Row,otherwise="unreachable"){
    need(arms.length>0&&arms.length<=32,"bounded match arity");
    this.arities.add(arms.length);
    return "return match"+arms.length+"("+value+",\n"+indent([...arms,otherwise].join(",\n"))+"\n);";
  }
  display(row:Row,c:Choice){
    const a=bind(row,"fn fmt(&self,@f:&mut Formatter<'_>)->fmt::Result @@block")??
      read(row,"fn fmt(&self,@f:&mut Formatter<'_>)->std::fmt::Result @@block");
    const f=typeName(a.f[0]),body=inside(a.block),cases=matchRows(body,2);
    need(body[1]==="self"&&cases&&!c.methods.has("fmt")&&f!==c.name&&f!=="write","display method");
    const arms:Row=[],remaining=new Set(c.units);
    let fallback:string|undefined;
    for(const {pattern,expr} of cases){
      const tag=bind(pattern,"@name::@key(@value)")??read(pattern,"@name::@key");
      const key=tag.key[0];
      need(tag.name[0]===c.name,"display enum");
      const w=read(expr,tag.value?"write!(@f,@@fmt,@value)":"write!(@f,@@fmt)",{...tag,f:a.f});
      const text=stringToken(w.fmt[0]);
      need(text!==undefined,"display string");
      const call="() => write("+f+", "+JSON.stringify(text);
      if(tag.value){
        need(key===c.payload&&!fallback&&tag.value[0]!==f&&/^[^{}]*\{:\?\}[^{}]*$/.test(text),"debug Option<u32>");
        fallback=call+", this.v0)";
      }else{
        need(remaining.delete(key)&&!/[{}]/.test(text),"unit display");
        arms.push(c.name+"."+key+", "+call+")");
      }
    }
    need(!remaining.size&&!!fallback===!!c.payload,"exhaustive display");
    c.methods.add("fmt");
    c.fields.push("fmt = fmt"+c.alias);
    return "function fmt"+c.alias+"(this: "+c.name+", "+f+": Formatter): fmt.Result "+braces(this.match("this",arms,fallback));
  }
  parse(row:Row,c:Choice){
    const a=read(row,"type Err=(); fn from_str(@arg:&str)->Result<@name,()> @@block",{name:[c.name]});
    const arg=typeName(a.arg[0]),body=inside(a.block),cases=matchRows(body,2);
    need(body[1]===arg&&cases&&![c.name,"Ok","Err"].includes(arg)&&!c.methods.has("from_str"),"parse method");
    const last=cases.pop();
    need(last&&bind(last.pattern,"_")&&bind(last.expr,"Err(())"),"parse failure");
    const arms=cases.map(({pattern,expr})=>{
      const text=stringToken(pattern[0]),tag=read(expr,"Ok(@name::@key)",a);
      need(text!==undefined&&pattern.length===1&&c.units.has(tag.key[0]),"string to unit");
      return {key:JSON.stringify(text),value:"Ok"+c.alias+"("+c.name+"."+tag.key[0]+")"};
    });
    c.methods.add("from_str");
    // Use simple conditional expressions for short lists. For a long
    // match, keep at most six lazy cases in the tail: passing many more
    // callbacks through the same method loses the Result shape in Bun.
    const inline=arms.length<=6?arms.length:arms.length-6;
    const tests=arms.slice(0,inline).map(({key,value})=>arg+" === "+key+" ? "+value+" :");
    const rest=arms.slice(inline).map(({key,value})=>key+", () => "+value);
    const fallback=rest.length?this.match(arg,rest,"() => Err()").slice("return ".length):"Err();";
    c.statics.push("from_str: from_str"+c.alias);
    return "function from_str"+c.alias+"("+arg+": str): Result<"+c.name+", void> "+
      braces("return "+tests.join("\n    ")+"\n    "+fallback);
  }
  labels(row:Row,c:Choice){
    const a=read(row,"pub fn @method()->&'static[Symbol]{&@@values}");
    const key=memberName(a.method[0]);
    need(!c.methods.has(key)&&!c.units.has(key)&&key!==c.payload,"unique symbol getter");
    c.methods.add(key);
    const values=parts(inside(a.values,"[")).map(r=>{
      const item=read(r,"sym::@label"),k=memberName(item.label[0]);
      const name=this.scope.find(["sym",k])?.symbolValue;
      need(name!==undefined,"resolved symbol");
      this.symbols.set(k,name);
      return "sym."+k;
    });
    // A &'static slice must retain identity across calls.
    c.statics.push(key+"(): readonly Symbol[] { return "+key+"; }");
    return "const "+typeName(key)+" = [\n"+indent(values.join(",\n"))+"\n] as const;";
  }
  predicate(row:Row,vars:Map<string,string>,glob?:string):string{
    for(const op of ["||","&&"]){
      for(let i=0;i<row.length;i++){
        if(["(","{"].includes(row[i]))i=groupEnd(row,i)-1;
        else if(row[i]===op)return this.predicate(row.slice(0,i),vars,glob)+" "+op+" "+this.predicate(row.slice(i+1),vars,glob);
      }
    }
    if(row.length===1&&["true","false"].includes(row[0]))return row[0];
    const name=row[0],code=name==="self"?"this":name;
    const method=bind(row,"@arg.@method()");
    if(method){
      const c=this.choice(vars.get(name)??""),id=method.method[0];
      need(c.fields.includes(id+" = "+id),"predicate receiver");
      return code+"."+id+"()";
    }
    const eq=bind(row,"@arg == @name::@key");
    if(eq){
      const c=this.choice(vars.get(name)??""),key=eq.key[0];
      need(c.name===eq.name[0]&&c.units.has(key),"unit equality");
      return code+" === "+c.name+"."+key;
    }
    const a=bind(row,"matches!(@arg.kind,@@@patterns)")??read(row,"matches!(@arg,@@@patterns)");
    const arg=a.arg[0],kind=vars.get(arg),ty=row[4]===".";
    need(kind&&ty===(kind==="Ty"),"pattern subject");
    const arms:Row=[];
    let patterns=a.patterns;
    if(patterns[0]==="|")patterns=patterns.slice(1);
    while(patterns.length){
      let end=patterns.indexOf("|");
      if(end===-1)end=patterns.length;
      const part=patterns.slice(0,end);
      need(end!==patterns.length-1,"trailing |");
      if(ty){
        const key=read(part,"TyKind::@key(..)").key[0];
        need(this.kinds.has(key),"tuple tag");
        arms.push("TyKind."+key);
      }else{
        const c=this.choice(kind),p=bind(part,"@name::@key")??read(part,"@key");
        const key=typeName(p.key[0]);
        need(c.units.has(key)&&(p.name?p.name[0]===kind:glob===kind),"resolved enum unit");
        if(!p.name){
          if(!this.globs.has(kind))this.globs.set(kind,new Set());
          this.globs.get(kind)!.add(key);
        }
        arms.push(p.name?kind+"."+key:key);
      }
      patterns=patterns.slice(end+1);
    }
    need(arms.length,"non-empty patterns");
    return "matches("+(arg==="self"?"this":arg)+(ty?".kind":"")+", "+arms.join(", ")+")";
  }
  body(body:Row,vars:Map<string,string>){
    const statements:Row=[];
    let glob:string|undefined;
    if(body[0]==="use"){
      glob=this.choice(read(body.slice(0,5),"use @name::*;").name[0]).name;
      body=body.slice(5);
    }
    while(body[0]==="if"){
      const open=body.indexOf("{"),end=groupEnd(body,open);
      const value=read(body.slice(open,end),"{return @@value;}").value;
      statements.push("if ("+this.predicate(body.slice(1,open),vars,glob)+") "+
        braces("return "+this.predicate(value,vars,glob)+";"));
      body=body.slice(end);
    }
    if(body[0]==="return")body=read(body,"return @@@expr;").expr;
    if(body[0]==="match"){
      const c=this.choice(vars.get(body[1])??""),remaining=new Set(c.units),cases=matchRows(body,2);
      need(!c.payload&&cases,"unit match");
      const arms=cases.map(({pattern,expr})=>{
        const name=read(pattern,"@name::@key",{name:[c.name]}).key[0];
        need(remaining.delete(name),"unique case");
        return c.name+"."+name+", () => "+this.predicate(expr,vars,glob);
      });
      need(!remaining.size,"exhaustive predicate");
      statements.push(this.match(body[1],arms));
    }else statements.push("return "+this.predicate(body,vars,glob)+";");
    return braces(statements.join("\n"));
  }
}
