import {factories} from "./host-factory";
// PathBuf values taking part in path operations use the same immutable
// HostPath view as current_exe(). Its lexical join preserves Rust separators.
// Record construction is explicit, so AOT can follow field initialization.
import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import {attributeComment} from "./item-attributes";
import {attributes,declaration,type RecordIndex} from "./record-index";
import {recordFields,typeName,variants} from "./record-fields";
import {indent} from "./record-code";
import {enumAttribute,ref,type Definition,type Ref} from "./record-schema";
import {groupEnd} from "./rust";
import {readDirective,visibility,type Directives,type Visibility} from "./use";
import {HostTypes} from "./host-types";
import {HostCalls,checked,value,type Value} from "./host-calls";

type RecordDef=Definition&{vis:Visibility;comments:Row;methods:Row[]};
const visible=(vis:Visibility)=>!!vis&&vis!=="self";
function leaf(name:string){
  const field=typeName(name);
  if(["constructor","prototype","__proto__"].includes(field))throw SyntaxError("reserved record member");
  return field;
}

class Records {
  readonly defs=new Map<string,RecordDef>();
  constructor(readonly ctx:HostTypes){}
  private type(row:Row,own?:RecordDef):Ref{
    if(own&&row.length===1&&(row[0]==="Self"||row[0]===own.name))return ref(own.name,[],own);
    if(row.join(" ")==="& ' static str"&&this.ctx.scope.primitive("str"))return {...ref("str"),staticStr:true};
    const borrowed=row[0]==="&",d=this.defs.get(row[Number(borrowed)]);
    if(d&&row.length===1+Number(borrowed)){
      if(d.fields?!borrowed||d.methods.length:borrowed)throw SyntaxError("expected shared input record or unit enum");
      return ref(d.name,[],d);
    }
    const t=this.ctx.read(row);
    if(t.name==="PathBuf"){this.ctx.used=true;return ref("HostPath");}
    if(!["str","bool"].includes(t.name))throw SyntaxError("unsupported host record type");
    return t;
  }
  private text(t:Ref){
    if(t.def)return t.def.name;
    return t.staticStr?this.ctx.use("static_str"):this.ctx.type(t);
  }
  private variant(row:Row,t:Ref){
    if(row.length!==3||row[0]!==t.def?.name||row[1]!=="::"||!t.def.choices?.has(row[2]))
      throw SyntaxError("unknown enum variant");
    return t.def.name+"."+row[2];
  }
  private expr(calls:HostCalls,row:Row,expected:Ref){
    const input=calls.expr(row);
    if(expected.staticStr&&!input.type.staticStr&&!(row.length===1&&/^(?:r#*)?"/.test(row[0])))
      throw SyntaxError("expected a static string");
    return checked(input,expected);
  }
  private literal(calls:HostCalls,row:Row,own:RecordDef){
    if(![own.name,"Self"].includes(row[0])||row[1]!=="{"||groupEnd(row,1)!==row.length)
      throw SyntaxError("expected a struct literal");
    const remaining=new Map(own.fields),values:Row=[];
    for(const part of parts(row.slice(2,-1),true)){
      const name=leaf(part[0]),field=remaining.get(name);
      if(!field||part.length!==1&&part[1]!==":")throw SyntaxError("unexpected field initializer");
      remaining.delete(name);
      const expr=part.length===1?part:part.slice(2),t=field.ref;
      const body=t.def?.choices?this.variant(expr,t):this.expr(calls,expr,t);
      values.push(part.length===1&&name===body?body:name+": "+body);
    }
    if(remaining.size)throw SyntaxError("missing record field");
    return "return new "+own.name+"({ "+values.join(", ")+" });";
  }
  private result(calls:HostCalls,row:Row,expected:Ref){
    const emit=(part:Row)=>"return "+this.expr(calls,part,expected)+";";
    if(row[0]!=="match")return emit(row);
    const start=row.indexOf("{");
    if(start<2||groupEnd(row,start)!==row.length)throw SyntaxError("expected a complete match");
    const input=calls.expr(row.slice(1,start)),remaining=new Set(input.type.def?.choices?.keys());
    if(!remaining.size)throw SyntaxError("expected a unit enum");
    const arms=parts(row.slice(start+1,-1),true).map(part=>{
      if(part[3]!=="=>"||!remaining.delete(part[2]))throw SyntaxError("invalid match arm");
      return "case "+this.variant(part.slice(0,3),input.type)+": "+emit(part.slice(4));
    });
    if(remaining.size)throw SyntaxError("missing match arm");
    return "switch ("+input.code+") {\n"+indent(arms.join("\n"))+"\n}";
  }
  private methods(own:RecordDef){
    const out:Row=[],names=new Set<string>();
    for(const body of own.methods)for(let i=0;i<body.length;){
      if(body[i].startsWith("//")){out.push(body[i++]);continue;}
      const {end,scope}=visibility(body,i);
      const h=functionHeader(body,end+Number(body[end]==="const"));
      if(!h||h.generics.length||h.predicates.length||body[h.body]!=="{")throw SyntaxError("invalid method");
      const name=leaf(h.name);
      if(names.has(name)||["value","name","length","arguments","caller"].includes(name))throw SyntaxError("ambiguous method");
      names.add(name);
      const locals=new Map<string,Value>(),receiver=h.params[0]?.join(" ")==="& self";
      const params=h.params.slice(Number(receiver)).map(p=>{
        const item=parameter(p);
        if(!item||item.mutable)throw SyntaxError("expected immutable parameter");
        const id=this.ctx.binding(item.name),type=this.type(item.type);
        if(locals.has(id)||id==="self"||this.defs.has(id))throw SyntaxError("ambiguous parameter");
        locals.set(id,value(type,id));
        return id+": "+this.text(type);
      });
      const result=this.type(h.result,own);
      if(receiver)locals.set("self",value(ref(own.name,[],own),"self"));
      const calls=new HostCalls(this.ctx,locals);
      i=groupEnd(body,h.body);
      const input=body.slice(h.body+1,i-1);
      out.push(...input.filter(t=>t.startsWith("//")));
      const row=input.filter(t=>!t.startsWith("//"));
      const code=result.def===own?this.literal(calls,row,own):this.result(calls,row,result);
      const prefix=(visible(scope)?"public ":"private ")+(receiver?"":"static ");
      out.push(prefix+name+"("+params.join(", ")+"): "+this.text(result)+" {\n"+
        indent((receiver?"const self = this.value;\n":"")+code)+"\n}");
    }
    return out;
  }
  render(){
    for(const d of this.defs.values())if(d.fields){
      const {row,start}=d.decl!;
      for(const f of recordFields(row.slice(start+3,-1)).values()){
        if(f.initial||visible(f.vis)===!!d.methods.length)throw SyntaxError("mixed visibility or default values");
        const name=leaf(f.name),type=this.type(f.type);
        if(type.def?.fields||type.name==="str"&&!type.staticStr||f.type[0]==="&"&&type.def)
          throw SyntaxError("unsupported nested record");
        d.fields.set(name,{...f,ref:type});
      }
      if(!d.fields.size)throw SyntaxError("empty record");
    }
    // Transparent records can pass immutable fields positionally. Keep a
    // private payload for records constructed only by their own methods.
    // Object.assign(this, fields) loses the initialized layout in Bun AOT.
    const output:Row=[];
    for(const d of this.defs.values()){
      const prefix=visible(d.vis)?"export ":"";
      output.push(...d.comments);
      if(d.choices){
        output.push(prefix+"enum "+d.name+" {\n"+indent([...d.choices.keys()].join(",\n")+",")+"\n}");
        continue;
      }
      const fields=[...d.fields!.values()].map(f=>f.name+": "+this.text(f.ref));
      const body=d.methods.length?
        ["private constructor(private value: { "+fields.join(", ")+" }) {}",...this.methods(d)]:
        ["constructor(\n"+indent(fields.map(f=>"public readonly "+f+",").join("\n"))+"\n) {}"];
      output.push(prefix+"class "+d.name+" {\n"+indent(body.join("\n"))+"\n}");
    }
    return output;
  }
}

export function hostRecords(tokens:Row,index:RecordIndex,cfg?:ReadonlySet<string>){
  const directives:Directives={uses:[],modules:[]},header:Row=[],blocks:Row[]=[],tail:Row=[];
  for(let i=0;i<tokens.length;){
    if(tokens[i].startsWith("//")){tail.push(tokens[i++]);continue;}
    const {attrs,end}=attributes(tokens,i),access=visibility(tokens,end),kind=tokens[access.end];
    if(kind==="use"&&!attrs.length&&!access.scope){
      const next=readDirective(tokens,i,directives);
      if(next<=i)return;
      header.push(...tail);tail.length=0;i=next;continue;
    }
    if(!["enum","struct","impl"].includes(kind)||tokens[access.end+2]!=="{")return;
    const next=groupEnd(tokens,access.end+2);
    blocks.push([...tail,...tokens.slice(i,next)]);
    tail.length=0;i=next;
  }
  const ctx=new HostTypes(index.scope,directives.uses,index.env,cfg);
  const factory=!ctx.imports.size&&tokens.includes("Result");
  if(!factory&&(!ctx.cfg.has("unix")||ctx.imports.size!==1))return;
  for(const [alias,name] of ctx.imports){
    if(name!=="PathBuf")return;
    // A process argument may stay a string. A record calling Path::join
    // instead borrows a path value with Unix component semantics.
    ctx.imports.set(alias,"HostPath");
  }
  const records=new Records(ctx),impl:Row[]=[];
  for(const block of blocks){
    const comments=block.filter(t=>t.startsWith("//"));
    const decl=declaration(block.filter(t=>!t.startsWith("//")));
    const {row,start,vis,attrs}=decl,kind=row[start],name=ctx.binding(row[start+1]);
    if(kind==="impl"){
      if(vis||attrs.length)return;
      const at=block.indexOf("impl");
      impl.push([name,...block.slice(0,at),...block.slice(at+3,-1)]);
      continue;
    }
    if(!attrs.every(a=>enumAttribute(a,true))||row.slice(start).includes("#"))return;
    const binding=index.scope.find([name]);
    if(!binding||binding.kind!==kind||binding.owner!==index.scope||records.defs.has(name))return;
    comments.push(...attrs.map(a=>attributeComment(["#","[",...a,"]"])));
    const d:RecordDef={...binding,name,vis,decl,comments,methods:[],source:row.join(" ")};
    if(kind==="enum"){
      d.choices=new Map();
      for(const item of variants(row.slice(start+3,-1)).values()){
        if(item.fields||item.tuple)return;
        d.choices.set(leaf(item.name),{...item,args:[]});
      }
    }else d.fields=new Map();
    records.defs.set(name,d);
  }
  for(const [name,...body] of impl){
    const d=records.defs.get(name);
    if(!d?.fields||!body.length)return;
    d.methods.push(body);
  }
  const out=factory?factories(ctx,records.defs.values()):records.render();
  if(!ctx.used)return;
  return [...header,ctx.render(),"",out.join("\n"),...tail,""].join("\n");
}
