import {parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {literal,message,type FlagOperations} from "./payload-set-operations";
import {schemaObject,stringInput} from "./payload-set-source";

function locals(...keys:string[]){
  if(new Set(keys).size!==keys.length)throw SyntaxError("overlapping flag bindings");
  for(const key of keys)typeName(key);
}
function method(head:string,body:string){
  return head+" {\n"+indent(body)+"\n}";
}

export class FlagTraits{
  private parse=false;
  private format=false;
  private schema=false;
  private schemaName=false;
  private input=false;
  private stringError=false;
  readonly imports=new Map<string,string>();
  constructor(private scope:RecordScope,private ops:FlagOperations,private fmt:string,private fromStr:string){}
  private library(root:string,source:string){
    const prior=this.imports.get(root);
    if(prior&&prior!==source)throw SyntaxError("mixed library aliases");
    this.imports.set(typeName(root),source);
  }
  verify(){
    if(!this.parse||!this.stringError||!this.format||this.schemaName!==this.schema)
      throw SyntaxError("incomplete flag traits");
  }
  error(row:Row){
    if(this.stringError||!shape(row,"type Err=String;"))throw SyntaxError("expected String parse error");
    this.stringError=true;
  }
  from(head:Row,body:Row){
    const h=shape(head,"fn from_str(@s: &str)->Result<Self, Self::Err>");
    if(!h||this.parse)throw SyntaxError("unsupported FromStr signature");
    this.parse=true;
    locals(h.s,this.ops.owner,"parseFlags");
    return method("static from_str("+h.s+": str): Result<"+this.ops.owner+", string>",this.ops.stringsMatch(body,h.s));
  }
  display(head:Row,body:Row){
    const fmt=this.fmt,h=shape(head,"fn fmt(&self,@f:&mut @fmt::Formatter<'_>)->@fmt::Result",{fmt});
    if(!h||this.format)throw SyntaxError("unsupported Display signature");
    this.format=true;
    const c=new MethodSyntax(body);
    c.need("let","mut");
    const first=c.take();
    c.need("=","true",";","for");
    const item=c.take();
    c.need("in","*","self");
    const loop=new MethodSyntax(c.group("{"));
    c.need("Ok","(","(",")",")");
    c.done();
    loop.need("let");
    const local=loop.take();
    locals(h.f,first,item,local,"Ok","None","Error","result");
    loop.need("=",item,".");
    const read=loop.take();
    if(!this.ops.strings.has(read))throw SyntaxError("unverified formatter label");
    loop.need("(",")",".","unwrap_or_else","(","||","panic","!","(");
    const panic=message(loop.take(),item,item+".debug()",true);
    loop.need(")",")",";","if","!",first);
    const separator=new MethodSyntax(loop.group("{"));
    const write=(s:MethodSyntax,text:boolean)=>{
      s.need(h.f,".","write_str","(");
      const arg=s.take();
      if(!text&&arg!==local)throw SyntaxError("unbound formatter input");
      s.need(")","?",";");
      return "const result = "+h.f+".write_str("+(text?JSON.stringify(literal(arg)):local)+");\nif (!result.ok) return result;";
    };
    const before=write(separator,true),part=write(loop,false);
    separator.done();
    loop.need(first,"=","false",";");
    loop.done();
    const steps=["const "+local+" = "+item+"."+read+"();","if ("+local+" === None) throw Error("+panic+");",
      "if (!"+first+") {",indent(before),"}",part,first+" = false;"];
    return method("fmt("+h.f+": "+fmt+".Formatter): "+fmt+".Result",
      "let "+first+" = true;\nfor (const "+item+" of this.iter()) {\n"+indent(steps.join("\n"))+"\n}\nreturn Ok(undefined);");
  }
  json(root:string,head:Row,body:Row){
    this.library(root,"schemars");
    const c=new MethodSyntax(body);
    if(!this.schemaName&&shape(head,"fn schema_name()->std::borrow::Cow<'static,str>")){
      this.schemaName=true;
      const text=literal(c.take());
      c.need(".","into","(",")");
      c.done();
      return method("static schema_name(): str<'static'>","return "+JSON.stringify(text)+";");
    }
    if(this.schema||!shape(head,"fn json_schema(_:&mut @root::SchemaGenerator)->@root::Schema",{root}))
      throw SyntaxError("unsupported schema method");
    this.schema=true;
    c.need("let");
    const all=c.take();
    c.need("=","Self","::","all","(",")",".","iter","(",")",".","map","(","|");
    const key=c.take();
    locals(all,key,root,this.ops.owner);
    c.need("|",key,".");
    const read=c.take();
    if(!this.ops.strings.has(read))throw SyntaxError("unverified schema labels");
    c.need("(",")",")",".","collect","::","<","Vec","<","_",">",">","(",")",";",root,"::","json_schema","!");
    const obj=c.group("(");
    c.done();
    schemaObject(this.scope,root,obj);
    const json=new MethodSyntax(obj),fields=parts(json.group("{"),true),seen=new Set<string>();
    json.done();
    const props=fields.map(part=>{
      const pair=new MethodSyntax(part),name=literal(pair.take());
      pair.need(":");
      const value=pair.take();
      pair.done();
      if(seen.has(name)||name!=="type"&&name!=="enum"||name==="enum"&&value!==all)
        throw SyntaxError("invalid schema field "+name);
      seen.add(name);
      return JSON.stringify(name)+": "+(name==="enum"?all:JSON.stringify(literal(value)))+",";
    });
    if(seen.size!==2)throw SyntaxError("missing schema fields");
    return method("static json_schema(_: "+root+".SchemaGenerator): "+root+".Schema",
      "const "+all+" = "+this.ops.owner+".all().iter().map("+key+" => "+key+"."+read+"());\n"+
      "return "+root+".json_schema({\n"+indent(props.join("\n"))+"\n});");
  }
  deserialize(root:string,region:string,head:Row,body:Row){
    this.library(root,"serde");
    const h=shape(head,"fn deserialize<@D>(@param:@D)->Result<Self,@D::Error> where @D:@root::Deserializer<'@region>,",{root,region});
    const b=h&&shape(body,"let @s=String::deserialize(@param)?; @parse::from_str(&@s).map_err(@root::de::Error::custom)",
      {param:h.param,parse:this.fromStr,root});
    if(this.input||!h||!b)throw SyntaxError("unverified string deserializer");
    stringInput(this.scope,root);
    this.input=true;
    locals(root,h.param,b.s,this.ops.owner);
    const d=typeName(h.D),l="$"+typeName(region);
    return method("static deserialize<"+l+", "+d+" extends "+root+".Deserializer<"+l+">>("+h.param+": "+d+
      "): Result<"+this.ops.owner+', '+d+'["Error"]>',
      "const "+b.s+" = "+root+".String.deserialize("+h.param+");\nif (!"+b.s+".ok) return "+b.s+";\n"+
      "return "+root+".map_err("+this.ops.owner+".from_str("+b.s+".value), "+h.param+");");
  }
}
