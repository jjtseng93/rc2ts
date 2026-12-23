// A numeric enum keeps the discriminant order of its declaration. Methods
// take a typed receiver, matching the same ABI as unit-enum projections.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {attributeComment,metadataAttribute} from "./item-attributes";
import {functionHeader,parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {attributes,type RecordScope} from "./record-index";
import {matchRows,shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {unitEnum} from "./unit-enum";
import {visibility,type ResolveUse,type Use,type Visibility} from "./use";

type Plan=NonNullable<ReturnType<typeof implementationItems>>;
const exported=(vis:Visibility)=>vis&&vis!=="self"?"export ":"";
function requireText(row:Row){
  const text=row.length===1&&stringToken(row[0]);
  if(typeof text!=="string"||!text.isWellFormed())throw SyntaxError("expected a UTF-8 string literal");
  return text;
}
function strings(row:Row){
  const source=row.join(" ");
  return source==="& str"||source==="& ' static str";
}

class EnumMethods {
  readonly uses=new Map<string,string>();
  readonly derives=new Set<string>();
  readonly variants=new Set<string>();
  readonly names=new Set<string>();
  readonly strings=new Set<string>();
  readonly called=new Set<string>();
  private usedFmt=false;
  private parsed=false;
  constructor(readonly name:string,readonly scope:RecordScope,readonly notes:Plan["notes"],
              readonly fmt?:string,readonly fromStr?:string){
    this.define(name);
    if(fmt)this.uses.set(fmt,"fmt");
    if(fromStr)this.uses.set(fromStr,"FromStr");
  }
  define(name:string){
    const id=typeName(name);
    if(this.names.has(id)||id==="self"||id==="undefined")throw SyntaxError("duplicate identifier "+id);
    this.names.add(id);
    return id;
  }
  importList(){
    if(!!this.fmt!==this.usedFmt||!!this.fromStr!==this.parsed||!this.usedFmt&&!this.parsed)
      throw SyntaxError("unused standard trait import");
    for(const method of this.called)if(!this.strings.has(method))throw SyntaxError("unknown string accessor");
    const names:Row=[];
    for(const [alias,imported] of this.uses){
      this.define(alias);
      names.push(imported+(alias===imported?"":" as "+alias));
    }
    return names;
  }
  private use(name:string){
    if(!(name==="str"||name==="bool"?this.scope.primitive(name):this.scope.prelude(name))||
       name==="write"&&this.scope.macro([name])||this.uses.has(name)&&this.uses.get(name)!==name)
      throw SyntaxError("shadowed standard name "+name);
    this.uses.set(name,name);
    return name;
  }
  private variant(row:Row,qualified=false){
    if(row.length!==3||row[1]!=="::"||row[0]!==this.name&&(qualified||row[0]!=="Self")||!this.variants.has(row[2]))
      throw SyntaxError("expected a local unit variant");
    return this.name+"."+row[2];
  }
  enumeration({at,d:{row,start,vis}}:Entry){
    if(row[start+2]!=="{"||groupEnd(row,start+2)!==row.length)throw SyntaxError("expected a unit enum");
    const cases:{name:string;docs:Row}[]=[];
    for(let i=start+3;i<row.length-1;){
      const docs=this.notes(at+i+1).map(line=>"    "+line),name=typeName(row[i++]);
      if(this.variants.has(name)||i<row.length-1&&row[i++]!==",")throw SyntaxError("expected unique unit variants");
      this.variants.add(name);
      cases.push({name,docs});
    }
    if(!cases.length)throw SyntaxError("empty enum");
    return unitEnum(this.name,cases,this.notes(at+row.length)).replace(/^export /,exported(vis));
  }
  constant({d:{row,start,vis}}:Entry){
    const name=this.define(row[start+1]),eq=row.indexOf("=",start+3);
    if(row[start+2]!==":"||eq<0||row.at(-1)!==";")throw SyntaxError("invalid enum constant");
    const kind=row.slice(start+3,eq),expr=row.slice(eq+1,-1);
    let ty:string,code:string;
    if(strings(kind)){
      ty=this.use("str");code=JSON.stringify(requireText(expr));
    }else if(kind.join(" ")===this.name){
      ty=this.name;code=this.variant(expr,true);
    }else if(kind.join(" ")==="& [ "+this.name+" ]"&&expr[0]==="&"&&expr[1]==="["&&groupEnd(expr,1)===expr.length){
      ty="readonly "+this.name+"[]";
      const entries=parts(expr.slice(2,-1),true).map(e=>this.variant(e,true));
      code="[\n"+indent(entries.map(e=>e+",").join("\n"))+"\n]";
    }else throw SyntaxError("unsupported enum constant type");
    return exported(vis)+"const "+name+": "+ty+" = "+code+";";
  }
  private inherent(name:string,body:Row,str:boolean,borrowed:boolean){
    const op=body.slice(1,-3).join("");
    if(!str&&body[0]==="self"&&["==","!=","<","<=",">",">="].includes(op)){
      const equality=op==="=="||op==="!=";
      if(borrowed||!this.derives.has(equality?"PartialEq":"PartialOrd"))throw SyntaxError("unverified enum comparison");
      return "return self "+op+(equality?"=":"")+" "+this.variant(body.slice(-3))+";";
    }
    const deref=body[1]==="*",open=deref?3:2;
    if(deref&&!borrowed)throw SyntaxError("expected a borrowed receiver");
    const arms=body[open-1]==="self"&&matchRows(body,open);
    if(!arms)throw SyntaxError("expected a literal enum match");
    const remaining=new Set(this.variants),cases:Row=[];
    for(const {pattern,expr} of arms){
      if(!remaining.delete(pattern[2]))throw SyntaxError("invalid enum pattern");
      const key=this.variant(pattern);
      if(!str&&(expr.length!==1||!["true","false"].includes(expr[0])))throw SyntaxError("expected boolean");
      cases.push("case "+key+": return "+(str?JSON.stringify(requireText(expr)):expr[0])+";");
    }
    if(remaining.size)throw SyntaxError("non-exhaustive enum match");
    if(str&&(borrowed||this.derives.has("Copy")))this.strings.add(name);
    return "switch (self) {\n"+indent(cases.join("\n"))+"\n}";
  }
  private display(body:Row){
    if(this.usedFmt||!this.fmt)throw SyntaxError("duplicate display method");
    const fmt=this.fmt;
    this.usedFmt=true;
    const h=functionHeader(body,0),header=h&&body.slice(0,h.body+1);
    const binding=header&&(shape(header,"fn fmt(&self,@writer: &mut @fmt::Formatter<'_>) -> @fmt::Result {",{fmt})??
      shape(header,"fn fmt(&self,@writer: &mut @fmt::Formatter) -> @fmt::Result {",{fmt}));
    if(!h||!binding||groupEnd(body,h.body)!==body.length)throw SyntaxError("invalid Display signature");
    const writer=typeName(binding.writer),lines:Row=[];
    if(["self","write",this.name,fmt].includes(writer))throw SyntaxError("shadowed formatter");
    const result=body.slice(h.body+1,-1),stop=result.indexOf(";"),prefix=result.slice(0,stop+1);
    const source=prefix.length&&shape(prefix,"let @local = self.@accessor();");
    if(prefix.length){
      if(!source||[writer,"self","write"].includes(source.local)||source.local===source.accessor||source.accessor===writer)
        throw SyntaxError("unsupported Display initializer");
      this.called.add(source.accessor);
      lines.push("let "+typeName(source.local)+" = "+source.accessor+"(self);");
    }
    const call=result.slice(stop+1);
    if(call[0]==="write"&&call[1]==="!"&&call[2]==="("&&groupEnd(call,2)===call.length){
      const [dest,pattern,arg,...extra]=parts(call.slice(3,-1),true);
      if(dest?.length!==1||dest[0]!==writer||!pattern||extra.length)throw SyntaxError("invalid write! arguments");
      const text=requireText(pattern),capture=/^([^{}]*)\{([^{}]*)\}([^{}]*)$/u.exec(text);
      this.use("write");
      let input:string;
      if(capture&&source&&!arg&&capture[2]===source.local)input=source.local;
      else if(capture&&arg&&!capture[2]){
        const field=shape(arg,"self.@accessor()");
        if(source&&arg.length===1&&source.local===arg[0])input=source.local;
        else if(!source&&field&&field.accessor!==writer){
          this.called.add(field.accessor);input=typeName(field.accessor)+"(self)";
        }else throw SyntaxError("unverified write! expression");
      }else throw SyntaxError("expected one string capture");
      lines.push("return write("+writer+", "+JSON.stringify(text)+", "+input+");");
    }else if(source&&shape(call,"@writer.write_str(@local)",{writer,local:source.local})){
      lines.push("return "+writer+".write_str("+source.local+");");
    }else{
      const field=!source&&shape(call,"@writer.write_str(self.@accessor())",{writer});
      if(!field||field.accessor===writer)throw SyntaxError("unsupported Display body");
      this.called.add(field.accessor);
      lines.push("return "+writer+".write_str("+typeName(field.accessor)+"(self));");
    }
    const method="fmt(self: "+this.name+", "+writer+": "+fmt+".Formatter): "+fmt+".Result {\n"+indent(lines.join("\n"))+"\n}";
    return "export const "+this.define("Display")+": "+fmt+".Display<"+this.name+"> = {\n"+indent(method)+"\n};";
  }
  private parse(body:Row){
    if(this.parsed||!this.fromStr)throw SyntaxError("duplicate parsing trait");
    this.parsed=true;
    const h=functionHeader(body,6),header=h&&body.slice(0,h.body+1);
    const binding=header&&(shape(header,"type Err=(); fn from_str(@arg:&str)->Result<Self,()>{")??
      shape(header,"type Err=(); fn from_str(@arg:&str)->Result<Self,Self::Err>{"));
    if(!h||!binding||groupEnd(body,h.body)!==body.length)throw SyntaxError("invalid FromStr signature");
    const arg=typeName(binding.arg),row=body.slice(h.body+1,-1),arms=matchRows(row,2);
    if(!arms||row[1]!==arg||["Ok","OkValue","Err","undefined",this.name].includes(arg))throw SyntaxError("invalid string match");
    const seen=new Set<string>(),cases:Row=[];
    let fallback=false;
    for(const {pattern,expr} of arms){
      if(fallback)throw SyntaxError("unreachable pattern");
      if(pattern.length===1&&pattern[0]==="_"&&shape(expr,"Err(())")){
        fallback=true;
        cases.push("default: return Err(undefined);");
      }else{
        const key=requireText(pattern);
        if(seen.has(key)||expr[0]!=="Ok"||expr[1]!=="("||groupEnd(expr,1)!==expr.length)
          throw SyntaxError("invalid parser arm");
        seen.add(key);
        cases.push("case "+JSON.stringify(key)+": return new OkValue("+this.variant(expr.slice(2,-1))+");");
      }
    }
    if(!fallback||!seen.size)throw SyntaxError("missing FromStr arm");
    // Keep this result separate from a writer's Result<void, Error>.
    // A shared Ok allocation makes Bun lose the enum payload in callers.
    if(!this.scope.prelude("Ok")||this.uses.has("OkValue"))throw SyntaxError("shadowed Ok");
    for(const n of ["str","Result","Err"])this.use(n);
    this.uses.set("OkValue","OkValue");
    const signature="export const "+this.define("from_str")+": "+this.fromStr+"<"+this.name+", void> = ("+arg+
      ": str): Result<"+this.name+", void> => ";
    return signature+"{\n"+indent("switch ("+arg+") {\n"+indent(cases.join("\n"))+"\n}")+"\n};";
  }
  impl({at,d:{row,start,vis}}:Entry){
    const open=row.indexOf("{"),head=row.slice(start,open);
    if(vis||open<0||groupEnd(row,open)!==row.length)throw SyntaxError("invalid impl");
    const body=row.slice(open+1,-1);
    if(this.fmt&&shape(head,"impl @fmt::Display for @type",{fmt:this.fmt,type:this.name}))return this.display(body);
    if(this.fromStr&&shape(head,"impl @parse for @type",{parse:this.fromStr,type:this.name}))return this.parse(body);
    if(!shape(head,"impl @type",{type:this.name})||!body.length)throw SyntaxError("unsupported enum impl");
    const output:Row=[];
    for(let i=0;i<body.length;){
      const {attrs,end}=attributes(body,i),access=visibility(body,end),h=functionHeader(body,access.end);
      if(!attrs.every(a=>metadataAttribute(a))||!h||h.generics.length||h.predicates.length||body[h.body]!=="{"||
         h.params.length!==1||!["self","& self"].includes(h.params[0].join(" ")))
        throw SyntaxError("expected a shared or consuming enum receiver");
      output.push(...this.notes(at+open+i+2),...attrs.map(a=>attributeComment(["#","[",...a,"]"])));
      const id=this.define(h.name),str=h.result.join(" ")==="& ' static str";
      if(!str&&h.result.join(" ")!=="bool")throw SyntaxError("unsupported method type");
      const ty=str?this.use("str")+'<"static">':this.use("bool");
      i=groupEnd(body,h.body);
      const statements=this.inherent(id,body.slice(h.body+1,i-1),str,h.params[0][0]==="&");
      output.push(exported(access.scope)+"function "+id+"(self: "+this.name+"): "+ty+" {\n"+indent(statements)+"\n}");
    }
    return output.join("\n");
  }
}

function emit(plan:Plan,resolve:ResolveUse,compat:string){
  const {scope}=resolve.recordIndex!();
  const first=plan.items[0];
  if(first.kind!=="enum"||!exported(first.d.vis)||plan.items.some((it,i)=>it.kind==="enum"&&i>0))return;
  const name=typeName(first.d.row[first.d.start+1]),def=scope.find([name]);
  if(!def||def.kind!=="enum"||def.owner!==scope)return;
  const imports:Use[]=[],names=new Set<string>();
  let fmt:string|undefined,parse:string|undefined;
  for(const u of plan.groups.flat()){
    if(u.vis||u.glob||u.extern||u.selfImport||names.has(u.local))return;
    names.add(u.local);
    const b=scope.find(u.path),origin=b?.external;
    if(!origin){
      if(!resolve.isDerive?.(u.local,[]))return;
      imports.push(u);
    }else{
      if(scope.find([u.local])?.external!==origin)return;
      if(!fmt&&/^(?:std|core|alloc)::fmt$/.test(origin)){
        fmt=typeName(u.local);
        for(const part of ["Display","Formatter","Result"]){
          const item=scope.find([fmt,part])?.external;
          if(item!=="core::fmt::"+part&&item!=="std::fmt::"+part)return;
        }
      }else if(!parse&&/^(?:std|core)::str::(?:traits::)?FromStr$/.test(origin))parse=typeName(u.local);
      else return;
    }
  }
  if(!fmt&&!parse)return;
  const model=new EnumMethods(name,scope,plan.notes,fmt,parse);
  const output:Row=[];
  for(const it of plan.items){
    const {d,kind,at}=it;
    output.push(...plan.notes(at+1));
    for(const a of d.attrs){
      if(kind==="enum"&&a[0]==="derive"&&a[1]==="("&&groupEnd(a,1)===a.length){
        for(const p of parts(a.slice(2,-1))){
          const id=typeName(p[0]);
          if(p.length!==1||model.derives.has(id))return;
          const imported=imports.some(u=>u.local===id);
          if(["Debug","Copy","Clone","Hash","Eq","PartialEq","PartialOrd","Ord"].includes(id)){
            if(imported||!scope.prelude(id)||scope.macro([id]))return;
          }else if(!imported)return;
          model.derives.add(id);
        }
      }else if(!metadataAttribute(a))return;
      output.push(attributeComment(["#","[",...a,"]"]));
    }
    const code=kind==="enum"?model.enumeration(it):kind==="const"?model.constant(it):model.impl(it);
    output.push(...plan.notes(at+d.row.length),code,"");
  }
  for(const u of imports)if(!model.derives.has(model.define(u.local)))return;
  const native=model.importList();
  const derives=imports.length?resolve({uses:imports,modules:[],derives:model.derives},[]):[];
  return ['import { '+native.join(", ")+' } from '+JSON.stringify(compat)+';',...derives,"",...output,...plan.notes(Infinity)].join("\n");
}

export function formattedEnum(tokens:Row,resolve:ResolveUse,compat:string){
  if(!tokens.includes("enum")||!tokens.includes("impl")||!tokens.includes("Display")&&!tokens.includes("FromStr"))return;
  try{
    const plan=implementationItems(tokens,["const","enum","impl"]);
    if(plan)return emit(plan,resolve,compat);
  }catch(error){
    if(!(error instanceof SyntaxError))throw error;
  }
}
