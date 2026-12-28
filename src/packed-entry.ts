import {ensure} from "./body-inputs";
import type {CountIntrinsics} from "./host-word-control";
import {width,wordLiteral} from "./host-word-expr";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";

function scalar(row:Row,type:string){
  const value=wordLiteral(row);
  ensure(value,"expected integer literal");
  const code=width(value,type).code;
  return type==="u128"?code:code.slice(0,-1);
}
function unique(names:Row){
  ensure(new Set(names).size===names.length&&names.every(id=>typeName(id)===id),"invalid packed identifier");
}
export function packedEntry(tokens:Row,scope:RecordScope,counts:CountIntrinsics,provider:string){
  ensure(["u128","u8","i32"].every(t=>scope.primitive(t)),"unresolved packed types");
  const comments=tokens.filter(t=>t.startsWith("//"));
  const c=new MethodSyntax(tokens.filter(t=>!t.startsWith("//")));
  c.need("#","[","repr","(","packed");
  if(c.peek()==="(")c.need("(","1",")");
  c.need(")","]","pub","struct");
  const name=c.take(),fields=parts(c.group("{"));
  const a=shape(fields[0]??[],"@name:u128")?.name,b=shape(fields[1]??[],"@name:u8")?.name;
  ensure(a&&b&&fields.length===2,"unexpected packed fields");
  unique([a,b]);ensure(a!=="__proto__"&&b!=="__proto__","reserved key");
  let unmangled=false;
  while(c.accept("#")){
    const attr=c.group("[");
    if(!unmangled&&(shape(attr,"no_mangle")||shape(attr,"unsafe(no_mangle)")))unmangled=true;
    else ensure(shape(attr,"inline(never)"),"unsupported reader attribute");
  }
  ensure(unmangled,"expected exported reader");
  c.need("fn");
  const read=c.take(),param=shape(c.group("("),"@arg:&@name",{name});
  const usage=shape(c.group("{"),"@box(@arg.@field);",{...param});
  ensure(param&&usage&&[a,b].includes(usage.field),"unverified field read");
  counts.box(usage.box);
  c.need("pub","fn","main");
  const args=shape(c.group("("),"@argc:i32,@argv:*const *const u8");
  ensure(args,"unexpected C signature");c.need("->","i32");
  const body=new MethodSyntax(c.group("{"));c.done();
  body.need("let");
  const array=body.take();body.need("=");
  const reserved=[name,read,usage.box,"main","i32","start","u8","u128","packed"];
  unique([...reserved,param.arg]);
  unique([...reserved,args.argc,args.argv,array]);
  const values=parts(body.group("[")).map(row=>{
    const d=new MethodSyntax(row);
    d.need(usage.box,"(",name);
    const vars=parts(d.group("{"));d.need(")");d.done();
    const fields=new Map<string,Row>();
    for(const v of vars){
      ensure(v[1]===":"&&!fields.has(v[0]),"invalid field declaration");
      fields.set(v[0],v.slice(2));
    }
    ensure(fields.size===2&&fields.has(a)&&fields.has(b),"missing packed field");
    return usage.box+"(<"+name+">{ "+a+": "+scalar(fields.get(a)!,"u128")+", "+b+": "+scalar(fields.get(b)!,"u8")+" })";
  });
  body.need(";",read,"(","&",array,"[");
  const index=scalar([body.take()],"usize");
  ensure(Number(index)<values.length,"packed index out of bounds");
  body.need("]",")",";");
  const status=scalar(body.rest(),"i32");
  const imports=[...counts.imports(),"packed","start","$const","u8","i32","u128"];
  return [...comments,'import { '+imports.join(", ")+' } from '+JSON.stringify(provider)+';',"",
    `export type ${name} = { ${a}: u128; ${b}: u8 };`,"",
    `export function ${read}(${param.arg}: packed<${name}>) {`,
    `    ${usage.box}(${param.arg}.${usage.field===a?"data":"tag"});`,"}","",
    `export function main(${args.argc}: i32, ${args.argv}: $const<$const<u8>>): i32 {`,
    "    let "+array+" = packed(["+values.join(", ")+"]);","    "+read+"("+array+"["+index+"]);",
    "    return "+status+";","}","","if (import.meta.main) start(main);",""].join("\n");
}
