// Immutable records can unsize recursively through their last field. A
// concrete scalar implementing a trait gets a fresh object for each storage
// location. Both views retain that same object and dispatch through it.
// Only equality of two pointers to such fields is observable here.
import {close,outside,parts,type Row} from "./item-syntax";
import {typedIntegerText} from "./package-constants";
import {indent} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd,itemEnd} from "./rust";

const integerName=/^[iu](?:8|16|32|size)$/;
type RecordDef={param:string;fields:ReturnType<typeof recordFields>;tail:string};
type View={layers:string[];base:string;size?:number;slice?:boolean;dyn?:boolean};
type Local=View&{code:string;borrowed:boolean;pointer?:boolean};
function check(cond:unknown,label:string):asserts cond{
  if(!cond)throw SyntaxError("unsupported unsized view "+label);
}
function literal(row:Row,scalar:string){
  const neg=row.length===2&&row[0]==="-";
  const n=row.length===(neg?2:1)&&typedIntegerText(row.at(-1)!,scalar,neg);
  check(n,"integer");
  return n;
}

export function unsizedProgram(tokens:Row,scope:RecordScope){
  const items:Row[]=[],imports=new Set<string>(),records=new Map<string,RecordDef>();
  let trait="",method="",scalar="",main:Row|undefined;
  check(scope.prelude("Sized")&&scope.prelude("assert_eq")&&!scope.macro(["assert_eq"]),"prelude");
  function integer(name:string){
    check(integerName.test(name)&&scope.primitive(name),name);
    return name;
  }
  for(let i=0;i<tokens.length;){
    if(tokens[i].startsWith("//")){items.push([tokens[i++]]);continue;}
    const end=itemEnd(tokens,i);
    check(end>i,"item");
    const row=tokens.slice(i,end);
    if(row[0]==="struct"){
      const head=shape(row.slice(0,8),"struct @name<@t:?Sized>");
      check(head&&!records.has(head.name)&&row[8]==="{"&&groupEnd(row,8)===row.length&&!row.includes("#"),"record");
      const fields=recordFields(row.slice(9,-1)),tail=[...fields.values()].at(-1);
      check(tail&&tail.type.length===1&&tail.type[0]===head.t,"generic tail");
      records.set(typeName(head.name),{param:typeName(head.t),fields,tail:tail.name});
    }else if(row[0]==="trait"){
      const sig=shape(row,"trait @name { fn @method(&self)->@scalar; }");
      check(sig&&!trait&&sig.method!=="self","trait");
      trait=typeName(sig.name);method=typeName(sig.method);scalar=integer(sig.scalar);
    }else if(row[0]==="fn"){
      check(!main&&row.slice(0,5).join(" ")==="fn main ( ) {"&&groupEnd(row,4)===row.length,"entry");
      main=row.slice(5,-1);
    }else check(row[0]==="impl","item");
    items.push(row);i=end;
  }
  check(main&&trait&&records.size&&items.filter(r=>r[0]==="impl").length===1,"declarations");
  check(!integerName.test(trait)&&trait!=="Sized","trait name");
  const dyn="dyn"+trait;
  const names=new Set([trait,dyn,scalar,"Box","Fixed","assert_eq","assert_slice_eq","const_ptr","main"]);
  function imported(id:string){
    imports.add(id);names.add(id);return id;
  }
  function prefixType(row:Row):string{
    if(row.length===1)return integer(row[0])===scalar?"number":imported(row[0]);
    check(shape(row,"Box<@ty>")&&scope.prelude("Box"),"prefix field");
    return imported("Box")+"<"+prefixType(row.slice(2,3))+">";
  }
  for(const [name,{fields,tail,param}] of records){
    check([name,param].every(n=>!names.has(n)&&!integerName.test(n)&&n!=="Sized"),name);
    names.add(name);
    for(const f of fields.values()){
      check(!f.vis&&!f.initial,"field");
      if(f.name!==tail)prefixType(f.type);
    }
  }
  function view(row:Row,borrowed:boolean):View{
    const layers:string[]=[];
    while(records.has(row[0])){
      check(row[1]==="<"&&close(row,1)===row.length-1,"record arguments");
      layers.push(row[0]);row=row.slice(2,-1);
    }
    check(layers.length,"record type");
    if(row[0]==="["){
      check(groupEnd(row,0)===row.length,"array");
      const base=integer(row[1]);
      check(base!==scalar,"unboxed array type");
      if(borrowed){
        check(row.length===3,"slice");
        return {base,layers,slice:true};
      }
      check(row.length===5&&row[2]===";","array size");
      const size=Number(literal([row[3]],"usize").replaceAll("_",""));
      return {base,layers,size};
    }
    check(row.join(" ")===(borrowed?"dyn "+trait:scalar),"trait coercion");
    return {base:scalar,layers,dyn:borrowed};
  }
  function render(type:View){
    const base=type.dyn?dyn:type.size!==undefined?imported("Fixed")+"<"+imported(type.base)+", "+type.size+">":
      type.slice?"readonly "+imported(type.base)+"[]":type.base;
    return type.layers.reduceRight((inner,name)=>name+"<"+inner+">",base);
  }
  function array(row:Row,type:View){
    check(row[0]==="["&&groupEnd(row,0)===row.length,"array literal");
    const entries=parts(row.slice(1,-1));
    check(type.size===undefined||entries.length===type.size,"array length");
    return "["+entries.map(x=>literal(x,type.base)).join(", ")+"]";
  }
  function constructor(row:Row,type:View):string{
    const [name,...layers]=type.layers;
    if(!name)return type.size!==undefined?array(row,type):scalar+"("+literal(row,scalar)+")";
    check(row[0]===name&&row[1]==="{"&&groupEnd(row,1)===row.length,"initializer");
    const def=records.get(name)!,fields=new Map(def.fields);
    const values=parts(row.slice(2,-1)).map(arg=>{
      const f=fields.get(arg[0]),rhs=arg.slice(2);
      check(f&&fields.delete(arg[0])&&arg[1]===":","initializer field");
      let value:string;
      if(f.name===def.tail)value=constructor(rhs,{...type,layers});
      else if(f.type[0]==="Box"){
        check(rhs.slice(0,4).join(" ")==="Box :: new ("&&groupEnd(rhs,3)===rhs.length,"Box constructor");
        value="Box.new("+literal(rhs.slice(4,-1),f.type[2])+")";
      }else value=literal(rhs,f.type[0]);
      return f.name+": "+value;
    });
    check(!fields.size,"missing field");
    return "{ "+values.join(", ")+" }";
  }
  const locals=new Map<string,Local>(),body:Row=[];
  function bind(key:string,v:View,value:string,ty:string,borrowed:boolean,pointer=false){
    const base=typeName(key);
    check(base===key&&!integerName.test(base),"binding");
    let code=base;
    for(let n=2;names.has(code);n++)code=base+n;
    names.add(code);locals.set(key,{...v,code,borrowed,pointer});
    body.push("let "+code+": "+ty+" = "+value+";");
  }
  function field(row:Row){
    const local=locals.get(row[0]);
    check(local&&!local.pointer&&row.length===1+2*local.layers.length,"field path");
    for(const [i,name] of local.layers.entries())
      check(row[1+i*2]==="."&&row[2+i*2]===records.get(name)!.tail,"tail projection");
    return {...local,code:local.code+row.slice(1).join("")};
  }
  function destructure(row:Row,rhs:Row){
    const def=records.get(row[2]),target=locals.get(rhs[0]);
    check(def&&rhs.length===1&&target?.borrowed&&target.layers[0]===row[2]&&
      row[3]==="{"&&groupEnd(row,3)===row.length,"borrowed pattern");
    const fields=new Map(def.fields);
    let id="";
    for(const part of parts(row.slice(4,-1))){
      check(part[1]===":"&&fields.delete(part[0]),"pattern field");
      if(part[0]===def.tail){
        check(part.length===4&&part[2]==="ref","ref binding");
        id=typeName(part[3]);
      }else check(part.length===3&&part[2]==="_","wildcard");
    }
    check(!fields.size&&id&&!names.has(id)&&!integerName.test(id),"pattern bindings");
    names.add(id);
    locals.set(id,{...target,code:id,layers:target.layers.slice(1)});
    body.push("let { "+def.tail+": "+id+" } = "+target.code+";");
  }
  function statement(row:Row){
    const eq=outside(row,"="),lhs=row.slice(3,eq),rhs=row.slice(eq+1);
    if(row[1]==="&")return destructure(row.slice(0,eq),rhs);
    check(row[2]===":"&&eq<row.length,"binding annotation");
    if(lhs[0]==="*"){
      check(lhs.join(" ")==="* const u8"&&rhs[0]==="&"&&rhs.slice(-8).join(" ")==="as * const _ as * const u8","pointer cast");
      const data=field(rhs.slice(1,-8));
      check(data.base===scalar,"field pointer");
      const ty=imported("const_ptr")+"<"+prefixType(["u8"])+">";
      return bind(row[1],data,data.code+" as "+ty,ty,false,true);
    }
    const borrowed=lhs[0]==="&",type=view(lhs.slice(Number(borrowed)),borrowed);
    let value:string;
    if(borrowed){
      const from=locals.get(rhs[1]);
      check(rhs.length===2&&rhs[0]==="&"&&from&&!from.borrowed&&!from.pointer&&
        from.layers.join(" ")===type.layers.join(" ")&&from.base===type.base&&
        !!type.slice===(from.size!==undefined),"unsizing source");
      value=from.code;
    }else value=constructor(rhs,type);
    bind(row[1],type,value,render(type),borrowed);
  }
  function assertion(row:Row){
    check(row.slice(0,3).join(" ")==="assert_eq ! ("&&groupEnd(row,2)===row.length,"assertion");
    const args=parts(row.slice(3,-1));
    check(args.length===2,"assertion arity");
    const [a,b]=args;
    if(a.at(-1)===")"){
      check(a.slice(-4).join(" ")===". "+method+" ( )","trait method");
      const obj=field(a.slice(0,-4));
      check(obj.base===scalar,"receiver");
      body.push(imported("assert_eq")+"("+obj.code+"."+method+"(), "+literal(b,scalar)+");");
    }else if(a[0]==="&"||a[0]==="["){
      const borrow=Number(a[0]==="&"),data=field(b.slice(borrow));
      check((!borrow||b[0]==="&")&&(data.size!==undefined||data.slice&&borrow),"slice comparison");
      body.push(imported("assert_slice_eq")+"("+array(a.slice(borrow),data)+", "+data.code+");");
    }else{
      const x=locals.get(a[0]),y=locals.get(b[0]);
      check(a.length===1&&b.length===1&&x?.pointer&&y?.pointer,"pointer comparison");
      body.push(imported("assert_eq")+"("+x.code+" === "+y.code+", true);");
    }
  }
  for(let i=0;i<main.length;){
    if(main[i].startsWith("//")){body.push(main[i++]);continue;}
    const end=outside(main,";",i);
    check(end<main.length,"statement");
    (main[i]==="let"?statement:assertion)(main.slice(i,end));
    i=end+1;
  }
  const out=items.map(row=>{
    if(row[0]==="struct"){
      const def=records.get(row[1])!;
      const fields=[...def.fields.values()].map(f=>f.name+": "+(f.name===def.tail?def.param:prefixType(f.type)));
      return "type "+row[1]+"<"+def.param+"> = { "+fields.join(", ")+" };";
    }
    if(row[0]==="trait")return "interface "+dyn+" { "+method+"(): number; }";
    if(row[0]==="impl"){
      check(shape(row,"impl @trait for @scalar { fn @method(&self)->@scalar { *self } }",{trait,scalar,method}),"scalar implementation");
      return "type "+scalar+" = "+dyn+" & { readonly self: number };\nfunction "+scalar+"(self: number): "+scalar+
        " {\n    return { self, "+method+"() { return self; } };\n}";
    }
    if(row[0]==="fn")return "function main() {\n"+indent(body.join("\n"))+"\n}";
    return row[0];
  });
  return ['import { '+[...imports].join(", ")+' } from "@rc2ts/compat";',...out,"main();"].join("\n\n")+"\n";
}
